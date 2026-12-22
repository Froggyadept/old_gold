import { describe, expect, it } from 'vitest';
import type { AppSettings, Item } from '../src/types';
import { DEFAULT_SETTINGS } from '../src/lib/db';
import {
  buildExportPayload,
  base64ToBlob,
  blobToBase64,
  exportFileName,
  mergeItems,
  mergePhotos,
  mergeSettings,
  normalizeImportedItem,
  parseExportText
} from '../src/lib/transfer';

function makeItem(overrides: Partial<Item> = {}): Item {
  return {
    id: 'id-1',
    createdAt: 100,
    updatedAt: 100,
    title: 'Ригонда',
    category: 'радиола',
    tags: ['радио'],
    status: 'скан',
    branch: null,
    batchId: null,
    batchIndex: null,
    photoIds: ['p1'],
    analysis: null,
    purchase: null,
    repair: null,
    sale: null,
    voiceNotes: [],
    ...overrides
  };
}

const settings: AppSettings = { ...DEFAULT_SETTINGS, apiKey: 'secret-key-123' };

describe('buildExportPayload', () => {
  it('без галочки ключ API в файл не попадает', () => {
    const payload = buildExportPayload({
      items: [makeItem()],
      photos: [],
      settings,
      includeApiKey: false,
      now: 42
    });
    expect(payload.includesApiKey).toBe(false);
    expect(payload.settings?.apiKey).toBeUndefined();
    expect(payload.exportedAt).toBe(42);
    expect(payload.items).toHaveLength(1);
    // строка ключа не должна встречаться в тексте файла вообще
    expect(JSON.stringify(payload)).not.toContain('secret-key-123');
  });

  it('с галочкой ключ присутствует', () => {
    const payload = buildExportPayload({
      items: [],
      photos: [],
      settings,
      includeApiKey: true
    });
    expect(payload.settings?.apiKey).toBe('secret-key-123');
    // исходные настройки не мутируются
    expect(settings.apiKey).toBe('secret-key-123');
  });
});

describe('parseExportText', () => {
  function goodPayload() {
    return JSON.stringify(
      buildExportPayload({ items: [makeItem()], photos: [], settings, includeApiKey: false })
    );
  }

  it('читает свой файл', () => {
    const result = parseExportText(goodPayload());
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.items).toHaveLength(1);
      expect(result.data.app).toBe('skop');
    }
  });

  it('битый JSON — понятная ошибка, не исключение', () => {
    const result = parseExportText('{"app": "skop", ');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('JSON');
  });

  it('чужой файл отвергается', () => {
    const result = parseExportText(JSON.stringify({ app: 'other', version: 1, items: [] }));
    expect(result.ok).toBe(false);
  });

  it('файл новее приложения отвергается', () => {
    const result = parseExportText(
      JSON.stringify({ app: 'skop', version: 99, items: [] })
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('новее');
  });

  it('экспорт без списка карточек отвергается', () => {
    const result = parseExportText(JSON.stringify({ app: 'skop', version: 1 }));
    expect(result.ok).toBe(false);
  });
});

describe('mergeItems', () => {
  it('новая карточка добавляется', () => {
    const result = mergeItems([], [makeItem({ id: 'new' })]);
    expect(result.added).toBe(1);
    expect(result.updated).toBe(0);
    expect(result.toPut.map((item) => item.id)).toEqual(['new']);
  });

  it('побеждает более свежий updatedAt (из файла)', () => {
    const existing = [makeItem({ id: 'x', updatedAt: 100, title: 'старое' })];
    const incoming = [makeItem({ id: 'x', updatedAt: 200, title: 'новое' })];
    const result = mergeItems(existing, incoming);
    expect(result.updated).toBe(1);
    expect(result.toPut[0]?.title).toBe('новое');
  });

  it('более старая карточка из файла не затирает свежую на устройстве', () => {
    const existing = [makeItem({ id: 'x', updatedAt: 300, title: 'новое' })];
    const incoming = [makeItem({ id: 'x', updatedAt: 100, title: 'старое' })];
    const result = mergeItems(existing, incoming);
    expect(result.updated).toBe(0);
    expect(result.skipped).toBe(1);
    expect(result.toPut).toHaveLength(0);
  });

  it('равный updatedAt — пропуск (повторный импорт идемпотентен)', () => {
    const existing = [makeItem({ id: 'x', updatedAt: 100 })];
    const result = mergeItems(existing, [makeItem({ id: 'x', updatedAt: 100 })]);
    expect(result.skipped).toBe(1);
    expect(result.toPut).toHaveLength(0);
  });

  it('карточки без id пропускаются', () => {
    const result = mergeItems([], [{ title: 'без id' }, { id: '', title: 'пустой id' }]);
    expect(result.skipped).toBe(2);
    expect(result.toPut).toHaveLength(0);
  });

  it('слияние смешанного набора: новые, свежие и устаревшие', () => {
    const existing = [makeItem({ id: 'a', updatedAt: 50 }), makeItem({ id: 'b', updatedAt: 900 })];
    const incoming = [
      makeItem({ id: 'a', updatedAt: 60 }), // свежее → обновление
      makeItem({ id: 'b', updatedAt: 700 }), // старее → пропуск
      makeItem({ id: 'c', updatedAt: 1 }) // новое → добавление
    ];
    const result = mergeItems(existing, incoming);
    expect(result.added).toBe(1);
    expect(result.updated).toBe(1);
    expect(result.skipped).toBe(1);
    expect(result.toPut.map((item) => item.id).sort()).toEqual(['a', 'c']);
  });
});

describe('normalizeImportedItem', () => {
  it('заполняет недостающие поля разумными значениями', () => {
    const item = normalizeImportedItem({ id: 'z' });
    expect(item).not.toBeNull();
    expect(item?.title).toBe('Без названия');
    expect(item?.status).toBe('скан');
    expect(item?.tags).toEqual([]);
    expect(item?.purchase).toBeNull();
  });

  it('сохраняет известные поля и чистит неизвестные статусы', () => {
    const item = normalizeImportedItem({
      id: 'z',
      status: 'нет-такого',
      branch: 'флип',
      tags: ['a', 1, 'b'],
      purchase: { priceRub: 300, date: '2026-12-01', place: 'рынок' }
    });
    expect(item?.status).toBe('скан');
    expect(item?.branch).toBe('флип');
    expect(item?.tags).toEqual(['a', 'b']);
    expect(item?.purchase?.priceRub).toBe(300);
  });
});

describe('mergePhotos', () => {
  it('уже существующие фото не перезаписываются', () => {
    const incoming = [
      { id: 'p1', blobBase64: 'AAA', mimeType: 'image/jpeg' },
      { id: 'p2', blobBase64: 'BBB', mimeType: 'image/jpeg' }
    ];
    const result = mergePhotos(['p1'], incoming);
    expect(result.added).toBe(1);
    expect(result.toPut[0]?.id).toBe('p2');
  });

  it('мусор без base64 игнорируется', () => {
    const result = mergePhotos([], [{ id: 'p3' }, { blobBase64: 'CCC' }, 'не объект']);
    expect(result.added).toBe(0);
  });
});

describe('mergeSettings', () => {
  it('настройки из файла применяются поверх текущих', () => {
    const { next, restored } = mergeSettings(
      { ...settings, dailyQuota: 20 },
      { dailyQuota: 5 }
    );
    expect(restored).toBe(true);
    expect(next.dailyQuota).toBe(5);
  });

  it('пустой ключ из файла не затирает ключ на устройстве', () => {
    const { next, apiKeyRestored } = mergeSettings(settings, { baseUrl: 'https://x/v1', apiKey: '' });
    expect(next.apiKey).toBe('secret-key-123');
    expect(apiKeyRestored).toBe(false);
    expect(next.baseUrl).toBe('https://x/v1');
  });

  it('ключ из файла восстанавливается', () => {
    const { next, apiKeyRestored } = mergeSettings(
      { ...settings, apiKey: '' },
      { apiKey: 'from-file' }
    );
    expect(next.apiKey).toBe('from-file');
    expect(apiKeyRestored).toBe(true);
  });

  it('вложенные models и prompts сливаются, а не заменяются', () => {
    const { next } = mergeSettings(settings, { models: { universal: 'new/model' } as never });
    expect(next.models.universal).toBe('new/model');
    expect(next.models.radio).toBe(settings.models.radio);
    expect(next.prompts.universal).toBe(settings.prompts.universal);
  });

  it('без настроек в файле возвращает текущие', () => {
    const { next, restored } = mergeSettings(settings, null);
    expect(restored).toBe(false);
    expect(next).toBe(settings);
  });
});

describe('base64 и имя файла', () => {
  it('blob → base64 → blob сохраняет байты', async () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 255, 13, 10]);
    const blob = new Blob([bytes], { type: 'image/jpeg' });
    const encoded = await blobToBase64(blob);
    const back = base64ToBlob(encoded, 'image/jpeg');
    expect(back.type).toBe('image/jpeg');
    expect(new Uint8Array(await back.arrayBuffer())).toEqual(bytes);
  });

  it('имя файла экспорта содержит дату и время', () => {
    const name = exportFileName(new Date(2026, 11, 22, 21, 30).getTime());
    expect(name).toBe('skop-2026-12-22-2130.json');
  });
});
