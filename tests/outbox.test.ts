import { describe, expect, it } from 'vitest';
import {
  BACKOFF_MS,
  MAX_RETRIES,
  backoffLabel,
  isNetworkError,
  nextTryAt
} from '../src/lib/outbox';

describe('nextTryAt (backoff)', () => {
  const now = 1_000_000;

  it('сразу после постановки задача готова к отправке', () => {
    expect(nextTryAt(0, now)).toBe(now);
  });

  it('расписание 5 с → 30 с → 2 мин → 10 мин', () => {
    expect(nextTryAt(1, now) - now).toBe(5_000);
    expect(nextTryAt(2, now) - now).toBe(30_000);
    expect(nextTryAt(3, now) - now).toBe(120_000);
    expect(nextTryAt(4, now) - now).toBe(600_000);
  });

  it('дальше держится максимум, а не растёт бесконечно', () => {
    expect(nextTryAt(5, now) - now).toBe(600_000);
    expect(nextTryAt(99, now) - now).toBe(600_000);
  });

  it('все задержки положительные и возрастают', () => {
    for (let i = 1; i < BACKOFF_MS.length; i += 1) {
      expect(BACKOFF_MS[i]).toBeGreaterThan(BACKOFF_MS[i - 1] as number);
    }
    expect(MAX_RETRIES).toBe(5);
  });
});

describe('backoffLabel', () => {
  it('секунды и минуты по-русски', () => {
    expect(backoffLabel(5_000)).toBe('5 с');
    expect(backoffLabel(30_000)).toBe('30 с');
    expect(backoffLabel(120_000)).toBe('2 мин');
    expect(backoffLabel(600_000)).toBe('10 мин');
  });
});

describe('isNetworkError', () => {
  it('сетевые ошибки — повторяем', () => {
    expect(isNetworkError({ isNetwork: true })).toBe(true);
    expect(isNetworkError({ status: 503 })).toBe(true);
    expect(isNetworkError({ status: 429 })).toBe(true);
    expect(isNetworkError(new TypeError('Failed to fetch'))).toBe(true);
  });

  it('ошибки ключа и формата — не повторяем', () => {
    expect(isNetworkError({ status: 401 })).toBe(false);
    expect(isNetworkError({ status: 400 })).toBe(false);
    expect(isNetworkError(new Error('Неверный ключ API'))).toBe(false);
    expect(isNetworkError(null)).toBe(false);
  });
});
