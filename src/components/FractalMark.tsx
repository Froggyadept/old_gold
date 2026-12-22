interface Props {
  className?: string;
  /** Размер в px; по умолчанию 28. */
  size?: number;
}

/**
 * Малый фирменный знак — «спиральный глаз-искатель» с фрактальной розеткой.
 * SVG рисуется здесь, чтобы не тянуть картинку и не мешать precache;
 * вращение — только CSS, при prefers-reduced-motion остаётся статика.
 */
export function FractalMark({ className = 'fractal-mark', size = 28 }: Props) {
  const petals = [0, 60, 120, 180, 240, 300];
  const inner = [30, 90, 150, 210, 270, 330];
  return (
    <svg
      class={className}
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role="img"
      aria-label="Скоп"
    >
      <defs>
        <radialGradient id="fractal-core" cx="50%" cy="45%" r="55%">
          <stop offset="0%" stop-color="#9fe8ff" />
          <stop offset="55%" stop-color="#4f8cff" />
          <stop offset="100%" stop-color="#7c5cff" />
        </radialGradient>
      </defs>
      <g class="fractal-spin">
        {petals.map((angle) => (
          <ellipse
            key={`o-${angle}`}
            cx="32"
            cy="20"
            rx="5"
            ry="11"
            fill="none"
            stroke="url(#fractal-core)"
            stroke-width="1.6"
            opacity="0.75"
            transform={`rotate(${angle} 32 32)`}
          />
        ))}
        {inner.map((angle) => (
          <ellipse
            key={`i-${angle}`}
            cx="32"
            cy="27"
            rx="2.4"
            ry="6"
            fill="none"
            stroke="#7c5cff"
            stroke-width="1.1"
            opacity="0.55"
            transform={`rotate(${angle} 32 32)`}
          />
        ))}
      </g>
      <circle cx="32" cy="32" r="5.2" fill="url(#fractal-core)" />
      <circle cx="32" cy="32" r="8.5" fill="none" stroke="#eef1f6" stroke-width="1" opacity="0.7" />
    </svg>
  );
}
