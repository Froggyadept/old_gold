import { useCallback, useEffect, useState } from 'preact/hooks';
import type { AppSettings, CallLog, KodikUsageItem } from '../types';
import { db } from '../lib/db';
import { fetchUsageList } from '../lib/gateway';
import { formatClock, formatDateTime, formatNumber, formatRubExact, formatTokensShort, summarizeCalls } from '../lib/callstats';
import { quotaNow, quotaState } from '../lib/quota';

interface Props {
  settings: AppSettings;
  onToast: (text: string, kind?: 'info' | 'ok' | 'err') => void;
}

const KIND_LABEL: Record<string, string> = {
  analyze: 'разбор',
  ask: 'вопрос'
};

/**
 * Вкладка «Вызовы» (ТЗ §7.6): локальный журнал `calls` и сверка с тем, что
 * шлюз показывает по ключу. Сумма за сегодня считается по `usage`.
 */
export function GatewayCallsTab({ settings, onToast }: Props) {
  const [calls, setCalls] = useState<CallLog[]>([]);
  const [gateway, setGateway] = useState<KodikUsageItem[] | null>(null);
  /** Сверка конкретного запроса: по номеру из локального лога или по модели. */
  const [gatewayQuery, setGatewayQuery] = useState('');
  const [loadingGateway, setLoadingGateway] = useState(false);
  const [quota, setQuota] = useState(() => quotaState(0, settings.dailyQuota, settings.quotaWarnPct));

  const reload = useCallback(async () => {
    const rows = await db.calls.orderBy('ts').reverse().limit(60).toArray();
    setCalls(rows);
    setQuota(await quotaNow(settings));
  }, [settings]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const loadGateway = async () => {
    setLoadingGateway(true);
    try {
      setGateway(await fetchUsageList(settings, 20));
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Не удалось получить историю шлюза', 'err');
    } finally {
      setLoadingGateway(false);
    }
  };

  const totals = summarizeCalls(calls);
  const gatewayRows = (gateway ?? []).filter((row) => {
    const query = gatewayQuery.trim().toLowerCase();
    if (!query) return true;
    return (row.request_id ?? '').toLowerCase().includes(query) ||
      (row.model_id ?? '').toLowerCase().includes(query);
  });

  return (
    <div class="gateway-pane">
      <div class="summary-grid">
        <div class="summary-tile">
          <span class="summary-label">Квота</span>
          <strong>
            {quota.used} / {quota.limit}
          </strong>
        </div>
        <div class="summary-tile">
          <span class="summary-label">Вызовов</span>
          <strong>{totals.calls}</strong>
        </div>
        <div class="summary-tile">
          <span class="summary-label">Токены</span>
          <strong>{formatTokensShort(totals.promptTokens + totals.completionTokens)}</strong>
        </div>
        <div class="summary-tile">
          <span class="summary-label">Из кэша</span>
          <strong>{totals.cached}</strong>
        </div>
      </div>
      <p class="hint">
        Успешных: {totals.calls - totals.failed - totals.cached}, ошибок: {totals.failed}, из кэша:{' '}
        {totals.cached}, средняя задержка: {totals.avgLatencyMs} мс.
        {totals.cached > 0 ? ' Кэш сэкономил столько же вызовов к шлюзу.' : ''}
      </p>

      <input
        type="search"
        value={gatewayQuery}
        onInput={(event) => setGatewayQuery(event.currentTarget.value)}
        placeholder="Номер запроса или модель"
        aria-label="Номер запроса или модель"
      />
      <div class="gateway-actions">
        <button type="button" class="btn" onClick={() => void reload()}>
          Обновить список
        </button>
        <button type="button" class="btn" disabled={loadingGateway} onClick={() => void loadGateway()}>
          {loadingGateway ? 'Спрашиваю шлюз…' : 'Сверка со шлюзом'}
        </button>
      </div>

      {calls.length === 0 && (
        <div class="card empty-state">
          <strong>Вызовов ещё нет</strong>
          <p class="hint">Разбери предмет на камере — здесь появится запись с токенами.</p>
        </div>
      )}

      <ul class="call-list">
        {calls.map((call) => (
          <li class={`call-row ${call.ok ? '' : 'failed'} ${call.cached ? 'cached' : ''}`} key={call.id}>
            <div class="call-head">
              <span class="call-time">{formatClock(call.ts)}</span>
              <span class="call-kind">{KIND_LABEL[call.kind] ?? call.kind}</span>
              <span class="call-profile">{call.profile}</span>
              {call.cached && <span class="badge ok">кэш</span>}
              {!call.ok && <span class="badge err">ошибка</span>}
            </div>
            <div class="call-model">{call.model || 'модель не задана'}</div>
            <div class="call-meta">
              {call.cached
                ? 'без запроса к шлюзу'
                : `↑${formatNumber(call.promptTokens ?? 0)} ↓${formatNumber(call.completionTokens ?? 0)}${
                    call.reasoningTokens ? ` (мысл. ${formatNumber(call.reasoningTokens)})` : ''
                  } · ${call.latencyMs} мс`}
            </div>
            {call.error && <p class="hint call-error">{call.error}</p>}
          </li>
        ))}
      </ul>

      {gateway && (
        <div class="card">
          <span class="field-group-title">Шлюз: последние запросы по ключу</span>
          {gateway.length === 0 && <p class="hint">Шлюз не вернул записей.</p>}
          {gateway.length > 0 && gatewayRows.length === 0 && (
            <p class="hint">Под этот запрос записей нет — попробуй номер запроса из лога выше.</p>
          )}
          <ul class="call-list">
            {gatewayRows.map((row) => (
              <li class="call-row" key={row.id ?? row.request_id}>
                <div class="call-head">
                  <span class="call-time">
                    {row.timestamp ? formatDateTime(Date.parse(row.timestamp)) : '—'}
                  </span>
                  <span class="call-kind">{row.status}</span>
                </div>
                <div class="call-model">{row.model_id}</div>
                <div class="call-meta">
                  ↑{formatNumber(row.input_tokens)} ↓{formatNumber(row.output_tokens)} ·{' '}
                  {formatRubExact(row.cost_rub_exact)} · {row.duration_ms} мс
                </div>
                {row.error_code && <p class="hint call-error">{row.error_code}</p>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
