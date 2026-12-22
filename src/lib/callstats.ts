import type { CallLog, KodikUsagePoint } from '../types';
import { startOfLocalDay } from './quota';

/**
 * Агрегаты для экрана «Шлюз» (M6, ТЗ §7.6). Чистые функции — их удобно
 * покрывать тестами и нельзя случайно «сломать» обращением к базе.
 */

export interface DayTotals {
  calls: number;
  promptTokens: number;
  completionTokens: number;
  reasoningTokens: number;
  /** Сколько ответов пришло из кэша (квота за них не растёт). */
  cached: number;
  /** Неудачные вызовы. */
  failed: number;
  /** Средняя задержка успешных вызовов, мс. */
  avgLatencyMs: number;
  /** Оценка экономии: сколько вызовов не ушло в шлюз благодаря кэшу. */
  savedCalls: number;
}

export function summarizeCalls(calls: CallLog[], now = Date.now()): DayTotals {
  const from = startOfLocalDay(now);
  const today = calls.filter((call) => call.ts >= from);
  let promptTokens = 0;
  let completionTokens = 0;
  let reasoningTokens = 0;
  let cached = 0;
  let failed = 0;
  let latencySum = 0;
  let latencyCount = 0;

  for (const call of today) {
    promptTokens += call.promptTokens ?? 0;
    completionTokens += call.completionTokens ?? 0;
    reasoningTokens += call.reasoningTokens ?? 0;
    if (call.cached) cached += 1;
    if (!call.ok) failed += 1;
    if (call.ok && !call.cached && call.latencyMs > 0) {
      latencySum += call.latencyMs;
      latencyCount += 1;
    }
  }

  return {
    calls: today.length,
    promptTokens,
    completionTokens,
    reasoningTokens,
    cached,
    failed,
    avgLatencyMs: latencyCount > 0 ? Math.round(latencySum / latencyCount) : 0,
    savedCalls: cached
  };
}

/** «1 234» с неразрывными пробелами — так число читается на телефоне. */
export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return Math.round(value).toLocaleString('ru-RU');
}

/** «12,3 тыс.» для токенов в тесных плитках. */
export function formatTokensShort(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0';
  if (value < 1000) return formatNumber(value);
  if (value < 100_000) return `${(value / 1000).toFixed(1).replace('.', ',')} тыс.`;
  return `${(value / 1_000_000).toFixed(2).replace('.', ',')} млн`;
}

/** Строка `cost_rub_exact` от шлюза → «0,038 ₽». */
export function formatRubExact(raw: string | number | null | undefined): string {
  if (raw === null || raw === undefined) return '—';
  const value = typeof raw === 'number' ? raw : Number.parseFloat(String(raw).replace(',', '.'));
  if (!Number.isFinite(value)) return '—';
  if (value === 0) return '0 ₽';
  if (value < 0.01) return `${value.toFixed(4).replace('.', ',')} ₽`;
  if (value < 1) return `${value.toFixed(3).replace('.', ',')} ₽`;
  if (value < 100) return `${value.toFixed(2).replace('.', ',')} ₽`;
  return `${formatNumber(value)} ₽`;
}

export function formatClock(ts: number): string {
  const date = new Date(ts);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function formatDateTime(ts: number): string {
  const date = new Date(ts);
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  return `${day}.${month} ${formatClock(ts)}`;
}

/** Высота столбика в мини-графике расходов: 0..1 от максимума выборки. */
export function pointBars(points: KodikUsagePoint[]): { date: string; ratio: number; requests: number; cost: number }[] {
  const costs = points.map((point) => {
    const value = Number.parseFloat(String(point.cost_rub_exact ?? '0').replace(',', '.'));
    return Number.isFinite(value) ? value : 0;
  });
  const max = Math.max(...costs, 0.000001);
  return points.map((point, index) => ({
    date: point.date,
    ratio: Math.max(0, Math.min(1, (costs[index] ?? 0) / max)),
    requests: point.requests ?? 0,
    cost: costs[index] ?? 0
  }));
}

/** Сколько ещё можно разбирать сегодня: подпись для бейджа на экране «Шлюз». */
export function remainingLabel(used: number, limit: number): string {
  const left = Math.max(0, Math.round(limit) - Math.round(used));
  return left > 0 ? `осталось ${left}` : 'лимит исчерпан';
}
