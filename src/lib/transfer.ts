import type { AppSettings, Item, ItemStatus, RepairPart } from '../types';
import { ALL_STATUSES, BRANCH_OPTIONS } from './journal';

/**
 * Экспорт/импорт журнала (ТЗ §6, §7.5, M5).
 *
 * Чистые функции (сборка файла, разбор, слияние по id с приоритетом более
 * свежего updatedAt) не трогают IndexedDB и DOM — их проверяют unit-тесты.
 * Работу с базой и скачивание файла делает `lib/backup.ts`.
 */

export const EXPORT_APP = 'skop';
export const EXPORT_VERSION = 1;

/** Фото в экспорте: base64 + метаданные (Blob в JSON не положить). */
export interface ExportPhoto {
  id: string;
  width: number;
  height: number;
  sizeBytes: number;
  createdAt: number;
  frameId?: string;
  mimeType: string;
  blobBase64: string;
}

export interface SkopExport {
  app: typeof EXPORT_APP;
  version: number;
  exportedAt: number;
  /** Есть ли API-ключ в файле (владелец явно поставил галочку). */
  includesApiKey: boolean;
  items: Item[];
  photos: ExportPhoto[];
  settings: Partial<AppSettings> | null;
}

/** Что показать владельцу в интерфейсе и что положить в базу. */
export interface ImportSummary {
  itemsAdded: number;
  itemsUpdated: number;
  itemsSkipped: number;
  photosAdded: number;
  /** Настройки из файла применены (false — файл без настроек). */
  settingsRestored: boolean;
  apiKeyRestored: boolean;
}

export type ParseResult =
  | { ok: true; data: SkopExport }
  | { ok: false; error: string };

export interface BuildExportInput {
  items: readonly Item[];
  photos: readonly ExportPhoto[];
  settings: AppSettings;
  includeApiKey: boolean;
  now?: number;
}

/**
 * Собирает один JSON-файл: items + photos (base64) + settings.
 * API-ключ вырезается, пока владелец не включил «Включить ключ» (§6).
 */
export function buildExportPayload(input: BuildExportInput): SkopExport {
  const { settings } = input;
  const exportedSettings: Partial<AppSettings> = { ...settings };
  if (!input.includeApiKey) {
    delete exportedSettings.apiKey;
  }
  return {
    app: EXPORT_APP,
    version: EXPORT_VERSION,
    exportedAt: input.now ?? Date.now(),
    includesApiKey: input.includeApiKey,
    items: input.items.map((item) => ({ ...item })),
    photos: input.photos.map((photo) => ({ ...photo })),
    settings: exportedSettings
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isItemStatus(value: unknown): value is ItemStatus {
  return typeof value === 'string' && (ALL_STATUSES as readonly string[]).includes(value);
}

/**
 * Разбирает и проверяет файл экспорта. Чужие/битые файлы отвергаются с
 * понятной причиной, а не роняют приложение (ТЗ §5: каждая ошибка — тост).
 */
export function parseExportText(text: string): ParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'Файл не похож на JSON — проверь, что выбран экспорт «Скопа»' };
  }
  if (!isRecord(raw)) {
    return { ok: false, error: 'В файле не объект экспорта «Скопа»' };
  }
  if (raw.app !== EXPORT_APP) {
    return { ok: false, error: 'Это не файл экспорта «Скопа»' };
  }
  if (typeof raw.version !== 'number') {
    return { ok: false, error: 'В файле нет версии формата' };
  }
  if (raw.version > EXPORT_VERSION) {
    return {
      ok: false,
      error: `Файл новее этой версии приложения (формат ${raw.version}) — обнови приложение`
    };
  }
  if (!Array.isArray(raw.items)) {
    return { ok: false, error: 'В экспорте нет списка карточек' };
  }
  const photos = Array.isArray(raw.photos) ? raw.photos : [];
  return {
    ok: true,
    data: {
      app: EXPORT_APP,
      version: raw.version,
      exportedAt: typeof raw.exportedAt === 'number' ? raw.exportedAt : 0,
      includesApiKey: raw.includesApiKey === true,
      items: raw.items.filter(isRecord) as unknown as Item[],
      photos: photos.filter(isRecord) as unknown as ExportPhoto[],
      settings: isRecord(raw.settings) ? (raw.settings as Partial<AppSettings>) : null
    }
  };
}

/**
 * Приводит карточку из файла к текущей модели данных: старые экспорты могут
 * не знать новых полей. Возвращает null, если нет обязательного id.
 */
export function normalizeImportedItem(raw: unknown): Item | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.id !== 'string' || !raw.id) return null;
  const createdAt = typeof raw.createdAt === 'number' ? raw.createdAt : 0;
  const updatedAt = typeof raw.updatedAt === 'number' ? raw.updatedAt : createdAt;
  const branch =
    typeof raw.branch === 'string' &&
    BRANCH_OPTIONS.some((option) => option.value === raw.branch)
      ? (raw.branch as Item['branch'])
      : null;
  return {
    id: raw.id,
    createdAt,
    updatedAt,
    title: typeof raw.title === 'string' ? raw.title : 'Без названия',
    category: typeof raw.category === 'string' ? raw.category : '',
    tags: Array.isArray(raw.tags) ? raw.tags.filter((tag): tag is string => typeof tag === 'string') : [],
    status: isItemStatus(raw.status) ? raw.status : 'скан',
    branch,
    batchId: typeof raw.batchId === 'string' ? raw.batchId : null,
    batchIndex: typeof raw.batchIndex === 'number' ? raw.batchIndex : null,
    photoIds: Array.isArray(raw.photoIds)
      ? raw.photoIds.filter((id): id is string => typeof id === 'string')
      : [],
    analysis: isRecord(raw.analysis) ? (raw.analysis as unknown as Item['analysis']) : null,
    purchase: normalizePurchase(raw.purchase),
    repair: normalizeRepair(raw.repair),
    sale: normalizeSale(raw.sale),
    voiceNotes: Array.isArray(raw.voiceNotes)
      ? raw.voiceNotes.filter(isRecord).map((note) => ({
          text: typeof note.text === 'string' ? note.text : '',
          createdAt: typeof note.createdAt === 'number' ? note.createdAt : 0
        }))
      : []
  };
}

function normalizePurchase(value: unknown): Item['purchase'] {
  if (!isRecord(value)) return null;
  return {
    priceRub: numberOrZero(value.priceRub),
    date: typeof value.date === 'string' ? value.date : '',
    place: typeof value.place === 'string' ? value.place : ''
  };
}

function normalizeRepair(value: unknown): Item['repair'] {
  if (!isRecord(value)) return null;
  const parts: RepairPart[] = Array.isArray(value.parts)
    ? value.parts.filter(isRecord).map((part) => ({
        name: typeof part.name === 'string' ? part.name : '',
        source:
          part.source === 'печать' || part.source === 'донор' || part.source === 'купить'
            ? part.source
            : 'купить',
        costRub: numberOrZero(part.costRub)
      }))
    : [];
  return {
    plan: Array.isArray(value.plan)
      ? value.plan.filter((line): line is string => typeof line === 'string')
      : [],
    parts,
    hours: numberOrZero(value.hours)
  };
}

function normalizeSale(value: unknown): Item['sale'] {
  if (!isRecord(value)) return null;
  return {
    targetRub: numberOrZero(value.targetRub),
    actualRub: numberOrZero(value.actualRub),
    date: typeof value.date === 'string' ? value.date : '',
    channel: typeof value.channel === 'string' ? value.channel : ''
  };
}

function numberOrZero(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

export interface ItemMergeResult {
  /** Карточки из файла, которые нужно записать (новые или более свежие). */
  toPut: Item[];
  added: number;
  updated: number;
  /** Уже есть в базе и не старее — не трогаем. */
  skipped: number;
}

/**
 * Слияние карточек по id: побеждает более свежий updatedAt (ТЗ §6).
 * Равный updatedAt — не перезаписываем (идемпотентный повторный импорт).
 */
export function mergeItems(existing: readonly Item[], incoming: readonly unknown[]): ItemMergeResult {
  const byId = new Map<string, Item>();
  for (const item of existing) byId.set(item.id, item);
  const toPut: Item[] = [];
  let added = 0;
  let updated = 0;
  let skipped = 0;

  for (const raw of incoming) {
    const item = normalizeImportedItem(raw);
    if (!item) {
      skipped += 1;
      continue;
    }
    const current = byId.get(item.id);
    if (!current) {
      byId.set(item.id, item);
      toPut.push(item);
      added += 1;
      continue;
    }
    if (item.updatedAt > current.updatedAt) {
      byId.set(item.id, item);
      toPut.push(item);
      updated += 1;
    } else {
      skipped += 1;
    }
  }

  return { toPut, added, updated, skipped };
}

/** Фото неизменяемы: уже существующие по id не перезаписываем. */
export function mergePhotos(
  existingIds: Iterable<string>,
  incoming: readonly unknown[]
): { toPut: ExportPhoto[]; added: number } {
  const known = new Set(existingIds);
  const toPut: ExportPhoto[] = [];
  for (const raw of incoming) {
    if (!isRecord(raw)) continue;
    if (typeof raw.id !== 'string' || typeof raw.blobBase64 !== 'string') continue;
    if (known.has(raw.id)) continue;
    known.add(raw.id);
    toPut.push({
      id: raw.id,
      width: typeof raw.width === 'number' ? raw.width : 0,
      height: typeof raw.height === 'number' ? raw.height : 0,
      sizeBytes: typeof raw.sizeBytes === 'number' ? raw.sizeBytes : 0,
      createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : 0,
      frameId: typeof raw.frameId === 'string' ? raw.frameId : undefined,
      mimeType: typeof raw.mimeType === 'string' ? raw.mimeType : 'image/jpeg',
      blobBase64: raw.blobBase64
    });
  }
  return { toPut, added: toPut.length };
}

/**
 * Настройки из файла применяются поверх текущих. API-ключ восстанавливается
 * только если он реально есть в файле (галочка «Включить ключ» при экспорте):
 * иначе текущий ключ на устройстве не затирается пустым.
 */
export function mergeSettings(
  current: AppSettings,
  incoming: Partial<AppSettings> | null
): { next: AppSettings; restored: boolean; apiKeyRestored: boolean } {
  if (!incoming) return { next: current, restored: false, apiKeyRestored: false };
  const next: AppSettings = {
    ...current,
    ...incoming,
    models: { ...current.models, ...(incoming.models ?? {}) },
    prompts: { ...current.prompts, ...(incoming.prompts ?? {}) },
    apiKey: current.apiKey
  };
  const incomingKey = typeof incoming.apiKey === 'string' ? incoming.apiKey.trim() : '';
  if (incomingKey) next.apiKey = incomingKey;
  // apiKey не должен «протечь» в настройки, если он пустой
  if (!next.apiKey) next.apiKey = '';
  return { next, restored: true, apiKeyRestored: incomingKey !== '' };
}

/** Имя файла экспорта: skop-2026-12-22-2130.json */
export function exportFileName(now: number = Date.now()): string {
  const d = new Date(now);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `skop-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.json`;
}

/** Blob → base64 (без префикса data:). Работает в браузере и в Node 24. */
export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mimeType || 'application/octet-stream' });
}
