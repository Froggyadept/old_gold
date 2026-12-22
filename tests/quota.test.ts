import { describe, expect, it } from 'vitest';
import {
  dayKey,
  quotaBlockedMessage,
  quotaState,
  startOfLocalDay
} from '../src/lib/quota';

describe('quotaState', () => {
  it('считает остаток, долю и подпись', () => {
    const state = quotaState(5, 20);
    expect(state.used).toBe(5);
    expect(state.remaining).toBe(15);
    expect(state.ratio).toBeCloseTo(0.25);
    expect(state.label).toBe('5 / 20');
    expect(state.warn).toBe(false);
    expect(state.blocked).toBe(false);
  });

  it('порог 80% включает предупреждение, но не блокирует', () => {
    const state = quotaState(16, 20, 80);
    expect(state.warn).toBe(true);
    expect(state.blocked).toBe(false);
  });

  it('достижение лимита блокирует разбор и объясняет почему', () => {
    const state = quotaState(20, 20);
    expect(state.blocked).toBe(true);
    expect(state.remaining).toBe(0);
    expect(state.warn).toBe(false);
    expect(quotaBlockedMessage(state)).toContain('20 из 20');
  });

  it('переполнение сверх лимита не ломает счётчик', () => {
    const state = quotaState(25, 20);
    expect(state.remaining).toBe(0);
    expect(state.ratio).toBe(1);
    expect(state.blocked).toBe(true);
  });

  it('некорректные значения подставляют умолчания', () => {
    const state = quotaState(-3, 0);
    expect(state.used).toBe(0);
    expect(state.limit).toBe(20);
  });

  it('свой порог: 50% — предупреждение раньше', () => {
    expect(quotaState(5, 10, 50).warn).toBe(true);
    expect(quotaState(4, 10, 50).warn).toBe(false);
  });
});

describe('счётчик по локальной дате', () => {
  it('начало дня — полночь локального времени', () => {
    const ts = new Date(2026, 11, 22, 23, 59, 30).getTime();
    const start = startOfLocalDay(ts);
    const date = new Date(start);
    expect(date.getHours()).toBe(0);
    expect(date.getMinutes()).toBe(0);
    expect(date.getSeconds()).toBe(0);
    expect(date.getDate()).toBe(22);
  });

  it('после смены даты ключ дня меняется — квота сбрасывается', () => {
    const late = new Date(2026, 11, 22, 23, 59).getTime();
    const nextMorning = new Date(2026, 11, 23, 0, 1).getTime();
    expect(dayKey(late)).toBe('2026-12-22');
    expect(dayKey(nextMorning)).toBe('2026-12-23');
    expect(startOfLocalDay(nextMorning)).toBeGreaterThan(startOfLocalDay(late));
  });
});
