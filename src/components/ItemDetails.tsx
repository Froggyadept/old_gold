import type { } from '../types';

export function asString(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

export function asList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((entry) => asString(entry)).filter(Boolean);
}

function PriceRow({ label, price }: { label: string; price: unknown }) {
  if (!price || typeof price !== 'object') return null;
  const p = price as { low?: unknown; likely?: unknown; high?: unknown; basis?: unknown };
  const low = asString(p.low);
  const likely = asString(p.likely);
  const high = asString(p.high);
  if (!low && !likely && !high) return null;
  return (
    <p class="hint">
      {label}: {low || '—'}–{high || '—'} ₽, вероятно {likely || '—'} ₽
      {asString(p.basis) ? ` · ${asString(p.basis)}` : ''}
    </p>
  );
}

function Field({ label, value }: { label: string; value: unknown }) {
  const text = asString(value);
  if (!text) return null;
  return (
    <p class="hint">
      <strong>{label}:</strong> {text}
    </p>
  );
}

function ListBlock({ label, items }: { label: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div>
      <p class="hint">
        <strong>{label}:</strong>
      </p>
      <ul class="item-list">
        {items.map((entry, index) => (
          <li key={`${label}-${index}`}>{entry}</li>
        ))}
      </ul>
    </div>
  );
}

/** Поля разбора для обоих профилей: universal и radio. */
export function ItemFields({
  parsed,
  profile
}: {
  parsed: Record<string, unknown>;
  profile: string;
}) {
  return (
    <div class="card">
      <span class="field-label">
        Разбор · {profile === 'radio' ? 'Радио' : 'Универсальный'}
      </span>
      <Field label="Категория" value={parsed.category} />
      <Field label="Бренд" value={parsed.brand} />
      <Field label="Модель" value={parsed.model} />
      <Field label="Год" value={parsed.year_estimate} />
      <Field label="Тип" value={parsed.type} />
      <Field label="Описание" value={parsed.description} />
      <Field label="Состояние" value={parsed.condition_from_photo} />
      <Field label="Редкость" value={(parsed.rarity as { level?: unknown } | undefined)?.level} />
      <Field
        label="Ветка"
        value={(parsed.branch_recommendation as { branch?: unknown } | undefined)?.branch}
      />
      <Field
        label="Почему так"
        value={(parsed.branch_recommendation as { rationale?: unknown } | undefined)?.rationale}
      />
      <Field label="Донорская ценность" value={parsed.donor_value} />
      <Field label="BT-мод" value={parsed.bt_mod_difficulty} />
      <PriceRow label="Цена" price={parsed.price_rub} />
      <PriceRow label="Рабочий" price={parsed.price_working_rub} />
      <PriceRow label="Нерабочий" price={parsed.price_broken_rub} />
    </div>
  );
}

/** Списки-чеклисты: красные флаги, проверки, вопросы продавцу. */
export function ItemLists({ parsed }: { parsed: Record<string, unknown> }) {
  return (
    <div class="card">
      <ListBlock label="Красные флаги" items={asList(parsed.red_flags)} />
      <ListBlock label="Проверить за 30 секунд" items={asList(parsed.check_30s)} />
      <ListBlock label="Спросить продавца" items={asList(parsed.ask_seller)} />
      <ListBlock label="Типовые болячки" items={asList(parsed.typical_defects)} />
      <ListBlock label="Признаки «не брать»" items={asList(parsed.dont_buy_signs)} />
    </div>
  );
}
