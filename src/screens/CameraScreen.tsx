import { navigate } from '../router';

export function CameraScreen() {
  return (
    <section class="screen">
      <header class="screen-header">
        <h1 class="screen-title">Камера</h1>
        <span class="badge">M1</span>
      </header>
      <div class="screen-content">
        <div class="card empty-state">
          <strong>Скелет приложения готов</strong>
          <p class="hint">
            Сначала открой «Настройки», вставь свой новый API-ключ KodikRouter, загрузи каталог моделей и проверь подключение. Видоискатель и мульти-кроп подключаются следующим этапом (M2).
          </p>
          <button type="button" class="btn primary" onClick={() => navigate('settings')}>
            Перейти в Настройки
          </button>
        </div>
      </div>
    </section>
  );
}