import type { CameraFrame, CropResult, FrozenShot } from '../types';
import { FrameCanvas } from './FrameCanvas';

interface Props {
  shot: FrozenShot | null;
  frames: CameraFrame[];
  selectedId: string | null;
  maxFrames: number;
  crops: CropResult[];
  working: boolean;
  selectedLabel: string;
  onFramesChange: (next: CameraFrame[]) => void;
  onSelect: (id: string | null) => void;
  onDeleteFrame: () => void;
  onRestart: () => void;
  onMakeCrops: () => void;
  onLive: () => void;
  onBackToFrames: () => void;
  onLimitReached: () => void;
  onTooSmall: () => void;
}

/** Режим Б: замороженный кадр с рамками, кнопки под изображением. */
export function CameraFramesView({
  shot,
  frames,
  selectedId,
  maxFrames,
  crops,
  working,
  selectedLabel,
  onFramesChange,
  onSelect,
  onDeleteFrame,
  onRestart,
  onMakeCrops,
  onLive,
  onBackToFrames,
  onLimitReached,
  onTooSmall
}: Props) {
  const counter = frames.length;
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
          {crops.length === 0 ? (
            <>
              <p class="hint">
                Проведи пальцем по предмету — появится рамка. Рамку можно двигать и тянуть за
                угол.
              </p>
              <div class="camera-panel-row">
                <button type="button" class="btn" onClick={onDeleteFrame}>
                  Удалить рамку
                </button>
                <button type="button" class="btn" onClick={onRestart}>
                  Заново
                </button>
              </div>
              <div class="camera-panel-row">
                <button type="button" class="btn" onClick={onLive}>
                  Отмена
                </button>
                <button
                  type="button"
                  class="btn primary"
                  disabled={counter === 0 || working}
                  onClick={onMakeCrops}
                >
                  {working ? 'Режу…' : `Сделать кропы (${counter})`}
                </button>
              </div>
            </>
          ) : (
            <>
              <p class="hint">
                Кропы сохранены на телефоне. Разбор и карточки предметов — следующий этап
                (M3).
              </p>
              <div class="crop-strip">
                {crops.map((crop, index) => (
                  <figure class="crop-thumb" key={crop.id}>
                    <img src={crop.url} alt={`Кроп ${index + 1}`} />
                    <figcaption>
                      {index + 1} · {crop.width}×{crop.height} ·{' '}
                      {(crop.sizeBytes / 1024).toFixed(0)} КБ
                    </figcaption>
                  </figure>
                ))}
              </div>
              <div class="camera-panel-row">
                <button type="button" class="btn" onClick={onBackToFrames}>
                  Поправить рамки
                </button>
                <button type="button" class="btn primary" onClick={onLive}>
                  Готово
                </button>
              </div>
            </>
          )}
          {selectedLabel && <p class="hint">{selectedLabel}</p>}
        </div>
      </div>
    </>
  );
}
