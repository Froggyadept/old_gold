import { describe, expect, it } from 'vitest';
import {
  MIN_FRAME_DP,
  clampRect,
  frameNumber,
  hitHandle,
  moveRect,
  rectContains,
  rectFromPoints,
  rectToPixels,
  resizeRect,
  topmostFrameId
} from '../src/lib/crop';
import type { CameraFrame } from '../src/types';

describe('clampRect', () => {
  it('прижимает вылезшую за кадр рамку обратно', () => {
    const r = clampRect({ x: 0.9, y: -0.2, w: 0.4, h: 0.5 });
    expect(r.x + r.w).toBeLessThanOrEqual(1);
    expect(r.x).toBeCloseTo(0.6);
    expect(r.y).toBe(0);
  });

  it('не даёт рамке стать больше снимка', () => {
    const r = clampRect({ x: -1, y: -1, w: 5, h: 5 });
    expect(r).toEqual({ x: 0, y: 0, w: 1, h: 1 });
  });
});

describe('rectFromPoints', () => {
  it('строит рамку при протяжке в любую сторону', () => {
    const a = rectFromPoints({ x: 0.7, y: 0.8 }, { x: 0.2, y: 0.1 });
    expect(a.x).toBeCloseTo(0.2);
    expect(a.y).toBeCloseTo(0.1);
    expect(a.w).toBeCloseTo(0.5);
    expect(a.h).toBeCloseTo(0.7);
  });

  it('обрезает протяжку за пределы кадра', () => {
    const r = rectFromPoints({ x: 0.9, y: 0.9 }, { x: 1.5, y: 1.5 });
    expect(r.x).toBeCloseTo(0.9);
    expect(r.w).toBeCloseTo(0.1);
  });
});

describe('moveRect', () => {
  it('двигает рамку и останавливает её у края', () => {
    const moved = moveRect({ x: 0.1, y: 0.1, w: 0.3, h: 0.3 }, 0.05, 0.05);
    expect(moved.x).toBeCloseTo(0.15);
    expect(moved.y).toBeCloseTo(0.15);
    const edge = moveRect({ x: 0.7, y: 0.7, w: 0.3, h: 0.3 }, 0.5, 0.5);
    expect(edge.x).toBeCloseTo(0.7);
    expect(edge.y).toBeCloseTo(0.7);
  });
});

describe('resizeRect', () => {
  const min = { w: 0.1, h: 0.1 };

  it('тянет угол se и увеличивает рамку', () => {
    const r = resizeRect({ x: 0.2, y: 0.2, w: 0.3, h: 0.3 }, 'se', 0.1, 0.05, min);
    expect(r.w).toBeCloseTo(0.4);
    expect(r.h).toBeCloseTo(0.35);
    expect(r.x).toBeCloseTo(0.2);
    expect(r.y).toBeCloseTo(0.2);
  });

  it('тянет угол nw и держит противоположный угол на месте', () => {
    const r = resizeRect({ x: 0.2, y: 0.2, w: 0.3, h: 0.3 }, 'nw', 0.1, 0.1, min);
    expect(r.x).toBeCloseTo(0.3);
    expect(r.y).toBeCloseTo(0.3);
    expect(r.w).toBeCloseTo(0.2);
    expect(r.h).toBeCloseTo(0.2);
    expect(r.x + r.w).toBeCloseTo(0.5);
    expect(r.y + r.h).toBeCloseTo(0.5);
  });

  it('не даёт рамке стать меньше минимума', () => {
    const r = resizeRect({ x: 0.2, y: 0.2, w: 0.3, h: 0.3 }, 'se', -0.29, -0.29, min);
    expect(r.w).toBeCloseTo(0.1);
    expect(r.h).toBeCloseTo(0.1);
    expect(r.x).toBeCloseTo(0.2);
    expect(r.y).toBeCloseTo(0.2);
  });

  it('при сжатии за nw не уводит рамку за левый край', () => {
    const r = resizeRect({ x: 0.05, y: 0.05, w: 0.3, h: 0.3 }, 'nw', -0.2, -0.2, min);
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.y).toBeGreaterThanOrEqual(0);
    expect(r.w).toBeGreaterThanOrEqual(min.w);
  });

  it('минимум связан с экраном: 64dp при ширине 300px даёт 0.213 доли', () => {
    const h = MIN_FRAME_DP / 300;
    const r = resizeRect({ x: 0.1, y: 0.1, w: 0.4, h: 0.4 }, 'se', -0.39, -0.39, { w: h, h });
    expect(r.w).toBeCloseTo(h, 5);
    expect(r.h).toBeCloseTo(h, 5);
  });
});

describe('rectToPixels', () => {
  it('переводит доли в пиксели полного разрешения', () => {
    const p = rectToPixels({ x: 0.25, y: 0.5, w: 0.5, h: 0.25 }, 4000, 3000);
    expect(p).toEqual({ sx: 1000, sy: 1500, sw: 2000, sh: 750 });
  });

  it('не выходит за границы изображения', () => {
    const p = rectToPixels({ x: 0.9, y: 0.9, w: 0.5, h: 0.5 }, 1000, 1000);
    expect(p.sx + p.sw).toBeLessThanOrEqual(1000);
    expect(p.sy + p.sh).toBeLessThanOrEqual(1000);
    expect(p.sw).toBeGreaterThanOrEqual(1);
  });

  it('минимальная рамка даёт хотя бы один пиксель', () => {
    const p = rectToPixels({ x: 0, y: 0, w: 0, h: 0 }, 1920, 1080);
    expect(p.sw).toBe(1);
    expect(p.sh).toBe(1);
  });
});

describe('попадания и номера', () => {
  const frames: CameraFrame[] = [
    { id: 'a', x: 0.1, y: 0.1, w: 0.2, h: 0.2 },
    { id: 'b', x: 0.5, y: 0.5, w: 0.2, h: 0.2 },
    { id: 'c', x: 0.15, y: 0.15, w: 0.2, h: 0.2 }
  ];

  it('rectContains ловит точку внутри и не ловит снаружи', () => {
    expect(rectContains({ x: 0.2, y: 0.2, w: 0.2, h: 0.2 }, { x: 0.3, y: 0.3 })).toBe(true);
    expect(rectContains({ x: 0.2, y: 0.2, w: 0.2, h: 0.2 }, { x: 0.45, y: 0.3 })).toBe(false);
    expect(rectContains({ x: 0.2, y: 0.2, w: 0.2, h: 0.2 }, { x: 0.3, y: 0.41 })).toBe(false);
  });

  it('topmostFrameId возвращает верхнюю из перекрывающихся рамок', () => {
    expect(topmostFrameId(frames, { x: 0.2, y: 0.2 })).toBe('c');
    expect(topmostFrameId(frames, { x: 0.55, y: 0.55 })).toBe('b');
    expect(topmostFrameId(frames, { x: 0.9, y: 0.9 })).toBeNull();
  });

  it('hitHandle находит угол в пределах допуска', () => {
    const rect = { x: 0.2, y: 0.2, w: 0.4, h: 0.4 };
    const tol = { x: 0.02, y: 0.02 };
    expect(hitHandle(rect, { x: 0.205, y: 0.195 }, tol)).toBe('nw');
    expect(hitHandle(rect, { x: 0.6, y: 0.6 }, tol)).toBe('se');
    expect(hitHandle(rect, { x: 0.4, y: 0.4 }, tol)).toBeNull();
    // допуск по осям независим: снаружи по X, внутри по Y — не угол
    expect(hitHandle(rect, { x: 0.65, y: 0.6 }, tol)).toBeNull();
  });

  it('номер рамки = позиция в массиве, после удаления нет дырок', () => {
    const after = frames.filter((f) => f.id !== 'a');
    expect(after.map((f) => frameNumber(after, f.id))).toEqual([1, 2]);
  });
});
