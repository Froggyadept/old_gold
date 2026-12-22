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
            Шаг 1: в «Настройках» вставь новый API-ключ KodikRouter, нажми «Загрузить список моделей», выбери модель кнопкой в списке и проверь подключение.
          </p>
          <p class="hint">
            Шаг 2: здесь появятся видоискатель и мульти-кроп — это следующий этап (M2). Пока экран камеры пустой, поэтому и предлагает настройки.
          </p>
          <button type="button" class="btn primary" onClick={() => navigate('settings')}>
            Перейти в Настройки
          </button>
        </div>
      </div>
    </section>
  );
}