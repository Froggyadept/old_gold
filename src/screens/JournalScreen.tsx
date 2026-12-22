import { useEffect, useState } from 'preact/hooks';
import type { Item } from '../types';
import { db } from '../lib/db';
import { navigate } from '../router';

/** Черновой список: полноценные фильтры, сводка и экспорт — этап M5. */
export function JournalScreen() {
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      const list = await db.items.orderBy('createdAt').reverse().toArray();
      if (!alive) return;
      setItems(list);
      setLoading(false);
    })();
    return () => {
      alive = false;
    };
  }, []);

  const scans = items.filter((item) => item.status === 'скан').length;

  return (
    <section class="screen">
      <header class="screen-header">
        <h1 class="screen-title">Журнал</h1>
        <span class="badge">{loading ? '…' : items.length}</span>
      </header>
      <div class="screen-content">
        {loading ? (
          <div class="card empty-state">Загружаю журнал…</div>
        ) : items.length === 0 ? (
          <div class="card empty-state">
            <strong>Пока нет сохранённых предметов</strong>
            <p class="hint">
              Разбери находку на камере — карточка появится здесь сама. Фильтры, сводка и экспорт
              будут на этапе M5.
            </p>
            <button type="button" class="btn primary" onClick={() => navigate('camera')}>
              К камере
            </button>
          </div>
        ) : (
          <>
            <p class="hint">
              Всего: {items.length}
              {scans > 0 ? `, новых сканов: ${scans}` : ''}. Открой карточку, чтобы посмотреть
              разбор.
            </p>
            <ul class="journal-list">
              {items.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    class="journal-row"
                    onClick={() => navigate(`item/${item.id}`)}
                  >
                    <span class="journal-main">
                      <span class="journal-title">{item.title}</span>
                      <span class="journal-meta">
                        {item.analysis?.profile === 'radio' ? 'Радио' : 'Универсальный'} ·{' '}
                        {item.analysis?.verdict ?? 'без вердикта'}
                      </span>
                    </span>
                    <span class="badge">{item.status}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}
