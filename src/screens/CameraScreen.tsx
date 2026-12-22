import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { AppSettings, CameraFrame, FrozenShot, ProfileId } from '../types';
import { CameraLiveView } from '../components/CameraLiveView';
import { CameraFramesView } from '../components/CameraFramesView';
import { CameraControls } from '../components/CameraControls';
import { usePtt } from '../components/usePtt';
import { frameNumber } from '../lib/crop';
import {
  acquireWakeLock,
  captureFrame,
  requestStream,
  setTorch as applyTorch,
  stopStream,
  torchSupported,
  type Facing,
  type WakeLockHandle
} from '../lib/camera';
import { db } from '../lib/db';
import { scanFromCamera, type CameraResult } from '../lib/cameraScan';
import { buildAnalysisSpeech, queueResultSpeech } from '../lib/voice';
import { navigate } from '../router';
import type { AnalysisMode } from '../types';

interface Props {
  settings: AppSettings;
  onToast: (text: string, kind?: 'info' | 'ok' | 'err') => void;
}

type Mode = 'live' | 'frames';

const LAST_PROFILE_KEY = 'lastProfile';

export function CameraScreen({ settings, onToast }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const wakeRef = useRef<WakeLockHandle | null>(null);
  const shotRef = useRef<FrozenShot | null>(null);
  const workingRef = useRef(false);

  const [mode, setMode] = useState<Mode>('live');
  const [facing, setFacing] = useState<Facing>('environment');
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [torch, setTorch] = useState({ supported: false, on: false });
  const [shot, setShot] = useState<FrozenShot | null>(null);
  const [frames, setFrames] = useState<CameraFrame[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [hasLastBatch, setHasLastBatch] = useState(false);
  const [profile, setProfile] = useState<ProfileId>('universal');
  const [analysisMode, setAnalysisMode] = useState<AnalysisMode>(settings.analysisMode);
  const [question, setQuestion] = useState('');

  const maxFrames = Math.max(1, Math.min(6, settings.maxFrames || 4));

  const startCamera = useCallback(async (nextFacing: Facing) => {
    setError(null);
    setReady(false);
    stopStream(streamRef.current);
    streamRef.current = null;
    try {
      const stream = await requestStream(nextFacing);
      streamRef.current = stream;
      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        await video.play().catch(() => undefined);
      }
      setTorch({ supported: torchSupported(stream), on: false });
      setReady(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось включить камеру');
    }
  }, []);

  useEffect(() => {
    void startCamera(facing);
  }, [facing, startCamera]);

  useEffect(() => {
    let alive = true;
    (async () => {
      void acquireWakeLock().then((handle) => {
        if (alive) wakeRef.current = handle;
        else void handle?.release();
      });
      const [saved, savedProfile] = await Promise.all([
        db.meta.get('lastBatch'),
        db.meta.get(LAST_PROFILE_KEY)
      ]);
      if (!alive) return;
      setHasLastBatch(Boolean(saved?.value));
      const stored = savedProfile?.value;
      if (stored === 'universal' || stored === 'radio') setProfile(stored);
    })();
    document.body.classList.add('camera-screen');
    return () => {
      alive = false;
      stopStream(streamRef.current);
      streamRef.current = null;
      void wakeRef.current?.release();
      wakeRef.current = null;
      document.body.classList.remove('camera-screen', 'camera-frames');
    };
  }, []);

  useEffect(() => {
    document.body.classList.toggle('camera-frames', mode === 'frames');
    return () => document.body.classList.remove('camera-frames');
  }, [mode]);

  // Wake Lock отпускается системой при уходе вкладки в фон — берём заново.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== 'visible' || mode !== 'live') return;
      void acquireWakeLock().then((handle) => {
        if (handle) {
          void wakeRef.current?.release();
          wakeRef.current = handle;
        }
      });
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [mode]);

  const revokeShot = () => {
    if (shotRef.current) {
      URL.revokeObjectURL(shotRef.current.url);
      shotRef.current = null;
    }
  };

  const releaseCamera = () => {
    stopStream(streamRef.current);
    streamRef.current = null;
    setReady(false);
    setTorch({ supported: false, on: false });
  };

  const handleTorch = async () => {
    const next = !torch.on;
    const ok = await applyTorch(streamRef.current, next);
    if (!ok) {
      onToast(
        'Эта камера не отдаёт фонарик браузеру — включи фонарь в шторке или открой Firefox',
        'err'
      );
      return;
    }
    setTorch((prev) => ({ ...prev, on: next }));
  };

  const handleProfile = (next: ProfileId) => {
    setProfile(next);
    void db.meta.put({ key: LAST_PROFILE_KEY, value: next });
  };

  const handleCapture = async () => {
    const video = videoRef.current;
    if (!video || !ready) return;
    try {
      const frozen = await captureFrame(video);
      revokeShot();
      shotRef.current = frozen;
      setShot(frozen);
      setFrames([]);
      setSelectedId(null);
      setMode('frames');
      releaseCamera();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Не удалось сделать кадр', 'err');
    }
  };

  const goLive = () => {
    revokeShot();
    setShot(null);
    setFrames([]);
    setSelectedId(null);
    setMode('live');
    void startCamera(facing);
  };

  const handleDeleteFrame = () => {
    if (!selectedId) {
      onToast('Сначала коснись рамки, которую нужно удалить', 'info');
      return;
    }
    setFrames((prev) => prev.filter((frame) => frame.id !== selectedId));
    setSelectedId(null);
  };

  const handleRepeat = async () => {
    const saved = await db.meta.get('lastBatch');
    const value = saved?.value as
      | { shot: Blob; width: number; height: number; frames: CameraFrame[] }
      | undefined;
    if (!value?.shot) {
      onToast('Прошлый набор рамок не найден', 'info');
      return;
    }
    const url = URL.createObjectURL(value.shot);
    revokeShot();
    const frozen: FrozenShot = { blob: value.shot, url, width: value.width, height: value.height };
    shotRef.current = frozen;
    setShot(frozen);
    setFrames(value.frames.map((frame) => ({ ...frame, id: crypto.randomUUID() })));
    setSelectedId(null);
    setMode('frames');
    releaseCamera();
  };

  const rememberBatch = async (frozen: FrozenShot, batchFrames: CameraFrame[]) => {
    await db.meta.put({
      key: 'lastBatch',
      value: {
        shot: frozen.blob,
        width: frozen.width,
        height: frozen.height,
        frames: batchFrames,
        createdAt: Date.now()
      }
    });
    setHasLastBatch(true);
  };

  /** Общая обработка разбора: тост, очередь озвучки и переход на карточку. */
  const finishScan = (result: CameraResult): string => {
    if (result.error) throw new Error(result.error);
    const speech = buildAnalysisSpeech(
      result.items.map((item, index) => {
        const parsed = item.analysis?.parsed as { spoken_summary?: unknown } | undefined;
        return {
          index: index + 1,
          verdict: item.analysis?.verdict ?? null,
          spoken: typeof parsed?.spoken_summary === 'string' ? parsed.spoken_summary : ''
        };
      }),
      result.overall ?? null
    );
    if (settings.autoSpeak) queueResultSpeech(speech);
    onToast(`Разобрано предметов: ${result.items.length}`, result.partial ? 'info' : 'ok');
    if (result.items.length === 0) {
      const reason = result.text || 'Модель не вернула предметов';
      throw new Error(reason);
    }
    if (result.itemId) navigate(`item/${result.itemId}`);
    return result.text || 'Готово';
  };

  /** Разбор замороженного кадра в режиме рамок. */
  const scanFrames = async (asked?: string): Promise<string> => {
    const frozen = shotRef.current;
    if (!frozen) throw new Error('Кадр ещё не заморожен');
    if (workingRef.current) throw new Error('Подожди, идёт разбор');
    workingRef.current = true;
    setWorking(true);
    try {
      await rememberBatch(frozen, frames);
      const result = await scanFromCamera({
        settings,
        profile,
        shot: { blob: frozen.blob, width: frozen.width, height: frozen.height },
        frames,
        mode: frames.length >= 2 ? analysisMode : 'single',
        question: asked
      });
      return finishScan(result);
    } finally {
      workingRef.current = false;
      setWorking(false);
    }
  };

  /** Голосовой вопрос в режиме видоискателя: снимок текущего кадра + вопрос → analyze. */
  const scanLive = async (asked: string): Promise<string> => {
    const video = videoRef.current;
    if (!video || !ready) throw new Error('Камера ещё не готова');
    if (workingRef.current) throw new Error('Подожди, идёт разбор');
    workingRef.current = true;
    setWorking(true);
    try {
      const frozen = await captureFrame(video);
      try {
        await rememberBatch(frozen, []);
        const result = await scanFromCamera({
          settings,
          profile,
          shot: { blob: frozen.blob, width: frozen.width, height: frozen.height },
          frames: [],
          mode: 'single',
          question: asked
        });
        return finishScan(result);
      } finally {
        URL.revokeObjectURL(frozen.url);
      }
    } finally {
      workingRef.current = false;
      setWorking(false);
    }
  };

  const ptt = usePtt({
    contextLabel:
      frames.length > 0
        ? `Спросить про рамок: ${frames.length}`
        : 'Спросить про этот кадр',
    speakAnswer: false,
    ttsRate: settings.ttsRate,
    ttsVoice: settings.ttsVoice,
    onToast,
    onQuestion: (text) => setQuestion(text),
    onAsk: async (asked) => {
      await (mode === 'live' ? scanLive(asked) : scanFrames(asked));
      return null;
    }
  });

  const caption = useMemo(() => {
    if (ptt.state === 'idle' && question) return `Вопрос: ${question}`;
    return ptt.caption;
  }, [ptt.caption, ptt.state, question]);

  const liveControls = (
    <CameraControls
      ptt={{ ...ptt, caption }}
      left={
        <button type="button" class="btn" disabled={!hasLastBatch} onClick={() => void handleRepeat()}>
          Повторить
        </button>
      }
      right={
        <button
          type="button"
          class="btn capture"
          disabled={!ready || !!error || working}
          onClick={() => void handleCapture()}
        >
          Кадр
        </button>
      }
    />
  );

  const framesControls = (
    <CameraControls
      ptt={{ ...ptt, caption }}
      left={
        <button
          type="button"
          class="btn"
          disabled={working}
          onClick={() => {
            setFrames([]);
            setSelectedId(null);
          }}
        >
          Заново
        </button>
      }
      right={
        <button
          type="button"
          class="btn primary"
          disabled={frames.length === 0 || working}
          onClick={() => {
            void scanFrames().catch((err) => {
              onToast(err instanceof Error ? err.message : 'Не удалось разобрать', 'err');
            });
          }}
        >
          {working ? 'Разбираю…' : `Разобрать (${frames.length})`}
        </button>
      }
    />
  );

  return (
    <section class="screen camera-screen-inner">
      {mode === 'live' ? (
        <CameraLiveView
          videoRef={videoRef}
          ready={ready}
          error={error}
          torch={torch}
          profile={profile}
          analysisMode={analysisMode}
          onToggleTorch={() => void handleTorch()}
          onChangeFacing={() => setFacing((prev) => (prev === 'environment' ? 'user' : 'environment'))}
          onRetry={() => void startCamera(facing)}
          onVideoReady={() => setReady(true)}
          onProfile={handleProfile}
          controls={liveControls}
        />
      ) : (
        <CameraFramesView
          shot={shot}
          frames={frames}
          selectedId={selectedId}
          maxFrames={maxFrames}
          analysisMode={analysisMode}
          selectedLabel={selectedId ? `Выбрана рамка №${frameNumber(frames, selectedId)}` : ''}
          onFramesChange={setFrames}
          onSelect={setSelectedId}
          onDeleteFrame={handleDeleteFrame}
          onRestart={() => {
            setFrames([]);
            setSelectedId(null);
          }}
          onAnalysisMode={setAnalysisMode}
          onLive={goLive}
          onLimitReached={() => onToast(`Больше ${maxFrames} рамок нельзя`, 'info')}
          onTooSmall={() => onToast('Рамка слишком маленькая — растяни сильнее', 'info')}
          voiceControls={framesControls}
        />
      )}
    </section>
  );
}
