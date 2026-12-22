import { useCallback, useEffect, useState } from 'preact/hooks';
import type { AppSettings, KodikUsageSummary } from '../types';
import { fetchUsageSummary } from '../lib/gateway';
import { formatRubExact, pointBars } from '../lib/callstats';

interface Props {
  settings: AppSettings;
  onToast: (text: string, kind?: 'info' | 'ok' | 'err') => void;
}

const CACHE_KEY = 'last_usage_summary';

interface CachedSummary {
  data: KodikUsageSummary;
  ts: number;
}

function readCached(): CachedSummary | null {
  try {
    const raw = localStorage.getItem(`skop:${CACHE_KEY}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedSummary;
    return parsed?.data ? parsed : null;
  } catch {
    return null;
  }
}

function writeCached(data: KodikUsageSummary): void {
  try {
    localStorage.setItem(`skop:${CACHE_KEY}`, JSON.stringify({ data, ts: Date.now() }));
  } catch {
    // Кэш цифр — не критичен.
  }
}

/**
 * Вкладка «По ключу» (ТЗ §7.6): что шлюз сам знает о расходе по ключу.
 * Формат известен из спайки; если придёт не он — показываем сырой JSON.
 */
export function GatewaySummaryTab({ settings, onToast }: Props) {
  const [data, setData] = useState<KodikUsageSummary | null>(() => readCached()?.data ?? null);
  const [stamp, setStamp] = useState<number | null>(() => readCached()?.ts ?? null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showRaw, setShowRaw] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const summary = await fetchUsageSummary(settings);
      if (!summary || !Array.isArray(summary.points)) {
        throw new Error('Шлюз вернул неожиданный формат статистики');
      }
      setData(summary);
      setStamp(Date.now());
      writeCached(summary);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Не удалось получить статистику';
      setError(message);
      onToast(message, 'err');
    } finally {
      setLoading(false);
    }
  }, [onToast, settings]);

  useEffect(() => {
    void load();
  }, [load]);

  const totals = data?.totals;
  const bars = data ? pointBars(data.points ?? []) : [];

  return (
    <div class="gateway-pane">
      <div class="gateway-actions">
        <button type="button" class="btn primary" disabled={loading} onClick={() => void load()}>
          {loading ? 'Запрашиваю…' : 'Обновить'}
        </button>
        {stamp && (
          <span class="hint">
            данные от{' '}
            {new Date(stamp).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}
          </span>
        )}
      </div>

      {error && <p class="hint gateway-error">Нет ответа: {error}. Показываю последние известные цифры.</p>}

      {!data && !loading && (
        <div class="card empty-state">
          <strong>Статистики пока нет</strong>
          <p class="hint">
            Нажми «Обновить» — шлюз вернёт расход по ключу, если ключ задан в Настройках.
          </p>
        </div>
      )}

      {totals && (
        <div class="summary-grid">
          <div class="summary-tile">
            <span class="summary-label">Расход</span>
            <strong>{formatRubExact(totals.cost_rub_exact)}</strong>
          </div>
          <div class="summary-tile">
            <span class="summary-label">Запросов</span>
            <strong>{totals.requests ?? 0}</strong>
          </div>
          <div class="summary-tile">
            <span class="summary-label">Токенов вход</span>
            <strong>{totals.tokens_in ?? 0}</strong>
          </div>
          <div class="summary-tile">
            <span class="summary-label">Токенов выход</span>
            <strong>{totals.tokens_out ?? 0}</strong>
          </div>
        </div>
      )}

      {bars.length > 0 && (
        <div class="card">
          <span class="field-label">Расход по дням (период {data?.from} — {data?.to})</span>
          <div class="usage-bars">
            {bars.map((bar) => (
              <div class="usage-bar" key={bar.date} title={`${bar.date}: ${formatRubExact(bar.cost)}`}>
                <span class="usage-bar-fill" style={{ height: `${Math.round(bar.ratio * 100)}%` }} />
                <span class="usage-bar-label">{bar.date.slice(8)}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      <button type="button" class="btn" onClick={() => setShowRaw((value) => !value)}>
        {showRaw ? 'Скрыть сырой JSON' : 'Сырой JSON'}
      </button>
      {showRaw && (
        <pre class="raw-json">{JSON.stringify(data, null, 2)}</pre>
      )}
    </div>
  );
}
