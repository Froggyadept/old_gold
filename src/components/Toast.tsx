import type { ToastItem } from '../types';

interface Props {
  items: ToastItem[];
}

export function ToastStack({ items }: Props) {
  if (!items.length) return null;
  return (
    <div class="toast-stack" role="status" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} class={`toast ${t.kind}`}>
          {t.text}
        </div>
      ))}
    </div>
  );
}