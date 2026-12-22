import { useCallback, useEffect, useMemo, useState } from 'preact/hooks';
import type { AppSettings, Item } from '../types';
import { db } from '../lib/db';
import { refineItem, rescanBatch } from '../lib/refine';
import { navigate } from '../router';

interface Props {
  itemId?: string;
  settings: AppSettings;
  onToast: (text: string, kind?: 'info' | 'ok' | 'err') => void;
}

function confidencePct(value: number | null | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value * 100)));
}

function asString(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

function asList(value: unknown): string[] {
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

/** Карточка предмета: разбор, вердикт, confidence, группа, сырой JSON. */
export function ItemScreen({ itemId, settings, onToast }: Props) {
  const [item, setItem] = useState<Item | null>(null);
  const [batch, setBatch] = useState<Item[]>([]);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [rawOpen, setRawOpen] = useState(false);

  const load = useCallback(async (id: string | undefined) => {
    setLoading(true);
    const found = id ? await db.items.get(id) : undefined;
    setItem(found ?? null);
    if (found?.batchId) {
      const group = await db.items.where('batchId').equals(found.batchId).toArray();
      group.sort((a, b) => (a.batchIndex ?? 0) - (b.batchIndex ?? 0));
      setBatch(group);
    } else {
      setBatch(found ? [found] : []);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load(itemId);
  }, [itemId, load]);

  // Фото предмета: берём блоб из photos и держим object URL, пока открыт экран.
  useEffect(() => {
    let url: string | null = null;
    let alive = true;
    (async () => {
      const photoId = item?.photoIds[0];
      if (!photoId) {
        setPhotoUrl(null);
        return;
      }
      const photo = await db.photos.get(photoId);
      if (!photo?.blob || !alive) return;
      url = URL.createObjectURL(photo.blob);
      setPhotoUrl(url);
    })();
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
      setPhotoUrl(null);
    };
  }, [item?.id, item?.photoIds]);

  const parsed = item?.analysis?.parsed as Record<string, unknown> | null | undefined;
  const confidence = confidencePct(
    item?.analysis?.confidence ?? (parsed?.confidence as number | undefined)
  );
  const verdict = item?.analysis?.verdict ?? '';
  const profile = item?.analysis?.profile ?? 'universal';
  const spoken = useMemo(() => asString(parsed?.spoken_summary), [parsed]);
  const title = item?.title ?? 'Предмет';

  const handleRefine = async () => {
    if (!item || busy) return;
    setBusy(true);
    try {
      const outcome = await refineItem(settings, item);
      if (outcome.error) {
        onToast(outcome.error, 'err');
      } else {
        onToast(
          outcome.partial
            ? 'Уточнил, но ответ не по схеме — смотри сырой JSON'
            : 'Уточнил по одиночному кропу',
          outcome.partial ? 'info' : 'ok'
        );
        await load(item.id);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRescan = async () => {
    if (!item?.batchId || busy) return;
    setBusy(true);
    try {
      const mode = batch.length > 1 && settings.analysisMode === 'collage' ? 'collage' : 'single';
      const outcome = await rescanBatch(settings, item.batchId, mode);
      if (outcome.error) {
        onToast(outcome.error, 'err');
      } else {
        onToast(
          outcome.partial ? 'Переспросил, ответ частичный' : 'Переспросил — разбор обновлён',
          outcome.partial ? 'info' : 'ok'
        );
        await load(item.id);
      }
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <section class="screen">
        <header class="screen-header">
          <button type="button" class="btn" onClick={() => navigate('journal')}>
            Назад
          </button>
          <h1 class="screen-title">Загрузка…</h1>
        </header>
        <div class="screen-content">
          <div class="card empty-state">Читаю карточку…</div>
        </div>
      </section>
    );
  }

  if (!item) {
    return (
      <section class="screen">
        <header class="screen-header">
          <button type="button" class="btn" onClick={() => navigate('journal')}>
            Назад
          </button>
          <h1 class="screen-title">Предмет не найден</h1>
        </header>
        <div class="screen-content">
          <div class="card empty-state">
            <strong>Карточка потерялась</strong>
            <p class="hint">Возможно, журнал чистили на другом устройстве.</p>
            <button type="button" class="btn" onClick={() => navigate('camera')}>
              К камере
            </button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section class="screen">
      <header class="screen-header">
        <button type="button" class="btn" onClick={() => navigate('journal')}>
          Назад
        </button>
        <h1 class="screen-title">{title}</h1>
        <span class={`badge ${verdict === 'мимо' ? 'err' : verdict === 'присмотреться' ? 'ok' : ''}`}>
          {verdict || 'без вердикта'}
        </span>
      </header>

      <div class="screen-content">
        {batch.length > 1 && (
          <div class="batch-strip" role="group" aria-label="Предметы из одной съёмки">
            {batch.map((entry, index) => (
              <button
                key={entry.id}
                type="button"
                class={`batch-chip ${entry.id === item.id ? 'active' : ''}`}
                onClick={() => navigate(`item/${entry.id}`)}
              >
                {index + 1}
              </button>
            ))}
          </div>
        )}

        {photoUrl && (
          <figure class="item-photo">
            <img src={photoUrl} alt={`Фото: ${title}`} />
          </figure>
        )}

        {item.analysis?.partial && (
          <div class="card partial-banner">
            <strong>Частичный разбор — ответ модели не по схеме</strong>
            <p class="hint">
              Показано то, что удалось прочитать. Сырой ответ модели — в блоке ниже.
            </p>
            {item.analysis.issues && item.analysis.issues.length > 0 && (
              <ul class="item-list">
                {item.analysis.issues.slice(0, 4).map((issue, index) => (
                  <li key={`issue-${index}`}>{issue}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {item.analysis?.parsed && confidence > 0 && (
          <div class="card">
            <div class="confidence-row">
              <span class="hint">Уверенность</span>
              <span class="hint">{confidence}%</span>
            </div>
            <div class="confidence-bar" aria-hidden="true">
              <span style={{ width: `${confidence}%` }} />
            </div>
          </div>
        )}

        {parsed ? (
          <>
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
              <Field
                label="Редкость"
                value={(parsed.rarity as { level?: unknown } | undefined)?.level}
              />
              <Field label="Донорская ценность" value={parsed.donor_value} />
              <Field label="BT-мод" value={parsed.bt_mod_difficulty} />
              <PriceRow label="Цена" price={parsed.price_rub} />
              <PriceRow label="Рабочий" price={parsed.price_working_rub} />
              <PriceRow label="Нерабочий" price={parsed.price_broken_rub} />
            </div>

            {spoken && (
              <div class="card">
                <span class="field-label">Как сказать голосом</span>
                <p class="spoken">{spoken}</p>
              </div>
            )}

            <div class="card">
              <ListBlock label="Красные флаги" items={asList(parsed.red_flags)} />
              <ListBlock label="Проверить за 30 секунд" items={asList(parsed.check_30s)} />
              <ListBlock label="Спросить продавца" items={asList(parsed.ask_seller)} />
              <ListBlock label="Типовые болячки" items={asList(parsed.typical_defects)} />
              <ListBlock label="Признаки «не брать»" items={asList(parsed.dont_buy_signs)} />
            </div>
          </>
        ) : (
          <div class="card empty-state">
            <strong>Разбора пока нет</strong>
            <p class="hint">Этот предмет ещё не разбирали моделью.</p>
          </div>
        )}

        {item.analysis?.raw && (
          <details class="accordion">
            <summary>
              <span>Сырой ответ модели</span>
              <span class="badge">JSON</span>
            </summary>
            <div class="accordion-body">
              <button type="button" class="btn" onClick={() => setRawOpen((v) => !v)}>
                {rawOpen ? 'Свернуть' : 'Показать текст'}
              </button>
              {rawOpen && <pre class="raw-json">{item.analysis.raw}</pre>}
            </div>
          </details>
        )}

        <div class="camera-panel-row">
          <button type="button" class="btn" disabled={busy} onClick={() => void handleRescan()}>
            {busy ? 'Думаю…' : 'Переспросить'}
          </button>
          <button
            type="button"
            class="btn primary"
            disabled={busy || item.photoIds.length === 0}
            onClick={() => void handleRefine()}
          >
            Уточнить по одному
          </button>
        </div>

        <button type="button" class="btn" onClick={() => navigate('camera')}>
          Вернуться к камере
        </button>
      </div>
    </section>
  );
}
