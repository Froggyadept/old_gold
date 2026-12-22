import { describe, expect, it } from 'vitest';
import { extractServerErrorDetail, hintForBadRequest, mapHttpError } from '../src/lib/gateway';

describe('extractServerErrorDetail', () => {
  it('достаёт message из error-объекта', () => {
    const raw = JSON.stringify({
      error: { message: 'Model does not support image input', type: 'invalid_request_error' }
    });
    expect(extractServerErrorDetail(raw)).toBe('Model does not support image input');
  });

  it('понимает error строкой и поле message', () => {
    expect(extractServerErrorDetail('{"error":"bad request"}')).toBe('bad request');
    expect(extractServerErrorDetail('{"message":"limit"}')).toBe('limit');
  });

  it('возвращает пустую строку для HTML и пустого тела', () => {
    expect(extractServerErrorDetail('<html>400</html>')).toBe('');
    expect(extractServerErrorDetail('')).toBe('');
  });

  it('скрывает секрет и обрезает длинный текст', () => {
    const raw = JSON.stringify({ error: { message: `key sk-secret-123 ${'x'.repeat(400)}` } });
    const detail = extractServerErrorDetail(raw, 'sk-secret-123');
    expect(detail).not.toContain('sk-secret-123');
    expect(detail).toContain('[СКРЫТО]');
    expect(detail.length).toBeLessThanOrEqual(240);
  });
});

describe('hintForBadRequest', () => {
  it('узнаёт отказ по изображению', () => {
    expect(hintForBadRequest('model does not support image_url')).toContain('vision');
  });

  it('узнаёт лимит токенов', () => {
    expect(hintForBadRequest('max_tokens is too large')).toContain('токенов');
  });

  it('молчит на непонятную причину', () => {
    expect(hintForBadRequest('something odd')).toBe('');
  });
});

describe('mapHttpError', () => {
  it('даёт понятные тексты для частых кодов', () => {
    expect(mapHttpError(401, false)).toBe('Неверный ключ API');
    expect(mapHttpError(429, false)).toContain('Лимит');
    expect(mapHttpError(400, false)).toBe('Ошибка шлюза (HTTP 400)');
    expect(mapHttpError(0, true)).toContain('Нет сети');
  });
});
