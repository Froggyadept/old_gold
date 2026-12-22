import type { GatewayModelInfo, ModelView, ProfileId } from '../types';
import { estimateScanCost } from './pricing';

/**
 * Отбор моделей для каталога в Настройках (M6).
 *
 * В шлюзе почти тысяча моделей, и глазами найти нужную тяжело. Здесь —
 * только чистые функции: какие модели подходят под задачу «разбор фото на
 * барахолке», какие дешёвые, какие любимые. Ничего не ломается, если каталог
 * не загружен — тогда показываются все.
 */

/** Явно не наши задачи: генерация картинок, эмбеддинги, модерация, OCR-специфика. */
const OFF_TOPIC = [
  /(^|\/)(dall-e|stable-diffusion|sdxl|flux|midjourney|imagen|ideogram|recraft|kolors|seedream)/i,
  /(^|\/)(text-embedding|embedding|embed-)/i,
  /(^|\/)(whisper|tts|audio|speech|transcribe|realtime-audio)/i,
  /(^|\/)(moderation|rerank|guard|guardrail)/i,
  /(^|\/)(llama-guard|nemo-guard)/i,
  /(^|\/)(codestral|codellama|codex|code-|coder|deepseek-coder|qwen-coder)/i
];

/** Модели, которые точно не разбирают фото: их бесполезно ставить на камеру. */
export function isOffTopic(model: GatewayModelInfo): boolean {
  return OFF_TOPIC.some((re) => re.test(model.id));
}

export function isFree(model: GatewayModelInfo): boolean {
  return (model.inputPricePer1m ?? 0) === 0 && (model.outputPricePer1m ?? 0) === 0;
}

/** Модель годится для разбора фото: приносит vision и не служебная. */
export function isScanReady(model: GatewayModelInfo): boolean {
  return model.supportsVision && !isOffTopic(model);
}

/**
 * Порядок в «рекомендованных»: флагманские имена на барахолке интереснее
 * редакций «preview», «free», «alpha» — их ставим ниже.
 */
const NAME_PENALTY = [
  { re: /preview|alpha|beta|exp/i, score: 2 },
  { re: /:free$|:beta$/i, score: 1.5 },
  { re: /thinking|reasoner|r1/i, score: 1 }
];

export function modelScore(model: GatewayModelInfo, usdToRub: number): number {
  const estimate = estimateScanCost(model, 1);
  const rub = (estimate?.amount ?? 0) * (usdToRub > 0 ? usdToRub : 95);
  // Цена в рублях — главный фактор, но дешевле 0.05 ₽ считаем одинаково дешёвыми.
  let score = Math.log10(Math.max(0.05, rub) + 1) * 10;
  for (const penalty of NAME_PENALTY) {
    if (penalty.re.test(model.id)) score += penalty.score;
  }
  if (!model.supportsVision) score += 4;
  if (model.reasoningMandatory) score += 2;
  return score;
}

export interface ModelFilterOptions {
  view: ModelView;
  query: string;
  favorites: string[];
  usdToRub: number;
  /** Какие модели уже назначены в слоты профилей. */
  assigned?: Partial<Record<ProfileId | 'qa', string>>;
  limit?: number;
}

export interface ModelListResult {
  visible: GatewayModelInfo[];
  /** Сколько моделей всего в каталоге. */
  total: number;
  /** Сколько подошло под выбранный вид и поиск (до обрезки по limit). */
  matched: number;
  /** Сколько моделей не попало в выбранный вид. */
  hidden: number;
  /** Сколько всего с vision в каталоге — для подписи чипов. */
  visionCount: number;
}

export function filterModels(
  models: GatewayModelInfo[],
  options: ModelFilterOptions
): ModelListResult {
  const query = options.query.trim().toLowerCase();
  const favorites = new Set(options.favorites);
  const visionCount = models.filter((m) => m.supportsVision).length;

  const matchesQuery = (m: GatewayModelInfo) =>
    !query || m.id.toLowerCase().includes(query);

  const base = models.filter(matchesQuery);

  let pool: GatewayModelInfo[];
  if (options.view === 'recommended') {
    pool = base.filter(isScanReady);
  } else if (options.view === 'vision') {
    pool = base.filter((m) => m.supportsVision);
  } else if (options.view === 'cheap') {
    pool = base
      .filter((m) => !isOffTopic(m))
      .filter((m) => {
        const estimate = estimateScanCost(m, 1);
        const rub = (estimate?.amount ?? 0) * (options.usdToRub > 0 ? options.usdToRub : 95);
        return rub <= 1;
      });
  } else {
    pool = base;
  }

  const assigned = options.assigned ?? {};
  const sorted = [...pool].sort((a, b) => {
    const favA = favorites.has(a.id) ? 0 : 1;
    const favB = favorites.has(b.id) ? 0 : 1;
    if (favA !== favB) return favA - favB;
    const scoreDiff = modelScore(a, options.usdToRub) - modelScore(b, options.usdToRub);
    if (Math.abs(scoreDiff) > 0.001) return scoreDiff;
    return a.id.localeCompare(b.id);
  });

  // Назначенные модели всегда видно в списке, даже если они в «чужих» видах.
  const seen = new Set(sorted.map((m) => m.id));
  for (const value of Object.values(assigned)) {
    if (!value || seen.has(value)) continue;
    const found = models.find((m) => m.id === value);
    if (found && matchesQuery(found)) {
      sorted.unshift(found);
      seen.add(found.id);
    }
  }

  const limit = options.limit && options.limit > 0 ? options.limit : sorted.length;
  const visible = sorted.slice(0, limit);
  return {
    visible,
    total: models.length,
    matched: sorted.length,
    hidden: Math.max(0, models.length - sorted.length),
    visionCount
  };
}

export const MODEL_VIEW_OPTIONS: readonly { value: ModelView; label: string; hint: string }[] = [
  {
    value: 'recommended',
    label: 'Рекомендованные',
    hint: 'С фото, не служебные, сначала дешёвые и без лишних рассуждений'
  },
  { value: 'vision', label: 'Все с фото', hint: 'Все модели каталога, которые принимают картинки' },
  { value: 'cheap', label: 'До 1 ₽', hint: 'Разбор одного предмета дешевле рубля' },
  { value: 'all', label: 'Весь каталог', hint: 'Все модели шлюза, включая генераторы картинок' }
];
