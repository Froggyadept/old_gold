import { useCallback, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { CameraFrame, FrameHandle, FrameRect, Point } from '../types';
import {
  MIN_FRAME_DP,
  hitHandle,
  moveRect,
  rectFromPoints,
  resizeRect,
  topmostFrameId
} from '../lib/crop';

interface Props {
  imageUrl: string;
  imageWidth: number;
  imageHeight: number;
  frames: CameraFrame[];
  selectedId: string | null;
  maxFrames: number;
  onFramesChange: (next: CameraFrame[]) => void;
  onSelect: (id: string | null) => void;
  onLimitReached: () => void;
  onTooSmall: () => void;
}

type Mode = 'idle' | 'draw' | 'move' | 'resize';

interface Gesture {
  mode: Mode;
  pointerId: number;
  last: Point;
  handle: FrameHandle | null;
  draft: FrameRect | null;
}

const HANDLE_TOLERANCE_DP = 22;
const CORNER_DP = 44;

function pointFromEvent(event: PointerEvent, rect: DOMRect): Point {
  return {
    x: (event.clientX - rect.left) / Math.max(1, rect.width),
    y: (event.clientY - rect.top) / Math.max(1, rect.height)
  };
}

export function FrameCanvas({
  imageUrl,
  imageWidth,
  imageHeight,
  frames,
  selectedId,
  maxFrames,
  onFramesChange,
  onSelect,
  onLimitReached,
  onTooSmall
}: Props) {
  const boxRef = useRef<HTMLDivElement>(null);
  const gestureRef = useRef<Gesture | null>(null);
  const [draft, setDraft] = useState<FrameRect | null>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });

  useLayoutEffect(() => {
    const element = boxRef.current;
    if (!element) return;
    const update = () => {
      const rect = element.getBoundingClientRect();
      setBox({ width: rect.width, height: rect.height });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const minSize = useCallback(() => {
    const width = Math.max(1, box.width);
    const height = Math.max(1, box.height);
    return { w: MIN_FRAME_DP / width, h: MIN_FRAME_DP / height };
  }, [box.width, box.height]);

  const tolerance = useCallback(() => {
    const width = Math.max(1, box.width);
    const height = Math.max(1, box.height);
    return { x: HANDLE_TOLERANCE_DP / width, y: HANDLE_TOLERANCE_DP / height };
  }, [box.width, box.height]);

  const handlePointerDown = (event: PointerEvent) => {
    const element = boxRef.current;
    if (!element) return;
    event.preventDefault();
    const rect = element.getBoundingClientRect();
    const point = pointFromEvent(event, rect);
    const selected = frames.find((frame) => frame.id === selectedId) ?? null;

    if (selected) {
      const handle = hitHandle(selected, point, tolerance());
      if (handle) {
        gestureRef.current = {
          mode: 'resize',
          pointerId: event.pointerId,
          last: point,
          handle,
          draft: null
        };
        element.setPointerCapture(event.pointerId);
        return;
      }
    }

    const hitId = topmostFrameId(frames, point);
    if (hitId) {
      onSelect(hitId);
      gestureRef.current = {
        mode: 'move',
        pointerId: event.pointerId,
        last: point,
        handle: null,
        draft: null
      };
      element.setPointerCapture(event.pointerId);
      return;
    }

    if (frames.length >= maxFrames) {
      onLimitReached();
      return;
    }

    gestureRef.current = {
      mode: 'draw',
      pointerId: event.pointerId,
      last: point,
      handle: null,
      draft: { x: point.x, y: point.y, w: 0, h: 0 }
    };
    setDraft({ x: point.x, y: point.y, w: 0, h: 0 });
    element.setPointerCapture(event.pointerId);
  };

  const handlePointerMove = (event: PointerEvent) => {
    const gesture = gestureRef.current;
    const element = boxRef.current;
    if (!gesture || !element || gesture.pointerId !== event.pointerId) return;
    event.preventDefault();
    const point = pointFromEvent(event, element.getBoundingClientRect());

    if (gesture.mode === 'draw') {
      const next = rectFromPoints(gesture.last, point);
      setDraft(next);
      return;
    }
    if (gesture.mode === 'move' && selectedId) {
      const dx = point.x - gesture.last.x;
      const dy = point.y - gesture.last.y;
      gesture.last = point;
      onFramesChange(
        frames.map((frame) => (frame.id === selectedId ? { ...frame, ...moveRect(frame, dx, dy) } : frame))
      );
      return;
    }
    if (gesture.mode === 'resize' && selectedId && gesture.handle) {
      const dx = point.x - gesture.last.x;
      const dy = point.y - gesture.last.y;
      gesture.last = point;
      onFramesChange(
        frames.map((frame) =>
          frame.id === selectedId
            ? { ...frame, ...resizeRect(frame, gesture.handle as FrameHandle, dx, dy, minSize()) }
            : frame
        )
      );
    }
  };

  const finishGesture = (event: PointerEvent) => {
    const gesture = gestureRef.current;
    const element = boxRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    if (element?.hasPointerCapture(event.pointerId)) {
      element.releasePointerCapture(event.pointerId);
    }

    if (gesture.mode === 'draw' && draft) {
      const limits = minSize();
      if (draft.w >= limits.w && draft.h >= limits.h) {
        const id = crypto.randomUUID();
        onFramesChange([...frames, { id, ...draft }]);
        onSelect(id);
      } else {
        // Молча терять протяжку нельзя: пользователь решит, что приложение не работает.
        onTooSmall();
      }
      setDraft(null);
    }
    gestureRef.current = null;
  };

  const cornerStyle = { width: `${CORNER_DP}px`, height: `${CORNER_DP}px` };

  return (
    <div
      class="frame-canvas"
      ref={boxRef}
      style={{ aspectRatio: `${imageWidth} / ${imageHeight}` }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishGesture}
      onPointerCancel={finishGesture}
    >
      <img src={imageUrl} alt="Снимок для разбора" draggable={false} />

      {frames.map((frame, index) => {
        const active = frame.id === selectedId;
        return (
          <div
            key={frame.id}
            class={`crop-frame ${active ? 'active' : ''}`}
            style={{
              left: `${frame.x * 100}%`,
              top: `${frame.y * 100}%`,
              width: `${frame.w * 100}%`,
              height: `${frame.h * 100}%`
            }}
          >
            <span class="crop-frame-badge">{index + 1}</span>
            {active && (
              <>
                <span class="crop-handle nw" style={cornerStyle} />
                <span class="crop-handle ne" style={cornerStyle} />
                <span class="crop-handle sw" style={cornerStyle} />
                <span class="crop-handle se" style={cornerStyle} />
              </>
            )}
          </div>
        );
      })}

      {draft && (
        <div
          class="crop-frame draft"
          style={{
            left: `${draft.x * 100}%`,
            top: `${draft.y * 100}%`,
            width: `${draft.w * 100}%`,
            height: `${draft.h * 100}%`
          }}
        />
      )}
    </div>
  );
}
