import { describe, expect, it } from 'vitest';
import type { CallLog } from '../src/types';
import {
  formatNumber,
  formatRubExact,
  formatTokensShort,
  pointBars,
  remainingLabel,
  summarizeCalls
} from '../src/lib/callstats';

function call(extra: Partial<CallLog> = {}): CallLog {
  return {
    id: crypto.randomUUID(),
    ts: Date.now(),
    kind: 'analyze',
    profile: 'universal',
    model: 'deepseek/flash',
    promptTokens: 1000,
    completionTokens: 900,
    reasoningTokens: 0,
    latencyMs: 3000,
    ok: true,
    error: null,
    cached: false,
    ...extra
  };
}

describe('summarizeCalls', () => {
  it('складывает токены и считает задержку', () => {
    const totals = summarizeCalls([call(), call({ latencyMs: 5000 })]);
    expect(totals.calls).toBe(2);
    expect(totals.promptTokens).toBe(2000);
    expect(totals.completionTokens).toBe(1800);
    expect(totals.avgLatencyMs).toBe(4000);
    expect(totals.failed).toBe(0);
  });

  it('кэш-попадания считаются отдельно и не портят задержку', () => {
    const totals = summarizeCalls([
      call({ cached: true, latencyMs: 0, promptTokens: 0, completionTokens: 0 }),
      call()
    ]);
    expect(totals.cached).toBe(1);
    expect(totals.savedCalls).toBe(1);
    expect(totals.avgLatencyMs).toBe(3000);
  });

  it('ошибки видны отдельно, токенов не добавляют', () => {
    const totals = summarizeCalls([
      call({ ok: false, error: 'Неверный ключ API', promptTokens: null, completionTokens: null })
    ]);
    expect(totals.failed).toBe(1);
    expect(totals.promptTokens).toBe(0);
    expect(totals.avgLatencyMs).toBe(0);
  });

  it('вчерашние вызовы в сегодняшнюю сумму не попадают', () => {
    const yesterday = Date.now() - 30 * 3600 * 1000;
    const totals = summarizeCalls([call({ ts: yesterday }), call()]);
    expect(totals.calls).toBe(1);
  });
});

describe('форматирование чисел и рублей', () => {
  it('токены сокращаются', () => {
    expect(formatTokensShort(0)).toBe('0');
    expect(formatTokensShort(950)).toBe('950');
    expect(formatTokensShort(12_300)).toBe('12,3 тыс.');
    expect(formatTokensShort(2_500_000)).toBe('2,50 млн');
  });

  it('расход в рублях читается на телефоне', () => {
    expect(formatRubExact('0.038476')).toBe('0,038 ₽');
    expect(formatRubExact('2.44')).toBe('2,44 ₽');
    expect(formatRubExact(0)).toBe('0 ₽');
    expect(formatRubExact(null)).toBe('—');
    expect(formatRubExact('мусор')).toBe('—');
  });

  it('тысячи разделяются пробелами', () => {
    expect(formatNumber(1234).replace(/\u00a0/g, ' ')).toBe('1 234');
  });

  it('подпись остатка квоты', () => {
    expect(remainingLabel(3, 20)).toBe('осталось 17');
    expect(remainingLabel(20, 20)).toBe('лимит исчерпан');
    expect(remainingLabel(25, 20)).toBe('лимит исчерпан');
  });
});

describe('pointBars', () => {
  it('высота столбика — доля от максимума', () => {
    const bars = pointBars([
      { date: '2026-12-20', requests: 1, tokens_in: 0, tokens_out: 0, cost_rub_exact: '1' },
      { date: '2026-12-21', requests: 2, tokens_in: 0, tokens_out: 0, cost_rub_exact: '2' },
      { date: '2026-12-22', requests: 1, tokens_in: 0, tokens_out: 0, cost_rub_exact: '0.5' }
    ]);
    expect(bars.map((b) => b.ratio)).toEqual([0.5, 1, 0.25]);
  });

  it('нулевые расходы не делят на ноль', () => {
    const bars = pointBars([
      { date: '2026-12-22', requests: 0, tokens_in: 0, tokens_out: 0, cost_rub_exact: '0' }
    ]);
    expect(bars[0]?.ratio).toBe(0);
  });
});
