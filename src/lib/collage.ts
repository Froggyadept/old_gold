import type { CollageLayout, CollageSlot } from '../types';

/** Максимальное число ячеек, которые вообще умеет коллаж (ТЗ §7.2). */
export const COLLAGE_MAX_ITEMS = 6;

/**
 * Геометрия коллажа по числу кропов (ТЗ §7.2).
 * 1 → без коллажа; 2 → 2×1 (1280×640); 3–4 → 2×2 (1280×1280);
 * 5–6 → 3×2 (1536×1024). Чистая функция, покрыта тестами.
 */
export function layoutFor(count: number): CollageLayout {
  const safe = Math.max(1, Math.min(COLLAGE_MAX_ITEMS, Math.round(count)));

  if (safe === 1) {
    return { count: 1, cols: 1, rows: 1, cell: 0, width: 0, height: 0, slots: [] };
  }
  if (safe === 2) {
    return build(2, 2, 1, 640);
  }
  if (safe <= 4) {
    return build(safe, 2, 2, 640);
  }
  return build(safe, 3, 2, 512);
}

function build(count: number, cols: number, rows: number, cell: number): CollageLayout {
  const slots: CollageSlot[] = [];
  for (let index = 0; index < count; index += 1) {
    const col = index % cols;
    const row = Math.floor(index / cols);
    slots.push({
      index: index + 1,
      x: col * cell,
      y: row * cell,
      width: cell,
      height: cell
    });
  }
  return { count, cols, rows, cell, width: cols * cell, height: rows * cell, slots };
}

/** Диаметр круга с номером: ≈12% ячейки, но не меньше 36 px (ТЗ §7.2). */
export function badgeDiameter(cell: number): number {
  return Math.max(36, Math.round(cell * 0.12));
}

/** Вписывает прямоугольник в ячейку с сохранением пропорций (contain). */
export function fitContain(
  sourceWidth: number,
  sourceHeight: number,
  cellWidth: number,
  cellHeight: number
): { x: number; y: number; width: number; height: number } {
  const scale = Math.min(cellWidth / Math.max(1, sourceWidth), cellHeight / Math.max(1, sourceHeight));
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));
  return {
    x: Math.round((cellWidth - width) / 2),
    y: Math.round((cellHeight - height) / 2),
    width,
    height
  };
}

export interface CollageInput {
  bitmap: ImageBitmap;
  width: number;
  height: number;
}

export interface CollageResult {
  blob: Blob;
  width: number;
  height: number;
  sizeBytes: number;
}

const COLLAGE_MAX_BYTES = 600 * 1024;
const CELL_BACKGROUND = '#222222';

function drawBadge(
  ctx: CanvasRenderingContext2D,
  number: number,
  cellX: number,
  cellY: number,
  cell: number
): void {
  const diameter = badgeDiameter(cell);
  const radius = diameter / 2;
  const cx = cellX + 8 + radius;
  const cy = cellY + 8 + radius;

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = '#000000';
  ctx.fill();
  ctx.lineWidth = Math.max(2, Math.round(diameter * 0.08));
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.font = `700 ${Math.round(diameter * 0.58)}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(number), cx, cy + diameter * 0.02);
  ctx.restore();
}

function canvasToBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Не удалось закодировать коллаж'))),
      'image/jpeg',
      quality
    );
  });
}

/**
 * Собирает коллаж из 2..6 кропов по раскладке layoutFor(N).
 * Один кроп в коллаж не заворачивается — он уходит как есть (ТЗ §7.2).
 * Сборка детерминирована: те же входы и порядок → те же байты.
 */
export async function buildCollage(inputs: CollageInput[]): Promise<CollageResult> {
  const count = Math.max(1, Math.min(COLLAGE_MAX_ITEMS, inputs.length));
  if (count < 2) throw new Error('Коллаж собирается минимум из двух кропов');
  const layout = layoutFor(count);

  const canvas = document.createElement('canvas');
  canvas.width = layout.width;
  canvas.height = layout.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas недоступен');

  ctx.fillStyle = CELL_BACKGROUND;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  layout.slots.forEach((slot, index) => {
    const input = inputs[index];
    if (!input) return;
    const box = fitContain(input.width, input.height, slot.width, slot.height);
    ctx.drawImage(
      input.bitmap,
      0,
      0,
      input.width,
      input.height,
      slot.x + box.x,
      slot.y + box.y,
      box.width,
      box.height
    );
    drawBadge(ctx, slot.index, slot.x, slot.y, layout.cell);
  });

  let quality = 0.85;
  let blob = await canvasToBlob(canvas, quality);
  while (blob.size > COLLAGE_MAX_BYTES && quality > 0.7) {
    quality = Math.max(0.7, Math.round((quality - 0.05) * 100) / 100);
    blob = await canvasToBlob(canvas, quality);
    if (quality === 0.7) break;
  }

  return { blob, width: canvas.width, height: canvas.height, sizeBytes: blob.size };
}
