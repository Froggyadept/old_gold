export function JournalScreen() {
  return (
    <section class="screen">
      <header class="screen-header">
        <h1 class="screen-title">Журнал</h1>
        <span class="badge">Пусто</span>
      </header>
      <div class="screen-content">
        <div class="card empty-state">
          <strong>Пока нет сохранённых предметов</strong>
          <p class="hint">
            Здесь автоматически появятся все разобранные находки со статусами, ценами и ремонтом (полный экран — этап M5).
          </p>
        </div>
      </div>
    </section>
  );
}