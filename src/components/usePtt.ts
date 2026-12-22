import { useCallback, useEffect, useRef, useState } from 'preact/hooks';

/**
 * Диалог «зажал — говори, отпустил — запрос» (ТЗ §8).
 *
 * Логика вынесена из кнопки, чтобы её можно было повторить и на камере, и на
 * карточке: удержание >400 мс, свайп вверх >80 dp = отмена, живой текст,
 * деградация в текстовый ввод, если STT нет (Firefox) или микрофон запрещён.
 */
import {
  cancelSpeech,
  speakSequence,
  startListening,
  sttSupported,
  vibrate,
  type ListeningHandle
} from '../lib/voice';

export type PttState = 'idle' | 'listening' | 'cancel-armed' | 'thinking' | 'speaking' | 'error';

export interface AskResult {
  /** Текст ответа для показа на экране и озвучки. */
  text: string;
}

export interface UsePttOptions {
  /** Отправка вопроса; errors — текстом в toast, null — молча ничего не делаем. */
  onAsk: (question: string) => Promise<AskResult | null>;
  /** Сразу после распознавания: подпись контекста по фактическому тексту. */
  onQuestion?: (question: string) => void;
  onToast: (text: string, kind?: 'info' | 'ok' | 'err') => void;
  /** Подпись контекста под кнопкой: «Спросить про: …». */
  contextLabel: string;
  /** Озвучивать ответ (из настроек autoSpeak). */
  speakAnswer: boolean;
  ttsRate: number;
  ttsVoice: string;
  /**
   * Возвращает текст причины, если нажатие сейчас невозможно (квота, нет
   * камеры). Тогда ПТТ не начинает слушать и показывает тост.
   */
  canStart?: () => string | null;
  /**
   * Сразу в момент нажатия: на камере здесь делается снимок, чтобы в запрос
   * ушёл именно тот ракурс, который был в видоискателе при нажатии.
   */
  onStart?: () => void;
}

const MIN_HOLD_MS = 400;
const CANCEL_DRAG_DP = 80;
const IDLE_TIMEOUT_MS = 12000;

/** Порог отмены: 80 CSS px — этого хватает, чтобы не сработало случайное дрожание. */
const CANCEL_DRAG_PX = CANCEL_DRAG_DP;

export function usePtt(options: UsePttOptions) {
  const [state, setState] = useState<PttState>('idle');
  const [liveText, setLiveText] = useState('');
  const [answer, setAnswer] = useState('');
  const [textFallback, setTextFallback] = useState(!sttSupported());
  const [draft, setDraft] = useState('');

  const handleRef = useRef<ListeningHandle | null>(null);
  const startAtRef = useRef(0);
  const startYRef = useRef(0);
  const armedRef = useRef(false);
  const cancelRef = useRef(false);
  const suppressRef = useRef(false);
  const lastTextRef = useRef('');
  const idleTimerRef = useRef<number | null>(null);

  const clearIdleTimer = useCallback(() => {
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
  }, []);

  useEffect(
    () => () => {
      clearIdleTimer();
      handleRef.current?.abort();
      cancelSpeech();
    },
    [clearIdleTimer]
  );

  const runAsk = useCallback(
    async (question: string) => {
      setState('thinking');
      try {
        const result = await options.onAsk(question);
        if (!result) {
          setState('idle');
          return;
        }
        setAnswer(result.text);
        if (options.speakAnswer) {
          setState('speaking');
          cancelRef.current = false;
          await speakSequence([result.text], {
            rate: options.ttsRate,
            voiceName: options.ttsVoice,
            shouldCancel: () => cancelRef.current
          });
        }
        setState('idle');
      } catch (err) {
        options.onToast(err instanceof Error ? err.message : 'Не удалось спросить', 'err');
        setState('error');
        window.setTimeout(() => setState('idle'), 600);
      }
    },
    [options]
  );

  const stopListening = useCallback(
    (cancelled: boolean) => {
      clearIdleTimer();
      const handle = handleRef.current;
      handleRef.current = null;
      if (!handle) {
        setState('idle');
        return;
      }
      const held = Date.now() - startAtRef.current;
      cancelRef.current = cancelled || armedRef.current;
      armedRef.current = false;
      if (held < MIN_HOLD_MS) {
        suppressRef.current = true;
        handle.abort();
        setLiveText('');
        options.onToast('Держи кнопку и говори', 'info');
        setState('idle');
        return;
      }
      if (cancelled) {
        suppressRef.current = true;
        handle.abort();
        setLiveText('');
        setState('idle');
        return;
      }
      handle.stop();
      // Дальше ждём onEnd от распознавания: там отправляем вопрос.
    },
    [clearIdleTimer, options]
  );

  const onEnd = useCallback(
    (text: string) => {
      if (suppressRef.current) {
        suppressRef.current = false;
        return;
      }
      const question = (text || lastTextRef.current).trim();
      setLiveText('');
      if (cancelRef.current) {
        cancelRef.current = false;
        setState('idle');
        return;
      }
      if (!question) {
        options.onToast('Ничего не расслышал', 'info');
        setState('idle');
        return;
      }
      setTextFallback(false);
      options.onQuestion?.(question);
      void runAsk(question);
    },
    [options, runAsk]
  );

  const start = useCallback(
    (event: { clientY: number; pointerId?: number; currentTarget?: EventTarget | null }) => {
      if (state === 'speaking') {
        cancelRef.current = true;
        cancelSpeech();
        setState('idle');
        return;
      }
      if (state !== 'idle' && state !== 'error') return;

      const blocked = options.canStart?.();
      if (blocked) {
        options.onToast(blocked, 'err');
        return;
      }

      // Нажатие не начинается: подсказываем текстовый ввод.
      if (!sttSupported()) {
        setTextFallback(true);
        options.onToast('Распознавание речи недоступно — впиши вопрос текстом', 'info');
        return;
      }

      // Снимок делается именно здесь: ракурс ловится в момент нажатия.
      options.onStart?.();

      startAtRef.current = Date.now();
      startYRef.current = event.clientY;
      armedRef.current = false;
      cancelRef.current = false;
      lastTextRef.current = '';
      setLiveText('');
      setState('listening');
      vibrate(15);

      const handle = startListening(
        {
          onText: (text) => {
            lastTextRef.current = text;
            setLiveText(text);
          },
          onEnd: (text) => onEnd(text),
          onError: (message) => {
            suppressRef.current = true;
            handleRef.current = null;
            options.onToast(message, 'err');
            setState('idle');
          }
        },
        { lang: 'ru-RU', finalTimeoutMs: 1500 }
      );

      if (!handle) {
        handleRef.current = null;
        setTextFallback(true);
        options.onToast('Распознавание речи недоступно — впиши вопрос текстом', 'info');
        setState('idle');
        return;
      }
      handleRef.current = handle;

      clearIdleTimer();
      idleTimerRef.current = window.setTimeout(() => {
        // Забыли отпустить — не ждём вечно, распознавание само закончится.
        handleRef.current?.stop();
      }, IDLE_TIMEOUT_MS);
    },
    [clearIdleTimer, onEnd, options, state]
  );

  const move = useCallback((event: { clientY: number }) => {
    if (!handleRef.current) return;
    const up = startYRef.current - event.clientY;
    if (up > CANCEL_DRAG_PX) {
      if (!armedRef.current) {
        armedRef.current = true;
        setState('cancel-armed');
        vibrate([10, 30, 10]);
      }
    } else if (armedRef.current) {
      armedRef.current = false;
      setState('listening');
    }
  }, []);

  const end = useCallback(() => {
    stopListening(armedRef.current);
  }, [stopListening]);

  const submitText = useCallback(() => {
    const question = draft.trim();
    if (!question) {
      options.onToast('Напиши вопрос', 'info');
      return;
    }
    setDraft('');
    options.onQuestion?.(question);
    void runAsk(question);
  }, [draft, options, runAsk]);

  const cancel = useCallback(() => {
    cancelRef.current = true;
    suppressRef.current = true;
    cancelSpeech();
    handleRef.current?.abort();
    handleRef.current = null;
    setLiveText('');
    setState('idle');
  }, []);

  const speakAgain = useCallback(() => {
    if (!answer) return;
    cancelRef.current = false;
    setState('speaking');
    void speakSequence([answer], {
      rate: options.ttsRate,
      voiceName: options.ttsVoice,
      shouldCancel: () => cancelRef.current
    }).then(() => setState('idle'));
  }, [answer, options.ttsRate, options.ttsVoice]);

  /** Озвучить произвольные реплики (автоозвучка разбора, «Озвучить заново»). */
  const speakLines = useCallback(
    (lines: string[]) => {
      const clean = lines.map((line) => line.trim()).filter(Boolean);
      if (clean.length === 0) return;
      cancelRef.current = false;
      setState('speaking');
      void speakSequence(clean, {
        rate: options.ttsRate,
        voiceName: options.ttsVoice,
        shouldCancel: () => cancelRef.current
      }).then(() => setState('idle'));
    },
    [options.ttsRate, options.ttsVoice]
  );

  let caption = options.contextLabel;
  if (state === 'listening') caption = liveText || 'Слушаю…';
  else if (state === 'cancel-armed') caption = 'Отпусти — отмена';
  else if (state === 'thinking') caption = 'Думаю…';
  else if (state === 'speaking') caption = 'Говорю… (тап — стоп)';
  else if (state === 'error') caption = 'Ошибка — попробуй ещё';
  else if (textFallback) caption = 'Голос недоступен — впиши вопрос текстом';

  return {
    state,
    caption,
    liveText,
    answer,
    textFallback,
    draft,
    setDraft,
    start,
    move,
    end,
    submitText,
    cancel,
    speakAgain,
    speakLines,
    setAnswer
  };
}

export type PttController = ReturnType<typeof usePtt>;
