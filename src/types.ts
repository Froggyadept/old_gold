export type ProfileId = 'universal' | 'radio';
export type AnalysisMode = 'collage' | 'single';
export type ItemStatus =
  | 'скан'
  | 'шортлист'
  | 'куплено'
  | 'в ремонте'
  | 'готово'
  | 'продано'
  | 'мимо';
export type ItemBranch = 'флип' | 'реставрация' | 'bt-апгрейд' | 'мимо' | null;
export type Verdict = 'присмотреться' | 'мимо' | 'не уверен';
export type CallKind = 'analyze' | 'ask';
export type OutboxStatus = 'pending' | 'inflight' | 'done' | 'error';

export interface AnalyzedItemBase {
  index: number;
  name: string;
  model?: string | null;
  year_estimate?: string | null;
  check_30s?: string[];
  verdict: Verdict;
  spoken_summary: string;
  confidence: number;
  [key: string]: unknown;
}

export interface AnalysisEnvelope {
  items: AnalyzedItemBase[];
  overall: string | null;
}

export interface ParsedAnalysis {
  ok: boolean;
  partial: boolean;
  envelope: AnalysisEnvelope | null;
  items: AnalyzedItemBase[];
  overall: string | null;
  raw: string;
  issues: string[];
}

export interface ItemAnalysis {
  profile: ProfileId;
  model: string;
  parsed: AnalyzedItemBase | null;
  raw: string;
  confidence: number | null;
  verdict: Verdict | null;
  createdAt: number;
  /** Ответ модели не по схеме — карточка показывает баннер и сырой текст (ТЗ §9.4). */
  partial?: boolean;
  issues?: string[];
}

export interface RepairPart {
  name: string;
  source: 'купить' | 'печать' | 'донор';
  costRub: number;
}

export interface Item {
  id: string;
  createdAt: number;
  updatedAt: number;
  title: string;
  category: string;
  tags: string[];
  status: ItemStatus;
  branch: ItemBranch;
  batchId: string | null;
  batchIndex: number | null;
  photoIds: string[];
  analysis: ItemAnalysis | null;
  purchase: { priceRub: number; date: string; place: string } | null;
  repair: { plan: string[]; parts: RepairPart[]; hours: number } | null;
  sale: { targetRub: number; actualRub: number; date: string; channel: string } | null;
  voiceNotes: { text: string; createdAt: number }[];
}

export interface Photo {
  id: string;
  blob: Blob;
  width: number;
  height: number;
  sizeBytes: number;
  createdAt: number;
  /** Рамка, из которой вырезан кроп (у обычных фото отсутствует). */
  frameId?: string;
}

export interface CacheEntry {
  key: string;
  /** Готовый ответ модели (JSON-текст) — отдаётся без обращения к шлюзу. */
  value: string;
  createdAt: number;
  /** Модель, которой принадлежит ответ (для логов и подписи «из кэша»). */
  model?: string;
  finishReason?: string | null;
}

/** Что именно нужно повторить, когда появится сеть (ТЗ §10). */
export interface ScanJobPayload {
  /** Кропы уже сохранены в `photos` — здесь только их идентификаторы. */
  photoIds: string[];
  profile: ProfileId;
  mode: AnalysisMode;
  question?: string;
  count: number;
  /** Группа, к которой прилипнут карточки после отправки. */
  batchId: string;
  /** Откуда пришла задача: камера или уточнение карточки. */
  origin?: 'camera' | 'refine';
  itemId?: string;
}

export interface OutboxEntry {
  id: string;
  type: CallKind;
  payload: ScanJobPayload | unknown;
  status: OutboxStatus;
  retries: number;
  nextTryAt: number;
  createdAt: number;
  /** Время последней попытки и текст последней ошибки — для экрана «Очередь». */
  lastTryAt?: number | null;
  lastError?: string | null;
}

/** Итог одного прогона обработчика очереди. */
export interface QueueRunResult {
  done: number;
  failed: number;
  pending: number;
  items: number;
}

export interface CallLog {
  id: string;
  ts: number;
  kind: CallKind;
  profile: ProfileId | 'qa';
  model: string;
  promptTokens: number | null;
  completionTokens: number | null;
  reasoningTokens: number | null;
  latencyMs: number;
  ok: boolean;
  error: string | null;
  cached: boolean;
}

export interface SettingRecord {
  key: string;
  value: unknown;
}

export interface PromptsConfig {
  universal: string;
  radio: string;
  qa: string;
}

export interface AppSettings {
  baseUrl: string;
  apiKey: string;
  models: {
    universal: string;
    radio: string;
    qa: string;
  };
  statsSummaryPath: string;
  statsListPath: string;
  analysisMode: AnalysisMode;
  maxFrames: number;
  dailyQuota: number;
  quotaWarnPct: number;
  prompts: PromptsConfig;
  mockMode: boolean;
  /** Курс USD→RUB для оценки стоимости разбора в каталоге моделей. */
  usdToRub: number;
  /** «С фото» на карточке: вопросы к шлюзу идут вместе с кропом (дороже). */
  askWithPhoto: boolean;
  /** Снимок каталога моделей (параметры vision/reasoning) — заполняется в Настройках. */
  modelCatalog?: Record<string, GatewayModelInfo>;
  ttsVoice: string;
  ttsRate: number;
  autoSpeak: boolean;
  /** Снимок кадра в момент нажатия ПТТ (а не отпускания): ловим нужный ракурс. */
  captureOnPress: boolean;
  /** Модели, отмеченные звездой: в каталоге они всегда сверху. */
  modelFavorites: string[];
  /** Последний выбранный вид каталога моделей. */
  modelView?: ModelView;
}

/** Виды каталога моделей (M6): рекомендованные, только с фото, дешёвые, все. */
export type ModelView = 'recommended' | 'vision' | 'cheap' | 'all';

export interface GatewayModelInfo {
  id: string;
  maxCompletionTokens: number | null;
  supportsVision: boolean;
  /** Есть ли в каталоге параметр temperature (не все «думающие» его принимают). */
  supportsTemperature: boolean;
  supportsJsonMode: boolean;
  supportsReasoning: boolean;
  /** Модель не умеет отключать рассуждения — лимит токенов должен быть с запасом. */
  reasoningMandatory: boolean;
  /** Контекстное окно модели (если шлюз его сообщает). */
  contextLength?: number | null;
  /** Цена за 1M входных/выходных токенов в валюте каталога (обычно USD). */
  inputPricePer1m?: number | null;
  outputPricePer1m?: number | null;
  priceCurrency?: string | null;
}

export interface TokenUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  completion_tokens_details?: {
    reasoning_tokens?: number;
  };
}

export interface GatewayChatResult {
  content: string | null;
  usage: TokenUsage | null;
  latencyMs: number;
  model: string;
  finishReason: string | null;
  reasoningExhausted: boolean;
  /** Сколько символов рассуждений вернула модель (для диагностики). */
  reasoningLen?: number;
  /** Ответ взят из кэша, шлюз не вызывался (M6). */
  cached?: boolean;
}

export interface KodikUsagePoint {
  date: string;
  requests: number;
  tokens_in: number;
  tokens_out: number;
  cost_rub_exact: string;
}

export interface KodikUsageSummary {
  from: string;
  to: string;
  granularity: string;
  points: KodikUsagePoint[];
  totals: {
    cost_rub_exact: string;
    requests: number;
    tokens_in: number;
    tokens_out: number;
  };
}

export interface KodikUsageItem {
  id: string;
  timestamp: string;
  model_id: string;
  status: string;
  input_tokens: number;
  output_tokens: number;
  reasoning_tokens?: number;
  cached_tokens?: number;
  total_tokens: number;
  duration_ms: number;
  cost_rub_exact: string;
  request_id: string;
  error_code: string | null;
}

/** Прямоугольник в нормализованных координатах 0..1 относительно снимка. */
export interface FrameRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CameraFrame extends FrameRect {
  id: string;
}

export type FrameHandle = 'nw' | 'ne' | 'sw' | 'se';

export interface Point {
  x: number;
  y: number;
}

export interface FrozenShot {
  blob: Blob;
  url: string;
  width: number;
  height: number;
}

/** Кроп, готовый к разбору: фото в базе + пиксели для сборки коллажа. */
export interface ReadyCrop {
  photoId: string;
  bitmap: ImageBitmap;
  width: number;
  height: number;
}

export interface CropResult {
  id: string;
  frameId: string;
  blob: Blob;
  url: string;
  width: number;
  height: number;
  sizeBytes: number;
}

export interface LastBatch {
  shot: Blob;
  width: number;
  height: number;
  frames: CameraFrame[];
  createdAt: number;
}

/** Ячейка коллажа в пикселях итогового изображения. */
export interface CollageSlot {
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CollageLayout {
  count: number;
  cols: number;
  rows: number;
  cell: number;
  width: number;
  height: number;
  slots: CollageSlot[];
}

/** Итог одного прогона разбора: что отправили и что получили. */
export interface ScanOutcome {
  batchId: string;
  items: Item[];
  partial: boolean;
  issues: string[];
  raw: string;
  latencyMs: number;
  model: string;
  mode: AnalysisMode;
  profile: ProfileId;
  error: string | null;
  /** Общая рекомендация модели по группе (для озвучки, ТЗ §8). */
  overall?: string | null;
  /** Разбор ушёл в офлайн-очередь (M6): карточек пока нет. */
  queued?: boolean;
  /** Идентификатор задачи в очереди. */
  jobId?: string;
  /** Ошибку имеет смысл повторить (сеть, 5xx, 429). */
  retryable?: boolean;
}
export type RouteName = 'camera' | 'journal' | 'gateway' | 'settings' | 'item';

export interface Route {
  name: RouteName;
  itemId?: string;
  /** Подраздел экрана «Шлюз»: summary | calls | queue. */
  tab?: string;
}

export interface ToastItem {
  id: string;
  text: string;
  kind: 'info' | 'ok' | 'err';
}