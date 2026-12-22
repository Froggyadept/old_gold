import type { Item, Verdict } from '../types';

/**
 * Голосовой слой (ТЗ §8): распознавание речи и озвучка. Всё спрятано за этим
 * интерфейсом — позже STT можно заменить на запись аудио + модель шлюза,
 * не переписывая экраны.
 */

/* ---------------------------------- STT ---------------------------------- */

/**
 * Firefox штатно не поддерживает SpeechRecognition; префиксный webkitSpeechRecognition
 * тоже недоступен. Зато у Firefox есть преффикс speechSynthesis (TTS). Поэтому
 * эти две возможности проверяются независимо.
 */
type RecognitionConstructor = new () => SpeechRecognitionLike;

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string; message?: string }) => void) | null;
  onend: (() => void) | null;
  onstart: (() => void) | null;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: { isFinal: boolean; length: number; [alt: number]: { transcript: string } };
  };
}

function recognitionCtor(): RecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: RecognitionConstructor;
    webkitSpeechRecognition?: RecognitionConstructor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** Есть ли распознавание речи в этом браузере (в Firefox — нет). */
export function sttSupported(): boolean {
  return recognitionCtor() !== null;
}

export interface ListeningHandle {
  stop: () => void;
  abort: () => void;
}

export interface ListenCallbacks {
  /** Промежуточный и финальный текст — для живого отображения. */
  onText: (text: string, final: boolean) => void;
  /** Распознавание закончилось (само или по stop()). */
  onEnd: (text: string) => void;
  onError: (message: string) => void;
}

export interface ListenOptions {
  lang?: string;
  /**
   * Ждать ли финальный результат после stop(). Если браузер не успел — вернём
   * то, что накопили интеримом (иначе на рынке теряется вся фраза).
   */
  finalTimeoutMs?: number;
}

/**
 * Старт распознавания. Возвращает handle, если получилось; null — если браузер
 * не поддерживает STT. Ошибки разрешения/микрофона отдаются через onError.
 */
export function startListening(
  callbacks: ListenCallbacks,
  options: ListenOptions = {}
): ListeningHandle | null {
  const Ctor = recognitionCtor();
  if (!Ctor) return null;

  const recognition = new Ctor();
  recognition.lang = options.lang ?? 'ru-RU';
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;

  let finalText = '';
  let interimText = '';
  let ended = false;
  let stopTimer: number | null = null;

  const emitEnd = () => {
    if (ended) return;
    ended = true;
    const text = (finalText || interimText).trim();
    callbacks.onEnd(text);
  };

  recognition.onresult = (event) => {
    let interim = '';
    let final = '';
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      const result = event.results[i];
      const transcript = result?.[0]?.transcript ?? '';
      if (result?.isFinal) final += `${transcript} `;
      else interim += `${transcript} `;
    }
    if (final) finalText = `${finalText} ${final}`.trim();
    interimText = interim.trim();
    callbacks.onText((finalText || interimText).trim(), finalText.length > 0 && interimText.length === 0);
  };

  recognition.onerror = (event) => {
    const code = event?.error ?? '';
    if (code === 'no-speech') {
      callbacks.onError('Ничего не расслышал');
    } else if (code === 'not-allowed' || code === 'service-not-allowed') {
      callbacks.onError('Микрофон запрещён — разреши доступ к микрофону');
    } else if (code === 'audio-capture') {
      callbacks.onError('Микрофон не найден');
    } else if (code === 'network') {
      callbacks.onError('Распознавание речи недоступно без сети');
    } else if (code !== 'aborted') {
      callbacks.onError('Распознавание речи не сработало');
    }
  };

  recognition.onend = () => {
    if (stopTimer !== null) {
      window.clearTimeout(stopTimer);
      stopTimer = null;
    }
    emitEnd();
  };

  try {
    recognition.start();
  } catch {
    callbacks.onError('Не удалось включить распознавание речи');
    return null;
  }

  return {
    stop: () => {
      try {
        recognition.stop();
      } catch {
        // уже остановлено
      }
      // Страховка: не все браузеры отдают финал после stop().
      stopTimer = window.setTimeout(emitEnd, options.finalTimeoutMs ?? 1500);
    },
    abort: () => {
      try {
        recognition.abort();
      } catch {
        // уже остановлено
      }
      emitEnd();
    }
  };
}

/* ---------------------------------- TTS ---------------------------------- */

export interface SpeakOptions {
  /** Скорость 0.5–2. */
  rate?: number;
  /** Имя голоса из настроек; пусто — берём первый русский. */
  voiceName?: string;
  onStart?: () => void;
  onEnd?: () => void;
  onError?: (message: string) => void;
}

export function ttsSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

let cachedVoices: SpeechSynthesisVoice[] = [];

/** Русские голоса устройства; кэшируется, т.к. getVoices() сначала пустой. */
export function russianVoices(): SpeechSynthesisVoice[] {
  if (!ttsSupported()) return [];
  if (cachedVoices.length > 0) return cachedVoices;
  const all = window.speechSynthesis.getVoices();
  cachedVoices = all.filter((voice) => voice.lang?.toLowerCase().startsWith('ru'));
  return cachedVoices;
}

/** Подписка на загрузку голосов: Chrome/Firefox отдают их асинхронно. */
export function onVoicesChanged(callback: () => void): () => void {
  if (!ttsSupported()) return () => undefined;
  const synth = window.speechSynthesis;
  const handler = () => {
    cachedVoices = [];
    callback();
  };
  synth.addEventListener?.('voiceschanged', handler);
  // Первый вызов getVoices() тоже запускает загрузку в Chrome.
  russianVoices();
  return () => synth.removeEventListener?.('voiceschanged', handler);
}

function pickVoice(name: string | undefined): SpeechSynthesisVoice | null {
  const voices = russianVoices();
  if (voices.length === 0) return null;
  if (name) {
    const exact = voices.find((voice) => voice.name === name);
    if (exact) return exact;
  }
  return voices[0] ?? null;
}

/**
 * Озвучивает одну реплику. Возвращает промис, который завершается после окончания
 * речи (или сразу при ошибке) — очередь собирается на нём.
 */
export function speak(text: string, options: SpeakOptions = {}): Promise<void> {
  const clean = String(text || '').trim();
  if (!clean) {
    options.onEnd?.();
    return Promise.resolve();
  }
  if (!ttsSupported()) {
    options.onError?.('Озвучка не поддерживается этим браузером');
    options.onEnd?.();
    return Promise.resolve();
  }

  const synth = window.speechSynthesis;
  const utterance = new SpeechSynthesisUtterance(clean);
  utterance.lang = 'ru-RU';
  utterance.rate = Math.max(0.5, Math.min(2, options.rate ?? 1));
  const voice = pickVoice(options.voiceName);
  if (voice) utterance.voice = voice;

  return new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      options.onEnd?.();
      resolve();
    };
    utterance.onstart = () => options.onStart?.();
    utterance.onend = finish;
    utterance.onerror = (event) => {
      // «interrupted» и «canceled» — это наши же отмены, не показываем как ошибку.
      const code = (event as { error?: string }).error;
      if (code && code !== 'interrupted' && code !== 'canceled') {
        options.onError?.('Не удалось озвучить ответ');
      }
      finish();
    };
    try {
      synth.speak(utterance);
    } catch {
      options.onError?.('Не удалось озвучить ответ');
      finish();
    }
  });
}

/** Прерывает текущую озвучку и очищает очередь. */
export function cancelSpeech(): void {
  if (!ttsSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // нечего отменять
  }
}

export function isSpeaking(): boolean {
  if (!ttsSupported()) return false;
  return window.speechSynthesis.speaking || window.speechSynthesis.pending;
}

/* --------------------------- Озвучка разбора ---------------------------- */

/** Первое предложение — короткий «сигнал» для вердикта «мимо» (ТЗ §8). */
export function firstSentence(text: string): string {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const match = clean.match(/^(.+?[.!?…])(\s|$)/);
  return (match?.[1] ?? clean).slice(0, 200);
}

/**
 * Собирает очередь реплик для результата разбора по правилам §8:
 * «Предмет N.» + spoken_summary; для «мимо» — только вердикт и первое
 * предложение; в конце overall, если есть.
 */
export function buildAnalysisSpeech(
  items: { index: number; verdict: Verdict | null; spoken: string }[],
  overall?: string | null
): string[] {
  const lines: string[] = [];
  for (const item of items) {
    const head = `Предмет ${item.index}.`;
    if (item.verdict === 'мимо') {
      lines.push(`${head} Мимо. ${firstSentence(item.spoken)}`.trim());
    } else {
      lines.push(`${head} ${item.spoken}`.trim());
    }
  }
  const tail = String(overall || '').trim();
  if (tail) lines.push(tail);
  return lines.filter(Boolean);
}

/** Реплики для карточки предмета: при «мимо» — короткий сигнал (ТЗ §8). */
export function buildItemSpeech(item: Item): string {
  const parsed = item.analysis?.parsed as { spoken_summary?: unknown; verdict?: unknown } | undefined;
  const spoken = typeof parsed?.spoken_summary === 'string' ? parsed.spoken_summary : '';
  const verdict = (item.analysis?.verdict ?? null) as Verdict | null;
  const number = (item.batchIndex ?? 0) + 1;
  if (!spoken) return `Предмет ${number}. ${item.title}`;
  if (verdict === 'мимо') return `Предмет ${number} — мимо. ${firstSentence(spoken)}`;
  return `Предмет ${number}. ${spoken}`;
}

/**
 * Очередь озвучки после разбора группы: камера кладёт сюда все предметы,
 * а карточка при открытии забирает и озвучивает их по порядку (§8).
 */
let pendingResultSpeech: string[] | null = null;

export function queueResultSpeech(lines: string[]): void {
  const clean = lines.map((line) => line.trim()).filter(Boolean);
  pendingResultSpeech = clean.length > 0 ? clean : null;
}

export function takeResultSpeech(): string[] | null {
  const lines = pendingResultSpeech;
  pendingResultSpeech = null;
  return lines;
}

export function clearResultSpeech(): void {
  pendingResultSpeech = null;
}

/** Ждёт окончания всех реплик; отмена прерывает очередь. */
export function speakSequence(
  lines: string[],
  options: SpeakOptions & { shouldCancel?: () => boolean } = {}
): Promise<void> {
  cancelSpeech();
  let chain = Promise.resolve();
  for (const line of lines) {
    chain = chain.then(async () => {
      if (options.shouldCancel?.()) return;
      await speak(line, options);
    });
  }
  return chain;
}

/** Короткая вибрация на старт записи, если устройство поддерживает. */
export function vibrate(pattern: number | number[]): void {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    // вибрация не критична
  }
}
