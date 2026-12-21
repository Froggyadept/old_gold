import { navigate } from '../router';

interface Props {
  itemId?: string;
}

export function ItemScreen({ itemId }: Props) {
  return (
    <section class="screen">
      <header class="screen-header">
        <button type="button" class="btn" onClick={() => navigate('journal')}>
          Назад
        </button>
        <h1 class="screen-title">Предмет {itemId ?? ''}</h1>
        <span class="badge">M3</span>
      </header>
      <div class="screen-content">
        <div class="card empty-state">
          <strong>Карточка предмета готовится</strong>
          <p class="hint">
            Полноценный разбор, вердикт и голосовые вопросы по предмету появятся на этапах M3–M4.
          </p>
        </div>
      </div>
    </section>
  );
}