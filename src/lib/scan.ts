import type {
  AppSettings,
  GatewayChatResult,
  Item,
  OutboxEntry,
  ParsedAnalysis,
  ProfileId,
  ScanJobPayload,
  ScanOutcome
} from '../types';
import { parseAnalysisResponse } from './analysis';
import { buildCollage } from './collage';
import { analyzeImage, blobToDataUrl, describeEmptyResult, logCall } from './gateway';
import { analyzeCacheKey, readCache, writeCache } from './cache';
import { enqueueScanJob, isNetworkError, isOffline, type JobSendResult } from './outbox';
import { quotaBlockedMessage, quotaNow } from './quota';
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

/** Квота исчерпана: это не сетевая ошибка, повторять бессмысленно (M6). */
export class QuotaBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'QuotaBlockedError';
  }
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
  /** Готовый идентификатор группы: нужен, чтобы повтор из очереди лёг в ту же группу. */
  batchId?: string;
  /** false — при пропаже сети не вставать в очередь (повтор из очереди). */
  allowQueue?: boolean;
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

function emptyOutcome(
  error: string,
  profile: ProfileId,
  mode: 'collage' | 'single',
  extra: Partial<ScanOutcome> = {}
): ScanOutcome {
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
    overall: null,
    ...extra
  };
}

interface AnalyzeOnceResult {
  result: GatewayChatResult;
  cached: boolean;
}

/**
 * Один разбор с учётом кэша и квоты (M6, ТЗ §10).
 * Кэш проверяется до квоты: попадание не тратит дневной лимит.
 */
async function analyzeOnce(params: {
  settings: AppSettings;
  profile: ProfileId;
  blob: Blob;
  question?: string;
  count: number;
  model: string;
}): Promise<AnalyzeOnceResult> {
  const { settings, profile, blob, question, count, model } = params;
  const useCache = !settings.mockMode;
  let key: string | null = null;

  if (useCache) {
    key = await analyzeCacheKey(blob, profile, model, question);
    const hit = await readCache(key);
    if (hit && hit.content.trim()) {
      await logCall({
        kind: 'analyze',
        profile,
        model: hit.model || model,
        usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
        latencyMs: 0,
        ok: true,
        error: null,
        cached: true
      });
      return {
        result: {
          content: hit.content,
          usage: null,
          latencyMs: 0,
          model: hit.model || model,
          finishReason: hit.finishReason,
          reasoningExhausted: false,
          cached: true
        },
        cached: true
      };
    }
  }

  // Квота считается по фактическим списаниям, поэтому перепроверяем каждый вызов.
  const state = await quotaNow(settings);
  if (state.blocked) throw new QuotaBlockedError(quotaBlockedMessage(state));

  const dataUrl = await blobToDataUrl(blob);
  const result = await analyzeWithRetry(settings, {
    profile,
    image: { dataUrl, mimeType: 'image/jpeg' },
    count,
    question,
    model
  });

  if (useCache && key && !isEmptyResult(result) && result.content) {
    await writeCache(key, {
      content: result.content,
      model: result.model,
      finishReason: result.finishReason
    });
  }
  return { result, cached: false };
}

function modelFor(settings: AppSettings, profile: ProfileId): string {
  return settings.models[profile] || settings.models.universal;
}

function jobPayload(request: ScanRequest, batchId: string): ScanJobPayload {
  return {
    photoIds: request.crops.map((crop) => crop.photoId),
    profile: request.profile,
    mode: request.mode,
    question: request.question,
    count: request.crops.length,
    batchId,
    origin: 'camera'
  };
}

/**
 * Ставит разбор в офлайн-очередь. Кропы уже лежат в `photos`, поэтому задача
 * переживает перезапуск приложения и отправляется при появлении сети.
 */
async function queueScan(
  request: ScanRequest,
  batchId: string,
  reason: string | null
): Promise<ScanOutcome> {
  const payload = jobPayload(request, batchId);
  const entry = await enqueueScanJob(payload, reason);
  return emptyOutcome('Ушло в очередь — отправится, когда появится сеть', request.profile, request.mode, {
    queued: true,
    jobId: entry.id,
    batchId,
    issues: []
  });
}

/**
 * Полный разбор: сборка коллажа (или одиночный кроп), вызов шлюза, парсинг,
 * автосохранение карточек. Возвращает итог для экрана и карточки.
 */
export async function runScan(request: ScanRequest): Promise<ScanOutcome> {
  const { settings, profile, crops, question, mode } = request;
  const batchId = request.batchId ?? crypto.randomUUID();
  const allowQueue = request.allowQueue !== false;
  if (crops.length === 0) return emptyOutcome('Нет кропов для разбора', profile, mode);

  const single = mode === 'single' || crops.length === 1;

  // Нет сети — сразу в очередь: ни токенов, ни квоты не тратим.
  if (allowQueue && isOffline()) {
    return queueScan(request, batchId, 'Нет сети');
  }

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
        const { result } = await analyzeOnce({
          settings,
          profile,
          blob,
          question,
          count: 1,
          model: modelFor(settings, profile)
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
    const { result } = await analyzeOnce({
      settings,
      profile,
      blob: collage.blob,
      question,
      count: crops.length,
      model: modelFor(settings, profile)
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
    // Квота исчерпана — повторять и класть в очередь бессмысленно.
    if (err instanceof QuotaBlockedError) {
      return emptyOutcome(err.message, profile, mode, { retryable: false });
    }
    if (allowQueue && isNetworkError(err)) {
      const reason = err instanceof Error ? err.message : 'Нет сети';
      return queueScan(request, batchId, reason);
    }
    return emptyOutcome(
      err instanceof Error ? err.message : 'Не удалось разобрать',
      profile,
      mode,
      { retryable: isNetworkError(err) }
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

/**
 * Отправка задачи из очереди: поднимает кропы из `photos`, повторяет разбор
 * и снова сохраняет карточки в ту же группу (M6, ТЗ §10).
 */
export async function replayScanJob(
  entry: OutboxEntry,
  settings: AppSettings
): Promise<JobSendResult> {
  const payload = entry.payload as ScanJobPayload;
  const photoIds = Array.isArray(payload?.photoIds) ? payload.photoIds : [];
  if (photoIds.length === 0) {
    return { ok: false, items: 0, error: 'В задаче нет фото', retryable: false };
  }

  const crops: ScanCrop[] = [];
  const bitmaps: ImageBitmap[] = [];
  try {
    for (const photoId of photoIds) {
      const photo = await db.photos.get(photoId);
      if (!photo?.blob) continue;
      try {
        const bitmap = await createImageBitmap(photo.blob);
        bitmaps.push(bitmap);
        crops.push({ bitmap, width: bitmap.width, height: bitmap.height, photoId });
      } catch {
        // Битое фото пропускаем: задача отправится с остальными.
      }
    }
    if (crops.length === 0) {
      return { ok: false, items: 0, error: 'Фото задачи не найдены', retryable: false };
    }

    const outcome = await runScan({
      settings,
      profile: payload.profile ?? 'universal',
      crops,
      question: payload.question,
      mode: payload.mode ?? 'single',
      batchId: payload.batchId,
      allowQueue: false
    });

    if (outcome.queued) {
      return { ok: false, items: 0, error: 'Сети всё ещё нет', retryable: true };
    }
    if (outcome.error) {
      return {
        ok: false,
        items: 0,
        error: outcome.error,
        retryable: outcome.retryable !== false
      };
    }
    return { ok: true, items: outcome.items.length, error: null, retryable: false };
  } finally {
    bitmaps.forEach((bitmap) => bitmap.close());
  }
}

/** Суммарная короткая сводка для тоста после разбора. */
export function summarizeOutcome(outcome: ScanOutcome): string {
  if (outcome.queued) return 'Ушло в очередь — отправится с сетью';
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
