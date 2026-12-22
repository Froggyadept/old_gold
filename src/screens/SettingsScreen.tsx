import { useEffect, useMemo, useState } from 'preact/hooks';
import type { AppSettings, GatewayModelInfo, ProfileId } from '../types';
import { DEFAULT_PROMPTS } from '../lib/prompts';
import { fetchModels, testConnection } from '../lib/gateway';
import { estimateScanCost, formatPricePer1m, formatScanCost, isExpensive } from '../lib/pricing';
import { loadLastGatewayError, type LastGatewayError } from '../lib/db';
import {
  cancelSpeech,
  onVoicesChanged,
  russianVoices,
  speak,
  sttSupported,
  ttsSupported
} from '../lib/voice';

interface Props {
  settings: AppSettings;
  onSave: (next: AppSettings) => void;
  onToast: (text: string, kind?: 'info' | 'ok' | 'err') => void;
  onCheckUpdate: () => void;
}

type ModelTarget = ProfileId | 'qa';

/** Строка цены под названием модели: за 1M токенов и оценка одного разбора. */
function ModelPrice({ model, usdToRub }: { model: GatewayModelInfo; usdToRub: number }) {
  const per1m = formatPricePer1m(model);
  const estimate = estimateScanCost(model, 1);
  const scan = formatScanCost(estimate, usdToRub);
  if (!per1m && !scan) return null;
  const costRub = (estimate?.amount ?? 0) * (usdToRub > 0 ? usdToRub : 95);
  return (
    <span class={`model-row-price ${isExpensive(costRub, 5) ? 'expensive' : ''}`}>
      {per1m ? `вход/выход: ${per1m}` : ''}
      {per1m && scan ? ' · ' : ''}
      {scan}
    </span>
  );
}

export function SettingsScreen({ settings, onSave, onToast, onCheckUpdate }: Props) {
  const [showKey, setShowKey] = useState(false);
  const [models, setModels] = useState<GatewayModelInfo[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelFilter, setModelFilter] = useState('');
  const [targetSlot, setTargetSlot] = useState<ModelTarget>('universal');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<string>('');
  const [storageInfo, setStorageInfo] = useState<string>('Замеряю…');
  const [lastError, setLastError] = useState<LastGatewayError | null>(null);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);

  useEffect(() => {
    let alive = true;
    const refresh = () => {
      if (alive) setVoices(russianVoices());
    };
    refresh();
    const unsubscribe = onVoicesChanged(refresh);
    return () => {
      alive = false;
      unsubscribe();
    };
  }, []);

  const handleTestVoice = () => {
    if (!ttsSupported()) {
      onToast('Озвучка недоступна в этом браузере', 'err');
      return;
    }
    cancelSpeech();
    void speak('Так я скажу: предмет номер один, присмотреться. Цена примерно две тысячи рублей.', {
      rate: settings.ttsRate,
      voiceName: settings.ttsVoice,
      onError: (message) => onToast(message, 'err')
    });
  };

  useEffect(() => {
    let alive = true;
    loadLastGatewayError().then((err) => {
      if (alive) setLastError(err);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        if (navigator.storage?.estimate) {
          const est = await navigator.storage.estimate();
          const used = ((est.usage ?? 0) / 1048576).toFixed(1);
          const quota = ((est.quota ?? 0) / 1048576).toFixed(0);
          if (alive) setStorageInfo(`${used} МБ из ${quota} МБ`);
          return;
        }
      } catch {
        // Игнорируем ошибку оценки хранилища
      }
      if (alive) setStorageInfo('Недоступно в этом браузере');
    })();
    return () => {
      alive = false;
    };
  }, []);

  const filteredModels = useMemo(() => {
    const q = modelFilter.trim().toLowerCase();
    return models.filter((m) => !q || m.id.toLowerCase().includes(q)).slice(0, 80);
  }, [models, modelFilter]);

  const update = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    onSave({ ...settings, [key]: value });
  };

  const updateModel = (slot: ModelTarget, value: string) => {
    onSave({
      ...settings,
      models: { ...settings.models, [slot]: value }
    });
  };

  const updatePrompt = (slot: ModelTarget, value: string) => {
    onSave({
      ...settings,
      prompts: { ...settings.prompts, [slot]: value }
    });
  };

  const handlePasteKey = async () => {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) {
        onToast('Буфер обмена пуст', 'err');
        return;
      }
      update('apiKey', text);
      onToast('Ключ вставлен из буфера', 'ok');
    } catch {
      onToast('Браузер запретил чтение буфера — вставь вручную', 'err');
    }
  };

  const handleLoadModels = async () => {
    setLoadingModels(true);
    try {
      const list = await fetchModels(settings);
      setModels(list);
      // Каталог запоминаем: по нему разбор понимает, «думающая» ли модель,
      // принимает ли temperature и есть ли vision — иначе будут лишние 400 и пустые ответы.
      const catalog: Record<string, GatewayModelInfo> = {};
      for (const m of list) catalog[m.id] = m;
      onSave({ ...settings, modelCatalog: catalog });
      const vision = list.filter((m) => m.supportsVision).length;
      onToast(`Загружено моделей: ${list.length}, с поддержкой фото: ${vision}`, 'ok');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Не удалось загрузить модели', 'err');
    } finally {
      setLoadingModels(false);
    }
  };

  const handleTestConnection = async () => {
    const model =
      settings.models[targetSlot] || settings.models.universal || settings.models.qa;
    if (!settings.mockMode && !model) {
      onToast('Сначала выбери или впиши модель', 'err');
      return;
    }
    setTesting(true);
    setTestResult('');
    try {
      const res = await testConnection(settings, model || 'mock');
      const rt = res.usage?.completion_tokens_details?.reasoning_tokens;
      const summary = res.reasoningExhausted
        ? `Внимание: ${res.model} потратила весь лимит на reasoning (${rt ?? 0} ток.)`
        : `OK · ${res.model} · ${res.latencyMs} мс${rt ? ` · reasoning: ${rt}` : ''}`;
      setTestResult(summary);
      onToast(summary, res.reasoningExhausted ? 'err' : 'ok');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Ошибка подключения';
      setTestResult(msg);
      onToast(msg, 'err');
    } finally {
      setTesting(false);
    }
  };

  return (
    <section class="screen">
      <header class="screen-header">
        <h1 class="screen-title">Настройки</h1>
        <span class={`badge ${settings.mockMode ? 'warn' : settings.apiKey ? 'ok' : ''}`}>
          {settings.mockMode ? 'Mock' : settings.apiKey ? 'Ключ задан' : 'Без ключа'}
        </span>
      </header>

      <div class="screen-content">
        <details class="accordion" open>
          <summary>
            <span>Шлюз KodikRouter</span>
            <span class="badge">Сеть</span>
          </summary>
          <div class="accordion-body">
            <label class="field">
              <span class="field-label">Base URL</span>
              <input
                type="url"
                value={settings.baseUrl}
                onInput={(e) => update('baseUrl', e.currentTarget.value)}
                placeholder="https://api.kodikrouter.ru/v1"
                autocomplete="off"
              />
            </label>

            <div class="field">
              <span class="field-label">API-ключ (хранится только локально в IndexedDB)</span>
              <div class="row nowrap">
                <input
                  type={showKey ? 'text' : 'password'}
                  value={settings.apiKey}
                  onInput={(e) => update('apiKey', e.currentTarget.value)}
                  placeholder="Вставь обычный ключ"
                  autocomplete="off"
                />
                <button
                  type="button"
                  class="btn shrink"
                  onClick={() => setShowKey((v) => !v)}
                >
                  {showKey ? 'Скрыть' : 'Глаз'}
                </button>
              </div>
              <button type="button" class="btn" onClick={handlePasteKey}>
                Вставить из буфера
              </button>
            </div>

            <label class="field">
              <span class="field-label">Модель: Универсальный (universal)</span>
              <input
                type="text"
                value={settings.models.universal}
                onInput={(e) => updateModel('universal', e.currentTarget.value)}
                placeholder="provider/model-name"
                autocomplete="off"
              />
            </label>

            <label class="field">
              <span class="field-label">Модель: Радио (radio)</span>
              <input
                type="text"
                value={settings.models.radio}
                onInput={(e) => updateModel('radio', e.currentTarget.value)}
                placeholder="provider/model-name"
                autocomplete="off"
              />
            </label>

            <label class="field">
              <span class="field-label">Модель: Голосовые вопросы (qa)</span>
              <input
                type="text"
                value={settings.models.qa}
                onInput={(e) => updateModel('qa', e.currentTarget.value)}
                placeholder="provider/model-name"
                autocomplete="off"
              />
            </label>

            <label class="field">
              <span class="field-label">Куда назначить выбранную модель</span>
              <select
                value={targetSlot}
                onChange={(e) => setTargetSlot(e.currentTarget.value as ModelTarget)}
              >
                <option value="universal">Универсальный</option>
                <option value="radio">Радио</option>
                <option value="qa">Вопросы (qa)</option>
              </select>
            </label>

            <button
              type="button"
              class="btn"
              disabled={loadingModels}
              onClick={handleLoadModels}
            >
              {loadingModels ? 'Загрузка…' : 'Загрузить список моделей'}
            </button>

            {models.length > 0 && (
              <>
                <input
                  type="text"
                  value={modelFilter}
                  onInput={(e) => setModelFilter(e.currentTarget.value)}
                  placeholder="Поиск по каталогу моделей…"
                />
                <div class="models-list">
                  {filteredModels.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      class="model-row"
                      onClick={() => {
                        updateModel(targetSlot, m.id);
                        const costRub = (estimateScanCost(m, 1)?.amount ?? 0) * (settings.usdToRub || 95);
                        const priceNote = costRub > 0 ? `, разбор ${formatScanCost(estimateScanCost(m, 1), settings.usdToRub)}` : '';
                        if (!m.supportsVision && targetSlot !== 'qa') {
                          onToast(
                            `${m.id} → ${targetSlot}: у модели нет пометки vision, фото могут не разбираться${priceNote}`,
                            'err'
                          );
                        } else if (isExpensive(costRub, 5)) {
                          onToast(
                            `${m.id} → ${targetSlot}: дорогая модель${priceNote}`,
                            'err'
                          );
                        } else {
                          onToast(`Назначена ${m.id} → ${targetSlot}${priceNote}`, 'ok');
                        }
                      }}
                    >
                      <span class="model-row-id">{m.id}</span>
                      <span class="model-row-meta">
                        {[
                          m.supportsVision ? 'vision' : 'без фото',
                          m.supportsReasoning ? 'reasoning' : '',
                          m.maxCompletionTokens ? `max ${m.maxCompletionTokens}` : ''
                        ]
                          .filter(Boolean)
                          .join(' · ') || 'выбрать'}
                      </span>
                      <ModelPrice model={m} usdToRub={settings.usdToRub} />
                    </button>
                  ))}
                </div>
              </>
            )}

            <div class="row">
              <label class="field">
                <span class="field-label">Путь сводки</span>
                <input
                  type="text"
                  value={settings.statsSummaryPath}
                  onInput={(e) => update('statsSummaryPath', e.currentTarget.value)}
                />
              </label>
              <label class="field">
                <span class="field-label">Путь истории</span>
                <input
                  type="text"
                  value={settings.statsListPath}
                  onInput={(e) => update('statsListPath', e.currentTarget.value)}
                />
              </label>
            </div>

            <button
              type="button"
              class="btn primary"
              disabled={testing}
              onClick={handleTestConnection}
            >
              {testing ? 'Проверка…' : 'Проверить подключение'}
            </button>
            {testResult && <p class="hint">{testResult}</p>}

            {lastError && (
              <p class="hint">
                Последняя ошибка: {lastError.message}
                {' · '}
                {lastError.kind} · {lastError.model || 'модель не задана'} ·{' '}
                {new Date(lastError.ts).toLocaleString('ru-RU')}
              </p>
            )}
          </div>
        </details>

        <details class="accordion">
          <summary>
            <span>Анализ и промпты</span>
            <span class="badge">{settings.analysisMode === 'collage' ? 'Коллаж' : 'Отдельно'}</span>
          </summary>
          <div class="accordion-body">
            <label class="field">
              <span class="field-label">Режим по умолчанию</span>
              <select
                value={settings.analysisMode}
                onChange={(e) =>
                  update('analysisMode', e.currentTarget.value as 'collage' | 'single')
                }
              >
                <option value="collage">Коллаж (1 запрос на 2–4 рамки)</option>
                <option value="single">По отдельности</option>
              </select>
            </label>

            <div class="row">
              <label class="field">
                <span class="field-label">Макс. рамок (1–6)</span>
                <input
                  type="number"
                  min={1}
                  max={6}
                  value={settings.maxFrames}
                  onInput={(e) =>
                    update('maxFrames', Math.max(1, Math.min(6, Number(e.currentTarget.value) || 4)))
                  }
                />
              </label>
              <label class="field">
                <span class="field-label">Квота разборов/день</span>
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={settings.dailyQuota}
                  onInput={(e) =>
                    update('dailyQuota', Math.max(1, Number(e.currentTarget.value) || 20))
                  }
                />
              </label>
            </div>

            <label class="field">
              <span class="field-label">Курс USD→RUB (для оценки цены разбора)</span>
              <input
                type="number"
                min={1}
                max={1000}
                step={0.1}
                value={settings.usdToRub}
                onInput={(e) =>
                  update('usdToRub', Math.max(1, Math.min(1000, Number(e.currentTarget.value) || 95)))
                }
              />
            </label>

            <label class="field-inline">
              <span>Режим Mock (без запросов в сеть)</span>
              <input
                type="checkbox"
                checked={settings.mockMode}
                onChange={(e) => update('mockMode', e.currentTarget.checked)}
              />
            </label>

            <label class="field">
              <span class="field-label">Промпт «Универсальный»</span>
              <textarea
                value={settings.prompts.universal}
                onInput={(e) => updatePrompt('universal', e.currentTarget.value)}
              />
            </label>
            <label class="field">
              <span class="field-label">Промпт «Радио»</span>
              <textarea
                value={settings.prompts.radio}
                onInput={(e) => updatePrompt('radio', e.currentTarget.value)}
              />
            </label>
            <label class="field">
              <span class="field-label">Промпт «Вопросы (qa)»</span>
              <textarea
                value={settings.prompts.qa}
                onInput={(e) => updatePrompt('qa', e.currentTarget.value)}
              />
            </label>

            <button
              type="button"
              class="btn"
              onClick={() => {
                onSave({ ...settings, prompts: { ...DEFAULT_PROMPTS } });
                onToast('Промпты сброшены к значениям по умолчанию', 'ok');
              }}
            >
              Сбросить промпты к умолчанию
            </button>
          </div>
        </details>

        <details class="accordion">
          <summary>
            <span>Голос и озвучка</span>
            <span class="badge">{settings.ttsRate.toFixed(1)}×</span>
          </summary>
          <div class="accordion-body">
            <label class="field">
              <span class="field-label">Голос озвучки (русские голоса устройства)</span>
              <select
                value={settings.ttsVoice}
                onChange={(e) => update('ttsVoice', e.currentTarget.value)}
              >
                <option value="">Автоматически (первый русский)</option>
                {voices.map((voice) => (
                  <option key={voice.name} value={voice.name}>
                    {voice.name} · {voice.lang}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" class="btn" onClick={handleTestVoice}>
              Проверить голос
            </button>
            <label class="field">
              <span class="field-label">Скорость озвучки</span>
              <input
                type="number"
                min={0.5}
                max={2}
                step={0.1}
                value={settings.ttsRate}
                onInput={(e) =>
                  update('ttsRate', Math.max(0.5, Math.min(2, Number(e.currentTarget.value) || 1)))
                }
              />
            </label>
            <label class="field-inline">
              <span>Автоозвучка результатов</span>
              <input
                type="checkbox"
                checked={settings.autoSpeak}
                onChange={(e) => update('autoSpeak', e.currentTarget.checked)}
              />
            </label>
            <p class="hint">
              {sttSupported()
                ? 'Распознавание речи доступно в этом браузере: держи круглую кнопку и говори.'
                : 'В этом браузере нет распознавания речи (Firefox его не поддерживает). ПТТ остаётся, но вопрос придётся вписать текстом; озвучка ответов работает.'}
            </p>
          </div>
        </details>

        <details class="accordion">
          <summary>
            <span>Данные и о приложении</span>
            <span class="badge">v0.1.0</span>
          </summary>
          <div class="accordion-body">
            <p class="hint">Занято в браузере: {storageInfo}</p>
            <p class="hint">Экспорт и импорт журнала добавятся на этапе M5.</p>
            <button type="button" class="btn" onClick={onCheckUpdate}>
              Проверить обновление
            </button>
          </div>
        </details>
      </div>
    </section>
  );
}