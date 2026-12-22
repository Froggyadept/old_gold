import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { registerSW } from 'virtual:pwa-register';
import type { AppSettings, Route, ToastItem } from './types';
import { parseHash } from './router';
import { DEFAULT_SETTINGS, ensurePersistentStorage, loadSettings, saveSettings } from './lib/db';
import { startQueueRunner } from './lib/outbox';
import { replayScanJob } from './lib/scan';
import { BottomNav } from './components/BottomNav';
import { ToastStack } from './components/Toast';
import { CameraScreen } from './screens/CameraScreen';
import { JournalScreen } from './screens/JournalScreen';
import { GatewayScreen } from './screens/GatewayScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { ItemScreen } from './screens/ItemScreen';

export function App() {
  const [route, setRoute] = useState<Route>(() => parseHash(window.location.hash));
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [ready, setReady] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [needRefresh, setNeedRefresh] = useState(false);
  const updateSwRef = useRef<((reloadPage?: boolean) => Promise<void>) | null>(null);
  const settingsRef = useRef<AppSettings>(DEFAULT_SETTINGS);

  const pushToast = useCallback((text: string, kind: 'info' | 'ok' | 'err' = 'info') => {
    const id = crypto.randomUUID();
    // Новый тост сразу вытесняет старые: важно для ошибок, иначе сверху
    // висит устаревшая подсказка и свежая ошибка не читается.
    setToasts([{ id, text, kind }]);
    // Ошибки читают дольше: в них бывает ответ шлюза, который нужно успеть переписать.
    const ttl = kind === 'err' ? 9000 : 3600;
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, ttl);
  }, []);

  // Тост позиционируется под шапкой текущего экрана: её высота меняется
  // от safe-area и системного масштаба шрифта.
  useEffect(() => {
    const root = document.documentElement;
    const sync = () => {
      const header = document.querySelector('.screen-header');
      const height = header ? Math.round(header.getBoundingClientRect().height) : 56;
      root.style.setProperty('--toast-top', `${height + 8}px`);
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('resize', sync);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', sync);
    };
  }, [route]);

  useEffect(() => {
    const onHash = () => setRoute(parseHash(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      await ensurePersistentStorage();
      const loaded = await loadSettings();
      if (alive) {
        settingsRef.current = loaded;
        setSettings(loaded);
        setReady(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  // Офлайн-очередь (M6): отправляем накопленные разборы при появлении сети,
  // при возврате в приложение и мягким таймером. Фоновой работы при закрытом
  // экране нет — это условие ТЗ §11 по батарее.
  useEffect(() => {
    const stop = startQueueRunner({
      getSettings: () => settingsRef.current,
      send: replayScanJob,
      onResult: (result) => {
        if (result.done > 0) {
          pushToast(
            `Из очереди отправлено: ${result.done}, предметов: ${result.items}`,
            'ok'
          );
        }
        if (result.failed > 0) {
          pushToast('Задача из очереди не ушла — открой «Шлюз → Очередь»', 'err');
        }
        window.dispatchEvent(new CustomEvent('skop:items-changed'));
      }
    });
    return stop;
  }, [pushToast]);

  useEffect(() => {
    updateSwRef.current = registerSW({
      onNeedRefresh() {
        setNeedRefresh(true);
      }
    });
  }, []);

  const handleSaveSettings = useCallback(
    (next: AppSettings) => {
      settingsRef.current = next;
      setSettings(next);
      saveSettings(next).catch(() => {
        pushToast('Не удалось сохранить настройки', 'err');
      });
    },
    [pushToast]
  );

  const handleCheckUpdate = useCallback(() => {
    if (needRefresh && updateSwRef.current) {
      void updateSwRef.current(true);
      // Если обновление застряло (баннер не кликался на старых версиях),
      // перезагрузка всё равно подхватит уже скачанный новый кеш.
      window.setTimeout(() => window.location.reload(), 1500);
      return;
    }
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker
        .getRegistration()
        .then((reg) => reg?.update())
        .then(() => pushToast('Проверка обновления выполнена', 'info'))
        .catch(() => pushToast('Не удалось проверить обновление', 'err'));
    } else {
      pushToast('Service Worker недоступен', 'info');
    }
  }, [needRefresh, pushToast]);

  return (
    <div class="app-shell">
      <ToastStack items={toasts} />
      <div class="screen">
        {needRefresh && (
          <div class="update-banner">
            <span>Доступна новая версия</span>
            <button
              type="button"
              class="btn primary"
              onClick={() => void updateSwRef.current?.(true)}
            >
              Обновить
            </button>
          </div>
        )}
        {!ready ? (
          <div class="empty-state">Загрузка настроек…</div>
        ) : route.name === 'camera' ? (
          <CameraScreen settings={settings} onToast={pushToast} />
        ) : route.name === 'journal' ? (
          <JournalScreen onToast={pushToast} />
        ) : route.name === 'gateway' ? (
          <GatewayScreen
            tab={route.tab}
            settings={settings}
            onToast={pushToast}
          />
        ) : route.name === 'settings' ? (
          <SettingsScreen
            settings={settings}
            onSave={handleSaveSettings}
            onToast={pushToast}
            onCheckUpdate={handleCheckUpdate}
          />
        ) : (
          <ItemScreen
            itemId={route.itemId}
            settings={settings}
            onToast={pushToast}
            onSave={handleSaveSettings}
          />
        )}
      </div>
      <BottomNav active={route.name} />
    </div>
  );
}