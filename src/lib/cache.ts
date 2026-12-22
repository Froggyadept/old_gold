import type { CacheEntry, ProfileId } from '../types';
import { db } from './db';
import { cacheKey, sha256Hex } from './hash';

/**
 * Кэш ответов шлюза и дедупликация (M6, ТЗ §10).
 *
 * Ключ считается по изображению, профилю, модели и нормализованному вопросу.
 * Попадание в кэш: сети не нужно, квота не растёт, карточки открываются сразу,
 * в `calls` пишется запись с `cached = true`.
 */
export const CACHE_TTL_MS = 14 * 86_400_000;
export const CACHE_MAX_TTL_MS = CACHE_TTL_MS;

export interface CachedAnswer {
  content: string;
  model: string;
  finishReason: string | null;
  createdAt: number;
}

/** Ключ кэша для разбора картинки. Байты читаются один раз из блоба. */
export async function analyzeCacheKey(
  image: Blob | ArrayBuffer,
  profile: ProfileId,
  model: string,
  question?: string
): Promise<string> {
  const buffer = image instanceof Blob ? await image.arrayBuffer() : image;
  const imageHash = await sha256Hex(buffer);
  return cacheKey({ imageHash, profile, model, question: question ?? '' });
}

export async function readCache(key: string, now = Date.now()): Promise<CachedAnswer | null> {
  try {
    const row = await db.cache.get(key);
    if (!row) return null;
    if (now - row.createdAt > CACHE_TTL_MS) {
      await db.cache.delete(key);
      return null;
    }
    return {
      content: row.value,
      model: row.model ?? '',
      finishReason: row.finishReason ?? 'stop',
      createdAt: row.createdAt
    };
  } catch {
    return null;
  }
}

export async function writeCache(
  key: string,
  answer: { content: string; model: string; finishReason: string | null }
): Promise<void> {
  try {
    const row: CacheEntry = {
      key,
      value: answer.content,
      createdAt: Date.now(),
      model: answer.model,
      finishReason: answer.finishReason
    };
    await db.cache.put(row);
  } catch {
    // Кэш не должен ломать основной поток разбора.
  }
}

/** Удаляет записи старше TTL. Возвращает число удалённых. */
export async function pruneCache(now = Date.now()): Promise<number> {
  try {
    const stale = await db.cache.filter((row) => now - row.createdAt > CACHE_TTL_MS).toArray();
    if (stale.length === 0) return 0;
    await db.cache.bulkDelete(stale.map((row) => row.key));
    return stale.length;
  } catch {
    return 0;
  }
}

export async function clearCache(): Promise<number> {
  try {
    const total = await db.cache.count();
    await db.cache.clear();
    return total;
  } catch {
    return 0;
  }
}

export interface CacheStats {
  total: number;
  fresh: number;
  bytes: number;
  oldestAt: number | null;
}

export async function cacheStats(now = Date.now()): Promise<CacheStats> {
  try {
    const rows = await db.cache.toArray();
    let bytes = 0;
    let fresh = 0;
    let oldestAt: number | null = null;
    for (const row of rows) {
      bytes += row.value.length;
      if (now - row.createdAt <= CACHE_TTL_MS) fresh += 1;
      if (oldestAt === null || row.createdAt < oldestAt) oldestAt = row.createdAt;
    }
    return { total: rows.length, fresh, bytes, oldestAt };
  } catch {
    return { total: 0, fresh: 0, bytes: 0, oldestAt: null };
  }
}
