import type { Item, ItemBranch, ItemStatus } from '../types';

/**
 * Логика журнала (M5): фильтры, поиск, сводка, статус-цепочка.
 * Всё здесь — чистые функции без IndexedDB и DOM, чтобы их можно было
 * прогнать unit-тестами (ТЗ §13, M5).
 */

/** Цепочка статусов по ТЗ §7.3: скан → шортлист → куплено → в ремонте → готово → продано. */
export const STATUS_FLOW: readonly ItemStatus[] = [
  'скан',
  'шортлист',
  'куплено',
  'в ремонте',
  'готово',
  'продано'
];

/** «мимо» стоит в стороне от цепочки: это не этап, а отказ. */
export const ALL_STATUSES: readonly ItemStatus[] = [...STATUS_FLOW, 'мимо'];

export const BRANCH_OPTIONS: readonly { value: Exclude<ItemBranch, null>; label: string }[] = [
  { value: 'флип', label: 'Флип' },
  { value: 'реставрация', label: 'Реставрация' },
  { value: 'bt-апгрейд', label: 'BT-апгрейд' },
  { value: 'мимо', label: 'Мимо' }
];

export const PART_SOURCES: readonly { value: 'купить' | 'печать' | 'донор'; label: string }[] = [
  { value: 'купить', label: 'Купить' },
  { value: 'печать', label: 'Печать' },
  { value: 'донор', label: 'Донор' }
];

export const SCAN_MAX_AGE_DAYS = 14;
const DAY_MS = 86_400_000;

export type PeriodFilter = 'all' | '7d' | '30d';

export const PERIOD_OPTIONS: readonly {
  value: PeriodFilter;
  label: string;
  days: number | null;
}[] = [
  { value: 'all', label: 'Всё время', days: null },
  { value: '7d', label: '7 дней', days: 7 },
  { value: '30d', label: '30 дней', days: 30 }
];

export type BranchFilter = 'all' | 'none' | Exclude<ItemBranch, null>;

export interface JournalFilters {
  status: ItemStatus | 'all';
  branch: BranchFilter;
  period: PeriodFilter;
  query: string;
}

export function defaultJournalFilters(): JournalFilters {
  return { status: 'all', branch: 'all', period: 'all', query: '' };
}

export function isFiltersActive(filters: JournalFilters): boolean {
  return (
    filters.status !== 'all' ||
    filters.branch !== 'all' ||
    filters.period !== 'all' ||
    filters.query.trim() !== ''
  );
}

/** Приводит строку к виду для поиска: регистр, «ё» → «е», лишние пробелы. */
export function normalizeSearchText(text: string): string {
  return text.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
}

/**
 * Поиск по названию и тегам. Запрос режется на слова — подходят все слова
 * в любом порядке («радио ригонда» найдёт «Ригонда-102 · радиола»).
 */
export function itemMatchesQuery(item: Item, query: string): boolean {
  const q = normalizeSearchText(query);
  if (!q) return true;
  const haystack = [item.title, ...(item.tags ?? [])].map(normalizeSearchText).join(' ');
  return q.split(' ').every((word) => haystack.includes(word));
}

/** Период считается по дате появления карточки в журнале (createdAt). */
export function periodCutoff(period: PeriodFilter, now: number): number | null {
  const found = PERIOD_OPTIONS.find((option) => option.value === period);
  if (!found || found.days === null) return null;
  return now - found.days * DAY_MS;
}

/** Все фильтры применяются совместно: статус И ветка И период И поиск. */
export function filterJournalItems(
  items: readonly Item[],
  filters: JournalFilters,
  now: number = Date.now()
): Item[] {
  const cutoff = periodCutoff(filters.period, now);
  return items.filter((item) => {
    if (filters.status !== 'all' && item.status !== filters.status) return false;
    if (filters.branch === 'none') {
      if (item.branch !== null) return false;
    } else if (filters.branch !== 'all' && item.branch !== filters.branch) {
      return false;
    }
    if (cutoff !== null && item.createdAt < cutoff) return false;
    return itemMatchesQuery(item, filters.query);
  });
}

export type StatusCounts = Record<ItemStatus, number>;

export interface JournalSummary {
  /** Всего карточек в выборке. */
  count: number;
  /** Потрачено = покупки + детали ремонта. */
  spentRub: number;
  purchaseRub: number;
  partsRub: number;
  /** Выручка по фактическим продажам. */
  earnedRub: number;
  hours: number;
  byStatus: StatusCounts;
}

function positive(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

function emptyStatusCounts(): StatusCounts {
  return {
    скан: 0,
    шортлист: 0,
    куплено: 0,
    'в ремонте': 0,
    готово: 0,
    продано: 0,
    мимо: 0
  };
}

/** Сводка сверху журнала: потрачено, часов, выручено, штук по статусам. */
export function summarizeJournal(items: readonly Item[]): JournalSummary {
  const byStatus = emptyStatusCounts();
  let purchaseRub = 0;
  let partsRub = 0;
  let earnedRub = 0;
  let hours = 0;

  for (const item of items) {
    byStatus[item.status] = (byStatus[item.status] ?? 0) + 1;
    purchaseRub += positive(item.purchase?.priceRub);
    for (const part of item.repair?.parts ?? []) partsRub += positive(part.costRub);
    earnedRub += positive(item.sale?.actualRub);
    hours += positive(item.repair?.hours);
  }

  return {
    count: items.length,
    spentRub: purchaseRub + partsRub,
    purchaseRub,
    partsRub,
    earnedRub,
    hours,
    byStatus
  };
}

/** Индекс статуса в цепочке; у «мимо» и неизвестного — -1. */
export function chainProgress(status: ItemStatus): number {
  return STATUS_FLOW.indexOf(status);
}

/** Скан старше N дней — кандидат на «Очистить сканы». */
export function isOldScan(
  item: Item,
  now: number = Date.now(),
  days: number = SCAN_MAX_AGE_DAYS
): boolean {
  return item.status === 'скан' && item.createdAt < now - days * DAY_MS;
}

/** Цена из разбора модели (вероятная), если владелец ещё не вписал свою. */
export function analysisPriceLikely(item: Item): number {
  const parsed = item.analysis?.parsed as
    | (Record<string, unknown> & {
        price_rub?: { likely?: unknown };
        price_working_rub?: { likely?: unknown };
      })
    | null
    | undefined;
  if (!parsed) return 0;
  return positive(parsed.price_rub?.likely) || positive(parsed.price_working_rub?.likely);
}

export function formatRub(value: number): string {
  if (!Number.isFinite(value)) return '—';
  return `${new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 }).format(Math.round(value))} ₽`;
}

/** Короткая запись крупных сумм для плиток сводки: «12,5 тыс. ₽», «1,2 млн ₽». */
export function formatRubShort(value: number): string {
  if (!Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  if (abs >= 1_000_000) {
    const millions = value / 1_000_000;
    return `${millions.toFixed(abs >= 10_000_000 ? 0 : 1).replace('.', ',')} млн ₽`;
  }
  if (abs >= 100_000) return `${Math.round(value / 1000)} тыс. ₽`;
  return formatRub(value);
}

/**
 * Цена в строке журнала. Приоритет: факт продажи → покупка → цель →
 * вероятная цена из разбора. Пустая строка, если цен нет вовсе.
 */
export function itemPriceLabel(item: Item): string {
  const actual = positive(item.sale?.actualRub);
  if (actual > 0) return formatRub(actual);
  const purchase = positive(item.purchase?.priceRub);
  if (purchase > 0) return formatRub(purchase);
  const target = positive(item.sale?.targetRub);
  if (target > 0) return `цель ${formatRub(target)}`;
  const likely = analysisPriceLikely(item);
  if (likely > 0) return `≈ ${formatRub(likely)}`;
  return '';
}
