import type { ProfileId } from '../types';

/**
 * Хэши и ключи кэша (M6, ТЗ §10).
 *
 * Ключ дедупликации = SHA-256(байты изображения + профиль + модель +
 * нормализованный текст вопроса). Всё это — чистые функции, кроме самого
 * `sha256Hex`, который опирается на `crypto.subtle`.
 */

const encoder = new TextEncoder();

function toHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export async function sha256Hex(data: ArrayBuffer | Uint8Array | string): Promise<string> {
  const payload = typeof data === 'string' ? encoder.encode(data) : data;
  const view = payload instanceof Uint8Array
    ? payload
    : new Uint8Array(payload as ArrayBuffer);
  // Копия нужна: BufferSource с offset браузеры принимают по-разному.
  const digest = await crypto.subtle.digest('SHA-256', view.slice().buffer);
  return toHex(digest);
}

/**
 * Нормализация вопроса: регистр, «ё», пунктуация и лишние пробелы не должны
 * плодить разные ключи кэша для одного и того же вопроса.
 */
export function normalizeQuestion(text: string | undefined | null): string {
  if (!text) return '';
  return text
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export interface CacheKeyParts {
  imageHash: string;
  profile: ProfileId;
  model: string;
  question: string;
}

/**
 * Строка, из которой считается итоговый ключ. Вынесена отдельно, чтобы
 * покрыть тестами без обращения к WebCrypto.
 */
export function cacheKeySource(parts: CacheKeyParts): string {
  return [
    `v1`,
    parts.imageHash,
    parts.profile,
    parts.model.trim().toLowerCase(),
    normalizeQuestion(parts.question)
  ].join('|');
}

export async function cacheKey(parts: CacheKeyParts): Promise<string> {
  return sha256Hex(cacheKeySource(parts));
}

/** Быстрый и стабильный хэш для неточностей: используется только в тестах. */
export function weakHash(text: string): number {
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) {
    hash = (hash * 31 + text.charCodeAt(i)) | 0;
  }
  return hash;
}
