import type { ComponentChildren, JSX } from 'preact';
import { PttFallback } from './PttButton';
import type { PttController } from './usePtt';
import { PttButton } from './PttButton';

interface Props {
  ptt: PttController;
  /** Левая и правая кнопки (Повторить/Кадр или Отмена/Разобрать). */
  left: ComponentChildren;
  right: ComponentChildren;
  /** Ответ на голосовой вопрос — показываем текстом под кнопками. */
  showAnswer?: boolean;
  extra?: ComponentChildren;
}

/**
 * Нижняя строка камеры в три колонки 64 / 96 / 64 dp (ТЗ §7.1): ПТТ всегда
 * в центре, кнопки по сторонам. Подпись занимает резервированную высоту,
 * чтобы панель не прыгала между состояниями.
 */
export function CameraControls({
  ptt,
  left,
  right,
  showAnswer = true,
  extra
}: Props): JSX.Element {
  return (
    <div class="camera-controls">
      {ptt.textFallback && (
        <PttFallback draft={ptt.draft} onDraft={ptt.setDraft} onSubmit={ptt.submitText} />
      )}
      <div class="camera-controls-row">
        <div class="camera-controls-side">{left}</div>
        <PttButton
          state={ptt.state}
          caption={ptt.caption}
          unavailable={ptt.textFallback}
          hideCaption
          onPressStart={ptt.start}
          onPressMove={ptt.move}
          onPressEnd={ptt.end}
        />
        <div class="camera-controls-side">{right}</div>
      </div>
      <p class={`ptt-caption camera-voice-caption state-${ptt.state}`} aria-live="polite">
        {ptt.caption}
      </p>
      {extra}
      {showAnswer && ptt.answer && (
        <div class="voice-answer">
          <p class="spoken">{ptt.answer}</p>
          <div class="camera-panel-row">
            <button type="button" class="btn" onClick={ptt.speakAgain}>
              Озвучить
            </button>
            <button type="button" class="btn" onClick={ptt.cancel}>
              Стоп
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
