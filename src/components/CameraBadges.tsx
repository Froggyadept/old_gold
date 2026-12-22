import type { QuotaState } from '../lib/quota';

interface Props {
  quota: QuotaState;
  online: boolean;
  queued: number;
  onQuota: () => void;
  onQueue: () => void;
}

/**
 * Верхняя полоса камеры (ТЗ §7.1): квота разборов на сегодня, признак
 * «офлайн» и счётчик очереди. Тап по квоте и очереди ведёт на экран «Шлюз».
 */
export function CameraBadges({ quota, online, queued, onQuota, onQueue }: Props) {
  const quotaClass = quota.blocked ? 'err' : quota.warn ? 'warn' : '';
  return (
    <div class="camera-badges">
      <button
        type="button"
        class={`cam-badge ${quotaClass}`}
        aria-label={`Квота разборов на сегодня: ${quota.used} из ${quota.limit}`}
        onClick={onQuota}
      >
        {quota.label}
      </button>
      {!online && (
        <span class="cam-badge offline" role="status">
          офлайн
        </span>
      )}
      {queued > 0 && (
        <button
          type="button"
          class="cam-badge queue"
          aria-label={`В очереди задач: ${queued}`}
          onClick={onQueue}
        >
          очередь {queued}
        </button>
      )}
    </div>
  );
}
