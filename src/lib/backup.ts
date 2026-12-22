import type { AppSettings, Photo } from '../types';
import { db, saveSettings } from './db';
import {
  base64ToBlob,
  blobToBase64,
  buildExportPayload,
  exportFileName,
  mergeItems,
  mergePhotos,
  mergeSettings,
  parseExportText,
  type ExportPhoto,
  type ImportSummary,
  type SkopExport
} from './transfer';

/**
 * Экспорт и импорт журнала на уровне базы (M5, ТЗ §6, §7.5).
 * Чистая логика — в `transfer.ts`, здесь только IndexedDB и скачивание файла.
 */

export interface ExportResult {
  fileName: string;
  items: number;
  photos: number;
  bytes: number;
}

async function photosToExport(photos: readonly Photo[]): Promise<ExportPhoto[]> {
  const out: ExportPhoto[] = [];
  for (const photo of photos) {
    let blobBase64 = '';
    try {
      blobBase64 = await blobToBase64(photo.blob);
    } catch {
      // Битый блоб не должен ломать весь экспорт: фото просто не попадёт в файл
      continue;
    }
    out.push({
      id: photo.id,
      width: photo.width,
      height: photo.height,
      sizeBytes: photo.sizeBytes,
      createdAt: photo.createdAt,
      frameId: photo.frameId,
      mimeType: photo.blob.type || 'image/jpeg',
      blobBase64
    });
  }
  return out;
}

function downloadJson(payload: SkopExport, fileName: string): number {
  const text = JSON.stringify(payload);
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Отзыв ссылки с задержкой: Chrome на Android успевает начать скачивание
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  return blob.size;
}

/**
 * Собирает файл экспорта из базы и отдаёт его на скачивание.
 * API-ключ попадает в файл только при `includeApiKey === true`.
 */
export async function exportJournal(
  settings: AppSettings,
  includeApiKey: boolean
): Promise<ExportResult> {
  const items = await db.items.toArray();
  const photos = await db.photos.toArray();
  const exportPhotos = await photosToExport(photos);
  const payload = buildExportPayload({
    items,
    photos: exportPhotos,
    settings,
    includeApiKey
  });
  const fileName = exportFileName(payload.exportedAt);
  const bytes = downloadJson(payload, fileName);
  return { fileName, items: items.length, photos: exportPhotos.length, bytes };
}

export type ImportResult =
  | {
      ok: true;
      summary: ImportSummary;
      /** Настройки после слияния — экран должен положить их в состояние приложения. */
      nextSettings: AppSettings;
      totalItems: number;
      settingsApply: boolean;
    }
  | { ok: false; error: string };

/**
 * Импорт файла экспорта: слияние карточек по id (свежий updatedAt побеждает),
 * добавление недостающих фото, применение настроек. Ключ из файла
 * восстанавливается, только если он там есть.
 */
export async function importJournal(
  text: string,
  currentSettings: AppSettings
): Promise<ImportResult> {
  const parsed = parseExportText(text);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  const data = parsed.data;

  try {
    const existingItems = await db.items.toArray();
    const itemMerge = mergeItems(existingItems, data.items);

    const existingPhotoIds = await db.photos.toCollection().primaryKeys();
    const photoMerge = mergePhotos(existingPhotoIds as string[], data.photos);

    const incomingPhotos: Photo[] = [];
    for (const entry of photoMerge.toPut) {
      try {
        const blob = base64ToBlob(entry.blobBase64, entry.mimeType);
        incomingPhotos.push({
          id: entry.id,
          blob,
          width: entry.width,
          height: entry.height,
          sizeBytes: entry.sizeBytes || blob.size,
          createdAt: entry.createdAt,
          frameId: entry.frameId
        });
      } catch {
        // Повреждённое фото пропускаем, чтобы остальной импорт прошёл
      }
    }

    await db.transaction('rw', db.items, db.photos, async () => {
      if (itemMerge.toPut.length > 0) await db.items.bulkPut(itemMerge.toPut);
      if (incomingPhotos.length > 0) await db.photos.bulkPut(incomingPhotos);
    });

    const settingsMerge = mergeSettings(currentSettings, data.settings);
    if (settingsMerge.restored) {
      await saveSettings(settingsMerge.next);
    }

    const totalItems = await db.items.count();
    return {
      ok: true,
      summary: {
        itemsAdded: itemMerge.added,
        itemsUpdated: itemMerge.updated,
        itemsSkipped: itemMerge.skipped,
        photosAdded: incomingPhotos.length,
        settingsRestored: settingsMerge.restored,
        apiKeyRestored: settingsMerge.apiKeyRestored
      },
      nextSettings: settingsMerge.next,
      totalItems,
      settingsApply: settingsMerge.restored
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? `Не удалось импортировать: ${err.message}` : 'Не удалось импортировать файл'
    };
  }
}

/** Удаляет все карточки и фото журнала. Настройки и вызовы шлюза остаются. */
export async function clearJournal(): Promise<{ items: number; photos: number }> {
  const items = await db.items.count();
  const photos = await db.photos.count();
  await db.transaction('rw', db.items, db.photos, async () => {
    await db.items.clear();
    await db.photos.clear();
  });
  return { items, photos };
}
