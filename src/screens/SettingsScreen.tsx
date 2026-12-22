import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { AppSettings, GatewayModelInfo, ModelView, ProfileId } from '../types';
import { DEFAULT_PROMPTS } from '../lib/prompts';
import { fetchModels, testConnection } from '../lib/gateway';
import { estimateScanCost, formatPricePer1m, formatScanCost, isExpensive } from '../lib/pricing';
import { MODEL_VIEW_OPTIONS, filterModels, isFree } from '../lib/models';
import {
  clearOldScans,
  countOldScans,
  estimateStorage,
  loadLastGatewayError,
  type LastGatewayError,
  type StorageReport
} from '../lib/db';
import { SCAN_MAX_AGE_DAYS } from '../lib/journal';
import { clearJournal, exportJournal, importJournal } from '../lib/backup';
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

/** Пустой универсальный слот → предлагаем заполнить именно его. */
function defaultSlot(settings: AppSettings): ModelTarget {
  if (!settings.models.universal) return 'universal';
  if (!settings.models.radio) return 'radio';
  return 'qa';
}

/** Модели из каталога, который уже запомнен в настройках (после перезапуска). */
function catalogModels(settings: AppSettings): GatewayModelInfo[] {
  const catalog = settings.modelCatalog ?? {};
  return Object.values(catalog).sort((a, b) => a.id.localeCompare(b.id));
}

function formatMb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 МБ';
  const mb = bytes / 1048576;
  return mb >= 100 ? `${Math.round(mb)} МБ` : `${mb.toFixed(1)} МБ`;
}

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
  const [modelView, setModelView] = useState<ModelView>(settings.modelView ?? 'recommended');
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelFilter, setModelFilter] = useState('');
  const [targetSlot, setTargetSlot] = useState<ModelTarget>(() => defaultSlot(settings));
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<string>('');
  const [storage, setStorage] = useState<StorageReport | null>(null);
  const [lastError, setLastError] = useState<LastGatewayError | null>(null);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [includeApiKey, setIncludeApiKey] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importNote, setImportNote] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [oldScans, setOldScans] = useState(0);
  const fileInput = useRef<HTMLInputElement>(null);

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
    const refreshStorage = async () => {
      const report = await estimateStorage();
      const scans = await countOldScans(SCAN_MAX_AGE_DAYS * 86_400_000);
      if (!alive) return;
      setStorage(report);
      setOldScans(scans);
    };
    void refreshStorage();
    return () => {
      alive = false;
    };
  }, []);

  const handleExport = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const result = await exportJournal(settings, includeApiKey);
      onToast(
        `Файл ${result.fileName}: карточек ${result.items}, фото ${result.photos}, ${formatMb(
          result.bytes
        )}`,
        'ok'
      );
      onToast(
        includeApiKey
          ? 'Внимание: в файле лежит API-ключ — храни его отдельно от фото'
          : 'API-ключ в файл не попал',
        includeApiKey ? 'err' : 'info'
      );
    } catch (err) {
      onToast(err instanceof Error ? `Экспорт не удался: ${err.message}` : 'Экспорт не удался', 'err');
    } finally {
      setExporting(false);
    }
  };

  const handleImportFile = async (file: File) => {
    setImporting(true);
    setImportNote('');
    try {
      const text = await file.text();
      const result = await importJournal(text, settings);
      if (!result.ok) {
        setImportNote(result.error);
        onToast(result.error, 'err');
        return;
      }
      const { summary } = result;
      if (result.settingsApply) onSave(result.nextSettings);
      const note = [
        `Новых карточек: ${summary.itemsAdded}`,
        `обновлено: ${summary.itemsUpdated}`,
        `пропущено (уже есть свежее): ${summary.itemsSkipped}`,
        `фото добавлено: ${summary.photosAdded}`,
        summary.settingsRestored ? 'настройки восстановлены' : 'настроек в файле нет'
      ].join(' · ');
      setImportNote(note);
      onToast(`Импорт прошёл: в журнале ${result.totalItems}`, 'ok');
      if (summary.apiKeyRestored) onToast('API-ключ восстановлен из файла', 'info');
      const report = await estimateStorage();
      setStorage(report);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Не удалось прочитать файл';
      setImportNote(message);
      onToast(message, 'err');
    } finally {
      setImporting(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const handleClearScans = async () => {
    if (clearing) return;
    setClearing(true);
    try {
      const removed = await clearOldScans(SCAN_MAX_AGE_DAYS * 86_400_000);
      setOldScans(await countOldScans(SCAN_MAX_AGE_DAYS * 86_400_000));
      setStorage(await estimateStorage());
      onToast(
        removed.items === 0
          ? 'Старых сканов не нашлось'
          : `Удалено сканов: ${removed.items}, фото: ${removed.photos}`,
        'ok'
      );
    } finally {
      setClearing(false);
    }
  };

  const handleClearAll = async () => {
    if (clearing) return;
    setClearing(true);
    try {
      const removed = await clearJournal();
      setConfirmClear(false);
      setOldScans(0);
      setStorage(await estimateStorage());
      onToast(`Журнал очищен: карточек ${removed.items}, фото ${removed.photos}`, 'ok');
    } finally {
      setClearing(false);
    }
  };

  /** Каталог из этой сессии или запомненный в настройках — чтобы список
   *  не исчезал после перезапуска и не требовал качать 900 моделей заново. */
  const modelList = useMemo(
    () => (models.length > 0 ? models : catalogModels(settings)),
    [models, settings]
  );

  const shown = useMemo(
    () =>
      filterModels(modelList, {
        view: modelView,
        query: modelFilter,
        favorites: settings.modelFavorites,
        usdToRub: settings.usdToRub,
        assigned: settings.models,
        limit: 120
      }),
    [modelList, modelView, modelFilter, settings.modelFavorites, settings.usdToRub, settings.models]
  );

  const assignModel = (model: GatewayModelInfo) => {
    updateModel(targetSlot, model.id);
    const estimate = estimateScanCost(model, 1);
    const costRub = (estimate?.amount ?? 0) * (settings.usdToRub || 95);
    const priceNote = estimate ? `, разбор ${formatScanCost(estimate, settings.usdToRub)}` : '';
    if (!model.supportsVision && targetSlot !== 'qa') {
      onToast(
        `${model.id} → ${targetSlot}: у модели нет поддержки фото, разбор снимка может не работать${priceNote}`,
        'err'
      );
    } else if (isExpensive(costRub, 5)) {
      onToast(`${model.id} → ${targetSlot}: дорогая модель${priceNote}`, 'err');
    } else {
      onToast(`Назначена ${model.id} → ${targetSlot}${priceNote}`, 'ok');
    }
  };

  const toggleFavorite = (id: string) => {
    const favorites = settings.modelFavorites.includes(id)
      ? settings.modelFavorites.filter((value) => value !== id)
      : [...settings.modelFavorites, id];
    onSave({ ...settings, modelFavorites: favorites });
  };

  const selectModelView = (view: ModelView) => {
    setModelView(view);
    onSave({ ...settings, modelView: view });
  };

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

            {modelList.length > 0 && (
              <>
                <input
                  type="text"
                  value={modelFilter}
                  onInput={(e) => setModelFilter(e.currentTarget.value)}
                  placeholder="Поиск по каталогу моделей…"
                  aria-label="Поиск по каталогу моделей"
                />

                {/* Каталог на ~900 моделей: виды отбирают то, что годится на
                    барахолке, чтобы не листать генераторы картинок. */}
                <div class="model-views" role="group" aria-label="Вид каталога">
                  {MODEL_VIEW_OPTIONS.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      class={`view-chip ${modelView === option.value ? 'active' : ''}`}
                      aria-pressed={modelView === option.value}
                      title={option.hint}
                      onClick={() => selectModelView(option.value)}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>

                <p class="hint">
                  {shown.total === 0
                    ? 'Ничего не нашлось — сбрось поиск или открой «Весь каталог».'
                    : `Показано ${shown.visible.length} из ${shown.matched}` +
                      (shown.hidden > 0 ? `, скрыто ${shown.hidden} по этому виду` : '')}
                  {' · '}
                  {shown.visionCount} с поддержкой фото
                </p>

                {shown.visible.length > 0 && (
                  <div class="models-list">
                    {shown.visible.map((m) => {
                      const estimate = estimateScanCost(m, 1);
                      const costRub = (estimate?.amount ?? 0) * (settings.usdToRub || 95);
                      const favorite = settings.modelFavorites.includes(m.id);
                      const assignedHere = settings.models[targetSlot] === m.id;
                      return (
                        <div
                          key={m.id}
                          class={`model-card ${assignedHere ? 'assigned' : ''} ${
                            favorite ? 'favorite' : ''
                          }`}
                        >
                          <div class="model-card-id" title={m.id}>
                            {m.id}
                          </div>
                          <div class="model-card-price">
                            <ModelPrice model={m} usdToRub={settings.usdToRub} />
                          </div>
                          <div class="model-card-tags">
                            {[
                              m.supportsVision ? 'фото' : 'без фото',
                              m.supportsReasoning ? 'думает' : '',
                              isFree(m) ? 'бесплатно' : ''
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                          {costRub > 5 && <span class="model-card-flag">дорого</span>}
                          <div class="model-card-actions">
                            <button
                              type="button"
                              class={`btn small ${assignedHere ? 'primary' : ''}`}
                              onClick={() => assignModel(m)}
                            >
                              {assignedHere ? 'Назначена' : 'Назначить'}
                            </button>
                            <button
                              type="button"
                              class="btn small"
                              aria-label={favorite ? 'Убрать из любимых' : 'В любимые'}
                              aria-pressed={favorite}
                              onClick={() => toggleFavorite(m.id)}
                            >
                              {favorite ? '★' : '☆'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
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

            {/* M6: снимок делается в момент нажатия ПТТ — ловится нужный ракурс. */}
            <label class="field-inline">
              <span>Снимок кадра в момент нажатия «Держи и говори»</span>
              <input
                type="checkbox"
                checked={settings.captureOnPress}
                onChange={(e) => update('captureOnPress', e.currentTarget.checked)}
              />
            </label>
            <p class="hint">
              Включено: кадр для запроса снимается сразу при нажатии на круглую кнопку, пока ты
              говоришь — в модель уйдёт тот ракурс, который был виден. Выключено: кадр снимается в
              момент отпускания.
            </p>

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
            <span>Данные: экспорт, импорт, место</span>
            <span class="badge">
              {storage ? formatMb(storage.usageBytes) : '…'}
              {storage?.persisted ? ' · постоянно' : ''}
            </span>
          </summary>
          <div class="accordion-body">
            <p class="hint">
              Занято журналом и фото:{' '}
              {storage
                ? `${formatMb(storage.usageBytes)} из ${formatMb(storage.quotaBytes)} — браузер разрешил столько`
                : 'замеряю…'}
              {storage?.persisted
                ? '. Хранилище постоянное: браузер не вычистит данные сам.'
                : '. Хранилище пока не постоянное: сделай экспорт, чтобы не потерять карточки.'}
            </p>
            {storage?.warn && (
              <p class="hint">
                Больше 200 МБ — пора сделать экспорт и удалить лишние сканы.
              </p>
            )}

            <div class="field-group">
              <span class="field-group-title">Экспорт журнала</span>
              <p class="hint">
                Один JSON: карточки, фото и настройки. Ключ API по умолчанию НЕ попадает —
                включи галочку, только если хранишь файл в надёжном месте.
              </p>
              <label class="field-inline">
                <span>Включить ключ API в файл</span>
                <input
                  type="checkbox"
                  checked={includeApiKey}
                  onChange={(e) => setIncludeApiKey(e.currentTarget.checked)}
                />
              </label>
              <button
                type="button"
                class="btn primary"
                disabled={exporting}
                onClick={() => void handleExport()}
              >
                {exporting ? 'Собираю файл…' : 'Скачать экспорт'}
              </button>
            </div>

            <div class="field-group">
              <span class="field-group-title">Импорт</span>
              <p class="hint">
                Слияние по id карточки: побеждает более свежая правка. Текущий журнал не
                стирается — недостающие карточки и фото добавятся.
              </p>
              <input
                ref={fileInput}
                type="file"
                accept="application/json,.json"
                aria-label="Файл экспорта «Скопа»"
                disabled={importing}
                onChange={(e) => {
                  const file = e.currentTarget.files?.[0];
                  if (file) void handleImportFile(file);
                }}
              />
              {importNote && <p class="hint">{importing ? 'Импортирую…' : importNote}</p>}
            </div>

            <div class="field-group">
              <span class="field-group-title">Очистка</span>
              <button
                type="button"
                class="btn"
                disabled={clearing || oldScans === 0}
                onClick={() => void handleClearScans()}
              >
                {oldScans === 0
                  ? `Сканов старше ${SCAN_MAX_AGE_DAYS} дней нет`
                  : `Очистить сканы старше ${SCAN_MAX_AGE_DAYS} дней (${oldScans})`}
              </button>
              {!confirmClear ? (
                <button
                  type="button"
                  class="btn danger"
                  disabled={clearing}
                  onClick={() => setConfirmClear(true)}
                >
                  Очистить журнал целиком
                </button>
              ) : (
                <div class="card partial-banner">
                  <strong>Удалить все карточки и фото?</strong>
                  <p class="hint">
                    Настройки и записи вызовов останутся. Без экспорта карточки не вернуть.
                  </p>
                  <div class="camera-panel-row">
                    <button
                      type="button"
                      class="btn"
                      disabled={clearing}
                      onClick={() => setConfirmClear(false)}
                    >
                      Отмена
                    </button>
                    <button
                      type="button"
                      class="btn danger"
                      disabled={clearing}
                      onClick={() => void handleClearAll()}
                    >
                      {clearing ? 'Чищу…' : 'Удалить всё'}
                    </button>
                  </div>
                </div>
              )}
            </div>

            <p class="hint">
              Версия 0.1.0 · этап M6. Обновления приходят через «Проверить обновление».
            </p>
            <button type="button" class="btn" onClick={onCheckUpdate}>
              Проверить обновление
            </button>
          </div>
        </details>
      </div>
    </section>
  );
}