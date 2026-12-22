import { describe, expect, it } from 'vitest';
import { cacheKeySource, normalizeQuestion, sha256Hex } from '../src/lib/hash';

describe('normalizeQuestion', () => {
  it('регистр, «ё», пунктуация и пробелы не плодят разные ключи', () => {
    expect(normalizeQuestion('Что это и сколько стоит?')).toBe(normalizeQuestion('что ЭТО   и сколько стоит'));
    expect(normalizeQuestion('Ёлка сколько?')).toBe('елка сколько');
    expect(normalizeQuestion('  Радио,  ламповое!! ')).toBe('радио ламповое');
  });

  it('пустой вопрос остаётся пустым', () => {
    expect(normalizeQuestion('')).toBe('');
    expect(normalizeQuestion(undefined)).toBe('');
    expect(normalizeQuestion(null)).toBe('');
  });
});

describe('cacheKeySource', () => {
  const base = {
    imageHash: 'abc123',
    profile: 'universal' as const,
    model: 'DeepSeek/Flash',
    question: 'Что это?'
  };

  it('одинаковые входы дают одинаковый ключ', () => {
    expect(cacheKeySource(base)).toBe(cacheKeySource({ ...base }));
  });

  it('вопрос в другом регистре и модели в другом регистре — тот же ключ', () => {
    expect(cacheKeySource({ ...base, question: 'что это' })).toBe(cacheKeySource(base));
    expect(cacheKeySource({ ...base, model: 'deepseek/flash' })).toBe(cacheKeySource(base));
  });

  it('новый вопрос, профиль или байты — другой ключ', () => {
    expect(cacheKeySource({ ...base, question: 'Сколько стоит?' })).not.toBe(cacheKeySource(base));
    expect(cacheKeySource({ ...base, profile: 'radio' })).not.toBe(cacheKeySource(base));
    expect(cacheKeySource({ ...base, imageHash: 'abc124' })).not.toBe(cacheKeySource(base));
    expect(cacheKeySource({ ...base, model: 'other/model' })).not.toBe(cacheKeySource(base));
  });

  it('ключ детерминирован и начинается с версии', () => {
    expect(cacheKeySource(base).startsWith('v1|')).toBe(true);
  });
});

describe('sha256Hex', () => {
  it('считает публично известный хэш', async () => {
    expect(await sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );
  });

  it('принимает Uint8Array и строку одинаково', async () => {
    const bytes = new TextEncoder().encode('abc');
    expect(await sha256Hex(bytes)).toBe(await sha256Hex('abc'));
  });

  it('разные байты дают разные хэши', async () => {
    const a = await sha256Hex(new Uint8Array([1, 2, 3]));
    const b = await sha256Hex(new Uint8Array([1, 2, 4]));
    expect(a).not.toBe(b);
    expect(a).toHaveLength(64);
  });
});
