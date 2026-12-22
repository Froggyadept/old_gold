import type { ComponentChildren } from 'preact';
import type { AnalysisMode, CameraFrame, FrozenShot } from '../types';
import { FrameCanvas } from './FrameCanvas';

interface Props {
  shot: FrozenShot | null;
  frames: CameraFrame[];
  selectedId: string | null;
  maxFrames: number;
  analysisMode: AnalysisMode;
  selectedLabel: string;
  onFramesChange: (next: CameraFrame[]) => void;
  onSelect: (id: string | null) => void;
  onDeleteFrame: () => void;
  onRestart: () => void;
  onAnalysisMode: (next: AnalysisMode) => void;
  onLive: () => void;
  onLimitReached: () => void;
  onTooSmall: () => void;
  /** Полоса бейджей (квота, офлайн, очередь). */
  badges?: ComponentChildren;
  /** Нижняя строка [Заново] (ПТТ) [Разобрать (N)]. */
  voiceControls: ComponentChildren;
}

/** Режим Б: замороженный кадр с рамками, кнопки под изображением (ТЗ §7.1). */
export function CameraFramesView({
  shot,
  frames,
  selectedId,
  maxFrames,
  analysisMode,
  selectedLabel,
  onFramesChange,
  onSelect,
  onDeleteFrame,
  onRestart,
  onAnalysisMode,
  onLive,
  onLimitReached,
  onTooSmall,
  badges,
  voiceControls
}: Props) {
  const counter = frames.length;
  return (
    <>
      <header class="screen-header">
        <button type="button" class="btn icon" onClick={onLive}>
          ← Назад
        </button>
        {badges}
        <span class="badge">
          Рамок: {counter} / {maxFrames}
        </span>
      </header>

      <div class="camera-frames-layout">
        <div class="camera-stage frames">
          {shot && (
            <FrameCanvas
              imageUrl={shot.url}
              imageWidth={shot.width}
              imageHeight={shot.height}
              frames={frames}
              selectedId={selectedId}
              maxFrames={maxFrames}
              onFramesChange={onFramesChange}
              onSelect={onSelect}
              onLimitReached={onLimitReached}
              onTooSmall={onTooSmall}
            />
          )}
        </div>

        <div class="camera-panel">
          <p class="hint">
            {counter === 0
              ? 'Обведи пальцем предмет или жми ПТТ — тогда разбирается весь кадр.'
              : 'Рамки можно двигать и тянуть за угол. Мелкие клейма снимай отдельным кропом.'}
          </p>

          <div class="camera-panel-row">
            <button type="button" class="btn" onClick={onDeleteFrame}>
              Удалить рамку
            </button>
            <button type="button" class="btn" onClick={onRestart}>
              Заново
            </button>
          </div>

          {counter >= 2 && (
            <div class="segmented" role="group" aria-label="Режим разбора">
              <button
                type="button"
                class={`segmented-item ${analysisMode === 'collage' ? 'active' : ''}`}
                aria-pressed={analysisMode === 'collage'}
                onClick={() => onAnalysisMode('collage')}
              >
                Коллаж
              </button>
              <button
                type="button"
                class={`segmented-item ${analysisMode === 'single' ? 'active' : ''}`}
                aria-pressed={analysisMode === 'single'}
                onClick={() => onAnalysisMode('single')}
              >
                По отдельности
              </button>
            </div>
          )}

          {voiceControls}
          {selectedLabel && <p class="hint">{selectedLabel}</p>}
        </div>
      </div>
    </>
  );
}
