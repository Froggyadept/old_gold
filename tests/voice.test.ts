import { describe, expect, it } from 'vitest';
import {
  buildAnalysisSpeech,
  buildItemSpeech,
  firstSentence,
  queueResultSpeech,
  takeResultSpeech
} from '../src/lib/voice';
import type { Item } from '../src/types';

function item(overrides: Partial<Item> = {}): Item {
  return {
    id: 'i1',
    createdAt: 1,
    updatedAt: 1,
    title: 'ВЭФ-202',
    category: 'радио',
    tags: [],
    status: 'скан',
    branch: null,
    batchId: null,
    batchIndex: null,
    photoIds: [],
    analysis: {
      profile: 'radio',
      model: 'm',
      parsed: {
        index: 1,
        name: 'ВЭФ-202',
        verdict: 'присмотреться',
        spoken_summary: 'Нормальный приёмник. Корпус целый. Берём, если дешевле двух тысяч.',
        confidence: 0.7
      },
      raw: '{}',
      confidence: 0.7,
      verdict: 'присмотреться',
      createdAt: 1
    },
    purchase: null,
    repair: null,
    sale: null,
    voiceNotes: [],
    ...overrides
  };
}

describe('firstSentence', () => {
  it('берёт первое предложение и чистит пробелы', () => {
    expect(firstSentence('Привет! Как дела?')).toBe('Привет!');
    expect(firstSentence('  Одно   предложение без точки  ')).toBe('Одно предложение без точки');
    expect(firstSentence('')).toBe('');
  });
});

describe('buildAnalysisSpeech', () => {
  it('озвучивает каждый предмет и общую рекомендацию', () => {
    const lines = buildAnalysisSpeech(
      [
        { index: 1, verdict: 'присмотреться', spoken: 'Хороший аппарат.' },
        { index: 2, verdict: 'не уверен', spoken: 'Мало деталей.' }
      ],
      'Сначала разбирай первый.'
    );
    expect(lines).toEqual([
      'Предмет 1. Хороший аппарат.',
      'Предмет 2. Мало деталей.',
      'Сначала разбирай первый.'
    ]);
  });

  it('для вердикта «мимо» оставляет только короткий сигнал', () => {
    const lines = buildAnalysisSpeech([
      {
        index: 3,
        verdict: 'мимо',
        spoken: 'Массовый хлам. Восстанавливать дорого. Не берём.'
      }
    ]);
    expect(lines).toEqual(['Предмет 3. Мимо. Массовый хлам.']);
  });

  it('без overall и с пустыми репликами не отдаёт пустых строк', () => {
    expect(buildAnalysisSpeech([{ index: 1, verdict: 'не уверен', spoken: '  ' }], null)).toEqual([
      'Предмет 1.'
    ]);
    expect(buildAnalysisSpeech([], null)).toEqual([]);
  });
});

describe('buildItemSpeech', () => {
  it('для «присмотреться» — полное резюме', () => {
    expect(buildItemSpeech(item())).toBe(
      'Предмет 1. Нормальный приёмник. Корпус целый. Берём, если дешевле двух тысяч.'
    );
  });

  it('для «мимо» — короткий сигнал с первым предложением', () => {
    const base = item();
    const spoken = 'Массовый хлам. Восстанавливать дорого.';
    const withVerdict = {
      ...base,
      analysis: {
        ...base.analysis!,
        verdict: 'мимо' as const,
        parsed: { ...base.analysis!.parsed!, verdict: 'мимо' as const, spoken_summary: spoken }
      }
    };
    expect(buildItemSpeech(withVerdict)).toBe('Предмет 1 — мимо. Массовый хлам.');
  });

  it('без разбора возвращает название', () => {
    expect(buildItemSpeech(item({ analysis: null }))).toBe('Предмет 1. ВЭФ-202');
  });
});

describe('очередь озвучки между экранами', () => {
  it('камера кладёт реплики, карточка забирает их один раз', () => {
    queueResultSpeech(['Предмет 1. Ок.']);
    expect(takeResultSpeech()).toEqual(['Предмет 1. Ок.']);
    expect(takeResultSpeech()).toBeNull();
  });

  it('пустой список не создаёт очередь', () => {
    queueResultSpeech(['  ', '']);
    expect(takeResultSpeech()).toBeNull();
  });
});
