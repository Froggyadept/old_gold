import type { AnalysisMode, CameraFrame, FrozenShot } from '../types';
import { FrameCanvas } from './FrameCanvas';

interface Props {
  shot: FrozenShot | null;
  frames: CameraFrame[];
  selectedId: string | null;
  maxFrames: number;
  working: boolean;
  analysisMode: AnalysisMode;
  selectedLabel: string;
  onFramesChange: (next: CameraFrame[]) => void;
  onSelect: (id: string | null) => void;
  onDeleteFrame: () => void;
  onRestart: () => void;
  onAnalysisMode: (next: AnalysisMode) => void;
  onScan: () => void;
  onLive: () => void;
  onLimitReached: () => void;
  onTooSmall: () => void;
}

/** Режим Б: замороженный кадр с рамками, кнопки под изображением. */
export function CameraFramesView({
  shot,
  frames,
  selectedId,
  maxFrames,
  working,
  analysisMode,
  selectedLabel,
  onFramesChange,
  onSelect,
  onDeleteFrame,
  onRestart,
  onAnalysisMode,
  onScan,
  onLive,
  onLimitReached,
  onTooSmall
}: Props) {
  const counter = frames.length;
  const canScan = counter > 0 && !working;
  return (
    <>
      <header class="screen-header">
        <button type="button" class="btn icon" onClick={onLive}>
          ← Назад
        </button>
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
              ? 'Проведи пальцем по предмету — появится рамка. Рамку можно двигать и тянуть за угол.'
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

          <div class="camera-panel-row">
            <button type="button" class="btn" disabled={working} onClick={onLive}>
              Отмена
            </button>
            <button type="button" class="btn primary" disabled={!canScan} onClick={onScan}>
              {working ? 'Разбираю…' : `Разобрать (${counter})`}
            </button>
          </div>
          {selectedLabel && <p class="hint">{selectedLabel}</p>}
        </div>
      </div>
    </>
  );
}
