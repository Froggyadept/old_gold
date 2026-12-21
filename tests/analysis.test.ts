import { describe, expect, it } from 'vitest';
import { parseAnalysisResponse } from '../src/lib/analysis';
import { buildMockAnalysisJson } from '../src/lib/gateway';

describe('parseAnalysisResponse', () => {
  it('разбирает чистый JSON (universal mock)', () => {
    const raw = buildMockAnalysisJson('universal', 1);
    const res = parseAnalysisResponse(raw, 1);
    expect(res.ok).toBe(true);
    expect(res.partial).toBe(false);
    expect(res.items).toHaveLength(1);
    expect(res.items[0]?.verdict).toBe('присмотреться');
  });

  it('разбирает чистый JSON (radio mock, 3 предмета)', () => {
    const raw = buildMockAnalysisJson('radio', 3);
    const res = parseAnalysisResponse(raw, 3);
    expect(res.ok).toBe(true);
    expect(res.items.map((x) => x.index)).toEqual([1, 2, 3]);
  });

  it('отрезает markdown-забор ```json', () => {
    const inner = buildMockAnalysisJson('universal', 1);
    const res = parseAnalysisResponse(`Вот разбор:\n\`\`\`json\n${inner}\n\`\`\`\nУдачи!`, 1);
    expect(res.ok).toBe(true);
    expect(res.items).toHaveLength(1);
  });

  it('извлекает JSON из текста вокруг', () => {
    const inner = buildMockAnalysisJson('radio', 1);
    const res = parseAnalysisResponse(`Смотри сюда ${inner} конец ответа`, 1);
    expect(res.ok).toBe(true);
  });

  it('не падает на битом JSON и ставит partial', () => {
    const res = parseAnalysisResponse('{"items": [{"index": 1, broken', 1);
    expect(res.ok).toBe(false);
    expect(res.partial).toBe(true);
    expect(res.items).toEqual([]);
  });

  it('сигнализирует о несовпадении числа элементов', () => {
    const raw = buildMockAnalysisJson('universal', 2);
    const res = parseAnalysisResponse(raw, 4);
    expect(res.ok).toBe(false);
    expect(res.partial).toBe(true);
    expect(res.items).toHaveLength(2);
    expect(res.issues.some((x) => x.includes('Ожидалось предметов: 4'))).toBe(true);
  });
});