import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { Item, ItemBranch, ItemStatus, RepairPart } from '../types';
import { db } from '../lib/db';
import {
  BRANCH_OPTIONS,
  PART_SOURCES,
  STATUS_FLOW,
  formatRub
} from '../lib/journal';

interface Props {
  item: Item;
  onSaved: (updated: Item) => void;
}

interface Draft {
  status: ItemStatus;
  branch: ItemBranch;
  tagsText: string;
  purchase: { priceRub: number; date: string; place: string };
  repair: { planText: string; parts: RepairPart[]; hours: number };
  sale: { targetRub: number; actualRub: number; date: string; channel: string };
}

const SAVE_DELAY_MS = 500;

function toDraft(item: Item): Draft {
  return {
    status: item.status,
    branch: item.branch ?? null,
    tagsText: (item.tags ?? []).join(', '),
    purchase: {
      priceRub: item.purchase?.priceRub ?? 0,
      date: item.purchase?.date ?? '',
      place: item.purchase?.place ?? ''
    },
    repair: {
      planText: (item.repair?.plan ?? []).join('\n'),
      parts: (item.repair?.parts ?? []).map((part) => ({ ...part })),
      hours: item.repair?.hours ?? 0
    },
    sale: {
      targetRub: item.sale?.targetRub ?? 0,
      actualRub: item.sale?.actualRub ?? 0,
      date: item.sale?.date ?? '',
      channel: item.sale?.channel ?? ''
    }
  };
}

function toItemFields(draft: Draft): Pick<
  Item,
  'status' | 'branch' | 'tags' | 'purchase' | 'repair' | 'sale'
> {
  const plan = draft.repair.planText
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const parts = draft.repair.parts
    .map((part) => ({
      name: part.name.trim(),
      source: part.source,
      costRub: sanitizeNumber(part.costRub)
    }))
    .filter((part) => part.name !== '' || part.costRub > 0);
  const purchaseEmpty =
    sanitizeNumber(draft.purchase.priceRub) === 0 &&
    draft.purchase.date === '' &&
    draft.purchase.place.trim() === '';
  const repairEmpty = plan.length === 0 && parts.length === 0 && sanitizeNumber(draft.repair.hours) === 0;
  const saleEmpty =
    sanitizeNumber(draft.sale.targetRub) === 0 &&
    sanitizeNumber(draft.sale.actualRub) === 0 &&
    draft.sale.date === '' &&
    draft.sale.channel.trim() === '';

  return {
    status: draft.status,
    branch: draft.branch,
    tags: draft.tagsText
      .split(',')
      .map((tag) => tag.trim().replace(/^#/, ''))
      .filter(Boolean),
    purchase: purchaseEmpty
      ? null
      : {
          priceRub: sanitizeNumber(draft.purchase.priceRub),
          date: draft.purchase.date,
          place: draft.purchase.place.trim()
        },
    repair: repairEmpty
      ? null
      : {
          plan,
          parts,
          hours: sanitizeNumber(draft.repair.hours)
        },
    sale: saleEmpty
      ? null
      : {
          targetRub: sanitizeNumber(draft.sale.targetRub),
          actualRub: sanitizeNumber(draft.sale.actualRub),
          date: draft.sale.date,
          channel: draft.sale.channel.trim()
        }
  };
}

function sanitizeNumber(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Поля журнала на карточке (ТЗ §7.3, M5): статус-цепочка, ветка, теги,
 * покупка/ремонт/продажа. Сохраняются сами через 500 мс после последней
 * правки; перед записью перечитываем карточку из базы, чтобы не затереть
 * свежий разбор или заметку, пришедшие за это время.
 */
export function ItemJournalFields({ item, onSaved }: Props) {
  const [draft, setDraft] = useState<Draft>(() => toDraft(item));
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);

  const draftRef = useRef(draft);
  const itemIdRef = useRef(item.id);
  const dirtyRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const aliveRef = useRef(true);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  const flush = useCallback(async () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (!dirtyRef.current) return;
    dirtyRef.current = false;
    const id = itemIdRef.current;
    const fields = toItemFields(draftRef.current);
    setSaving(true);
    try {
      const fresh = await db.items.get(id);
      if (!fresh) return;
      const updated: Item = {
        ...fresh,
        ...fields,
        // updatedAt обязан вырасти, иначе импорт решит, что карточка старая
        updatedAt: Math.max(Date.now(), fresh.updatedAt + 1)
      };
      await db.items.put(updated);
      if (aliveRef.current) {
        setSavedAt(updated.updatedAt);
        setSaving(false);
      }
      onSavedRef.current(updated);
    } catch {
      // Не смогли записать — вернём флаг, следующая правка попробует снова
      dirtyRef.current = true;
      if (aliveRef.current) setSaving(false);
    }
  }, []);

  const schedule = useCallback(() => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      void flush();
    }, SAVE_DELAY_MS);
  }, [flush]);

  const change = useCallback(
    (patch: Partial<Draft>) => {
      dirtyRef.current = true;
      const next = { ...draftRef.current, ...patch };
      draftRef.current = next;
      setDraft(next);
      schedule();
    },
    [schedule]
  );

  // Перешли на другую карточку (полоса «1 2 3») — дописываем старую и
  // начинаем черновик с новой.
  useEffect(() => {
    if (itemIdRef.current === item.id) return;
    void flush();
    itemIdRef.current = item.id;
    dirtyRef.current = false;
    const next = toDraft(item);
    draftRef.current = next;
    setDraft(next);
    setSavedAt(null);
    setSaving(false);
  }, [item.id, flush]);

  // Уход с экрана: не теряем последнюю правку, даже если 500 мс не прошли.
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (dirtyRef.current) void flush();
    };
  }, [flush]);

  // Все правки читают самый свежий черновик из draftRef, а не из замыкания
  // рендера: иначе два изменения до перерисовки (два поля подряд) затирали
  // бы друг друга старым снимком.
  const changePurchase = (patch: Partial<Draft['purchase']>) =>
    change({ purchase: { ...draftRef.current.purchase, ...patch } });
  const changeRepair = (patch: Partial<Draft['repair']>) =>
    change({ repair: { ...draftRef.current.repair, ...patch } });
  const changeSale = (patch: Partial<Draft['sale']>) =>
    change({ sale: { ...draftRef.current.sale, ...patch } });

  const updatePart = (index: number, patch: Partial<RepairPart>) => {
    const parts = draftRef.current.repair.parts.map((part, i) =>
      i === index ? { ...part, ...patch } : part
    );
    changeRepair({ parts });
  };
  const addPart = () =>
    changeRepair({
      parts: [...draftRef.current.repair.parts, { name: '', source: 'купить', costRub: 0 }]
    });
  const removePart = (index: number) =>
    changeRepair({ parts: draftRef.current.repair.parts.filter((_, i) => i !== index) });

  const setStatus = (status: ItemStatus) => change({ status });
  const setSold = (sold: boolean) => {
    if (sold) change({ status: 'продано' });
    else if (draft.status === 'продано') change({ status: 'готово' });
  };

  const partsTotal = draft.repair.parts.reduce((sum, part) => sum + sanitizeNumber(part.costRub), 0);
  const spent = sanitizeNumber(draft.purchase.priceRub) + partsTotal;
  const profit = sanitizeNumber(draft.sale.actualRub) - spent;
  const sold = draft.status === 'продано';

  return (
    <>
      <div class="card journal-fields">
        <div class="journal-fields-head">
          <span class="field-label">Мои поля</span>
          <span class="save-state" aria-live="polite">
            {saving
              ? 'Сохраняю…'
              : savedAt
                ? `Сохранено в ${new Date(savedAt).toLocaleTimeString('ru-RU', {
                    hour: '2-digit',
                    minute: '2-digit'
                  })}`
                : 'Правки сохраняются сами'}
          </span>
        </div>

        <div>
          <span class="field-label">Статус</span>
          <div class="status-chain" role="group" aria-label="Статус предмета">
            {STATUS_FLOW.map((status, index) => {
              const currentIndex = STATUS_FLOW.indexOf(draft.status);
              const done = currentIndex >= index;
              return (
                <button
                  key={status}
                  type="button"
                  class={`status-step ${draft.status === status ? 'active' : ''} ${
                    done ? 'done' : ''
                  }`}
                  aria-pressed={draft.status === status}
                  onClick={() => setStatus(status)}
                >
                  <span class="status-step-dot" aria-hidden="true" />
                  {status}
                </button>
              );
            })}
            <button
              type="button"
              class={`status-step skip ${draft.status === 'мимо' ? 'active' : ''}`}
              aria-pressed={draft.status === 'мимо'}
              onClick={() => setStatus('мимо')}
            >
              <span class="status-step-dot" aria-hidden="true" />
              мимо
            </button>
          </div>
        </div>

        <label class="field">
          <span class="field-label">Ветка монетизации</span>
          <select
            value={draft.branch ?? ''}
            onChange={(e) => change({ branch: (e.currentTarget.value || null) as ItemBranch })}
          >
            <option value="">Не выбрана</option>
            {BRANCH_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>

        <label class="field">
          <span class="field-label">Теги (через запятую — по ним ищет журнал)</span>
          <input
            type="text"
            value={draft.tagsText}
            placeholder="радиола, лампа, донор"
            autocomplete="off"
            onInput={(e) => change({ tagsText: e.currentTarget.value })}
          />
        </label>
      </div>

      <details class="accordion journal-money" open={false}>
        <summary>
          <span>Покупка, ремонт, продажа</span>
          <span class="badge">
            {spent > 0 ? `вложено ${formatRub(spent)}` : 'заполнить'}
          </span>
        </summary>
        <div class="accordion-body">
          <div class="field-group">
            <span class="field-group-title">Покупка</span>
            <div class="row">
              <label class="field">
                <span class="field-label">Цена, ₽</span>
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  value={draft.purchase.priceRub || ''}
                  placeholder="0"
                  onInput={(e) =>
                    changePurchase({ priceRub: Math.max(0, Number(e.currentTarget.value) || 0) })
                  }
                />
              </label>
              <label class="field">
                <span class="field-label">Дата</span>
                <input
                  type="date"
                  value={draft.purchase.date}
                  onInput={(e) => changePurchase({ date: e.currentTarget.value })}
                />
              </label>
            </div>
            <label class="field">
              <span class="field-label">Место</span>
              <input
                type="text"
                value={draft.purchase.place}
                placeholder="Барахолка, Авито, знакомый…"
                autocomplete="off"
                onInput={(e) => changePurchase({ place: e.currentTarget.value })}
              />
            </label>
          </div>

          <div class="field-group">
            <span class="field-group-title">Ремонт</span>
            <label class="field">
              <span class="field-label">План работ (по строке на шаг)</span>
              <textarea
                value={draft.repair.planText}
                placeholder={'Заменить электролиты\nПромыть переключатель\nПроверить анодное напряжение'}
                onInput={(e) => changeRepair({ planText: e.currentTarget.value })}
              />
            </label>

            <div class="parts">
              {draft.repair.parts.map((part, index) => (
                <div class="part-row" key={index}>
                  <input
                    type="text"
                    class="part-name"
                    value={part.name}
                    placeholder="Деталь"
                    aria-label={`Название детали ${index + 1}`}
                    autocomplete="off"
                    onInput={(e) => updatePart(index, { name: e.currentTarget.value })}
                  />
                  <select
                    class="part-source"
                    value={part.source}
                    aria-label={`Источник детали ${index + 1}`}
                    onChange={(e) =>
                      updatePart(index, { source: e.currentTarget.value as RepairPart['source'] })
                    }
                  >
                    {PART_SOURCES.map((source) => (
                      <option key={source.value} value={source.value}>
                        {source.label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    class="part-cost"
                    inputMode="decimal"
                    min={0}
                    value={part.costRub || ''}
                    placeholder="₽"
                    aria-label={`Цена детали ${index + 1}`}
                    onInput={(e) =>
                      updatePart(index, { costRub: Math.max(0, Number(e.currentTarget.value) || 0) })
                    }
                  />
                  <button
                    type="button"
                    class="btn icon part-remove"
                    aria-label={`Убрать деталь ${index + 1}`}
                    onClick={() => removePart(index)}
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
            <button type="button" class="btn" onClick={addPart}>
              + Деталь
            </button>

            <label class="field">
              <span class="field-label">Часов на ремонт</span>
              <input
                type="number"
                inputMode="decimal"
                min={0}
                step={0.5}
                value={draft.repair.hours || ''}
                placeholder="0"
                onInput={(e) =>
                  changeRepair({ hours: Math.max(0, Number(e.currentTarget.value) || 0) })
                }
              />
            </label>
          </div>

          <div class="field-group">
            <span class="field-group-title">Продажа</span>
            <label class="field-inline">
              <span>Продан</span>
              <input
                type="checkbox"
                checked={sold}
                onChange={(e) => setSold(e.currentTarget.checked)}
              />
            </label>
            <div class="row">
              <label class="field">
                <span class="field-label">Цель, ₽</span>
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  value={draft.sale.targetRub || ''}
                  placeholder="0"
                  onInput={(e) =>
                    changeSale({ targetRub: Math.max(0, Number(e.currentTarget.value) || 0) })
                  }
                />
              </label>
              <label class="field">
                <span class="field-label">Продано за, ₽</span>
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  value={draft.sale.actualRub || ''}
                  placeholder="0"
                  onInput={(e) =>
                    changeSale({ actualRub: Math.max(0, Number(e.currentTarget.value) || 0) })
                  }
                />
              </label>
            </div>
            <div class="row">
              <label class="field">
                <span class="field-label">Дата продажи</span>
                <input
                  type="date"
                  value={draft.sale.date}
                  onInput={(e) => changeSale({ date: e.currentTarget.value })}
                />
              </label>
              <label class="field">
                <span class="field-label">Канал</span>
                <input
                  type="text"
                  value={draft.sale.channel}
                  placeholder="Авито, Юла, знакомый…"
                  autocomplete="off"
                  onInput={(e) => changeSale({ channel: e.currentTarget.value })}
                />
              </label>
            </div>
          </div>

          <div class="money-total">
            <span>Вложено: {formatRub(spent)}</span>
            {sold && (
              <span class={profit >= 0 ? 'money-plus' : 'money-minus'}>
                Прибыль: {profit >= 0 ? '+' : '−'}
                {formatRub(Math.abs(profit))}
              </span>
            )}
          </div>
        </div>
      </details>
    </>
  );
}
