import type {
  AppSettings,
  CallKind,
  GatewayChatResult,
  GatewayModelInfo,
  KodikUsageItem,
  KodikUsageSummary,
  ProfileId,
  TokenUsage
} from '../types';
import { db, saveLastGatewayError } from './db';
import { DEFAULT_PROMPTS, buildAnalyzeUserText } from './prompts';

const DEFAULT_TIMEOUT_MS = 60_000;

export class GatewayError extends Error {
  status: number;
  isNetwork: boolean;

  constructor(message: string, status = 0, isNetwork = false) {
    super(message);
    this.name = 'GatewayError';
    this.status = status;
    this.isNetwork = isNetwork;
  }
}

export function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

function redactSecret(text: string, secret: string): string {
  const key = secret.trim();
  if (key.length < 4) return text;
  return text.split(key).join('[СКРЫТО]');
}

export function mapHttpError(status: number, isNetwork: boolean): string {
  if (isNetwork) return 'Нет сети или шлюз не ответил вовремя';
  if (status === 401) return 'Неверный ключ API';
  if (status === 402 || status === 403) return 'Нет средств или доступа к модели';
  if (status === 429) return 'Лимит шлюза, подожди минуту';
  if (status >= 500) return 'Шлюз недоступен, повторю позже';
  return `Ошибка шлюза (HTTP ${status})`;
}

/**
 * Достаёт человекочитаемое пояснение из тела ошибки шлюза
 * ({error:{message}}, {error:"..."} или {message:"..."}).
 */
export function extractServerErrorDetail(rawText: string, secret = ''): string {
  let detail = '';
  try {
    const data = JSON.parse(rawText) as Record<string, unknown>;
    const err = data.error;
    if (typeof err === 'string') {
      detail = err;
    } else if (err && typeof err === 'object') {
      const rec = err as Record<string, unknown>;
      if (typeof rec.message === 'string') detail = rec.message;
      else if (typeof rec.code === 'string') detail = rec.code;
    } else if (typeof data.message === 'string') {
      detail = data.message;
    } else if (typeof data.detail === 'string') {
      detail = data.detail;
    }
  } catch {
    detail = rawText;
  }
  const clean = redactSecret(detail, secret).replace(/\s+/g, ' ').trim();
  if (!clean || clean.startsWith('<')) return '';
  return clean.length > 240 ? `${clean.slice(0, 239)}…` : clean;
}

/** Короткая подсказка владельцу по частым причинам HTTP 400. */
export function hintForBadRequest(detail: string): string {
  const d = detail.toLowerCase();
  if (/max_tokens|max_completion_tokens/.test(d)) {
    return 'превышен лимит токенов модели';
  }
  if (/image|vision|multimodal|modalit|изображен/.test(d)) {
    return 'модель не принимает изображения — нужна модель с пометкой vision';
  }
  if (/temperature/.test(d)) return 'модель не принимает temperature';
  if (/response_format|json/.test(d)) return 'модель не поддерживает JSON-режим';
  return '';
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  secret = ''
): Promise<{ status: number; data: unknown; latencyMs: number; rawText: string }> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), timeoutMs);
  const t0 = performance.now();

  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    const latencyMs = Math.round(performance.now() - t0);
    const rawText = await res.text();
    let data: unknown = null;
    try {
      data = JSON.parse(rawText);
    } catch {
      data = null;
    }

    if (!res.ok) {
      const baseMsg = mapHttpError(res.status, false);
      const serverDetail = res.status === 400 ? extractServerErrorDetail(rawText, secret) : '';
      const hint = res.status === 400 ? hintForBadRequest(serverDetail) : '';
      const detail = serverDetail ? `: ${serverDetail}` : hint ? ` (${hint})` : '';
      const suffix = serverDetail && hint ? ` (${hint})` : '';
      throw new GatewayError(`${baseMsg}${detail}${suffix}`, res.status, false);
    }

    return { status: res.status, data, latencyMs, rawText };
  } catch (err) {
    if (err instanceof GatewayError) throw err;
    throw new GatewayError(mapHttpError(0, true), 0, true);
  } finally {
    window.clearTimeout(timer);
  }
}

export function buildMockAnalysisJson(profile: ProfileId, count: number): string {
  const safeCount = Math.max(1, Math.min(6, Math.round(count)));
  if (profile === 'radio') {
    const items = Array.from({ length: safeCount }, (_, i) => ({
      index: i + 1,
      name: i === 0 ? 'Радиоприёмник ВЭФ-202' : `Радиодеталь или прибор №${i + 1}`,
      model: i === 0 ? 'ВЭФ-202' : null,
      type: i === 0 ? 'транзисторное' : 'компонент',
      year_estimate: '1970-е',
      typical_defects: ['окисленный барабан переключателя', 'высохшие электролиты'],
      check_30s: ['проверить батарейный отсек', 'покрутить ручку настройки', 'осмотреть шкалу'],
      price_working_rub: { low: 1500, likely: 2800, high: 4500 },
      price_broken_rub: { low: 500, likely: 900, high: 1500 },
      donor_value: 'целый корпус, ручки, шкала и динамик',
      branch_recommendation: {
        branch: i === 0 ? 'upgrade_bt' : 'flip',
        rationale: 'Хорошая база под обратимый Bluetooth-мод без переделки корпуса'
      },
      bt_mod_difficulty: 'легко',
      dont_buy_signs: ['треснувший корпус', 'следы залития и коррозии'],
      verdict: i === 0 ? 'присмотреться' : 'мимо',
      spoken_summary:
        i === 0
          ? 'Похоже на ВЭФ двести два. Если корпус целый и цена до тысячи рублей — можно брать под восстановление или блютуз-мод.'
          : 'Простой массовый экземпляр без редкости. Лучше пройти мимо.',
      confidence: i === 0 ? 0.82 : 0.65
    }));
    return JSON.stringify({
      items,
      overall: 'В первую очередь посмотри первый предмет — самый интересный кандидат.'
    });
  }

  const items = Array.from({ length: safeCount }, (_, i) => ({
    index: i + 1,
    name: i === 0 ? 'Винтажный фотоаппарат (имитация)' : `Винтажный предмет №${i + 1}`,
    category: i === 0 ? 'фототехника' : 'быт',
    brand: i === 0 ? 'Зоркий' : null,
    model: i === 0 ? 'Зоркий-4' : null,
    year_estimate: '1960–1970-е',
    description: 'Демонстрационная карточка в режиме Mock без обращения к шлюзу.',
    rarity: { level: i === 0 ? 'средняя' : 'низкая', why: 'частая модель на вторичном рынке РФ' },
    condition_from_photo: 'требуется осмотр вживую',
    price_rub: { low: 800, likely: 1600, high: 2800, basis: 'экспертная оценка без данных' },
    red_flags: ['возможный грибок в оптике'],
    check_30s: ['проверить ход затвора', 'посмотреть линзы на просвет', 'убедиться в наличии катушки'],
    ask_seller: ['работал ли затвор недавно', 'есть ли чехол в комплекте'],
    verdict: i === 0 ? 'присмотреться' : 'не уверен',
    spoken_summary:
      i === 0
        ? 'Похоже на дальномерный фотоаппарат. Если оптика чистая и затвор щёлкает — стоит присмотреться.'
        : 'Недостаточно деталей на фото, чтобы точно оценить. Подойди ближе при съёмке.',
    confidence: i === 0 ? 0.78 : 0.45
  }));

  return JSON.stringify({
    items,
    overall: safeCount > 1 ? 'Сначала проверь первый предмет.' : null
  });
}

async function logCall(entry: {
  kind: CallKind;
  profile: ProfileId | 'qa';
  model: string;
  usage: TokenUsage | null;
  latencyMs: number;
  ok: boolean;
  error: string | null;
  cached: boolean;
}): Promise<void> {
  try {
    await db.calls.add({
      id: crypto.randomUUID(),
      ts: Date.now(),
      kind: entry.kind,
      profile: entry.profile,
      model: entry.model,
      promptTokens: entry.usage?.prompt_tokens ?? null,
      completionTokens: entry.usage?.completion_tokens ?? null,
      reasoningTokens: entry.usage?.completion_tokens_details?.reasoning_tokens ?? null,
      latencyMs: entry.latencyMs,
      ok: entry.ok,
      error: entry.error,
      cached: entry.cached
    });
  } catch {
    // Лог не должен ломать пользовательский поток
  }
}

export async function fetchModels(settings: AppSettings): Promise<GatewayModelInfo[]> {
  const base = normalizeBaseUrl(settings.baseUrl);
  const key = settings.apiKey.trim();
  if (!base) throw new GatewayError('Укажи Base URL шлюза');
  if (!key) throw new GatewayError('Вставь API-ключ');

  const { data } = await fetchJsonWithTimeout(
    `${base}/models`,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${key}` }
    },
    25_000,
    key
  );

  const list =
    data && typeof data === 'object' && Array.isArray((data as { data?: unknown }).data)
      ? (data as { data: unknown[] }).data
      : [];

  return list
    .map((entry): GatewayModelInfo | null => {
      if (typeof entry === 'string') {
        return { id: entry, maxCompletionTokens: null, supportsVision: false };
      }
      if (!entry || typeof entry !== 'object') return null;
      const rec = entry as Record<string, unknown>;
      const id = typeof rec.id === 'string' ? rec.id : '';
      if (!id) return null;
      const topProvider = rec.top_provider as Record<string, unknown> | undefined;
      const maxTokensRaw = rec.max_completion_tokens ?? topProvider?.max_completion_tokens;
      const maxCompletionTokens =
        typeof maxTokensRaw === 'number' && Number.isFinite(maxTokensRaw) ? maxTokensRaw : null;

      const arch = rec.architecture as Record<string, unknown> | undefined;
      const inputMods = arch?.input_modalities ?? rec.input_modalities ?? rec.modalities;
      const supportsVision =
        (Array.isArray(inputMods) && inputMods.includes('image')) ||
        rec.vision === true ||
        rec.supports_vision === true;

      return { id, maxCompletionTokens, supportsVision };
    })
    .filter((m): m is GatewayModelInfo => m !== null)
    .sort((a, b) => a.id.localeCompare(b.id));
}

export interface ChatRequestOptions {
  kind: CallKind;
  profile: ProfileId | 'qa';
  model: string;
  messages: unknown[];
  maxTokens: number;
  temperature: number;
  jsonMode?: boolean;
  maxCompletionLimit?: number | null;
  /** Сколько предметов ждём в ответе — нужно Mock'у и разбору (ТЗ §9.1). */
  expectedItems?: number;
}

export async function chatCompletions(
  settings: AppSettings,
  options: ChatRequestOptions
): Promise<GatewayChatResult> {
  if (settings.mockMode) {
    const content =
      options.profile === 'qa'
        ? 'Это ответ в режиме Mock. В реальном режиме я коротко отвечу голосом по твоему вопросу.'
        : buildMockAnalysisJson(options.profile, options.expectedItems ?? 1);
    const result: GatewayChatResult = {
      content,
      usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
      latencyMs: 5,
      model: 'mock',
      finishReason: 'stop',
      reasoningExhausted: false
    };
    await logCall({
      kind: options.kind,
      profile: options.profile,
      model: 'mock',
      usage: result.usage,
      latencyMs: result.latencyMs,
      ok: true,
      error: null,
      cached: false
    });
    return result;
  }

  const base = normalizeBaseUrl(settings.baseUrl);
  const key = settings.apiKey.trim();
  if (!base) throw new GatewayError('Укажи Base URL шлюза');
  if (!key) throw new GatewayError('Вставь API-ключ');
  if (!options.model.trim()) throw new GatewayError('Выбери модель в Настройках');

  // Reasoning не ограничиваем искусственно — подрезаем только под жёсткий лимит каталога
  const maxTokens =
    options.maxCompletionLimit && options.maxCompletionLimit > 0
      ? Math.min(options.maxTokens, options.maxCompletionLimit)
      : options.maxTokens;

  const basePayload: Record<string, unknown> = {
    model: options.model.trim(),
    messages: options.messages,
    max_tokens: maxTokens,
    temperature: options.temperature
  };

  const url = `${base}/chat/completions`;
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${key}`
  };

  const runOnce = async (withJsonMode: boolean) => {
    const payload = withJsonMode
      ? { ...basePayload, response_format: { type: 'json_object' } }
      : basePayload;
    return fetchJsonWithTimeout(
      url,
      { method: 'POST', headers, body: JSON.stringify(payload) },
      DEFAULT_TIMEOUT_MS,
      key
    );
  };

  try {
    let resp;
    try {
      resp = await runOnce(!!options.jsonMode);
    } catch (err) {
      if (options.jsonMode && err instanceof GatewayError && err.status === 400) {
        resp = await runOnce(false);
      } else {
        throw err;
      }
    }

    const body = (resp.data ?? {}) as Record<string, unknown>;
    const choices = Array.isArray(body.choices) ? (body.choices as Record<string, unknown>[]) : [];
    const first = choices[0];
    const message = (first?.message ?? {}) as Record<string, unknown>;
    const content = typeof message.content === 'string' ? message.content : null;
    const finishReason = typeof first?.finish_reason === 'string' ? first.finish_reason : null;
    const usage = (body.usage ?? null) as TokenUsage | null;
    const model = typeof body.model === 'string' ? body.model : options.model;

    const reasoningTokens = usage?.completion_tokens_details?.reasoning_tokens ?? 0;
    const completionTokens = usage?.completion_tokens ?? 0;
    const reasoningExhausted =
      content === null && completionTokens > 0 && reasoningTokens >= completionTokens;

    await logCall({
      kind: options.kind,
      profile: options.profile,
      model,
      usage,
      latencyMs: resp.latencyMs,
      ok: !reasoningExhausted,
      error: reasoningExhausted ? 'Весь лимит max_tokens ушёл в reasoning' : null,
      cached: false
    });

    return { content, usage, latencyMs: resp.latencyMs, model, finishReason, reasoningExhausted };
  } catch (err) {
    const msg = err instanceof Error ? redactSecret(err.message, key) : 'Неизвестная ошибка';
    const status = err instanceof GatewayError ? err.status : 0;
    await saveLastGatewayError({
      status,
      kind: options.kind,
      model: options.model,
      message: msg
    });
    await logCall({
      kind: options.kind,
      profile: options.profile,
      model: options.model,
      usage: null,
      latencyMs: 0,
      ok: false,
      error: msg,
      cached: false
    });
    throw err;
  }
}

export interface AnalyzeImage {
  /** data URL вида data:image/jpeg;base64,... (способ подтверждён спайкой M0). */
  dataUrl: string;
  mimeType: string;
}

/** Лимиты max_tokens по профилям (ТЗ §9.3): на весь ответ, с учётом числа предметов. */
export function analyzeMaxTokens(profile: ProfileId, count: number): number {
  const n = Math.max(1, count);
  if (profile === 'radio') return Math.min(3500, 900 * n);
  return Math.max(1200, Math.min(3000, 700 * n));
}

/** Blob → data URL без обращений к сети. */
export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Не удалось прочитать изображение'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Разбор изображения: один вызов chat/completions с картинкой и шаблоном
 * вопроса (ТЗ §9.2). Схема сообщения — [{type:"text"}, {type:"image_url"}].
 */
export async function analyzeImage(
  settings: AppSettings,
  params: {
    profile: ProfileId;
    image: AnalyzeImage;
    count: number;
    question?: string;
    model?: string;
  }
): Promise<GatewayChatResult> {
  const model = (params.model ?? settings.models[params.profile] ?? '').trim() ||
    settings.models.universal.trim();
  const systemPrompt = settings.prompts[params.profile] || DEFAULT_PROMPTS[params.profile];
  const userText = buildAnalyzeUserText(params.count, params.question);

  return chatCompletions(settings, {
    kind: 'analyze',
    profile: params.profile,
    model,
    messages: [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: [
          { type: 'text', text: userText },
          { type: 'image_url', image_url: { url: params.image.dataUrl } }
        ]
      }
    ],
    maxTokens: analyzeMaxTokens(params.profile, params.count),
    temperature: 0.2,
    jsonMode: true,
    expectedItems: params.count
  });
}

export async function testConnection(
  settings: AppSettings,
  model: string
): Promise<GatewayChatResult> {
  return chatCompletions(settings, {
    kind: 'ask',
    profile: 'qa',
    model,
    messages: [{ role: 'user', content: 'Скажи ровно одно слово: ok' }],
    maxTokens: 128,
    temperature: 0,
    jsonMode: false
  });
}

export async function fetchUsageSummary(settings: AppSettings): Promise<KodikUsageSummary> {
  const base = normalizeBaseUrl(settings.baseUrl);
  const key = settings.apiKey.trim();
  if (!base || !key) throw new GatewayError('Укажи Base URL и API-ключ');
  const path = settings.statsSummaryPath.trim() || '/usage/me/summary';
  const url = /^https?:\/\//i.test(path) ? path : `${base}${path.startsWith('/') ? '' : '/'}${path}`;
  const { data } = await fetchJsonWithTimeout(
    url,
    { method: 'GET', headers: { Authorization: `Bearer ${key}` } },
    25_000,
    key
  );
  return data as KodikUsageSummary;
}

export async function fetchUsageList(settings: AppSettings, limit = 20): Promise<KodikUsageItem[]> {
  const base = normalizeBaseUrl(settings.baseUrl);
  const key = settings.apiKey.trim();
  if (!base || !key) throw new GatewayError('Укажи Base URL и API-ключ');
  const path = settings.statsListPath.trim() || '/usage/me';
  const safeLimit = Math.max(1, Math.min(200, Math.round(limit)));
  const rawUrl = /^https?:\/\//i.test(path) ? path : `${base}${path.startsWith('/') ? '' : '/'}${path}`;
  const sep = rawUrl.includes('?') ? '&' : '?';
  const { data } = await fetchJsonWithTimeout(
    `${rawUrl}${sep}limit=${safeLimit}`,
    { method: 'GET', headers: { Authorization: `Bearer ${key}` } },
    25_000,
    key
  );
  return Array.isArray(data) ? (data as KodikUsageItem[]) : [];
}