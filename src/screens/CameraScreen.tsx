import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { AppSettings, CameraFrame, CropResult, FrozenShot } from '../types';
import { CameraLiveView } from '../components/CameraLiveView';
import { CameraFramesView } from '../components/CameraFramesView';
import { cropImage, frameNumber, loadBitmap, toFrameRect, type EncodedCrop } from '../lib/crop';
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

interface Props {
  settings: AppSettings;
  onToast: (text: string, kind?: 'info' | 'ok' | 'err') => void;
}

type Mode = 'live' | 'frames';

export function CameraScreen({ settings, onToast }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const wakeRef = useRef<WakeLockHandle | null>(null);
  const shotRef = useRef<FrozenShot | null>(null);

  const [mode, setMode] = useState<Mode>('live');
  const [facing, setFacing] = useState<Facing>('environment');
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [torch, setTorch] = useState({ supported: false, on: false });
  const [shot, setShot] = useState<FrozenShot | null>(null);
  const [frames, setFrames] = useState<CameraFrame[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [crops, setCrops] = useState<CropResult[]>([]);
  const [working, setWorking] = useState(false);
  const [hasLastBatch, setHasLastBatch] = useState(false);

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

  // Освобождение ресурсов при уходе с экрана и возврат к live при смене камеры.
  useEffect(() => {
    const stream = streamRef.current;
    return () => {
      stopStream(stream);
      if (streamRef.current === stream) streamRef.current = null;
    };
  }, [facing]);

  useEffect(() => {
    let alive = true;
    (async () => {
      void acquireWakeLock().then((handle) => {
        if (alive) wakeRef.current = handle;
        else void handle?.release();
      });
      const saved = await db.meta.get('lastBatch');
      if (alive) setHasLastBatch(Boolean(saved?.value));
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
      onToast('Фонарик не поддерживается этой камерой', 'err');
      return;
    }
    setTorch((prev) => ({ ...prev, on: next }));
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
      setCrops([]);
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
    setCrops([]);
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

  const handleMakeCrops = async () => {
    const frozen = shotRef.current;
    if (!frozen || frames.length === 0) return;
    setWorking(true);
    try {
      const bitmap = await loadBitmap(frozen.blob);
      const created: CropResult[] = [];
      for (const frame of frames) {
        const encoded: EncodedCrop = await cropImage(bitmap, toFrameRect(frame));
        const id = crypto.randomUUID();
        await db.photos.put({
          id,
          blob: encoded.blob,
          width: encoded.width,
          height: encoded.height,
          sizeBytes: encoded.sizeBytes,
          createdAt: Date.now(),
          frameId: frame.id
        });
        created.push({
          id,
          frameId: frame.id,
          blob: encoded.blob,
          url: URL.createObjectURL(encoded.blob),
          width: encoded.width,
          height: encoded.height,
          sizeBytes: encoded.sizeBytes
        });
      }
      if ('close' in bitmap) bitmap.close();
      setCrops(created);
      await db.meta.put({
        key: 'lastBatch',
        value: {
          shot: frozen.blob,
          width: frozen.width,
          height: frozen.height,
          frames,
          createdAt: Date.now()
        }
      });
      setHasLastBatch(true);
      onToast(`Готово: кропов ${created.length}`, 'ok');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Не удалось вырезать кропы', 'err');
    } finally {
      setWorking(false);
    }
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
    setCrops([]);
    setMode('frames');
    releaseCamera();
  };

  useEffect(() => {
    return () => crops.forEach((crop) => URL.revokeObjectURL(crop.url));
  }, [crops]);

  return (
    <section class="screen camera-screen-inner">
      {mode === 'live' ? (
        <CameraLiveView
          videoRef={videoRef}
          ready={ready}
          error={error}
          torch={torch}
          settings={settings}
          canRepeat={hasLastBatch}
          onToggleTorch={() => void handleTorch()}
          onChangeFacing={() => setFacing((prev) => (prev === 'environment' ? 'user' : 'environment'))}
          onRetry={() => void startCamera(facing)}
          onRepeat={() => void handleRepeat()}
          onCapture={() => void handleCapture()}
          onVideoReady={() => setReady(true)}
        />
      ) : (
        <CameraFramesView
          shot={shot}
          frames={frames}
          selectedId={selectedId}
          maxFrames={maxFrames}
          crops={crops}
          working={working}
          selectedLabel={selectedId ? `Выбрана рамка №${frameNumber(frames, selectedId)}` : ''}
          onFramesChange={setFrames}
          onSelect={setSelectedId}
          onDeleteFrame={handleDeleteFrame}
          onRestart={() => {
            setFrames([]);
            setSelectedId(null);
          }}
          onMakeCrops={() => void handleMakeCrops()}
          onLive={goLive}
          onBackToFrames={() => setCrops([])}
          onLimitReached={() => onToast(`Больше ${maxFrames} рамок нельзя`, 'info')}
          onTooSmall={() => onToast('Рамка слишком маленькая — растяни сильнее', 'info')}
        />
      )}
    </section>
  );
}
