import type { RefObject } from 'preact';
import type { AnalysisMode, ProfileId } from '../types';

interface Props {
  videoRef: RefObject<HTMLVideoElement>;
  ready: boolean;
  error: string | null;
  torch: { supported: boolean; on: boolean };
  profile: ProfileId;
  analysisMode: AnalysisMode;
  canRepeat: boolean;
  onToggleTorch: () => void;
  onChangeFacing: () => void;
  onRetry: () => void;
  onRepeat: () => void;
  onCapture: () => void;
  onVideoReady: () => void;
  onProfile: (next: ProfileId) => void;
}

/** Режим А: видоискатель, профиль, «Повторить» и «Кадр». */
export function CameraLiveView({
  videoRef,
  ready,
  error,
  torch,
  profile,
  analysisMode,
  canRepeat,
  onToggleTorch,
  onChangeFacing,
  onRetry,
  onRepeat,
  onCapture,
  onVideoReady,
  onProfile
}: Props) {
  return (
    <>
      <header class="screen-header">
        <h1 class="screen-title">Камера</h1>
        <div class="camera-tools">
          {torch.supported && (
            <button
              type="button"
              class={`btn icon ${torch.on ? 'primary' : ''}`}
              aria-label="Фонарик"
              onClick={onToggleTorch}
            >
              Фонарь
            </button>
          )}
          <button
            type="button"
            class="btn icon"
            aria-label="Сменить камеру"
            onClick={onChangeFacing}
          >
            Сменить
          </button>
        </div>
      </header>

      <div class="camera-live">
        <div class="camera-stage">
          {error ? (
            <div class="camera-error">
              <strong>Камера недоступна</strong>
              <p class="hint">{error}</p>
              <button type="button" class="btn primary" onClick={onRetry}>
                Попробовать снова
              </button>
            </div>
          ) : (
            <video
              ref={videoRef}
              class="camera-video"
              playsInline
              muted
              autoPlay
              onLoadedMetadata={onVideoReady}
            />
          )}
          {!error && !ready && <div class="camera-wait">Включаю камеру…</div>}
        </div>

        <div class="camera-profile" role="group" aria-label="Профиль разбора">
          <button
            type="button"
            class={`profile-chip ${profile === 'universal' ? 'active' : ''}`}
            aria-pressed={profile === 'universal'}
            onClick={() => onProfile('universal')}
          >
            Универсальный
          </button>
          <button
            type="button"
            class={`profile-chip ${profile === 'radio' ? 'active' : ''}`}
            aria-pressed={profile === 'radio'}
            onClick={() => onProfile('radio')}
          >
            Радио
          </button>
          <span class="profile-mode">{analysisMode === 'collage' ? 'коллаж' : 'по одному'}</span>
        </div>

        <div class="camera-controls">
          <button type="button" class="btn" disabled={!canRepeat} onClick={onRepeat}>
            Повторить
          </button>
          <button
            type="button"
            class="btn capture"
            disabled={!ready || !!error}
            onClick={onCapture}
          >
            Кадр
          </button>
        </div>
        <p class="camera-status">Голос и озвучка подключатся на этапе M4</p>
      </div>
    </>
  );
}
