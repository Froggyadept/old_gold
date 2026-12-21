# Отчёт — «Скоп» (Froggyadept/old_gold)

## M0. Спайка (2026-12-21, Android Chrome 131, viewport 360×744 dpr 3)
- **Вердикт по CORS:** РАБОТАЕМ НАПРЯМУЮ (CORS пройден). `GET https://api.kodikrouter.ru/v1/models` → HTTP 200, 896 моделей, 383 мс.
- **Base URL:** `https://api.kodikrouter.ru/v1`.
- **Передача изображений:** `dataUrl` (`data:image/jpeg;base64,...`) → HTTP 200.
- **`response_format: {type: "json_object"}`:** поддерживается (HTTP 200, JSON распарсен без fallback).
- **Коллаж 2×2 (1280×1280) vs одиночная (640×640):** `1117` vs `332` `prompt_tokens` (`3.36×`). Номера `[1,2,3,4]` распознаны верно. Стоимость коллажа на `deepseek/deepseek-v4.1-flash` ≈ `0.038476 ₽`.
- **Статистика ключа (KodikRouter, обычный ключ, без mgmt):**
  - `GET /v1/usage/me/summary` → `{ from, to, granularity, points, totals: { cost_rub_exact, requests, tokens_in, tokens_out, ... } }`.
  - `GET /v1/usage/me?limit=20` → **прямой JSON-массив** записей (`id, timestamp, model_id, status, input_tokens, output_tokens, reasoning_tokens, cached_tokens, total_tokens, duration_ms, cost_rub_exact, request_id, error_code`).
- **Находка по reasoning-моделям:** `deepseek/deepseek-v4.1-flash` при `max_tokens: 200` потратила все 200 токенов в `reasoning_tokens` и вернула `content: null`. Решение: reasoning не душим — держим нормальный бюджет `max_tokens`, выбираем модели под каждый профиль и диагностируем `content === null` + `reasoning_tokens`.
- **Речь / гарнитура:** найден локальный голос `русский Россия (ru_RU, local)`, в BT-гарнитуре TTS слышен отлично. STT и камера не открылись из-за запуска `content://` (не HTTPS/localhost); перепроверить после деплоя.
- **Хранилище:** `storage.persist = нет`, квота ~140 ГБ. `WakeLock: true`.