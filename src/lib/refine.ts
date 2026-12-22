import type { AppSettings, Item, ItemAnalysis, ProfileId } from '../types';
import { parseAnalysisResponse } from './analysis';
import { buildCollage } from './collage';
import { analyzeImage, blobToDataUrl } from './gateway';
import { analyzeCacheKey, readCache, writeCache } from './cache';
import { enqueueScanJob, isNetworkError, isOffline } from './outbox';
import { quotaBlockedMessage, quotaNow } from './quota';
import { db } from './db';

export interface AnalyzeOutcome {
  ok: boolean;
  error: string | null;
  partial: boolean;
  issues: string[];
  raw: string;
  items: number;
  model: string;
  latencyMs: number;
}

async function photoToBitmap(photoId: string): Promise<ImageBitmap | null> {
  const photo = await db.photos.get(photoId);
  if (!photo?.blob) return null;
  try {
    return await createImageBitmap(photo.blob);
  } catch {
    return null;
  }
}

/** Битмап → JPEG-блоб: нужен и для data URL, и как ключ кэша. */
async function encodeJpeg(bitmap: ImageBitmap): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas недоступен');
  ctx.drawImage(bitmap, 0, 0);
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => (result ? resolve(result) : reject(new Error('Не удалось закодировать кроп'))),
      'image/jpeg',
      0.85
    );
  });
}

function buildAnalysis(params: {
  profile: ProfileId;
  model: string;
  raw: string;
  parsed: ReturnType<typeof parseAnalysisResponse>;
  createdAt: number;
}): ItemAnalysis {
  const first = params.parsed.items[0] ?? null;
  return {
    profile: params.profile,
    model: params.model,
    parsed: first,
    raw: params.raw,
    confidence: typeof first?.confidence === 'number' ? first.confidence : null,
    verdict: first?.verdict ?? null,
    createdAt: params.createdAt,
    partial: params.parsed.partial,
    issues: params.parsed.issues
  };
}

/**
 * Разбор одного изображения с учётом кэша и квоты (M6): «Переспросить» и
 * «Уточнить по одному» с теми же входными данными не тратят ни токенов,
 * ни дневной лимит.
 */
async function analyzeCached(
  settings: AppSettings,
  profile: ProfileId,
  blob: Blob,
  count: number
): Promise<{ content: string; rawModel: string; latencyMs: number; cached: boolean }> {
  const model = settings.models[profile] || settings.models.universal;
  if (!settings.mockMode) {
    const key = await analyzeCacheKey(blob, profile, model);
    const hit = await readCache(key);
    if (hit?.content.trim()) {
      return { content: hit.content, rawModel: hit.model || model, latencyMs: 0, cached: true };
    }
    const quota = await quotaNow(settings);
    if (quota.blocked) throw new Error(quotaBlockedMessage(quota));
  }
  const dataUrl = await blobToDataUrl(blob);
  const result = await analyzeImage(settings, {
    profile,
    image: { dataUrl, mimeType: 'image/jpeg' },
    count,
    model
  });
  if (!settings.mockMode && result.content?.trim()) {
    const key = await analyzeCacheKey(blob, profile, model);
    await writeCache(key, {
      content: result.content,
      model: result.model,
      finishReason: result.finishReason
    });
  }
  return {
    content: result.content ?? '',
    rawModel: result.model,
    latencyMs: result.latencyMs,
    cached: false
  };
}

/**
 * «Уточнить по одному» (ТЗ §7.2): повторный разбор только этого предмета
 * по исходному кропу в разрешении до 1280. Отдельный вызов, идёт в квоту.
 */
export async function refineItem(settings: AppSettings, item: Item): Promise<AnalyzeOutcome> {
  const photoId = item.photoIds[0];
  if (!photoId) {
    return { ok: false, error: 'У предмета нет фото для уточнения', partial: true, issues: [], raw: '', items: 0, model: '', latencyMs: 0 };
  }
  const bitmap = await photoToBitmap(photoId);
  if (!bitmap) {
    return { ok: false, error: 'Не удалось открыть фото предмета', partial: true, issues: [], raw: '', items: 0, model: '', latencyMs: 0 };
  }
  const profile = item.analysis?.profile ?? 'universal';
  try {
    const encoded = await encodeJpeg(bitmap);
    // Нет сети — задача встаёт в очередь, карточка не меняется (M6).
    if (isOffline()) {
      await enqueueScanJob({
        photoIds: [photoId],
        profile,
        mode: 'single',
        count: 1,
        batchId: item.batchId ?? crypto.randomUUID(),
        origin: 'refine',
        itemId: item.id
      }, 'Нет сети');
      return { ok: false, error: 'Ушло в очередь — уточню, когда появится сеть', partial: true, issues: [], raw: '', items: 0, model: '', latencyMs: 0 };
    }
    const answer = await analyzeCached(settings, profile, encoded, 1);
    const parsed = parseAnalysisResponse(answer.content, 1);
    const now = Date.now();
    const updated: Item = {
      ...item,
      updatedAt: now,
      title: parsed.items[0]?.name || item.title,
      analysis: buildAnalysis({ profile, model: answer.rawModel, raw: parsed.raw, parsed, createdAt: now })
    };
    await db.items.put(updated);
    return {
      ok: parsed.ok,
      error: null,
      partial: parsed.partial,
      issues: parsed.issues,
      raw: parsed.raw,
      items: parsed.items.length,
      model: answer.rawModel,
      latencyMs: answer.latencyMs
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Не удалось уточнить предмет',
      partial: true,
      issues: [],
      raw: '',
      items: 0,
      model: '',
      latencyMs: 0
    };
  } finally {
    bitmap.close();
  }
}

/**
 * «Переспросить»: повторный разбор всей группы тем же способом, что и в первый
 * раз (коллаж или по отдельности). Карточки группы обновляются на месте.
 */
export async function rescanBatch(
  settings: AppSettings,
  batchId: string,
  mode: 'collage' | 'single'
): Promise<AnalyzeOutcome> {
  const items = await db.items.where('batchId').equals(batchId).toArray();
  if (items.length === 0) {
    return { ok: false, error: 'Группа не найдена', partial: true, issues: [], raw: '', items: 0, model: '', latencyMs: 0 };
  }
  items.sort((a, b) => (a.batchIndex ?? 0) - (b.batchIndex ?? 0));
  const profile = items[0]?.analysis?.profile ?? 'universal';

  const bitmaps: ImageBitmap[] = [];
  for (const item of items) {
    const photoId = item.photoIds[0];
    const bitmap = photoId ? await photoToBitmap(photoId) : null;
    if (bitmap) bitmaps.push(bitmap);
  }
  if (bitmaps.length === 0) {
    return { ok: false, error: 'Не нашёл фото группы', partial: true, issues: [], raw: '', items: 0, model: '', latencyMs: 0 };
  }

  if (isOffline()) {
    const photoIds = items.map((entry) => entry.photoIds[0]).filter((id): id is string => Boolean(id));
    await enqueueScanJob({
      photoIds,
      profile,
      mode,
      count: photoIds.length,
      batchId,
      origin: 'refine'
    }, 'Нет сети');
    return {
      ok: false,
      error: 'Ушло в очередь — переспрошу, когда появится сеть',
      partial: true,
      issues: [],
      raw: '',
      items: 0,
      model: '',
      latencyMs: 0
    };
  }

  try {
    if (mode === 'single' || bitmaps.length === 1) {
      let raw = '';
      let model = '';
      let latency = 0;
      let partial = false;
      const issues: string[] = [];
      for (let i = 0; i < bitmaps.length; i += 1) {
        const bitmap = bitmaps[i];
        const item = items[i];
        if (!bitmap || !item) continue;
        const blob = await encodeJpeg(bitmap);
        const answer = await analyzeCached(settings, profile, blob, 1);
        const parsed = parseAnalysisResponse(answer.content, 1);
        raw = parsed.raw;
        model = answer.rawModel;
        latency += answer.latencyMs;
        if (!parsed.ok) {
          partial = true;
          issues.push(...parsed.issues);
        }
        const now = Date.now();
        await db.items.put({
          ...item,
          updatedAt: now,
          title: parsed.items[0]?.name || item.title,
          analysis: buildAnalysis({ profile, model: answer.rawModel, raw: parsed.raw, parsed, createdAt: now })
        });
      }
      return { ok: !partial, error: null, partial, issues, raw, items: items.length, model, latencyMs: latency };
    }

    const collage = await buildCollage(
      bitmaps.map((bitmap) => ({ bitmap, width: bitmap.width, height: bitmap.height }))
    );
    const answer = await analyzeCached(settings, profile, collage.blob, bitmaps.length);
    const parsed = parseAnalysisResponse(answer.content, bitmaps.length);
    const now = Date.now();
    for (const item of items) {
      const index = (item.batchIndex ?? 0) + 1;
      const found = parsed.items.find((entry) => entry.index === index) ?? null;
      const single = {
        ...parsed,
        items: found ? [found] : [],
        partial: !found || parsed.partial,
        issues: found ? parsed.issues : [...parsed.issues, `Предмет ${index} не найден в ответе`]
      };
      await db.items.put({
        ...item,
        updatedAt: now,
        title: found?.name || item.title,
        analysis: buildAnalysis({ profile, model: answer.rawModel, raw: parsed.raw, parsed: single, createdAt: now })
      });
    }
    return {
      ok: parsed.ok,
      error: null,
      partial: parsed.partial,
      issues: parsed.issues,
      raw: parsed.raw,
      items: parsed.items.length,
      model: answer.rawModel,
      latencyMs: answer.latencyMs
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Не удалось переспросить';
    return {
      ok: false,
      error: isNetworkError(err) ? `${message} — сеть пропала, повтори позже` : message,
      partial: true,
      issues: [],
      raw: '',
      items: 0,
      model: '',
      latencyMs: 0
    };
  } finally {
    bitmaps.forEach((bitmap) => bitmap.close());
  }
}
