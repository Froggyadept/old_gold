import { describe, expect, it } from 'vitest';
import {
  analyzeMaxTokens,
  describeEmptyResult,
  extractServerErrorDetail,
  hintForBadRequest,
  isReasoningModel,
  loadedReasoningJson,
  mapHttpError
} from '../src/lib/gateway';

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

describe('analyzeMaxTokens', () => {
  it('без reasoning — лимиты по ТЗ §9.3', () => {
    expect(analyzeMaxTokens('universal', 1)).toBe(1200);
    expect(analyzeMaxTokens('universal', 6)).toBe(3000);
    expect(analyzeMaxTokens('radio', 3)).toBe(2700);
  });

  it('думающей модели даёт запас токенов', () => {
    expect(analyzeMaxTokens('universal', 1, { reasoning: true })).toBe(4000);
    expect(analyzeMaxTokens('radio', 1, { reasoning: true })).toBe(3800);
    expect(analyzeMaxTokens('universal', 2, { reasoning: true })).toBe(8000);
  });

  it('не превышает потолок каталога и свой максимум', () => {
    expect(analyzeMaxTokens('universal', 1, { reasoning: true, ceiling: 4096 })).toBe(4000);
    expect(analyzeMaxTokens('universal', 1, { reasoning: true, ceiling: 3000 })).toBe(3000);
    expect(analyzeMaxTokens('universal', 6, { reasoning: true })).toBe(12000);
  });
});

describe('isReasoningModel', () => {
  const info = (reasoning: boolean) => ({
    id: 'x',
    maxCompletionTokens: null,
    supportsVision: true,
    supportsTemperature: true,
    supportsJsonMode: true,
    supportsReasoning: reasoning,
    reasoningMandatory: false
  });

  it('доверяет каталогу, если модель в нём есть', () => {
    const catalog = { 'provider/model': info(false) };
    expect(isReasoningModel('provider/model', catalog)).toBe(false);
    expect(isReasoningModel('provider/other', { 'provider/other': info(true) })).toBe(true);
  });

  it('без каталога узнаёт думающие семейства', () => {
    expect(isReasoningModel('~deepseek/deepseek-flash-latest:tee')).toBe(true);
    expect(isReasoningModel('google/gemini-3.5-flash')).toBe(true);
    expect(isReasoningModel('deepseek/r1')).toBe(true);
    expect(isReasoningModel('openai/gpt-4o-mini')).toBe(false);
  });
});

describe('разбор ответа думающей модели', () => {
  it('вытаскивает JSON, если модель сложила его в reasoning', () => {
    const reasoning = 'Думаю... черновик {"items":[{"index":1,"name":"Мышь"}]} всё';
    expect(loadedReasoningJson(reasoning)).toBe('{"items":[{"index":1,"name":"Мышь"}]}');
    expect(loadedReasoningJson('просто текст')).toBeNull();
    expect(loadedReasoningJson('')).toBeNull();
  });

  it('пустой ответ с finish_reason=length объясняет про рассуждения', () => {
    const base = {
      content: null,
      usage: null,
      latencyMs: 1,
      model: 'm',
      finishReason: 'length',
      reasoningExhausted: true
    };
    expect(describeEmptyResult(base)).toContain('рассуждения');
    expect(describeEmptyResult({ ...base, reasoningExhausted: false })).toContain('лимит');
    expect(describeEmptyResult({ ...base, reasoningExhausted: false, finishReason: 'stop' })).toContain(
      'пустой ответ'
    );
    expect(
      describeEmptyResult({
        ...base,
        reasoningExhausted: false,
        finishReason: 'stop',
        content: 'Не могу определить предмет'
      })
    ).toContain('без JSON');
  });
});
