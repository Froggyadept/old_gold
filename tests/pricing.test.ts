import { describe, expect, it } from 'vitest';
import {
  estimateScanCost,
  formatPricePer1m,
  formatScanCost,
  isExpensive
} from '../src/lib/pricing';
import type { GatewayModelInfo } from '../src/types';

function model(overrides: Partial<GatewayModelInfo> = {}): GatewayModelInfo {
  return {
    id: '~deepseek/deepseek-flash-latest:tee',
    maxCompletionTokens: 393216,
    supportsVision: true,
    supportsTemperature: true,
    supportsJsonMode: true,
    supportsReasoning: true,
    reasoningMandatory: false,
    inputPricePer1m: 0.55,
    outputPricePer1m: 1.4,
    priceCurrency: 'USD',
    ...overrides
  };
}

describe('estimateScanCost', () => {
  it('считает цену разбора одного предмета по замеренному расходу', () => {
    const cost = estimateScanCost(model(), 1);
    // 1000 токенов входа × 0.55$/1M + 900 выхода × 1.4$/1M ≈ 0.00181 $
    expect(cost?.usd).toBeCloseTo(0.00181, 5);
    expect(cost?.currency).toBe('USD');
  });

  it('растёт с числом предметов', () => {
    const one = estimateScanCost(model(), 1)?.usd ?? 0;
    const three = estimateScanCost(model(), 3)?.usd ?? 0;
    expect(three).toBeGreaterThan(one);
  });

  it('без цен или модели оценки нет', () => {
    expect(estimateScanCost(null)).toBeNull();
    expect(estimateScanCost(model({ inputPricePer1m: null }))).toBeNull();
  });
});

describe('formatPricePer1m', () => {
  it('показывает вход и выход за 1M токенов', () => {
    expect(formatPricePer1m(model())).toBe('0.55 / 1.4 $ за 1M');
  });

  it('не выдумывает цену, если её нет', () => {
    expect(formatPricePer1m(model({ outputPricePer1m: null }))).toBe('');
  });
});

describe('formatScanCost', () => {
  it('пересчитывает в рубли по курсу из настроек', () => {
    const cost = estimateScanCost(model(), 1);
    const text = formatScanCost(cost, 95);
    expect(text).toContain('₽');
    expect(text).toContain('0.17');
  });

  it('для дешёвой модели оставляет две цифры после запятой', () => {
    const cheap = estimateScanCost(model({ inputPricePer1m: 0.01, outputPricePer1m: 0.02 }), 1);
    expect(formatScanCost(cheap, 95)).toMatch(/≈0\.0\d ₽/);
  });
});

describe('isExpensive', () => {
  it('помечает модели дороже порога', () => {
    expect(isExpensive(12, 5)).toBe(true);
    expect(isExpensive(1, 5)).toBe(false);
    expect(isExpensive(1, 0)).toBe(false);
  });
});
