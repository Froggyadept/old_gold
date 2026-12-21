import type { AnalyzedItemBase, ParsedAnalysis, Verdict } from '../types';

const VALID_VERDICTS = new Set<Verdict>(['присмотреться', 'мимо', 'не уверен']);

export function extractFirstJsonObject(raw: string): string | null {
  let text = String(raw || '').trim();
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence && fence[1]) {
    text = fence[1].trim();
  }
  const start = text.indexOf('{');
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        return text.slice(start, i + 1);
      }
    }
  }
  return null;
}

function normalizeVerdict(value: unknown): Verdict | null {
  if (typeof value !== 'string') return null;
  const v = value.trim().toLowerCase() as Verdict;
  return VALID_VERDICTS.has(v) ? v : null;
}

export function parseAnalysisResponse(raw: string, expectedCount = 1): ParsedAnalysis {
  const issues: string[] = [];
  const candidate = extractFirstJsonObject(raw);

  if (!candidate) {
    return {
      ok: false,
      partial: true,
      envelope: null,
      items: [],
      overall: null,
      raw,
      issues: ['В ответе модели не найден JSON-объект']
    };
  }

  let parsedUnknown: unknown;
  try {
    parsedUnknown = JSON.parse(candidate);
  } catch {
    return {
      ok: false,
      partial: true,
      envelope: null,
      items: [],
      overall: null,
      raw,
      issues: ['Не удалось разобрать JSON из ответа модели']
    };
  }

  if (!parsedUnknown || typeof parsedUnknown !== 'object') {
    return {
      ok: false,
      partial: true,
      envelope: null,
      items: [],
      overall: null,
      raw,
      issues: ['Корневой ответ не является объектом']
    };
  }

  const obj = parsedUnknown as Record<string, unknown>;
  if (!Array.isArray(obj.items)) {
    return {
      ok: false,
      partial: true,
      envelope: null,
      items: [],
      overall: typeof obj.overall === 'string' ? obj.overall : null,
      raw,
      issues: ['Отсутствует массив items']
    };
  }

  const items: AnalyzedItemBase[] = [];
  obj.items.forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object') {
      issues.push(`Элемент ${idx + 1} не является объектом`);
      return;
    }
    const rec = entry as Record<string, unknown>;
    const itemIndex = typeof rec.index === 'number' && Number.isFinite(rec.index)
      ? Math.round(rec.index)
      : idx + 1;
    if (typeof rec.index !== 'number') {
      issues.push(`Элемент ${idx + 1}: нет поля index`);
    }

    const name = typeof rec.name === 'string' && rec.name.trim() ? rec.name.trim() : '';
    if (!name) issues.push(`Элемент ${itemIndex}: отсутствует name`);

    const spoken = typeof rec.spoken_summary === 'string' && rec.spoken_summary.trim()
      ? rec.spoken_summary.trim()
      : '';
    if (!spoken) issues.push(`Элемент ${itemIndex}: отсутствует spoken_summary`);

    const verdict = normalizeVerdict(rec.verdict);
    if (!verdict) issues.push(`Элемент ${itemIndex}: некорректный verdict`);

    const confidence = typeof rec.confidence === 'number' && Number.isFinite(rec.confidence)
      ? Math.max(0, Math.min(1, rec.confidence))
      : null;
    if (confidence === null) issues.push(`Элемент ${itemIndex}: некорректный confidence`);

    items.push({
      ...rec,
      index: itemIndex,
      name: name || `Предмет ${itemIndex}`,
      spoken_summary: spoken,
      verdict: verdict ?? 'не уверен',
      confidence: confidence ?? 0
    });
  });

  if (expectedCount > 0 && items.length !== expectedCount) {
    issues.push(`Ожидалось предметов: ${expectedCount}, получено: ${items.length}`);
  }

  const overall = typeof obj.overall === 'string' ? obj.overall : null;
  const ok = issues.length === 0 && items.length > 0;

  return {
    ok,
    partial: !ok,
    envelope: { items, overall },
    items,
    overall,
    raw,
    issues
  };
}