import type { AppSettings, Item } from '../types';
import { askQuestion, blobToDataUrl } from './gateway';
import { db } from './db';

/**
 * Вопросы к шлюзу с карточки предмета (ТЗ §8): профиль qa, контекст JSON,
 * фото — только при включённом «С фото».
 */
export interface AskOutcome {
  text: string;
  model: string;
  latencyMs: number;
}

/** Компактный контекст карточки для qa: только то, что нужно модели. */
export function itemContextJson(item: Item): string {
  const parsed = (item.analysis?.parsed ?? {}) as Record<string, unknown>;
  const keep: Record<string, unknown> = {
    name: item.title,
    profile: item.analysis?.profile ?? 'universal',
    verdict: item.analysis?.verdict ?? null,
    confidence: item.analysis?.confidence ?? null
  };
  for (const key of [
    'category',
    'brand',
    'model',
    'year_estimate',
    'type',
    'description',
    'rarity',
    'condition_from_photo',
    'price_rub',
    'price_working_rub',
    'price_broken_rub',
    'red_flags',
    'check_30s',
    'ask_seller',
    'typical_defects',
    'dont_buy_signs',
    'donor_value',
    'branch_recommendation',
    'bt_mod_difficulty'
  ]) {
    if (parsed[key] !== undefined && parsed[key] !== null) keep[key] = parsed[key];
  }
  const notes = (item.voiceNotes ?? []).slice(-4);
  if (notes.length > 0) {
    keep.notes = notes.map((note) => note.text.slice(0, 300));
  }
  return JSON.stringify(keep);
}

/**
 * Вопрос про предмет с карточки (ТЗ §7.3): профиль qa, контекст без фото.
 * С включённым «С фото» прикладываем кроп предмета (дороже по токенам).
 */
export async function askAboutItem(
  settings: AppSettings,
  item: Item,
  question: string,
  withPhoto: boolean
): Promise<{ outcome: AskOutcome | null; error: string | null }> {
  let image: { dataUrl: string; mimeType: string } | null = null;
  if (withPhoto && item.photoIds[0]) {
    const photo = await db.photos.get(item.photoIds[0]);
    if (photo?.blob) {
      image = { dataUrl: await blobToDataUrl(photo.blob), mimeType: 'image/jpeg' };
    }
  }
  try {
    const result = await askQuestion(settings, {
      question,
      context: itemContextJson(item),
      image
    });
    const text = (result.content ?? '').trim();
    if (!text) {
      return {
        outcome: null,
        error: result.reasoningExhausted
          ? 'Модель израсходовала лимит на рассуждения — выбери модель без reasoning или увеличь лимит'
          : 'Пустой ответ модели — повтори вопрос'
      };
    }
    return {
      outcome: { text, model: result.model, latencyMs: result.latencyMs },
      error: null
    };
  } catch (err) {
    return { outcome: null, error: err instanceof Error ? err.message : 'Не удалось спросить' };
  }
}

/** Заметка голосом (ТЗ §7.3): текст STT попадает в voiceNotes карточки. */
export async function addVoiceNote(item: Item, text: string): Promise<Item | null> {
  const clean = text.trim();
  if (!clean) return null;
  const note = { text: clean, createdAt: Date.now() };
  const updated: Item = {
    ...item,
    updatedAt: note.createdAt,
    voiceNotes: [...(item.voiceNotes ?? []), note]
  };
  await db.items.put(updated);
  return updated;
}
