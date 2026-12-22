import { useEffect, useState } from 'preact/hooks';
import type { Item } from '../types';
import { db, deleteItem } from '../lib/db';
import { navigate } from '../router';

/** Черновой список: фильтры, сводка и экспорт — этап M5. Удаление карточек уже здесь. */
export function JournalScreen() {
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState<Item | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = async () => {
    const list = await db.items.orderBy('createdAt').reverse().toArray();
    setItems(list);
  };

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

  const confirmDelete = async () => {
    if (!pending || busy) return;
    setBusy(true);
    try {
      await deleteItem(pending.id);
      setPending(null);
      await reload();
    } finally {
      setBusy(false);
    }
  };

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

            {pending && (
              <div class="card partial-banner" role="alertdialog" aria-label="Подтверждение удаления">
                <strong>Удалить карточку?</strong>
                <p class="hint">
                  «{pending.title}» и её фото будут удалены без возможности вернуть.
                </p>
                <div class="camera-panel-row">
                  <button
                    type="button"
                    class="btn"
                    disabled={busy}
                    onClick={() => setPending(null)}
                  >
                    Отмена
                  </button>
                  <button
                    type="button"
                    class="btn danger"
                    disabled={busy}
                    onClick={() => void confirmDelete()}
                  >
                    {busy ? 'Удаляю…' : 'Удалить'}
                  </button>
                </div>
              </div>
            )}

            <ul class="journal-list">
              {items.map((item) => (
                <li key={item.id} class="journal-entry">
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
                  <button
                    type="button"
                    class="btn icon journal-delete"
                    aria-label={`Удалить карточку «${item.title}»`}
                    disabled={busy}
                    onClick={() => setPending(item)}
                  >
                    Удалить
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
