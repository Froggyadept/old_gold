import { useCallback, useEffect, useState } from 'preact/hooks';
import type { AppSettings } from '../types';
import { cacheStats, clearCache, pruneCache, type CacheStats } from '../lib/cache';
import { GatewaySummaryTab } from './GatewaySummaryTab';
import { GatewayCallsTab } from './GatewayCallsTab';
import { GatewayQueueTab } from './GatewayQueueTab';
import { FractalMark } from '../components/FractalMark';
import { navigate } from '../router';

interface Props {
  tab?: string;
  settings: AppSettings;
  onToast: (text: string, kind?: 'info' | 'ok' | 'err') => void;
}

type TabId = 'summary' | 'calls' | 'queue';

const TABS: readonly { id: TabId; label: string }[] = [
  { id: 'summary', label: 'По ключу' },
  { id: 'calls', label: 'Вызовы' },
  { id: 'queue', label: 'Очередь' }
];

function tabFromRoute(tab?: string): TabId {
  if (tab === 'calls' || tab === 'queue') return tab;
  return 'summary';
}

/**
 * Экран «Шлюз» (ТЗ §7.6): статистика по ключу, локальные вызовы и очередь.
 * Фрактальный знак в шапке — спокойный акцент, а не украшение ради украшения:
 * он медленно вращается и замолкает при prefers-reduced-motion.
 */
export function GatewayScreen({ tab, settings, onToast }: Props) {
  const [active, setActive] = useState<TabId>(() => tabFromRoute(tab));
  const [cache, setCache] = useState<CacheStats | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setActive(tabFromRoute(tab));
  }, [tab]);

  const refreshCache = useCallback(async () => {
    setCache(await cacheStats());
  }, []);

  useEffect(() => {
    void refreshCache();
    void pruneCache().then((removed) => {
      if (removed > 0) onToast(`Устаревший кэш удалён: ${removed}`, 'info');
    });
  }, [onToast, refreshCache]);

  const select = (id: TabId) => {
    setActive(id);
    navigate(id === 'summary' ? 'gateway' : `gateway/${id}`);
    if (id === 'calls') void refreshCache();
  };

  return (
    <section class="screen">
      <header class="screen-header">
        <h1 class="screen-title">Шлюз</h1>
        <span class="badge">{settings.mockMode ? 'Mock' : settings.apiKey ? 'ключ есть' : 'без ключа'}</span>
        <FractalMark className="fractal-mark" />
      </header>

      <div class="screen-content gateway-screen">
        <div class="segmented gateway-tabs" role="tablist" aria-label="Разделы шлюза">
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active === item.id}
              class={`segmented-item ${active === item.id ? 'active' : ''}`}
              onClick={() => select(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>

        {active === 'summary' && <GatewaySummaryTab settings={settings} onToast={onToast} />}
        {active === 'calls' && <GatewayCallsTab settings={settings} onToast={onToast} />}
        {active === 'queue' && <GatewayQueueTab settings={settings} onToast={onToast} />}

        <div class="card cache-card">
          <span class="field-group-title">Кэш ответов</span>
          <p class="hint">
            {cache
              ? `Записей: ${cache.total} (актуальных ${cache.fresh}), объём ≈${Math.max(
                  0,
                  Math.round(cache.bytes / 1024)
                )} КБ. Живут 14 дней: повторный разбор того же кадра не тратит ни токенов, ни квоты.`
              : 'Считаю…'}
          </p>
          <button
            type="button"
            class="btn"
            disabled={busy || !cache || cache.total === 0}
            onClick={() => {
              void (async () => {
                setBusy(true);
                try {
                  const removed = await clearCache();
                  await refreshCache();
                  onToast(removed > 0 ? `Кэш очищен: ${removed}` : 'Кэш уже пуст', 'ok');
                } finally {
                  setBusy(false);
                }
              })();
            }}
          >
            {busy ? 'Чищу…' : 'Очистить кэш'}
          </button>
          <p class="hint">
            Ключ модели и дневной лимит — в Настройках. Квота считается по вызовам, дошедшим до
            шлюза: {settings.dailyQuota} разборов в день, предупреждение на {settings.quotaWarnPct}%.
          </p>
          <button type="button" class="btn" onClick={() => navigate('settings')}>
            Настройки шлюза
          </button>
        </div>
      </div>
    </section>
  );
}
