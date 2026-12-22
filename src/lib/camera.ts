import type { FrozenShot } from '../types';

export type Facing = 'environment' | 'user';

export interface TorchState {
  supported: boolean;
  on: boolean;
}

const IDEAL = { width: { ideal: 1920 }, height: { ideal: 1080 } };

/**
 * Запрашивает видеотрек. Разрешение деградирует мягко: сначала 1920×1080,
 * затем любые разумные — на старых телефонах идеал часто не выполняется.
 */
export async function requestStream(facing: Facing): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Браузер не даёт доступ к камере (нужен HTTPS и свежий Chrome)');
  }
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: facing }, ...IDEAL }
    });
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      throw new Error('Доступ к камере запрещён. Разреши камеру в настройках сайта');
    }
    if (name === 'NotFoundError' || name === 'OverconstrainedError') {
      throw new Error('Камера не найдена на этом устройстве');
    }
    if (name === 'NotReadableError') {
      throw new Error('Камера занята другим приложением');
    }
    throw new Error('Не удалось включить камеру');
  }
}

export function videoTrack(stream: MediaStream | null): MediaStreamTrack | null {
  return stream?.getVideoTracks()[0] ?? null;
}

export function stopStream(stream: MediaStream | null): void {
  stream?.getTracks().forEach((track) => track.stop());
}

/** Фонарик не входит в стандартные типы TS, поэтому читаем возможности через unknown. */
interface TorchCapabilities {
  torch?: boolean;
}

function capabilitiesOf(track: MediaStreamTrack | null): TorchCapabilities {
  const withCaps = track as (MediaStreamTrack & {
    getCapabilities?: () => unknown;
  }) | null;
  if (!withCaps?.getCapabilities) return {};
  try {
    return (withCaps.getCapabilities() ?? {}) as TorchCapabilities;
  } catch {
    return {};
  }
}

export function torchSupported(stream: MediaStream | null): boolean {
  return capabilitiesOf(videoTrack(stream)).torch === true;
}

export async function setTorch(stream: MediaStream | null, on: boolean): Promise<boolean> {
  const track = videoTrack(stream);
  if (!track) return false;
  try {
    const constraints = { advanced: [{ torch: on }] } as unknown as MediaTrackConstraints;
    await track.applyConstraints(constraints);
    return true;
  } catch {
    return false;
  }
}

export interface WakeLockHandle {
  release: () => Promise<void>;
}

/** Wake Lock нужен только на экране камеры (ТЗ §7.1). Ошибки не критичны. */
export async function acquireWakeLock(): Promise<WakeLockHandle | null> {
  const api = (navigator as Navigator & {
    wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
  }).wakeLock;
  if (!api) return null;
  try {
    const sentinel = await api.request('screen');
    return { release: () => sentinel.release() };
  } catch {
    return null;
  }
}

/** Снимок текущего кадра видео в JPEG, вместе с исходными размерами. */
export async function captureFrame(video: HTMLVideoElement): Promise<FrozenShot> {
  const width = video.videoWidth;
  const height = video.videoHeight;
  if (!width || !height) throw new Error('Кадр ещё не готов');

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas недоступен');
  ctx.drawImage(video, 0, 0, width, height);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => (result ? resolve(result) : reject(new Error('Не удалось сохранить кадр'))),
      'image/jpeg',
      0.92
    );
  });

  return { blob, url: URL.createObjectURL(blob), width, height };
}
