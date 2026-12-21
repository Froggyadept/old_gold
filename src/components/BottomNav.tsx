import type { RouteName } from '../types';
import { navigate } from '../router';

interface Props {
  active: RouteName;
}

const TABS: { name: RouteName; label: string }[] = [
  { name: 'camera', label: 'Камера' },
  { name: 'journal', label: 'Журнал' },
  { name: 'gateway', label: 'Шлюз' },
  { name: 'settings', label: 'Настройки' }
];

export function BottomNav({ active }: Props) {
  return (
    <nav class="bottom-nav" aria-label="Основная навигация">
      {TABS.map((tab) => {
        const isActive = active === tab.name || (tab.name === 'journal' && active === 'item');
        return (
          <button
            key={tab.name}
            type="button"
            class={`nav-item ${isActive ? 'active' : ''}`}
            onClick={() => navigate(tab.name)}
          >
            {tab.label}
          </button>
        );
      })}
    </nav>
  );
}