import type { AppSettings } from '../types';
import { db } from './db';

/**
 * Дневная квота разборов (M6, ТЗ §10).
 *
 * Считаются вызовы `analyze`, дошедшие до шлюза и получившие ответ 2xx (токены
 * потрачены) — даже если ответ не по схеме. Попадания в кэш не считаются.
 * Счётчик — за календарный день по локальной дате.
 */
export const DAY_MS = 86_400_000;
export const QUOTA_DEFAULT = 20;

export function startOfLocalDay(ts: number): number {
  const date = new Date(ts);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

export function dayKey(ts: number): string {
  const date = new Date(ts);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

export interface QuotaState {
  used: number;
  limit: number;
  remaining: number;
  /** Доля использования 0..1. */
  ratio: number;
  /** Порог предупреждения пройден (по умолчанию 80%). */
  warn: boolean;
  /** Лимит исчерпан — кнопки разбора блокируются. */
  blocked: boolean;
  /** «12 / 20» для бейджа на камере. */
  label: string;
}

export function quotaState(used: number, limit: number, warnPct = 80): QuotaState {
  const safeLimit = Math.max(1, Math.round(limit || QUOTA_DEFAULT));
  const safeUsed = Math.max(0, Math.round(used || 0));
  const ratio = Math.min(1, safeUsed / safeLimit);
  const threshold = Math.max(1, Math.min(100, warnPct || 80)) / 100;
  return {
    used: safeUsed,
    limit: safeLimit,
    remaining: Math.max(0, safeLimit - safeUsed),
    ratio,
    warn: ratio >= threshold && safeUsed < safeLimit,
    blocked: safeUsed >= safeLimit,
    label: `${safeUsed} / ${safeLimit}`
  };
}

/** Сколько разборов уже потрачено сегодня по локальной дате. */
export async function usedToday(now = Date.now()): Promise<number> {
  const from = startOfLocalDay(now);
  try {
    const rows = await db.calls.where('ts').aboveOrEqual(from).toArray();
    return rows.filter((row) => row.kind === 'analyze' && row.ok && !row.cached).length;
  } catch {
    return 0;
  }
}

export async function quotaNow(settings: AppSettings, now = Date.now()): Promise<QuotaState> {
  const used = await usedToday(now);
  return quotaState(used, settings.dailyQuota, settings.quotaWarnPct);
}

/** Текст-объяснение для блокировки кнопок разбора. */
export function quotaBlockedMessage(state: QuotaState): string {
  return `Квота на сегодня исчерпана: ${state.used} из ${state.limit}. Подними лимит в Настройках → Анализ или подожди до завтра.`;
}

export function quotaWarnMessage(state: QuotaState): string {
  return `Израсходовано ${state.used} из ${state.limit} разборов на сегодня`;
}
