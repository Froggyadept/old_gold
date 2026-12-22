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

export async function logCall(entry: {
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

const EMPTY_MODEL_INFO: Omit<GatewayModelInfo, 'id'> = {
  maxCompletionTokens: null,
  supportsVision: false,
  supportsTemperature: true,
  supportsJsonMode: true,
  supportsReasoning: false,
  reasoningMandatory: false,
  inputPricePer1m: null,
  outputPricePer1m: null,
  priceCurrency: null
};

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
        return {
          ...EMPTY_MODEL_INFO,
          id: entry
        };
      }
      if (!entry || typeof entry !== 'object') return null;
      const rec = entry as Record<string, unknown>;
      const id = typeof rec.id === 'string' ? rec.id : '';
      if (!id) return null;
      const topProvider = rec.top_provider as Record<string, unknown> | undefined;
      const maxTokensRaw = rec.max_completion_tokens ?? topProvider?.max_completion_tokens;
      const maxCompletionTokens =
        typeof maxTokensRaw === 'number' && Number.isFinite(maxTokensRaw) ? maxTokensRaw : null;

      const num = (value: unknown): number | null =>
        typeof value === 'number' && Number.isFinite(value) ? value : null;
      // Каталог KodikRouter отдаёт цены сразу за 1M токенов (input_price_per_1m).
      // OpenRouter-подобные шлюзы могут прислать цену за токен — приводим к 1M.
      const pricePer1m = (raw: unknown): number | null => {
        const n = num(raw);
        if (n === null) return null;
        return n > 0 && n < 0.01 ? n * 1_000_000 : n;
      };
      const inputPricePer1m = pricePer1m(rec.input_price_per_1m ?? rec.inputPricePer1m);
      const outputPricePer1m = pricePer1m(rec.output_price_per_1m ?? rec.outputPricePer1m);
      const priceCurrencyRaw = rec.price_currency ?? rec.priceCurrency;
      const priceCurrency = typeof priceCurrencyRaw === 'string' ? priceCurrencyRaw : null;
      const contextRaw = rec.context_window ?? rec.context_length ?? rec.contextLength;
      const contextLength =
        typeof contextRaw === 'number' && Number.isFinite(contextRaw) ? contextRaw : null;

      const arch = rec.architecture as Record<string, unknown> | undefined;
      const inputMods = arch?.input_modalities ?? rec.input_modalities ?? rec.modalities;
      const supportsVision =
        (Array.isArray(inputMods) && inputMods.includes('image')) ||
        rec.vision === true ||
        rec.supports_vision === true;

      const params = Array.isArray(rec.supported_parameters)
        ? rec.supported_parameters.filter((p): p is string => typeof p === 'string')
        : [];
      const reasoning = (rec.reasoning ?? null) as {
        mandatory?: unknown;
        default_enabled?: unknown;
      } | null;
      const supportsReasoning =
        Boolean(reasoning) ||
        params.includes('reasoning') ||
        params.includes('reasoning_effort') ||
        params.includes('include_reasoning');
      // Часть «думающих» моделей не умеет выключать рассуждения — им нужен запас токенов.
      const reasoningMandatory = reasoning?.mandatory === true;

      return {
        id,
        maxCompletionTokens,
        supportsVision,
        supportsTemperature: params.length === 0 || params.includes('temperature'),
        supportsJsonMode: params.length === 0 || params.includes('response_format'),
        supportsReasoning,
        reasoningMandatory,
        contextLength,
        inputPricePer1m,
        outputPricePer1m,
        priceCurrency
      };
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
  /** Модель без temperature (некоторые «думающие» не принимают параметр). */
  skipTemperature?: boolean;
  /** Просим «думающую» модель отвечать без рассуждений (так она не съест лимит). */
  reasoningOff?: boolean;
  /** Лимит на случай, если отключить рассуждения не удалось. */
  fallbackMaxTokens?: number;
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

  const url = `${base}/chat/completions`;
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${key}`
  };

  /**
   * Один вызов шлюза с перебором вариантов тела запроса. Модели различаются
   * поддержкой response_format/temperature/reasoning; на каждый шаг — одна
   * попытка, чтобы не платить за лишние вызовы.
   */
  const post = async (variant: {
    jsonMode: boolean;
    reasoningOff: boolean;
    reasoningOn: boolean;
    maxTokens?: number;
  }): Promise<Awaited<ReturnType<typeof fetchJsonWithTimeout>>> => {
    const cap =
      options.maxCompletionLimit && options.maxCompletionLimit > 0
        ? Math.min(variant.maxTokens ?? options.maxTokens, options.maxCompletionLimit)
        : (variant.maxTokens ?? options.maxTokens);
    const payload: Record<string, unknown> = {
      model: options.model.trim(),
      messages: options.messages,
      max_tokens: cap
    };
    if (!options.skipTemperature) payload.temperature = options.temperature;
    if (variant.jsonMode) payload.response_format = { type: 'json_object' };
    if (variant.reasoningOff) payload.reasoning = { enabled: false };
    if (variant.reasoningOn) payload.reasoning = { enabled: true };
    // Некоторые шлюзы понимают только reasoning_effort — дублируем просьбу
    // «не думать» и этим полем (лишнее обычно игнорируется).
    if (variant.reasoningOff) payload.reasoning_effort = 'none';
    return fetchJsonWithTimeout(
      url,
      { method: 'POST', headers, body: JSON.stringify(payload) },
      DEFAULT_TIMEOUT_MS,
      key
    );
  };

  try {
    // Порядок попыток: полный запрос → без response_format; у «думающей» модели
    // сначала просим не рассуждать, а если параметр отвергнут — включаем
    // рассуждения и даём большой лимит.
    const attempts: Array<{
      jsonMode: boolean;
      reasoningOff: boolean;
      reasoningOn: boolean;
      maxTokens?: number;
    }> = [];
    if (options.reasoningOff) {
      if (options.jsonMode) attempts.push({ jsonMode: true, reasoningOff: true, reasoningOn: false });
      attempts.push({ jsonMode: false, reasoningOff: true, reasoningOn: false });
      if (options.jsonMode) {
        attempts.push({
          jsonMode: true,
          reasoningOff: false,
          reasoningOn: true,
          maxTokens: options.fallbackMaxTokens
        });
      }
      attempts.push({
        jsonMode: false,
        reasoningOff: false,
        reasoningOn: true,
        maxTokens: options.fallbackMaxTokens
      });
    } else {
      if (options.jsonMode) attempts.push({ jsonMode: true, reasoningOff: false, reasoningOn: false });
      attempts.push({ jsonMode: false, reasoningOff: false, reasoningOn: false });
    }

    let resp: Awaited<ReturnType<typeof fetchJsonWithTimeout>> | null = null;
    let lastError: unknown = null;
    for (const attempt of attempts) {
      try {
        resp = await post(attempt);
        break;
      } catch (err) {
        lastError = err;
        // Повтор имеет смысл только если отвергнут сам параметр (400), а не ключ/лимиты.
        if (!(err instanceof GatewayError) || err.status !== 400) throw err;
      }
    }
    if (!resp) throw lastError instanceof Error ? lastError : new GatewayError('Шлюз не ответил');

    const body = (resp.data ?? {}) as Record<string, unknown>;
    const choices = Array.isArray(body.choices) ? (body.choices as Record<string, unknown>[]) : [];
    const first = choices[0];
    const message = (first?.message ?? {}) as Record<string, unknown>;
    const rawContent = typeof message.content === 'string' ? message.content : null;
    const reasoningText = [
      typeof message.reasoning === 'string' ? message.reasoning : '',
      typeof message.reasoning_content === 'string' ? message.reasoning_content : '',
      typeof (message.reasoning as { content?: unknown })?.content === 'string'
        ? String((message.reasoning as { content: string }).content)
        : ''
    ]
      .filter(Boolean)
      .join('\n');

    // Некоторые модели отдают рассуждение в content вместе с ответом или вместо него.
    const trimmed = rawContent?.trim() ?? '';
    const looksLikeJson = trimmed.startsWith('{') || trimmed.startsWith('[');
    const content =
      trimmed && (!reasoningText || looksLikeJson) ? rawContent : loadedReasoningJson(reasoningText);
    const finishReason = typeof first?.finish_reason === 'string' ? first.finish_reason : null;
    const usage = (body.usage ?? null) as TokenUsage | null;
    const model = typeof body.model === 'string' ? body.model : options.model;

    const reasoningTokens = usage?.completion_tokens_details?.reasoning_tokens ?? 0;
    const completionTokens = usage?.completion_tokens ?? 0;
    const reasoningExhausted =
      !content &&
      (finishReason === 'length' ||
        (completionTokens > 0 && reasoningTokens >= completionTokens) ||
        reasoningText.length > 0);

    await logCall({
      kind: options.kind,
      profile: options.profile,
      model,
      usage,
      latencyMs: resp.latencyMs,
      ok: !reasoningExhausted,
      error: reasoningExhausted ? 'Модель израсходовала max_tokens на рассуждения' : null,
      cached: false
    });

    return {
      content,
      usage,
      latencyMs: resp.latencyMs,
      model,
      finishReason,
      reasoningExhausted,
      reasoningLen: reasoningText.length
    };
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

/** Ищет JSON-объект внутри текста рассуждений (на случай, если модель сложила туда ответ). */
export function loadedReasoningJson(text: string): string | null {
  if (!text) return null;
  const start = text.lastIndexOf('{"items"');
  if (start < 0) return null;
  const end = text.lastIndexOf('}');
  if (end <= start) return null;
  return text.slice(start, end + 1);
}

export interface AnalyzeImage {
  /** data URL вида data:image/jpeg;base64,... (способ подтверждён спайкой M0). */
  dataUrl: string;
  mimeType: string;
}

/**
 * Почему в ответе нет пригодного результата. Пустой content с finish_reason
 * length — это не «модель не знает», а исчерпанный лимит на рассуждения.
 */
export function describeEmptyResult(result: GatewayChatResult): string {
  if (result.reasoningExhausted) {
    return 'Модель потратила весь лимит токенов на рассуждения и не успела ответить — увеличь лимит в настройках или выбери модель без reasoning';
  }
  if (result.finishReason === 'length') {
    return 'Ответ модели оборван по лимиту токенов — увеличь лимит в настройках';
  }
  if (result.finishReason === 'content_filter') {
    return 'Шлюз отфильтровал ответ модели';
  }
  const content = (result.content ?? '').trim();
  if (!content) return 'Шлюз вернул пустой ответ — повтори разбор';
  if (!content.includes('{')) {
    return `Модель ответила текстом без JSON: ${content.slice(0, 120)}`;
  }
  return 'Не удалось разобрать ответ модели';
}

/**
 * Лимит токенов на ответ по ТЗ §9.3. «Думающие» модели тратят львиную долю
 * лимита на рассуждения, поэтому им нужен запас: иначе content приходит null
 * с finish_reason=length («модель не вернула предметов»).
 */
export function analyzeMaxTokens(
  profile: ProfileId,
  count: number,
  opts?: { reasoning?: boolean; ceiling?: number | null }
): number {
  const n = Math.max(1, count);
  const reasoning = opts?.reasoning === true;
  let base: number;
  if (profile === 'radio') {
    base = reasoning ? Math.min(12_000, 3800 * n) : Math.min(3500, 900 * n);
  } else if (reasoning) {
    base = Math.min(12_000, 4000 * n);
  } else {
    base = Math.max(1200, Math.min(3000, 700 * n));
  }
  const ceiling = opts?.ceiling && opts.ceiling > 0 ? opts.ceiling : 0;
  return ceiling > 0 ? Math.min(base, ceiling) : base;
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

  // «Думающим» моделям нужен запас токенов: рассуждения съедают лимит, и тогда
  // content приходит null с finish_reason=length. Каталог подсказывает параметры,
  // его может не быть — тогда считаем по названию модели.
  const reasoningModel = isReasoningModel(model, settings.modelCatalog);
  const catalog = settings.modelCatalog?.[model];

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
    maxTokens: analyzeMaxTokens(params.profile, params.count, {
      reasoning: reasoningModel,
      ceiling: catalog?.maxCompletionTokens ?? null
    }),
    temperature: 0.2,
    jsonMode: true,
    expectedItems: params.count,
    skipTemperature: catalog?.supportsTemperature === false,
    // «Думающей» модели просим не рассуждать: иначе весь лимит уйдёт в reasoning.
    reasoningOff: reasoningModel,
    fallbackMaxTokens: analyzeMaxTokens(params.profile, params.count, {
      reasoning: true,
      ceiling: catalog?.maxCompletionTokens ?? null
    })
  });
}

/** Признак «думающей» модели: по каталогу, если он есть, иначе по имени. */
export function isReasoningModel(
  model: string,
  catalog?: Record<string, GatewayModelInfo | undefined> | null
): boolean {
  const info = catalog?.[model];
  if (info) return info.supportsReasoning;
  // Без каталога — грубая эвристика: явные reasoning-модели и семейства,
  // которые в этом шлюзе по умолчанию думают (deepseek flash, gemini flash).
  return /(^|\/)(o[1-4]|gpt-5|deepseek|gemini|qwen3|kimi|glm|reasoner|r1)/i.test(model) ||
    /thinking/i.test(model);
}

/** Лимит ответа голосового вопроса (ТЗ §9.3: qa — 400 токенов). */
export const ASK_MAX_TOKENS = 400;

export interface AskParams {
  question: string;
  /** Контекст: JSON карточки предмета (без фото) или текст сцены. */
  context?: string | null;
  /** Фото: уходит только при включённом «С фото» (ТЗ §7.3). */
  image?: AnalyzeImage | null;
  model?: string;
}

function buildAskMessages(params: AskParams): unknown[] {
  const messages: unknown[] = [];
  const context = String(params.context || '').trim();
  if (context) {
    messages.push({
      role: 'system',
      content: `Контекст предмета (JSON разбора, может быть неполным):\n${context}`
    });
  }
  const question = params.question.trim();
  if (params.image) {
    messages.push({
      role: 'user',
      content: [
        { type: 'text', text: question },
        { type: 'image_url', image_url: { url: params.image.dataUrl } }
      ]
    });
  } else {
    messages.push({ role: 'user', content: question });
  }
  return messages;
}

/**
 * Голосовой вопрос к шлюзу (ТЗ §8, §9.1): профиль qa, 400 токенов, temperature 0.4.
 * Ответ — обычный текст для озвучки, без JSON.
 */
export async function askQuestion(
  settings: AppSettings,
  params: AskParams
): Promise<GatewayChatResult> {
  const model =
    (params.model ?? settings.models.qa ?? '').trim() ||
    settings.models.universal.trim() ||
    settings.models.radio.trim();
  const systemPrompt = settings.prompts.qa || DEFAULT_PROMPTS.qa;
  const messages = buildAskMessages(params);
  const catalog = settings.modelCatalog?.[model];
  const reasoningModel = isReasoningModel(model, settings.modelCatalog);

  return chatCompletions(settings, {
    kind: 'ask',
    profile: 'qa',
    model,
    messages: [{ role: 'system', content: systemPrompt }, ...messages],
    maxTokens: reasoningModel ? 1600 : ASK_MAX_TOKENS,
    temperature: 0.4,
    jsonMode: false,
    skipTemperature: catalog?.supportsTemperature === false,
    reasoningOff: reasoningModel,
    fallbackMaxTokens: reasoningModel ? 4000 : ASK_MAX_TOKENS
  });
}

export async function testConnection(  settings: AppSettings,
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