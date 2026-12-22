import { useCallback, useEffect, useState } from 'preact/hooks';
import type { AppSettings, OutboxEntry, ScanJobPayload } from '../types';
import {
  backoffLabel,
  isOffline,
  processQueue,
  queueEntries,
  removeJob,
  resetJob,
  BACKOFF_MS,
  MAX_RETRIES
} from '../lib/outbox';
import { replayScanJob } from '../lib/scan';
import { formatDateTime } from '../lib/callstats';
import { navigate } from '../router';

interface Props {
  settings: AppSettings;
  onToast: (text: string, kind?: 'info' | 'ok' | 'err') => void;
}

const STATUS_LABEL: Record<string, string> = {
  pending: 'ждёт',
  inflight: 'отправляется',
  done: 'готово',
  error: 'ошибка'
};

function statusClass(status: string): string {
  if (status === 'done') return 'ok';
  if (status === 'error') return 'err';
  if (status === 'inflight') return 'warn';
  return '';
}

/**
 * Вкладка «Очередь» (M6, ТЗ §10): что накопилось без сети, когда уйдёт
 * следующая попытка и кнопка ручного повтора после ошибок.
 */
export function GatewayQueueTab({ settings, onToast }: Props) {
  const [entries, setEntries] = useState<OutboxEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [online, setOnline] = useState(() => !isOffline());

  const reload = useCallback(async () => {
    setEntries(await queueEntries());
    setOnline(!isOffline());
  }, []);

  useEffect(() => {
    void reload();
    const onQueue = () => void reload();
    const onNet = () => {
      setOnline(!isOffline());
      void reload();
    };
    window.addEventListener('skop:queue', onQueue);
    window.addEventListener('online', onNet);
    window.addEventListener('offline', onNet);
    return () => {
      window.removeEventListener('skop:queue', onQueue);
      window.removeEventListener('online', onNet);
      window.removeEventListener('offline', onNet);
    };
  }, [reload]);

  const handleRun = async () => {
    if (busy) return;
    if (isOffline()) {
      onToast('Сейчас нет сети — очередь уйдёт сама, когда сеть появится', 'info');
      return;
    }
    setBusy(true);
    try {
      const result = await processQueue(settings, replayScanJob);
      if (result.done === 0 && result.failed === 0) {
        onToast(
          result.pending > 0 ? 'Пока рано: попытка по расписанию ещё не наступила' : 'Очередь пуста',
          'info'
        );
      } else {
        onToast(
          `Отправлено: ${result.done}, ошибок: ${result.failed}, предметов: ${result.items}`,
          result.failed > 0 ? 'err' : 'ok'
        );
      }
      await reload();
    } finally {
      setBusy(false);
    }
  };

  const active = entries.filter((entry) => entry.status !== 'done');
  const finished = entries.filter((entry) => entry.status === 'done');

  return (
    <div class="gateway-pane">
      <p class="hint">
        Без сети разборы складываются сюда вместе с кропами и не тратят квоту. Отправка:{' '}
        {BACKOFF_MS.map((ms) => backoffLabel(ms)).join(' → ')}, не больше {MAX_RETRIES} попыток.
        {online ? ' Сеть есть — очередь отправится при открытом приложении.' : ' Сети нет прямо сейчас.'}
      </p>

      <div class="gateway-actions">
        <button type="button" class="btn primary" disabled={busy} onClick={() => void handleRun()}>
          {busy ? 'Отправляю…' : `Отправить сейчас (${active.length})`}
        </button>
        <button type="button" class="btn" onClick={() => void reload()}>
          Обновить
        </button>
      </div>

      {entries.length === 0 && (
        <div class="card empty-state">
          <strong>Очередь пуста</strong>
          <p class="hint">Всё отправлено. Разборы без сети будут копиться здесь.</p>
        </div>
      )}

      {active.length > 0 && (
        <ul class="queue-list">
          {active.map((entry) => {
            const payload = entry.payload as ScanJobPayload;
            return (
              <li class={`queue-row ${entry.status}`} key={entry.id}>
                <div class="call-head">
                  <span class={`badge ${statusClass(entry.status)}`}>
                    {STATUS_LABEL[entry.status] ?? entry.status}
                  </span>
                  <span class="call-profile">{payload?.profile === 'radio' ? 'Радио' : 'Универсальный'}</span>
                  <span class="call-time">
                    {payload?.count ?? payload?.photoIds?.length ?? 1} предмет(ов)
                  </span>
                </div>
                <div class="call-meta">
                  Создана {formatDateTime(entry.createdAt)} · попыток {entry.retries} из {MAX_RETRIES}
                  {entry.status === 'pending' && entry.retries > 0
                    ? ` · следующая ${formatDateTime(entry.nextTryAt)}`
                    : ''}
                </div>
                {payload?.question && <p class="hint">Вопрос: {payload.question}</p>}
                {entry.lastError && <p class="hint call-error">{entry.lastError}</p>}
                <div class="camera-panel-row">
                  {entry.status === 'error' && (
                    <button
                      type="button"
                      class="btn"
                      onClick={() => {
                        void resetJob(entry.id).then(reload);
                      }}
                    >
                      Повторить
                    </button>
                  )}
                  <button
                    type="button"
                    class="btn danger"
                    onClick={() => {
                      void removeJob(entry.id).then(reload);
                      onToast('Задача удалена из очереди', 'info');
                    }}
                  >
                    Удалить
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {finished.length > 0 && (
        <p class="hint">
          Отправлено ранее: {finished.length}.{' '}
          <button
            type="button"
            class="btn"
            onClick={() => {
              void Promise.all(finished.map((entry) => removeJob(entry.id))).then(reload);
            }}
          >
            Убрать из списка
          </button>
        </p>
      )}

      <button type="button" class="btn" onClick={() => navigate('journal')}>
        Открыть журнал
      </button>
    </div>
  );
}
