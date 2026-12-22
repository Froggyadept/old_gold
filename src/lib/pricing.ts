import type { GatewayModelInfo } from '../types';

/**
 * Грубая оценка стоимости ОДНОГО разбора фото, чтобы в каталоге моделей было
 * видно порядок цены и нельзя было случайно взять сверхдорогую модель.
 *
 * Опирается на замеры живого шлюза (см. report.md, 2026-12-22):
 * вход ≈ 1000 токенов на один кроп (≈1500 для коллажа из 3 предметов),
 * ответ ≈ 900 токенов на предмет. Цена каталога — USD за 1M токенов.
 */
export const SCAN_INPUT_TOKENS = 1000;
export const SCAN_OUTPUT_TOKENS_PER_ITEM = 900;

export interface ScanPriceEstimate {
  /** Доля от базовой цены ($) — для сортировки «дорого/дешево». */
  usd: number;
  /** Цена в валюте каталога, как просит шлюз. */
  amount: number;
  currency: string;
}

export function estimateScanCost(
  model: GatewayModelInfo | null | undefined,
  items = 1
): ScanPriceEstimate | null {
  if (!model) return null;
  const input = model.inputPricePer1m;
  const output = model.outputPricePer1m;
  if (input === null || input === undefined || output === null || output === undefined) return null;
  const n = Math.max(1, Math.min(6, Math.round(items)));
  const tokensIn = SCAN_INPUT_TOKENS;
  const tokensOut = SCAN_OUTPUT_TOKENS_PER_ITEM * n;
  const usd = (tokensIn * input + tokensOut * output) / 1_000_000;
  if (!Number.isFinite(usd) || usd < 0) return null;
  return { usd, amount: usd, currency: model.priceCurrency || 'USD' };
}

/** Цена за 1M токенов в виде «0.55 / 1.4 $ / 1M» для списка моделей. */
export function formatPricePer1m(model: GatewayModelInfo | null | undefined): string {
  if (!model) return '';
  const input = model.inputPricePer1m;
  const output = model.outputPricePer1m;
  if (input === null || input === undefined || output === null || output === undefined) return '';
  const code = (model.priceCurrency || 'USD').toUpperCase();
  const currency = code === 'USD' ? '$' : code;
  return `${trimNum(input)} / ${trimNum(output)} ${currency} за 1M`;
}

function trimNum(value: number): string {
  if (value === 0) return '0';
  if (value >= 100) return value.toFixed(0);
  if (value >= 1) return value.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
  return value.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
}

/** Оценка в виде «≈2.2 ₽ за разбор» — курс берём из настроек (к RUB). */
export function formatScanCost(estimate: ScanPriceEstimate | null, usdToRub: number): string {
  if (!estimate) return '';
  const rate = usdToRub > 0 ? usdToRub : 100;
  const rub = estimate.amount * rate;
  if (rub < 1) return `≈${rub.toFixed(2)} ₽ за разбор`;
  if (rub < 10) return `≈${rub.toFixed(1)} ₽ за разбор`;
  return `≈${Math.round(rub)} ₽ за разбор`;
}

/**
 * Порог «дорого»: если разбор дороже этого числа рублей, при назначении
 * модели показываем предупреждение, а в списке — красную пометку.
 */
export function isExpensive(costRub: number, limitRub: number): boolean {
  return limitRub > 0 && costRub > limitRub;
}
