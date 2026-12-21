export function GatewayScreen() {
  return (
    <section class="screen">
      <header class="screen-header">
        <h1 class="screen-title">Шлюз</h1>
        <span class="badge">KodikRouter</span>
      </header>
      <div class="screen-content">
        <div class="card empty-state">
          <strong>Статистика расходов и локальные логи</strong>
          <p class="hint">
            На этапе M6 здесь появятся сводка в рублях из /v1/usage/me/summary, история вызовов из /v1/usage/me и журнал локальных обращений.
          </p>
        </div>
      </div>
    </section>
  );
}