import type { CameraFrame, FrameHandle, FrameRect, Point } from '../types';

/** Минимальный размер рамки на экране, dp (ТЗ §7.1). */
export const MIN_FRAME_DP = 64;
/** Жёсткий предел числа рамок, даже если настройка больше (ТЗ §7.1). */
export const HARD_MAX_FRAMES = 6;
/** Длинная сторона кропа, px (ТЗ §7.1). */
export const CROP_MAX_SIDE = 1280;
/** Целевой размер файла кропа, байт. */
export const CROP_MAX_BYTES = 300 * 1024;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Прижимает прямоугольник к единичному квадрату, не меняя размеров сверх границ. */
export function clampRect(rect: FrameRect): FrameRect {
  const w = clamp(rect.w, 0, 1);
  const h = clamp(rect.h, 0, 1);
  const x = clamp(rect.x, 0, 1 - w);
  const y = clamp(rect.y, 0, 1 - h);
  return { x, y, w, h };
}

/** Прямоугольник по двум точкам протяжки (в любую сторону).
 *  Точки сначала прижимаются к кадру, поэтому протяжка за край обрезается. */
export function rectFromPoints(a: Point, b: Point): FrameRect {
  const ax = clamp(a.x, 0, 1);
  const ay = clamp(a.y, 0, 1);
  const bx = clamp(b.x, 0, 1);
  const by = clamp(b.y, 0, 1);
  return {
    x: Math.min(ax, bx),
    y: Math.min(ay, by),
    w: Math.abs(bx - ax),
    h: Math.abs(by - ay)
  };
}

/** Сдвиг рамки с прижатием к границам снимка. */
export function moveRect(rect: FrameRect, dx: number, dy: number): FrameRect {
  return clampRect({ ...rect, x: rect.x + dx, y: rect.y + dy });
}

/**
 * Ресайз за угол. Минимальный размер задаётся в нормализованных единицах
 * (экран переводит dp → доли снимка), тянущийся угол остаётся на месте.
 */
export function resizeRect(
  rect: FrameRect,
  handle: FrameHandle,
  dx: number,
  dy: number,
  min: { w: number; h: number }
): FrameRect {
  let { x, y, w, h } = rect;
  const right = rect.x + rect.w;
  const bottom = rect.y + rect.h;

  if (handle === 'nw' || handle === 'sw') {
    x = rect.x + dx;
    w = rect.w - dx;
  } else {
    w = rect.w + dx;
  }
  if (handle === 'nw' || handle === 'ne') {
    y = rect.y + dy;
    h = rect.h - dy;
  } else {
    h = rect.h + dy;
  }

  if (w < min.w) {
    w = min.w;
    if (handle === 'nw' || handle === 'sw') x = right - w;
  }
  if (h < min.h) {
    h = min.h;
    if (handle === 'nw' || handle === 'ne') y = bottom - h;
  }

  return clampRect({ x, y, w, h });
}

/** Нормализованный прямоугольник → пиксели исходного снимка (полное разрешение). */
export function rectToPixels(
  rect: FrameRect,
  imageWidth: number,
  imageHeight: number
): { sx: number; sy: number; sw: number; sh: number } {
  const safe = clampRect(rect);
  const sx = clamp(Math.round(safe.x * imageWidth), 0, Math.max(0, imageWidth - 1));
  const sy = clamp(Math.round(safe.y * imageHeight), 0, Math.max(0, imageHeight - 1));
  const sw = clamp(Math.round(safe.w * imageWidth), 1, imageWidth - sx);
  const sh = clamp(Math.round(safe.h * imageHeight), 1, imageHeight - sy);
  return { sx, sy, sw, sh };
}

export function rectContains(rect: FrameRect, point: Point): boolean {
  return (
    point.x >= rect.x &&
    point.x <= rect.x + rect.w &&
    point.y >= rect.y &&
    point.y <= rect.y + rect.h
  );
}

/** Верхняя (последняя нарисованная) рамка под точкой — она же «выбранная». */
export function topmostFrameId(frames: CameraFrame[], point: Point): string | null {
  for (let i = frames.length - 1; i >= 0; i -= 1) {
    const frame = frames[i];
    if (frame && rectContains(frame, point)) return frame.id;
  }
  return null;
}

/** Угол рамки под точкой. Допуск задаётся отдельно по осям: снимок
 *  вытянутый, и общий допуск в долях давал бы разную зону в dp по X и Y. */
export function hitHandle(
  rect: FrameRect,
  point: Point,
  tolerance: { x: number; y: number }
): FrameHandle | null {
  const corners: { handle: FrameHandle; x: number; y: number }[] = [
    { handle: 'nw', x: rect.x, y: rect.y },
    { handle: 'ne', x: rect.x + rect.w, y: rect.y },
    { handle: 'sw', x: rect.x, y: rect.y + rect.h },
    { handle: 'se', x: rect.x + rect.w, y: rect.y + rect.h }
  ];
  for (const corner of corners) {
    if (
      Math.abs(point.x - corner.x) <= tolerance.x &&
      Math.abs(point.y - corner.y) <= tolerance.y
    ) {
      return corner.handle;
    }
  }
  return null;
}

/** Номер рамки — это её позиция в массиве, поэтому после удаления бейджи
 *  всегда идут 1..N без «дырок»; функция нужна для явного чтения этой связи. */
export function frameNumber(frames: CameraFrame[], id: string): number {
  return frames.findIndex((frame) => frame.id === id) + 1;
}

export interface CropOptions {
  maxSide?: number;
  maxBytes?: number;
  startQuality?: number;
}

export interface EncodedCrop {
  blob: Blob;
  width: number;
  height: number;
  sizeBytes: number;
}

function createCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function canvasToBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Не удалось закодировать JPEG'));
      },
      'image/jpeg',
      quality
    );
  });
}

/**
 * Вырезает рамку из снимка в полном разрешении, ужимает до maxSide
 * и подбирает quality так, чтобы файл уложился в maxBytes.
 */
export async function cropImage(
  source: ImageBitmap | HTMLCanvasElement,
  rect: FrameRect,
  options: CropOptions = {}
): Promise<EncodedCrop> {
  const maxSide = options.maxSide ?? CROP_MAX_SIDE;
  const maxBytes = options.maxBytes ?? CROP_MAX_BYTES;
  const startQuality = options.startQuality ?? 0.85;

  const sourceWidth = source.width;
  const sourceHeight = source.height;
  const { sx, sy, sw, sh } = rectToPixels(rect, sourceWidth, sourceHeight);

  const scale = Math.min(1, maxSide / Math.max(sw, sh));
  const outWidth = Math.max(1, Math.round(sw * scale));
  const outHeight = Math.max(1, Math.round(sh * scale));

  const canvas = createCanvas(outWidth, outHeight);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas недоступен');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, outWidth, outHeight);

  let quality = startQuality;
  let blob = await canvasToBlob(canvas, quality);
  while (blob.size > maxBytes && quality > 0.6) {
    quality = Math.max(0.6, Math.round((quality - 0.05) * 100) / 100);
    blob = await canvasToBlob(canvas, quality);
    if (quality === 0.6) break;
  }

  return { blob, width: outWidth, height: outHeight, sizeBytes: blob.size };
}

/** Загружает снимок в ImageBitmap для последующей нарезки. */
export async function loadBitmap(blob: Blob): Promise<ImageBitmap> {
  return createImageBitmap(blob);
}

/** Приводит объект к FrameRect (отбрасывает лишние поля) — для хранения в БД. */
export function toFrameRect(frame: FrameRect): FrameRect {
  return { x: frame.x, y: frame.y, w: frame.w, h: frame.h };
}
