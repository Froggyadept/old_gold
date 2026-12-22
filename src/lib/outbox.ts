import type { AppSettings, OutboxEntry, QueueRunResult, ScanJobPayload } from '../types';
import { db } from './db';

/**
 * Офлайн-очередь разборов (M6, ТЗ §10) — «киллер-фича» приложения.
 *
 * Задача кладётся в IndexedDB вместе с уже сохранёнными кропами, поэтому
 * переживает перезапуск приложения. Отправка идёт, когда есть сеть:
 * backoff 5 с → 30 с → 2 мин → 10 мин, максимум 5 попыток, потом `error`
 * и ручной повтор. Фоновых таймеров при закрытом экране нет (ТЗ §11).
 */
export const BACKOFF_MS: readonly number[] = [5_000, 30_000, 120_000, 600_000];
export const MAX_RETRIES = 5;
/** Попытка «в полёте» дольше этого считается зависшей (приложение закрыли). */
const STALE_INFLIGHT_MS = 120_000;

/** Когда пробовать снова: retries — число уже сделанных попыток. */
export function nextTryAt(retries: number, now = Date.now()): number {
  const done = Math.max(0, Math.round(retries));
  if (done <= 0) return now;
  const index = Math.min(done - 1, BACKOFF_MS.length - 1);
  return now + BACKOFF_MS[index];
}

export function backoffLabel(ms: number): string {
  const sec = Math.max(0, Math.round(ms / 1000));
  if (sec < 60) return `${sec} с`;
  const min = Math.round(sec / 60);
  return `${min} мин`;
}

export function isNetworkError(err: unknown): boolean {
  if (!err) return false;
  const anyErr = err as { isNetwork?: unknown; status?: unknown; message?: unknown; name?: unknown };
  if (anyErr.isNetwork === true) return true;
  if (typeof anyErr.status === 'number' && anyErr.status >= 500) return true;
  if (typeof anyErr.status === 'number' && anyErr.status === 429) return true;
  if (anyErr.name === 'AbortError' || anyErr.name === 'TypeError') return true;
  const message = typeof anyErr.message === 'string' ? anyErr.message : '';
  return /нет сети|network|failed to fetch|timeout|aborted|econnreset/i.test(message);
}

export function isOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

export async function enqueueScanJob(
  payload: ScanJobPayload,
  lastError: string | null = null
): Promise<OutboxEntry> {
  const now = Date.now();
  const entry: OutboxEntry = {
    id: crypto.randomUUID(),
    type: 'analyze',
    payload,
    status: 'pending',
    retries: 0,
    nextTryAt: now,
    createdAt: now,
    lastTryAt: null,
    lastError
  };
  await db.outbox.put(entry);
  emit('queued', { id: entry.id });
  return entry;
}

export async function queueEntries(): Promise<OutboxEntry[]> {
  try {
    const rows = await db.outbox.toArray();
    return rows.sort((a, b) => a.createdAt - b.createdAt);
  } catch {
    return [];
  }
}

/** Сколько задач ждёт отправки — для бейджа на камере. */
export async function queueCount(): Promise<number> {
  try {
    const rows = await db.outbox.toArray();
    return rows.filter((row) => row.status === 'pending' || row.status === 'inflight' || row.status === 'error')
      .length;
  } catch {
    return 0;
  }
}

export async function removeJob(id: string): Promise<void> {
  await db.outbox.delete(id);
  emit('changed', { id });
}

export async function resetJob(id: string): Promise<void> {
  const entry = await db.outbox.get(id);
  if (!entry) return;
  await db.outbox.put({
    ...entry,
    status: 'pending',
    retries: 0,
    nextTryAt: Date.now(),
    lastError: null
  });
  emit('changed', { id });
}

/** Готовые задачи старше трёх дней не нужны в списке. */
export async function pruneFinished(maxAgeMs = 3 * 86_400_000): Promise<number> {
  try {
    const cutoff = Date.now() - maxAgeMs;
    const stale = await db.outbox
      .filter((row) => row.status === 'done' && row.createdAt < cutoff)
      .toArray();
    if (stale.length === 0) return 0;
    await db.outbox.bulkDelete(stale.map((row) => row.id));
    return stale.length;
  } catch {
    return 0;
  }
}

export interface JobSendResult {
  ok: boolean;
  items: number;
  error: string | null;
  /** Ошибка временная (сеть, 5xx, 429) — стоит повторить по backoff. */
  retryable: boolean;
}

export type JobSender = (entry: OutboxEntry, settings: AppSettings) => Promise<JobSendResult>;

let running = false;

/**
 * Один проход по очереди. Повторный вызов во время работы игнорируется,
 * чтобы не отправить одну и ту же задачу дважды.
 */
export async function processQueue(
  settings: AppSettings,
  send: JobSender,
  now = Date.now()
): Promise<QueueRunResult> {
  if (running) {
    return { done: 0, failed: 0, pending: await queueCount(), items: 0 };
  }
  running = true;
  let done = 0;
  let failed = 0;
  let items = 0;
  try {
    const rows = await queueEntries();
    const ready = rows.filter((row) => {
      if (row.status === 'done') return false;
      if (row.status === 'inflight') {
        const startedAt = row.lastTryAt ?? row.createdAt;
        return now - startedAt > STALE_INFLIGHT_MS;
      }
      if (row.status === 'error') return false;
      return row.nextTryAt <= now;
    });
    if (ready.length === 0) {
      return { done: 0, failed: 0, pending: await queueCount(), items: 0 };
    }
    if (isOffline()) {
      return { done: 0, failed: 0, pending: ready.length, items: 0 };
    }

    for (const entry of ready) {
      await db.outbox.put({ ...entry, status: 'inflight', lastTryAt: now });
      let result: JobSendResult;
      try {
        result = await send(entry, settings);
      } catch (err) {
        result = {
          ok: false,
          items: 0,
          error: err instanceof Error ? err.message : 'Не удалось отправить',
          retryable: isNetworkError(err)
        };
      }
      if (result.ok) {
        await db.outbox.put({
          ...entry,
          status: 'done',
          nextTryAt: now,
          lastTryAt: now,
          lastError: null
        });
        done += 1;
        items += result.items;
        emit('done', { id: entry.id, items: result.items });
        continue;
      }

      const retries = entry.retries + 1;
      const canRetry = result.retryable && retries < MAX_RETRIES;
      await db.outbox.put({
        ...entry,
        status: canRetry ? 'pending' : 'error',
        retries,
        nextTryAt: canRetry ? nextTryAt(retries, now) : now,
        lastTryAt: now,
        lastError: result.error
      });
      if (!canRetry) {
        failed += 1;
        emit('failed', { id: entry.id, error: result.error });
      } else {
        emit('retry', { id: entry.id, retries, error: result.error });
      }
    }

    return { done, failed, pending: await queueCount(), items };
  } finally {
    running = false;
  }
}

export type QueueEvent =
  | { type: 'queued'; id: string }
  | { type: 'changed'; id: string }
  | { type: 'done'; id: string; items: number }
  | { type: 'failed'; id: string; error: string | null }
  | { type: 'retry'; id: string; retries: number; error: string | null };

function emit(type: QueueEvent['type'], detail: Record<string, unknown>): void {
  try {
    window.dispatchEvent(new CustomEvent('skop:queue', { detail: { type, ...detail } }));
  } catch {
    // В тестах и при SSR события недоступны — очередь работает и без них.
  }
}

export interface QueueRunnerOptions {
  getSettings: () => AppSettings;
  send: JobSender;
  /** Раз в сколько миллисекунд пробовать очередь при открытом приложении. */
  intervalMs?: number;
  onResult?: (result: QueueRunResult) => void;
}

/**
 * Держит очередь живой, пока приложение открыто: событие `online`,
 * возврат вкладки в фокус и мягкий таймер. Возвращает функцию остановки.
 */
export function startQueueRunner(options: QueueRunnerOptions): () => void {
  const intervalMs = options.intervalMs ?? 45_000;
  let stopped = false;
  let busy = false;

  const tick = async () => {
    if (stopped || busy) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    busy = true;
    try {
      const result = await processQueue(options.getSettings(), options.send);
      if (result.done > 0 || result.failed > 0) options.onResult?.(result);
    } catch {
      // Очередь не должна ронять экран.
    } finally {
      busy = false;
    }
  };

  const onOnline = () => void tick();
  const onVisible = () => {
    if (document.visibilityState === 'visible') void tick();
  };

  window.addEventListener('online', onOnline);
  document.addEventListener('visibilitychange', onVisible);
  const timer = window.setInterval(() => void tick(), intervalMs);
  void tick();
  void pruneFinished();

  return () => {
    stopped = true;
    window.removeEventListener('online', onOnline);
    document.removeEventListener('visibilitychange', onVisible);
    window.clearInterval(timer);
  };
}
