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
  value: string;
  createdAt: number;
}

export interface OutboxEntry {
  id: string;
  type: CallKind;
  payload: unknown;
  status: OutboxStatus;
  retries: number;
  nextTryAt: number;
  createdAt: number;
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
}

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
}
export type RouteName = 'camera' | 'journal' | 'gateway' | 'settings' | 'item';

export interface Route {
  name: RouteName;
  itemId?: string;
}

export interface ToastItem {
  id: string;
  text: string;
  kind: 'info' | 'ok' | 'err';
}