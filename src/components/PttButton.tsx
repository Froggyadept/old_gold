import { useEffect, useRef } from 'preact/hooks';
import type { PttState } from './usePtt';

interface Props {
  state: PttState;
  /** Подпись под кнопкой: контекст, живой текст или состояние. */
  caption: string;
  /** Браузер без STT (Firefox): кнопка остаётся, но подсказывает текстовый ввод. */
  unavailable?: boolean;
  onPressStart: (event: PointerEvent) => void;
  onPressMove: (event: PointerEvent) => void;
  onPressEnd: () => void;
  /** Компактный вариант для карточки предмета (88 dp). */
  compact?: boolean;
  /** Подпись показывается отдельно (на камере — в строке статуса). */
  hideCaption?: boolean;
}

const LABELS: Record<PttState, string> = {
  idle: 'Держи и говори',
  listening: 'Слушаю…',
  'cancel-armed': 'Отпусти — отмена',
  thinking: 'Думаю…',
  speaking: 'Говорю…',
  error: 'Ошибка'
};

/**
 * Круглая кнопка ПТТ (ТЗ §8). Долгое нажатие не должно вызывать контекстное
 * меню Android и выделение текста — это гасится CSS (touch-action: none,
 * user-select: none) плюс preventDefault на pointerdown.
 */
export function PttButton({
  state,
  caption,
  unavailable,
  onPressStart,
  onPressMove,
  onPressEnd,
  compact = false,
  hideCaption = false
}: Props) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const pressedRef = useRef(false);

  // Слушатели вешаем нативными: нужно setPointerCapture и гарантированный
  // pointerup даже если палец ушёл за пределы кнопки.
  useEffect(() => {
    const node = buttonRef.current;
    if (!node) return;

    const onDown = (event: PointerEvent) => {
      event.preventDefault();
      try {
        node.setPointerCapture(event.pointerId);
      } catch {
        // старые браузеры могут не поддерживать
      }
      pressedRef.current = true;
      onPressStart(event);
    };

    const onMove = (event: PointerEvent) => {
      if (!pressedRef.current) return;
      onPressMove(event);
    };

    const onUp = () => {
      if (!pressedRef.current) return;
      pressedRef.current = false;
      onPressEnd();
    };

    const onContext = (event: Event) => event.preventDefault();

    node.addEventListener('pointerdown', onDown);
    node.addEventListener('pointermove', onMove);
    node.addEventListener('pointerup', onUp);
    node.addEventListener('pointercancel', onUp);
    node.addEventListener('lostpointercapture', onUp);
    node.addEventListener('contextmenu', onContext);
    return () => {
      node.removeEventListener('pointerdown', onDown);
      node.removeEventListener('pointermove', onMove);
      node.removeEventListener('pointerup', onUp);
      node.removeEventListener('pointercancel', onUp);
      node.removeEventListener('lostpointercapture', onUp);
      node.removeEventListener('contextmenu', onContext);
    };
  }, [onPressStart, onPressMove, onPressEnd]);

  return (
    <div class={`ptt ${compact ? 'compact' : ''}`}>
      <button
        ref={buttonRef}
        type="button"
        class={`ptt-button state-${state}`}
        aria-label={unavailable ? 'Распознавание недоступно — впиши вопрос текстом' : LABELS[state]}
        aria-pressed={state === 'listening' || state === 'cancel-armed'}
        disabled={state === 'thinking'}
      >
        <span class="ptt-ring" aria-hidden="true" />
        <span class="ptt-core" aria-hidden="true">
          {state === 'cancel-armed' ? (
            '×'
          ) : state === 'speaking' ? (
            <span class="ptt-bars">
              <i />
              <i />
              <i />
              <i />
            </span>
          ) : state === 'thinking' ? (
            <span class="ptt-spinner" />
          ) : unavailable ? (
            <span class="ptt-keyboard" />
          ) : (
            <span class="ptt-mic" />
          )}
        </span>
      </button>
      {!hideCaption && (
        <p class={`ptt-caption state-${state}`} aria-live="polite">
          {caption}
        </p>
      )}
    </div>
  );
}

interface FallbackProps {
  draft: string;
  onDraft: (value: string) => void;
  onSubmit: () => void;
  /** «Спросить» для вопроса, «Сохранить» для заметки. */
  submitLabel?: string;
}

/** Текстовый вопрос, когда распознавание речи недоступно (ТЗ §8). */
export function PttFallback({ draft, onDraft, onSubmit, submitLabel = 'Спросить' }: FallbackProps) {
  return (
    <div class="ptt-fallback">
      <label class="field">
        <span class="field-label">Вопрос текстом</span>
        <input
          type="text"
          value={draft}
          placeholder="Что это и сколько стоит?"
          autocomplete="off"
          enterKeyHint="send"
          onInput={(event) => onDraft(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') onSubmit();
          }}
        />
      </label>
      <button type="button" class="btn primary" disabled={!draft.trim()} onClick={onSubmit}>
        {submitLabel}
      </button>
    </div>
  );
}
