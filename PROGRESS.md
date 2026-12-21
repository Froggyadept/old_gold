# PROGRESS — «Скоп»

## Текущий этап: M1 (Скелет PWA)
### Сделано
- M0 пройден: CORS OK, Base URL подтверждён, `response_format` поддерживается, коллаж 2×2 (3.36× по токенам, номера 1–4 верны), формат `/v1/usage/me` и `/v1/usage/me/summary` зафиксирован в `report.md`.
- Собрана база M1: Vite + Preact + TS strict + Dexie + vite-plugin-pwa + ESLint + Vitest + GitHub Pages workflow (`VITE_BASE=/old_gold/`).
- Реализованы `src/types.ts`, `src/lib/db.ts`, `src/lib/prompts.ts`, `src/lib/analysis.ts`, `src/lib/gateway.ts` (включая Mock-режим, KodikRouter usage API, учёт `max_completion_tokens`, fallback при `400` на `response_format`, диагностику `reasoning_tokens`).
- Реализован экран «Настройки» с автосохранением в IndexedDB, загрузкой/фильтром моделей, тестом подключения и редактором промптов.
- Написаны unit-тесты `tests/analysis.test.ts`.

### Отклонения от ТЗ
- В M1 манифест временно использует `public/icons/icon.svg` (`sizes: "any"`) вместо растровых PNG; растровые 192/512/maskable добавляются в M7.
- В Настройках добавлен флаг `enableMock` и 3 отдельных поля моделей (`universal`, `radio`, `qa`), в том числе чтобы выбирать reasoning/non-reasoning модель под задачу.

### Открытые вопросы владельцу
1. Перевыпустить ключи, засвеченные ранее в чате; вводить в Настройках только новый обычный ключ.
2. Решить для GitHub Pages: открыть репозиторий `Froggyadept/old_gold` или использовать GitHub Pro / `adb reverse`.
3. Проверить микрофон, камеру и фонарик на HTTPS / localhost (после запуска M1).

### Следующий шаг
- Прогнать `npm ci && npm run check`, открыть M1 на телефоне, проверить «Загрузить список моделей» и «Проверить подключение», затем переходить к **M2 (Камера и мульти-кроп)**.