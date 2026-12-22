import type { ComponentChildren, RefObject } from 'preact';
import type { AnalysisMode, ProfileId } from '../types';

interface Props {
  videoRef: RefObject<HTMLVideoElement>;
  ready: boolean;
  error: string | null;
  torch: { supported: boolean; on: boolean };
  profile: ProfileId;
  analysisMode: AnalysisMode;
  onToggleTorch: () => void;
  onChangeFacing: () => void;
  onRetry: () => void;
  onVideoReady: () => void;
  onProfile: (next: ProfileId) => void;
  /** Полоса бейджей (квота, офлайн, очередь) — над видоискателем. */
  badges?: ComponentChildren;
  /** Короткая подсказка о снимке по нажатию ПТТ. */
  snapHint?: string | null;
  /** Строка управления: [Повторить] (ПТТ) [Кадр]. */
  controls: ComponentChildren;
}

/** Режим А: видоискатель, профиль и нижние кнопки с ПТТ в центре (ТЗ §7.1). */
export function CameraLiveView({
  videoRef,
  ready,
  error,
  torch,
  profile,
  analysisMode,
  onToggleTorch,
  onChangeFacing,
  onRetry,
  onVideoReady,
  onProfile,
  badges,
  snapHint,
  controls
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

      {badges}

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
          {snapHint && <div class="camera-snap-hint">{snapHint}</div>}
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

        {controls}
      </div>
    </>
  );
}
