import { useCallback, useEffect, useMemo, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import type { Item } from '../types';
import {
  clearOldScans,
  countOldScans,
  deleteItem,
  db,
  estimateStorage,
  type StorageReport
} from '../lib/db';
import { navigate } from '../router';
import { Thumb, clearThumbCache } from '../components/Thumb';
import {
  ALL_STATUSES,
  BRANCH_OPTIONS,
  PERIOD_OPTIONS,
  SCAN_MAX_AGE_DAYS,
  defaultJournalFilters,
  filterJournalItems,
  formatRub,
  formatRubShort,
  isFiltersActive,
  itemPriceLabel,
  summarizeJournal,
  type JournalFilters
} from '../lib/journal';

interface Props {
  onToast: (text: string, kind?: 'info' | 'ok' | 'err') => void;
}

const BRANCH_LABEL = new Map<string, string>(
  BRANCH_OPTIONS.map((option) => [option.value, option.label])
);

/** Журнал: сводка, поиск, фильтры, список карточек, очистка старых сканов. */
export function JournalScreen({ onToast }: Props) {
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const [filters, setFilters] = useState<JournalFilters>(() => defaultJournalFilters());
  const [pending, setPending] = useState<Item | null>(null);
  const [busy, setBusy] = useState(false);
  const [oldScans, setOldScans] = useState(0);
  const [confirmClearScans, setConfirmClearScans] = useState(false);
  const [storage, setStorage] = useState<StorageReport | null>(null);

  const reload = useCallback(async () => {
    const list = await db.items.orderBy('createdAt').reverse().toArray();
    setItems(list);
    setOldScans(await countOldScans(SCAN_MAX_AGE_DAYS * 86_400_000));
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      const list = await db.items.orderBy('createdAt').reverse().toArray();
      const old = await countOldScans(SCAN_MAX_AGE_DAYS * 86_400_000);
      const report = await estimateStorage();
      if (!alive) return;
      setItems(list);
      setOldScans(old);
      setStorage(report);
      setLoading(false);
    })();
    return () => {
      alive = false;
    };
  }, []);

  const visible = useMemo(() => filterJournalItems(items, filters), [items, filters]);
  const summary = useMemo(() => summarizeJournal(visible), [visible]);
  const filtersActive = isFiltersActive(filters);

  const patchFilters = (patch: Partial<JournalFilters>) =>
    setFilters((prev) => ({ ...prev, ...patch }));

  const confirmDelete = async () => {
    if (!pending || busy) return;
    setBusy(true);
    try {
      await deleteItem(pending.id);
      setPending(null);
      await reload();
      onToast('Карточка удалена', 'ok');
    } finally {
      setBusy(false);
    }
  };

  const handleClearScans = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const removed = await clearOldScans(SCAN_MAX_AGE_DAYS * 86_400_000);
      clearThumbCache();
      setConfirmClearScans(false);
      await reload();
      onToast(
        removed.items === 0
          ? 'Старых сканов не нашлось'
          : `Удалено сканов: ${removed.items}, фото: ${removed.photos}`,
        'ok'
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <section class="screen">
      <header class="screen-header">
        <h1 class="screen-title">Журнал</h1>
        <span class="badge">
          {loading ? '…' : filtersActive ? `${visible.length} / ${items.length}` : items.length}
        </span>
      </header>

      <div class="screen-content">
        {loading ? (
          <div class="card empty-state">Загружаю журнал…</div>
        ) : items.length === 0 ? (
          <div class="card empty-state">
            <strong>Пока нет сохранённых предметов</strong>
            <p class="hint">
              Разбери находку на камере — карточка появится здесь сама, со статусом «скан».
            </p>
            <button type="button" class="btn primary" onClick={() => navigate('camera')}>
              К камере
            </button>
          </div>
        ) : (
          <>
            {storage?.warn && (
              <div class="card partial-banner">
                <strong>Хранилище почти заполнено</strong>
                <p class="hint">
                  Приложение занимает {formatMb(storage.usageBytes)} — больше 200 МБ. Сделай экспорт
                  журнала, чтобы не потерять карточки.
                </p>
                <button type="button" class="btn primary" onClick={() => navigate('settings')}>
                  К экспорту в «Настройках»
                </button>
              </div>
            )}

            <div class="card journal-summary">
              <div class="summary-grid">
                <SummaryTile label="Потрачено" value={formatRubShort(summary.spentRub)} />
                <SummaryTile label="Выручено" value={formatRubShort(summary.earnedRub)} tone="ok" />
                <SummaryTile
                  label="Прибыль"
                  value={formatRubShort(summary.earnedRub - summary.spentRub)}
                  tone={summary.earnedRub - summary.spentRub >= 0 ? 'ok' : 'err'}
                />
                <SummaryTile label="Часов" value={formatHours(summary.hours)} />
                <SummaryTile label="Карточек" value={String(summary.count)} />
                <SummaryTile
                  label="В работе"
                  value={String(
                    summary.byStatus['куплено'] +
                      summary.byStatus['в ремонте'] +
                      summary.byStatus['готово']
                  )}
                />
              </div>
              <p class="hint">
                Покупки: {formatRub(summary.purchaseRub)} · детали: {formatRub(summary.partsRub)} ·
                вложено всего: {formatRub(summary.spentRub)}
              </p>
              <div class="summary-statuses">
                {ALL_STATUSES.filter((status) => (summary.byStatus[status] ?? 0) > 0).map((status) => (
                  <button
                    key={status}
                    type="button"
                    class={`status-pill ${filters.status === status ? 'active' : ''}`}
                    aria-pressed={filters.status === status}
                    onClick={() =>
                      patchFilters({ status: filters.status === status ? 'all' : status })
                    }
                  >
                    {status}
                    <span class="status-pill-count">{summary.byStatus[status]}</span>
                  </button>
                ))}
              </div>
            </div>

            <div class="card journal-filters">
              <div class="search-row">
                <input
                  type="search"
                  value={filters.query}
                  placeholder="Поиск по названию и тегам…"
                  autocomplete="off"
                  onInput={(e) => patchFilters({ query: e.currentTarget.value })}
                />
                {filters.query && (
                  <button
                    type="button"
                    class="btn shrink"
                    aria-label="Очистить поиск"
                    onClick={() => patchFilters({ query: '' })}
                  >
                    ✕
                  </button>
                )}
              </div>

              <ChipRow label="Период">
                {PERIOD_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    class={`chip ${filters.period === option.value ? 'active' : ''}`}
                    aria-pressed={filters.period === option.value}
                    onClick={() => patchFilters({ period: option.value })}
                  >
                    {option.label}
                  </button>
                ))}
              </ChipRow>

              <ChipRow label="Ветка">
                <button
                  type="button"
                  class={`chip ${filters.branch === 'all' ? 'active' : ''}`}
                  onClick={() => patchFilters({ branch: 'all' })}
                >
                  Все
                </button>
                {BRANCH_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    class={`chip ${filters.branch === option.value ? 'active' : ''}`}
                    aria-pressed={filters.branch === option.value}
                    onClick={() => patchFilters({ branch: option.value })}
                  >
                    {option.label}
                  </button>
                ))}
                <button
                  type="button"
                  class={`chip ${filters.branch === 'none' ? 'active' : ''}`}
                  onClick={() => patchFilters({ branch: 'none' })}
                >
                  Без ветки
                </button>
              </ChipRow>

              {filtersActive && (
                <div class="journal-filter-actions">
                  <span class="hint">
                    Показано {visible.length} из {items.length}
                  </span>
                  <button
                    type="button"
                    class="btn"
                    onClick={() => setFilters(defaultJournalFilters())}
                  >
                    Сбросить фильтры
                  </button>
                </div>
              )}
            </div>

            {confirmClearScans && (
              <div class="card partial-banner" role="alertdialog" aria-label="Очистка старых сканов">
                <strong>Очистить сканы старше {SCAN_MAX_AGE_DAYS} дней?</strong>
                <p class="hint">
                  Будет удалено карточек: {oldScans}. Фото удалятся, если их не использует другая
                  карточка. Отменить это нельзя.
                </p>
                <div class="camera-panel-row">
                  <button
                    type="button"
                    class="btn"
                    disabled={busy}
                    onClick={() => setConfirmClearScans(false)}
                  >
                    Отмена
                  </button>
                  <button
                    type="button"
                    class="btn danger"
                    disabled={busy}
                    onClick={() => void handleClearScans()}
                  >
                    {busy ? 'Чищу…' : 'Очистить'}
                  </button>
                </div>
              </div>
            )}

            {pending && (
              <div class="card partial-banner" role="alertdialog" aria-label="Подтверждение удаления">
                <strong>Удалить карточку?</strong>
                <p class="hint">«{pending.title}» и её фото будут удалены без возможности вернуть.</p>
                <div class="camera-panel-row">
                  <button type="button" class="btn" disabled={busy} onClick={() => setPending(null)}>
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

            {visible.length === 0 ? (
              <div class="card empty-state">
                <strong>Под фильтры ничего не подошло</strong>
                <p class="hint">Попробуй другой период, статус или сбрось фильтры.</p>
                <button type="button" class="btn" onClick={() => setFilters(defaultJournalFilters())}>
                  Сбросить фильтры
                </button>
              </div>
            ) : (
              <ul class="journal-list">
                {visible.map((item) => (
                  <li key={item.id} class="journal-entry">
                    <button
                      type="button"
                      class="journal-row"
                      onClick={() => navigate(`item/${item.id}`)}
                    >
                      <Thumb photoId={item.photoIds[0]} alt={`Фото: ${item.title}`} />
                      <span class="journal-main">
                        <span class="journal-title">{item.title}</span>
                        <span class="journal-meta">
                          {item.status}
                          {item.branch ? ` · ${BRANCH_LABEL.get(item.branch) ?? item.branch}` : ''}
                          {item.analysis?.verdict ? ` · ${item.analysis.verdict}` : ''}
                          {item.tags.length > 0 ? ` · ${item.tags.map((tag) => `#${tag}`).join(' ')}` : ''}
                        </span>
                      </span>
                      <span class="journal-price">{itemPriceLabel(item)}</span>
                    </button>
                    <button
                      type="button"
                      class="btn icon journal-delete"
                      aria-label={`Удалить карточку «${item.title}»`}
                      disabled={busy}
                      onClick={() => setPending(item)}
                    >
                      ✕
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {oldScans > 0 && !confirmClearScans && (
              <button
                type="button"
                class="btn"
                disabled={busy}
                onClick={() => setConfirmClearScans(true)}
              >
                Очистить сканы старше {SCAN_MAX_AGE_DAYS} дней ({oldScans})
              </button>
            )}
          </>
        )}
      </div>
    </section>
  );
}

function ChipRow({ label, children }: { label: string; children: ComponentChildren }) {
  return (
    <div class="chip-row">
      <span class="chip-row-label">{label}</span>
      <div class="chip-strip">{children}</div>
    </div>
  );
}

function SummaryTile({
  label,
  value,
  tone
}: {
  label: string;
  value: string;
  tone?: 'ok' | 'err';
}) {
  return (
    <div class="summary-tile">
      <span class="summary-tile-label">{label}</span>
      <span class={`summary-tile-value ${tone ?? ''}`}>{value}</span>
    </div>
  );
}

function formatHours(hours: number): string {
  if (hours <= 0) return '0';
  return Number.isInteger(hours) ? String(hours) : hours.toFixed(1).replace('.', ',');
}

function formatMb(bytes: number): string {
  return `${(bytes / 1048576).toFixed(0)} МБ`;
}
