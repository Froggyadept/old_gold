import { describe, expect, it } from 'vitest';
import type { GatewayModelInfo } from '../src/types';
import { filterModels, isFree, isOffTopic, isScanReady, modelScore } from '../src/lib/models';

function model(id: string, extra: Partial<GatewayModelInfo> = {}): GatewayModelInfo {
  return {
    id,
    maxCompletionTokens: 4096,
    supportsVision: true,
    supportsTemperature: true,
    supportsJsonMode: true,
    supportsReasoning: false,
    reasoningMandatory: false,
    inputPricePer1m: 0.5,
    outputPricePer1m: 1.5,
    priceCurrency: 'USD',
    ...extra
  };
}

const catalog: GatewayModelInfo[] = [
  model('deepseek/deepseek-v4.1-flash', { inputPricePer1m: 0.14, outputPricePer1m: 0.28 }),
  model('openai/gpt-5-vision', { inputPricePer1m: 5, outputPricePer1m: 20, supportsReasoning: true }),
  model('anthropic/claude-haiku', { inputPricePer1m: 0.8, outputPricePer1m: 4 }),
  model('vendor/text-only', { supportsVision: false }),
  model('vendor/dall-e-4', { supportsVision: false }),
  model('vendor/text-embedding-3', { supportsVision: false }),
  model('vendor/whisper-large', { supportsVision: false }),
  model('vendor/model:free', { inputPricePer1m: 0, outputPricePer1m: 0 })
];

const options = { query: '', favorites: [], usdToRub: 95 };

describe('отбор моделей под задачу «разбор фото»', () => {
  it('служебные семейства отсеиваются', () => {
    expect(isOffTopic(model('vendor/dall-e-4'))).toBe(true);
    expect(isOffTopic(model('vendor/text-embedding-3'))).toBe(true);
    expect(isOffTopic(model('vendor/whisper-large'))).toBe(true);
    expect(isOffTopic(model('deepseek/deepseek-v4.1-flash'))).toBe(false);
  });

  it('годится только то, что принимает фото и не служебное', () => {
    expect(isScanReady(model('openai/gpt-5-vision'))).toBe(true);
    expect(isScanReady(model('vendor/text-only', { supportsVision: false }))).toBe(false);
    expect(isScanReady(model('vendor/dall-e-4', { supportsVision: false }))).toBe(false);
  });

  it('в «рекомендованных» нет моделей без фото и генераторов картинок', () => {
    const result = filterModels(catalog, { ...options, view: 'recommended' });
    const ids = result.visible.map((m) => m.id);
    expect(ids).toContain('deepseek/deepseek-v4.1-flash');
    expect(ids).not.toContain('vendor/text-only');
    expect(ids).not.toContain('vendor/dall-e-4');
    expect(ids).not.toContain('vendor/whisper-large');
  });

  it('дешёвые идут раньше дорогих, флагманские раньше preview-редакций', () => {
    const result = filterModels(catalog, { ...options, view: 'recommended' });
    const ids = result.visible.map((m) => m.id);
    expect(ids.indexOf('deepseek/deepseek-v4.1-flash')).toBeLessThan(ids.indexOf('openai/gpt-5-vision'));
  });

  it('preview-редакция уступает стабильной с той же ценой', () => {
    const stable = model('vendor/thing-4');
    const preview = model('vendor/thing-4-preview');
    expect(modelScore(stable, 95)).toBeLessThan(modelScore(preview, 95));
  });

  it('«Весь каталог» показывает всё', () => {
    const result = filterModels(catalog, { ...options, view: 'all' });
    expect(result.visible).toHaveLength(catalog.length);
    expect(result.hidden).toBe(0);
  });

  it('«До 1 ₽» отсекает дорогие, но оставляет бесплатные', () => {
    const result = filterModels(catalog, { ...options, view: 'cheap' });
    const ids = result.visible.map((m) => m.id);
    expect(ids).toContain('deepseek/deepseek-v4.1-flash');
    expect(ids).toContain('vendor/model:free');
    expect(ids).not.toContain('openai/gpt-5-vision');
  });

  it('поиск работает вместе с видом', () => {
    const result = filterModels(catalog, { ...options, view: 'recommended', query: 'claude' });
    expect(result.visible.map((m) => m.id)).toEqual(['anthropic/claude-haiku']);
    expect(result.matched).toBe(1);
  });

  it('любимые модели поднимаются наверх', () => {
    const result = filterModels(catalog, {
      ...options,
      view: 'recommended',
      favorites: ['anthropic/claude-haiku']
    });
    expect(result.visible[0]?.id).toBe('anthropic/claude-haiku');
  });

  it('назначенная модель видна даже в чужом виде', () => {
    const result = filterModels(catalog, {
      ...options,
      view: 'recommended',
      assigned: { universal: 'vendor/text-only' }
    });
    expect(result.visible[0]?.id).toBe('vendor/text-only');
  });

  it('limit обрезает выдачу, matched показывает полное число', () => {
    const result = filterModels(catalog, { ...options, view: 'all', limit: 2 });
    expect(result.visible).toHaveLength(2);
    expect(result.matched).toBe(catalog.length);
    expect(result.hidden).toBe(0);
  });

  it('бесплатные определяются по нулевой цене', () => {
    expect(isFree(model('vendor/model:free', { inputPricePer1m: 0, outputPricePer1m: 0 }))).toBe(true);
    expect(isFree(model('vendor/paid'))).toBe(false);
  });

  it('считает модели с фото в каталоге', () => {
    const result = filterModels(catalog, { ...options, view: 'vision' });
    expect(result.visionCount).toBe(4);
    expect(result.visible.every((m) => m.supportsVision)).toBe(true);
  });
});
