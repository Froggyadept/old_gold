import { describe, expect, it } from 'vitest';
import type { Item } from '../src/types';
import {
  ALL_STATUSES,
  filterJournalItems,
  formatRub,
  formatRubShort,
  isOldScan,
  itemMatchesQuery,
  itemPriceLabel,
  normalizeSearchText,
  chainProgress,
  summarizeJournal,
  defaultJournalFilters,
  isFiltersActive
} from '../src/lib/journal';

function makeItem(overrides: Partial<Item> = {}): Item {
  return {
    id: overrides.id ?? 'id-1',
    createdAt: 1_000,
    updatedAt: 1_000,
    title: 'Ригонда-102',
    category: 'радиола',
    tags: ['радио', 'лампа'],
    status: 'скан',
    branch: null,
    batchId: null,
    batchIndex: null,
    photoIds: [],
    analysis: null,
    purchase: null,
    repair: null,
    sale: null,
    voiceNotes: [],
    ...overrides
  };
}

const DAY = 86_400_000;

describe('filterJournalItems', () => {
  const items = [
    makeItem({ id: 'a', title: 'Ригонда-102', status: 'скан', branch: 'реставрация', tags: ['радио'], createdAt: 20 * DAY - 10 * DAY }),
    makeItem({ id: 'b', title: 'Осциллограф С1-67', status: 'куплено', branch: 'флип', tags: ['измерения'], createdAt: 20 * DAY - 2 * DAY }),
    makeItem({ id: 'c', title: 'Вазочка', status: 'продано', branch: null, tags: ['декор'], createdAt: 20 * DAY - 1 * DAY }),
    makeItem({ id: 'd', title: 'Радиола «Восток»', status: 'скан', branch: null, tags: [], createdAt: 20 * DAY - 5 * DAY })
  ];
  const now = 20 * DAY;

  it('без фильтров возвращает всё', () => {
    expect(filterJournalItems(items, defaultJournalFilters(), now)).toHaveLength(4);
  });

  it('фильтрует по статусу', () => {
    const result = filterJournalItems(items, { ...defaultJournalFilters(), status: 'скан' }, now);
    expect(result.map((item) => item.id)).toEqual(['a', 'd']);
  });

  it('фильтрует по ветке и «без ветки»', () => {
    const flip = filterJournalItems(items, { ...defaultJournalFilters(), branch: 'флип' }, now);
    expect(flip.map((item) => item.id)).toEqual(['b']);
    const none = filterJournalItems(items, { ...defaultJournalFilters(), branch: 'none' }, now);
    expect(none.map((item) => item.id)).toEqual(['c', 'd']);
  });

  it('фильтрует по периоду: 7 дней', () => {
    const result = filterJournalItems(items, { ...defaultJournalFilters(), period: '7d' }, now);
    expect(result.map((item) => item.id).sort()).toEqual(['b', 'c', 'd']);
  });

  it('поиск идёт по названию и тегам, слова — в любом порядке', () => {
    const byTitle = filterJournalItems(items, { ...defaultJournalFilters(), query: 'ригонда' }, now);
    expect(byTitle.map((item) => item.id)).toEqual(['a']);
    const byTag = filterJournalItems(items, { ...defaultJournalFilters(), query: 'измерения' }, now);
    expect(byTag.map((item) => item.id)).toEqual(['b']);
    const words = filterJournalItems(
      items,
      { ...defaultJournalFilters(), query: 'радио 102' },
      now
    );
    expect(words.map((item) => item.id)).toEqual(['a']);
  });

  it('фильтры работают совместно', () => {
    const result = filterJournalItems(
      items,
      { status: 'скан', branch: 'none', period: '7d', query: 'восток' },
      now
    );
    expect(result.map((item) => item.id)).toEqual(['d']);
    const none = filterJournalItems(
      items,
      { status: 'скан', branch: 'none', period: '7d', query: 'ригонда' },
      now
    );
    expect(none).toHaveLength(0);
  });

  it('нормализует «ё» и регистр', () => {
    expect(normalizeSearchText('  Ёлка  МОХ ')).toBe('елка мох');
    expect(itemMatchesQuery(makeItem({ title: 'Ёлочная гирлянда' }), 'елочная')).toBe(true);
  });

  it('isFiltersActive различает пустые и активные фильтры', () => {
    expect(isFiltersActive(defaultJournalFilters())).toBe(false);
    expect(isFiltersActive({ ...defaultJournalFilters(), query: '  ' })).toBe(false);
    expect(isFiltersActive({ ...defaultJournalFilters(), status: 'скан' })).toBe(true);
    expect(isFiltersActive({ ...defaultJournalFilters(), period: '7d' })).toBe(true);
  });
});

describe('summarizeJournal', () => {
  const items = [
    makeItem({ id: '1', status: 'продано', purchase: { priceRub: 500, date: '', place: '' }, repair: { plan: [], parts: [{ name: 'Лампа', source: 'купить', costRub: 300 }], hours: 2 }, sale: { targetRub: 3000, actualRub: 2500, date: '', channel: '' } }),
    makeItem({ id: '2', status: 'в ремонте', purchase: { priceRub: 1000, date: '', place: '' }, repair: { plan: [], parts: [], hours: 1.5 }, sale: null }),
    makeItem({ id: '3', status: 'скан' }),
    makeItem({ id: '4', status: 'мимо', purchase: { priceRub: 0, date: '', place: '' } }),
    makeItem({ id: '5', status: 'скан', sale: { targetRub: 900, actualRub: 0, date: '', channel: '' } })
  ];

  it('считает потраченное, выручку, часы и статусы', () => {
    const summary = summarizeJournal(items);
    expect(summary.count).toBe(5);
    expect(summary.purchaseRub).toBe(1500);
    expect(summary.partsRub).toBe(300);
    expect(summary.spentRub).toBe(1800);
    expect(summary.earnedRub).toBe(2500);
    expect(summary.hours).toBe(3.5);
    expect(summary.byStatus['скан']).toBe(2);
    expect(summary.byStatus['продано']).toBe(1);
    expect(summary.byStatus['в ремонте']).toBe(1);
    expect(summary.byStatus['мимо']).toBe(1);
    expect(summary.byStatus['готово']).toBe(0);
  });

  it('пустой журнал — нули, все статусы на месте', () => {
    const summary = summarizeJournal([]);
    expect(summary.spentRub).toBe(0);
    for (const status of ALL_STATUSES) expect(summary.byStatus[status]).toBe(0);
  });

  it('отрицательные и нечисловые суммы игнорируются', () => {
    const bad = makeItem({
      purchase: { priceRub: -100, date: '', place: '' },
      repair: { plan: [], parts: [{ name: 'x', source: 'донор', costRub: Number.NaN }], hours: -1 },
      sale: { targetRub: 0, actualRub: -5, date: '', channel: '' }
    });
    const summary = summarizeJournal([bad]);
    expect(summary.spentRub).toBe(0);
    expect(summary.earnedRub).toBe(0);
    expect(summary.hours).toBe(0);
  });
});

describe('статус-цепочка, цены и сроки', () => {
  it('индекс статуса в цепочке', () => {
    expect(chainProgress('скан')).toBe(0);
    expect(chainProgress('продано')).toBe(5);
    expect(chainProgress('мимо')).toBe(-1);
  });

  it('isOldScan — только скан старше 14 дней', () => {
    const now = 30 * DAY;
    expect(isOldScan(makeItem({ status: 'скан', createdAt: 1 * DAY }), now)).toBe(true);
    expect(isOldScan(makeItem({ status: 'скан', createdAt: 20 * DAY }), now)).toBe(false);
    expect(isOldScan(makeItem({ status: 'куплено', createdAt: 1 * DAY }), now)).toBe(false);
  });

  it('itemPriceLabel: продажа → покупка → цель → оценка', () => {
    const sold = makeItem({ sale: { targetRub: 3000, actualRub: 2500, date: '', channel: '' }, purchase: { priceRub: 500, date: '', place: '' } });
    expect(itemPriceLabel(sold)).toBe('2\u00A0500 ₽');
    const bought = makeItem({ purchase: { priceRub: 500, date: '', place: '' } });
    expect(itemPriceLabel(bought)).toBe('500 ₽');
    const target = makeItem({ sale: { targetRub: 3000, actualRub: 0, date: '', channel: '' } });
    expect(itemPriceLabel(target)).toBe('цель 3\u00A0000 ₽');
    const assessed = makeItem({
      analysis: {
        profile: 'universal', model: 'm', raw: '', confidence: 0.8, verdict: 'присмотреться', createdAt: 0,
        parsed: { index: 1, name: 'x', verdict: 'присмотреться', spoken_summary: '', confidence: 0.8, price_rub: { likely: 1200 } }
      }
    });
    expect(itemPriceLabel(assessed)).toBe('≈ 1\u00A0200 ₽');
    expect(itemPriceLabel(makeItem())).toBe('');
  });

  it('formatRub и formatRubShort', () => {
    expect(formatRub(2500)).toBe('2\u00A0500 ₽');
    expect(formatRubShort(12500)).toBe('12\u00A0500 ₽');
    expect(formatRubShort(125000)).toBe('125 тыс. ₽');
    expect(formatRubShort(1_250_000)).toBe('1,3 млн ₽');
    expect(formatRubShort(0)).toBe('0 ₽');
  });
});
