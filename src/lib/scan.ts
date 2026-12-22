import type { AppSettings, GatewayChatResult, Item, ParsedAnalysis, ProfileId, ScanOutcome } from '../types';
import { parseAnalysisResponse } from './analysis';
import { buildCollage } from './collage';
import { analyzeImage, blobToDataUrl, describeEmptyResult } from './gateway';
import { db } from './db';

function isEmptyResult(result: GatewayChatResult): boolean {
  return (
    result.reasoningExhausted ||
    result.finishReason === 'length' ||
    !(result.content ?? '').trim()
  );
}

/**
 * Один вызов разбора; пустой ответ (обрыв потока, весь лимит ушёл в
 * рассуждения) повторяется один раз — шлюз бывает нестабилен.
 */
async function analyzeWithRetry(
  settings: ScanRequest['settings'],
  params: Parameters<typeof analyzeImage>[1]
): Promise<GatewayChatResult> {
  const first = await analyzeImage(settings, params);
  if (!isEmptyResult(first)) return first;
  return analyzeImage(settings, params);
}

export interface ScanCrop {
  bitmap: ImageBitmap;
  width: number;
  height: number;
  /** Фото в `photos`, из которого получен кроп. */
  photoId: string;
}

export interface ScanRequest {
  settings: AppSettings;
  profile: ProfileId;
  crops: ScanCrop[];
  question?: string;
  mode: 'collage' | 'single';
}

export interface SingleScanResult {
  outcome: ScanOutcome;
  parsed: ParsedAnalysis;
}

function firstSentence(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  const match = clean.match(/^(.+?[.!?])(\s|$)/);
  return (match?.[1] ?? clean).slice(0, 180);
}

/**
 * Создаёт предметы из разбора. Каждый разобранный предмет автоматически
 * сохраняется в журнал со статусом «скан» (ТЗ §6, §7.3).
 */
async function persistItems(params: {
  batchId: string;
  parsed: ParsedAnalysis;
  profile: ProfileId;
  model: string;
  raw: string;
  /** Фото, соответствующее предмету: индекс в массиве = index предмета (1..N). */
  photoIdFor: (index: number) => string[];
  mode: 'collage' | 'single';
  baseIndex: number;
  /** В режиме «по отдельности» номер задаёт порядок кропа, а не поле index модели. */
  useCropOrder: boolean;
}): Promise<Item[]> {
  const now = Date.now();
  const items: Item[] = [];
  const analysisList = params.parsed.items;

  for (let i = 0; i < analysisList.length; i += 1) {
    const analysis = analysisList[i];
    if (!analysis) continue;
    const item: Item = {
      id: crypto.randomUUID(),
      createdAt: now,
      updatedAt: now,
      title: analysis.name || `Предмет ${analysis.index}`,
      category: typeof analysis.category === 'string' ? analysis.category : '',
      tags: [],
      status: 'скан',
      branch: null,
      batchId: params.batchId,
      batchIndex: params.useCropOrder ? params.baseIndex : (analysis.index ?? params.baseIndex + i + 1) - 1,
      photoIds: params.photoIdFor(analysis.index ?? params.baseIndex + i + 1),
      analysis: {
        profile: params.profile,
        model: params.model,
        parsed: analysis,
        raw: params.raw,
        confidence: typeof analysis.confidence === 'number' ? analysis.confidence : null,
        verdict: analysis.verdict,
        createdAt: now,
        partial: params.parsed.partial,
        issues: params.parsed.issues
      },
      purchase: null,
      repair: null,
      sale: null,
      voiceNotes: []
    };
    items.push(item);
  }

  await db.items.bulkPut(items);
  return items;
}

function emptyOutcome(error: string, profile: ProfileId, mode: 'collage' | 'single'): ScanOutcome {
  return {
    batchId: crypto.randomUUID(),
    items: [],
    partial: true,
    issues: [error],
    raw: '',
    latencyMs: 0,
    model: '',
    mode,
    profile,
    error,
    overall: null
  };
}

/**
 * Полный разбор: сборка коллажа (или одиночный кроп), вызов шлюза, парсинг,
 * автосохранение карточек. Возвращает итог для экрана и карточки.
 */
export async function runScan(request: ScanRequest): Promise<ScanOutcome> {
  const { settings, profile, crops, question, mode } = request;
  const batchId = crypto.randomUUID();
  if (crops.length === 0) return emptyOutcome('Нет кропов для разбора', profile, mode);

  const single = mode === 'single' || crops.length === 1;

  try {
    if (single) {
      const allItems: Item[] = [];
      let lastRaw = '';
      let issues: string[] = [];
      let latencyMs = 0;
      let model = '';
      let partial = false;
      let lastOverall: string | null = null;

      for (let i = 0; i < crops.length; i += 1) {
        const crop = crops[i];
        if (!crop) continue;
        const blob = await bitmapToJpeg(crop.bitmap, crop.width, crop.height);
        const dataUrl = await blobToDataUrl(blob);
        const result = await analyzeWithRetry(settings, {
          profile,
          image: { dataUrl, mimeType: 'image/jpeg' },
          count: 1,
          question,
          model: settings.models[profile] || settings.models.universal
        });
        const parsed = parseAnalysisResponse(result.content ?? '', 1);
        lastRaw = parsed.raw;
        lastOverall = parsed.overall;
        if (!parsed.ok) {
          partial = true;
          issues = issues.concat(
            parsed.items.length === 0
              ? [describeEmptyResult(result)]
              : parsed.issues
          );
        }
        const saved = await persistItems({
          batchId,
          parsed,
          profile,
          model: result.model,
          raw: parsed.raw,
          photoIdFor: () => [crop.photoId],
          mode,
          baseIndex: i,
          useCropOrder: true
        });
        allItems.push(...saved);
        latencyMs += result.latencyMs;
        model = result.model;
      }

      return {
        batchId,
        items: allItems,
        partial,
        issues,
        raw: lastRaw,
        latencyMs,
        model,
        mode,
        profile,
        error: null,
        overall: lastOverall
      };
    }

    const inputs = crops.map((crop) => ({
      bitmap: crop.bitmap,
      width: crop.width,
      height: crop.height
    }));
    const collage = await buildCollage(inputs);
    const dataUrl = await blobToDataUrl(collage.blob);
    const result = await analyzeWithRetry(settings, {
      profile,
      image: { dataUrl, mimeType: 'image/jpeg' },
      count: crops.length,
      question,
      model: settings.models[profile] || settings.models.universal
    });
    const parsed = parseAnalysisResponse(result.content ?? '', crops.length);
    const issues =
      parsed.items.length === 0 ? [describeEmptyResult(result)] : parsed.issues;
    const items = await persistItems({
      batchId,
      parsed,
      profile,
      model: result.model,
      raw: parsed.raw,
      photoIdFor: (index) => {
        const crop = crops[index - 1] ?? crops[0];
        return crop ? [crop.photoId] : [];
      },
      mode,
      baseIndex: 0,
      useCropOrder: false
    });

    return {
      batchId,
      items,
      partial: !parsed.ok,
      issues: issues,
      raw: parsed.raw,
      latencyMs: result.latencyMs,
      model: result.model,
      mode,
      profile,
      error: null,
      overall: parsed.overall
    };
  } catch (err) {
    return emptyOutcome(
      err instanceof Error ? err.message : 'Не удалось разобрать',
      profile,
      mode
    );
  }
}

async function bitmapToJpeg(bitmap: ImageBitmap, width: number, height: number): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas недоступен');
  ctx.drawImage(bitmap, 0, 0, width, height);
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Не удалось закодировать кроп'))),
      'image/jpeg',
      0.85
    );
  });
}

/** Суммарная короткая сводка для тоста после разбора. */
export function summarizeOutcome(outcome: ScanOutcome): string {
  if (outcome.error) return outcome.error;
  if (outcome.items.length === 0) return 'Модель не вернула предметов';
  const withoutVerdict = outcome.items.filter((item) => !item.analysis?.verdict).length;
  const base = `Разобрано предметов: ${outcome.items.length}`;
  return withoutVerdict > 0 ? `${base} (без вердикта: ${withoutVerdict})` : base;
}

/** Первое предложение озвучки — пригодится в M4, но уже нужен при отладке. */
export function shortSpoken(item: Item): string {
  const spoken = item.analysis?.parsed?.spoken_summary;
  return typeof spoken === 'string' ? firstSentence(spoken) : '';
}

