import Dexie, { type Table } from 'dexie';
import type {
  AppSettings,
  CacheEntry,
  CallLog,
  Item,
  OutboxEntry,
  Photo,
  SettingRecord
} from '../types';

/** Служебные пары «ключ-значение»: последний набор рамок и т.п. */
export interface MetaRecord {
  key: string;
  value: unknown;
}
import { DEFAULT_PROMPTS } from './prompts';

export const DEFAULT_BASE_URL = 'https://api.kodikrouter.ru/v1';

export const DEFAULT_SETTINGS: AppSettings = {
  baseUrl: DEFAULT_BASE_URL,
  apiKey: '',
  models: {
    universal: '',
    radio: '',
    qa: ''
  },
  statsSummaryPath: '/usage/me/summary',
  statsListPath: '/usage/me',
  analysisMode: 'collage',
  maxFrames: 4,
  dailyQuota: 20,
  quotaWarnPct: 80,
  prompts: { ...DEFAULT_PROMPTS },
  mockMode: false,
  usdToRub: 95,
  askWithPhoto: false,
  ttsVoice: '',
  ttsRate: 1.0,
  autoSpeak: true
};

export class SkopDatabase extends Dexie {
  items!: Table<Item, string>;
  photos!: Table<Photo, string>;
  cache!: Table<CacheEntry, string>;
  outbox!: Table<OutboxEntry, string>;
  calls!: Table<CallLog, string>;
  settings!: Table<SettingRecord, string>;
  meta!: Table<MetaRecord, string>;

  constructor() {
    super('skop_db');
    this.version(1).stores({
      items: 'id, createdAt, updatedAt, status, branch, batchId',
      photos: 'id, createdAt',
      cache: 'key, createdAt',
      outbox: 'id, status, nextTryAt, createdAt',
      calls: 'id, ts, kind, profile, ok, cached',
      settings: 'key'
    });
    this.version(2).stores({
      meta: 'key'
    });
    this.version(3).stores({
      items: 'id, createdAt, updatedAt, status, branch, batchId',
      photos: 'id, createdAt, frameId',
      meta: 'key',
      cache: 'key, createdAt',
      outbox: 'id, status, nextTryAt, createdAt',
      calls: 'id, ts, kind, profile, ok, cached',
      settings: 'key'
    });
  }
}

export const db = new SkopDatabase();

const SETTINGS_KEY = 'app_settings';

export async function loadSettings(): Promise<AppSettings> {
  const row = await db.settings.get(SETTINGS_KEY);
  const raw = (row?.value ?? {}) as Partial<AppSettings>;
  return {
    ...DEFAULT_SETTINGS,
    ...raw,
    models: {
      ...DEFAULT_SETTINGS.models,
      ...(raw.models ?? {})
    },
    prompts: {
      ...DEFAULT_PROMPTS,
      ...(raw.prompts ?? {})
    }
  };
}

export async function saveSettings(next: AppSettings): Promise<void> {
  await db.settings.put({ key: SETTINGS_KEY, value: next });
}

/**
 * Удаляет карточку и её фото, если они больше не нужны другим карточкам.
 * Возвращает число удалённых фото.
 */
export async function deleteItem(itemId: string): Promise<number> {
  const item = await db.items.get(itemId);
  if (!item) return 0;
  const photoIds = item.photoIds ?? [];
  await db.items.delete(itemId);
  const rest = await db.items.toArray();
  let removedPhotos = 0;
  for (const photoId of photoIds) {
    const stillUsed = rest.some((entry) => (entry.photoIds ?? []).includes(photoId));
    if (!stillUsed) {
      await db.photos.delete(photoId);
      removedPhotos += 1;
    }
  }
  return removedPhotos;
}

const LAST_ERROR_KEY = 'last_gateway_error';
export interface LastGatewayError {
  ts: number;
  status: number;
  kind: string;
  model: string;
  message: string;
}

/** Последняя ошибка шлюза — для диагностики из Настроек. */
export async function saveLastGatewayError(entry: Omit<LastGatewayError, 'ts'>): Promise<void> {
  try {
    await db.meta.put({ key: LAST_ERROR_KEY, value: { ...entry, ts: Date.now() } });
  } catch {
    // Диагностика не должна ломать основной поток
  }
}

export async function loadLastGatewayError(): Promise<LastGatewayError | null> {
  try {
    const row = await db.meta.get(LAST_ERROR_KEY);
    return (row?.value as LastGatewayError | undefined) ?? null;
  } catch {
    return null;
  }
}

export async function ensurePersistentStorage(): Promise<boolean> {  try {
    if (navigator.storage?.persist) {
      return await navigator.storage.persist();
    }
  } catch {
    return false;
  }
  return false;
}