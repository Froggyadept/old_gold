import { PttButton, PttFallback } from './PttButton';
import type { PttController } from './usePtt';

interface Props {
  ptt: PttController;
  compact?: boolean;
  /** Показывать последний ответ текстом (камера — нет, карточка — да). */
  showAnswer?: boolean;
  /** Надпись кнопки текстового ввода: «Спросить» / «Сохранить». */
  submitLabel?: string;
  /** Дополнительные элементы под кнопкой (переключатель «С фото»). */
  children?: preact.ComponentChildren;
}

/**
 * Панель голосового вопроса: ПТТ, живой текст/подпись, текстовый запасной
 * ввод и (опционально) последний ответ с кнопками озвучки.
 */
export function VoiceDock({ ptt, compact = false, showAnswer = true, submitLabel = 'Спросить', children }: Props) {
  return (
    <div class="voice-dock">
      {ptt.textFallback && (
        <PttFallback
          draft={ptt.draft}
          onDraft={ptt.setDraft}
          onSubmit={ptt.submitText}
          submitLabel={submitLabel}
        />
      )}

      <div class="voice-dock-row">
        <PttButton
          state={ptt.state}
          caption={ptt.caption}
          unavailable={ptt.textFallback}
          compact={compact}
          hideCaption
          onPressStart={ptt.start}
          onPressMove={ptt.move}
          onPressEnd={ptt.end}
        />
        <div class="voice-dock-side">
          <p class={`ptt-caption voice-dock-caption state-${ptt.state}`} aria-live="polite">
            {ptt.caption}
          </p>
          {children}
        </div>
      </div>

      {showAnswer && ptt.answer && (
        <div class="voice-answer card">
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
