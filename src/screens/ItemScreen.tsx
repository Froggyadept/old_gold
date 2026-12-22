import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { AppSettings, Item } from '../types';
import { db } from '../lib/db';
import { refineItem, rescanBatch } from '../lib/refine';
import { addVoiceNote, askAboutItem } from '../lib/ask';
import { buildItemSpeech, takeResultSpeech } from '../lib/voice';
import { usePtt } from '../components/usePtt';
import { VoiceDock } from '../components/VoiceDock';
import { ItemFields, ItemLists, asString } from '../components/ItemDetails';
import { ItemJournalFields } from '../components/ItemJournalFields';
import { navigate } from '../router';

interface Props {
  itemId?: string;
  settings: AppSettings;
  onToast: (text: string, kind?: 'info' | 'ok' | 'err') => void;
  onSave: (next: AppSettings) => void;
}

function confidencePct(value: number | null | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value * 100)));
}

/** Карточка предмета: разбор, вердикт, confidence, группа, голос, сырой JSON. */
export function ItemScreen({ itemId, settings, onToast, onSave }: Props) {
  const [item, setItem] = useState<Item | null>(null);
  const [batch, setBatch] = useState<Item[]>([]);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [rawOpen, setRawOpen] = useState(false);
  const [pttMode, setPttMode] = useState<'ask' | 'note'>('ask');

  const load = useCallback(async (id: string | undefined): Promise<Item | null> => {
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
    return found ?? null;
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

  const parsed = item?.analysis?.parsed as (Record<string, unknown> & { spoken_summary?: unknown }) | null | undefined;
  const confidence = confidencePct(
    item?.analysis?.confidence ?? (parsed?.confidence as number | undefined)
  );
  const verdict = item?.analysis?.verdict ?? '';
  const profile = item?.analysis?.profile ?? 'universal';
  const spoken = useMemo(() => asString(parsed?.spoken_summary), [parsed]);
  const title = item?.title ?? 'Предмет';
  const notes = item?.voiceNotes ?? [];

  /** Вопрос или заметка: один ПТТ, режим переключается рядом. */
  const voice = usePtt({
    contextLabel:
      pttMode === 'note'
        ? 'Держи и говори — заметка'
        : `Спросить про «${title.length > 22 ? `${title.slice(0, 22)}…` : title}»`,
    speakAnswer: settings.autoSpeak && pttMode === 'ask',
    ttsRate: settings.ttsRate,
    ttsVoice: settings.ttsVoice,
    onToast,
    onAsk: async (question) => {
      if (!item) return null;
      if (pttMode === 'note') {
        const updated = await addVoiceNote(item, question);
        if (!updated) return null;
        setItem(updated);
        onToast('Заметка сохранена', 'ok');
        return null;
      }
      const { outcome, error } = await askAboutItem(settings, item, question, settings.askWithPhoto);
      if (!outcome) throw new Error(error ?? 'Не удалось спросить');
      const fresh = await db.items.get(item.id);
      if (fresh) {
        const updated = await addVoiceNote(fresh, `Вопрос: ${question}\n${outcome.text}`);
        if (updated) setItem(updated);
      }
      return { text: outcome.text };
    }
  });

  // Автоозвучка разбора (§8): камера кладёт очередь реплик, карточка её забирает.
  const spokenIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!item || loading) return;
    if (spokenIdRef.current === item.id) return;
    spokenIdRef.current = item.id;
    const queued = takeResultSpeech();
    if (!settings.autoSpeak) return;
    const lines = queued && queued.length > 0 ? queued : [buildItemSpeech(item)];
    voice.speakLines(lines);
  }, [item?.id, loading]);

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
        const fresh = await load(item.id);
        if (fresh && settings.autoSpeak) voice.speakLines([buildItemSpeech(fresh)]);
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
        const fresh = await load(item.id);
        if (fresh && settings.autoSpeak) voice.speakLines([buildItemSpeech(fresh)]);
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

        <ItemJournalFields item={item} onSaved={(updated) => setItem(updated)} />

        {parsed ? (
          <>
            <ItemFields parsed={parsed} profile={profile} />

            {spoken && (
              <div class="card">
                <span class="field-label">Как сказать голосом</span>
                <p class="spoken">{spoken}</p>
              </div>
            )}

            <ItemLists parsed={parsed} />
          </>
        ) : (
          <div class="card empty-state">
            <strong>Разбора пока нет</strong>
            <p class="hint">Этот предмет ещё не разбирали моделью.</p>
          </div>
        )}

        {notes.length > 0 && (
          <div class="card">
            <span class="field-label">Заметки и вопросы голосом</span>
            <div class="voice-notes">
              {notes.map((note, index) => (
                <p class="voice-note" key={`note-${note.createdAt}-${index}`}>
                  <time>{new Date(note.createdAt).toLocaleString('ru-RU')}</time>
                  {note.text}
                </p>
              ))}
            </div>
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

        <div class="item-voice-dock">
          <VoiceDock
            ptt={voice}
            compact
            submitLabel={pttMode === 'note' ? 'Сохранить' : 'Спросить'}
          >
            <div class="voice-options">
              <div class="segmented" role="group" aria-label="Что делать с голосом">
                <button
                  type="button"
                  class={`segmented-item ${pttMode === 'ask' ? 'active' : ''}`}
                  aria-pressed={pttMode === 'ask'}
                  onClick={() => setPttMode('ask')}
                >
                  Спросить
                </button>
                <button
                  type="button"
                  class={`segmented-item ${pttMode === 'note' ? 'active' : ''}`}
                  aria-pressed={pttMode === 'note'}
                  onClick={() => setPttMode('note')}
                >
                  Заметка
                </button>
              </div>
              {pttMode === 'ask' && (
                <label class="field-inline">
                  <span>С фото</span>
                  <input
                    type="checkbox"
                    checked={settings.askWithPhoto}
                    onChange={(e) => onSave({ ...settings, askWithPhoto: e.currentTarget.checked })}
                  />
                </label>
              )}
              <button
                type="button"
                class="btn"
                onClick={() => voice.speakLines([buildItemSpeech(item)])}
              >
                Озвучить заново
              </button>
              <button type="button" class="btn" onClick={voice.cancel}>
                Стоп
              </button>
            </div>
          </VoiceDock>
        </div>
      </div>
    </section>
  );
}
