import type { AppSettings, CameraFrame, Item, ProfileId } from '../types';
import { cropImage, loadBitmap, toFrameRect } from './crop';
import { runScan } from './scan';
import { db } from './db';

/**
 * Единый вход для кнопок камеры (ТЗ §7.1, §8): «Разобрать (N)» и ПТТ делают
 * одно и то же — разбор выбранных кропов, только ПТТ добавляет вопрос.
 * Без рамок отправляется весь кадр целиком.
 */
export interface CameraRequest {
  settings: AppSettings;
  profile: ProfileId;
  /** Полный кадр: размеры нужны, если рамок нет и отправляем кадр целиком. */
  shot: { blob: Blob; width: number; height: number } | null;
  frames: CameraFrame[];
  mode: 'collage' | 'single';
  question?: string;
}

export interface CameraResult {
  /** Итоговый текст для экрана и озвучки (из разбора или ответа на вопрос). */
  text: string;
  itemId: string | null;
  items: Item[];
  error: string | null;
  partial: boolean;
  /** Общая рекомендация модели по группе. */
  overall?: string | null;
  /** Разбор ушёл в офлайн-очередь: карточки появятся после отправки (M6). */
  queued?: boolean;
}

interface PreparedCrop {
  bitmap: ImageBitmap;
  width: number;
  height: number;
  photoId: string;
}

/**
 * Готовит кропы: при наличии рамок — по ним, иначе весь кадр целиком.
 * Каждый кроп сохраняется в `photos` (нужно карточке); битмапы освобождает
 * вызывающий.
 */
async function prepareCrops(request: CameraRequest): Promise<PreparedCrop[]> {
  if (!request.shot) return [];
  const source = await loadBitmap(request.shot.blob);
  try {
    if (request.frames.length === 0) {
      const encoded = await cropImage(source, { x: 0, y: 0, w: 1, h: 1 });
      const id = crypto.randomUUID();
      await db.photos.put({
        id,
        blob: encoded.blob,
        width: encoded.width,
        height: encoded.height,
        sizeBytes: encoded.sizeBytes,
        createdAt: Date.now()
      });
      return [{
        bitmap: await loadBitmap(encoded.blob),
        width: encoded.width,
        height: encoded.height,
        photoId: id
      }];
    }

    const ready: PreparedCrop[] = [];
    for (const frame of request.frames) {
      const encoded = await cropImage(source, toFrameRect(frame));
      const id = crypto.randomUUID();
      await db.photos.put({
        id,
        blob: encoded.blob,
        width: encoded.width,
        height: encoded.height,
        sizeBytes: encoded.sizeBytes,
        createdAt: Date.now(),
        frameId: frame.id
      });
      ready.push({
        bitmap: await loadBitmap(encoded.blob),
        width: encoded.width,
        height: encoded.height,
        photoId: id
      });
    }
    return ready;
  } finally {
    source.close();
  }
}

/** Разбор с камеры: коллаж/по отдельности или весь кадр, при вопросе — с вопросом. */
export async function scanFromCamera(request: CameraRequest): Promise<CameraResult> {
  let crops: PreparedCrop[];
  try {
    crops = await prepareCrops(request);
  } catch (err) {
    return {
      text: '',
      itemId: null,
      items: [],
      error: err instanceof Error ? err.message : 'Не удалось подготовить кадр',
      partial: true
    };
  }
  try {
    if (crops.length === 0) {
      return {
        text: '',
        itemId: null,
        items: [],
        error: 'Нет кадра для разбора',
        partial: true
      };
    }
    const outcome = await runScan({
      settings: request.settings,
      profile: request.profile,
      crops,
      question: request.question,
      mode: request.mode
    });
    if (outcome.error && !outcome.queued) {
      return { text: '', itemId: null, items: [], error: outcome.error, partial: true };
    }
    if (outcome.queued) {
      return {
        text: '',
        itemId: null,
        items: [],
        error: null,
        partial: true,
        queued: true,
        overall: null
      };
    }
    const first = outcome.items[0];
    const spoken = outcome.items
      .map((item) => {
        const parsed = item.analysis?.parsed as { spoken_summary?: unknown } | undefined;
        return typeof parsed?.spoken_summary === 'string' ? parsed.spoken_summary : '';
      })
      .filter(Boolean);
    return {
      text: spoken.join(' '),
      itemId: first?.id ?? null,
      items: outcome.items,
      error: null,
      partial: outcome.partial,
      overall: outcome.overall ?? null
    };
  } catch (err) {
    return {
      text: '',
      itemId: null,
      items: [],
      error: err instanceof Error ? err.message : 'Не удалось разобрать',
      partial: true
    };
  } finally {
    crops.forEach((crop) => crop.bitmap.close());
  }
}
