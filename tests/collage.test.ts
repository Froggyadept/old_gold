import { describe, expect, it } from 'vitest';
import { badgeDiameter, fitContain, layoutFor } from '../src/lib/collage';
import { analyzeMaxTokens } from '../src/lib/gateway';

describe('layoutFor', () => {
  it('для одного предмета коллаж не собирается', () => {
    const layout = layoutFor(1);
    expect(layout.cols).toBe(1);
    expect(layout.rows).toBe(1);
    expect(layout.width).toBe(0);
    expect(layout.slots).toEqual([]);
  });

  it('для двух — сетка 2×1, ячейка 640, итог 1280×640', () => {
    const layout = layoutFor(2);
    expect([layout.cols, layout.rows, layout.cell]).toEqual([2, 1, 640]);
    expect([layout.width, layout.height]).toEqual([1280, 640]);
    expect(layout.slots.map((s) => [s.x, s.y])).toEqual([
      [0, 0],
      [640, 0]
    ]);
  });

  it.each([3, 4])('для %i — 2×2, ячейка 640, итог 1280×1280', (count) => {
    const layout = layoutFor(count);
    expect([layout.cols, layout.rows, layout.cell]).toEqual([2, 2, 640]);
    expect([layout.width, layout.height]).toEqual([1280, 1280]);
    expect(layout.slots).toHaveLength(count);
  });

  it.each([5, 6])('для %i — 3×2, ячейка 512, итог 1536×1024', (count) => {
    const layout = layoutFor(count);
    expect([layout.cols, layout.rows, layout.cell]).toEqual([3, 2, 512]);
    expect([layout.width, layout.height]).toEqual([1536, 1024]);
    expect(layout.slots.map((s) => [s.x, s.y])).toEqual(
      count === 5
        ? [
            [0, 0],
            [512, 0],
            [1024, 0],
            [0, 512],
            [512, 512]
          ]
        : [
            [0, 0],
            [512, 0],
            [1024, 0],
            [0, 512],
            [512, 512],
            [1024, 512]
          ]
    );
  });

  it('номера ячеек идут с единицы по порядку', () => {
    expect(layoutFor(4).slots.map((s) => s.index)).toEqual([1, 2, 3, 4]);
  });

  it('за пределами 1..6 считает по границе', () => {
    expect(layoutFor(0).count).toBe(1);
    expect(layoutFor(99).count).toBe(6);
    expect(layoutFor(99).width).toBe(1536);
  });
});

describe('badgeDiameter', () => {
  it('≈12% ячейки, но не меньше 36 px', () => {
    expect(badgeDiameter(640)).toBe(77);
    expect(badgeDiameter(512)).toBe(61);
    expect(badgeDiameter(100)).toBe(36);
  });
});

describe('fitContain', () => {
  it('вписывает широкий кроп в квадратную ячейку', () => {
    const box = fitContain(1280, 640, 640, 640);
    expect(box).toEqual({ x: 0, y: 160, width: 640, height: 320 });
  });

  it('вписывает узкий кроп по высоте', () => {
    const box = fitContain(320, 640, 640, 640);
    expect(box).toEqual({ x: 160, y: 0, width: 320, height: 640 });
  });

  it('не выходит за ячейку при любых пропорциях', () => {
    for (const [w, h] of [[1, 1000], [1000, 1], [500, 500], [1920, 1080]]) {
      const box = fitContain(w, h, 512, 512);
      expect(box.x + box.width).toBeLessThanOrEqual(512);
      expect(box.y + box.height).toBeLessThanOrEqual(512);
      expect(box.width).toBeGreaterThan(0);
      expect(box.height).toBeGreaterThan(0);
    }
  });
});

describe('analyzeMaxTokens', () => {
  it('универсальный: не меньше 1200, растёт с числом предметов, максимум 3000', () => {
    expect(analyzeMaxTokens('universal', 1)).toBe(1200);
    expect(analyzeMaxTokens('universal', 3)).toBe(2100);
    expect(analyzeMaxTokens('universal', 6)).toBe(3000);
  });

  it('радио: 900×N, максимум 3500', () => {
    expect(analyzeMaxTokens('radio', 1)).toBe(900);
    expect(analyzeMaxTokens('radio', 3)).toBe(2700);
    expect(analyzeMaxTokens('radio', 6)).toBe(3500);
  });
});
