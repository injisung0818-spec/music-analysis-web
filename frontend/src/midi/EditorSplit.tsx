import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { clamp } from "./model";

const TRACK_MIN = 72;
const ROLL_RESERVE = 171;
const KEY_STEP = 24;

export function EditorSplit({arrangement, children}: {arrangement: ReactNode; children: ReactNode}) {
  const split = useRef<HTMLDivElement>(null);
  const upper = useRef<HTMLDivElement>(null);
  const upperId = useId();
  const drag = useRef<{pointer: number; y: number; height: number}>();
  const [requestedHeight, setRequestedHeight] = useState<number>();
  const [availableHeight, setAvailableHeight] = useState(0);
  const [trackHeight, setTrackHeight] = useState(0);
  const max = Math.max(0, availableHeight - ROLL_RESERVE);
  const min = Math.min(TRACK_MIN, max);
  const height = requestedHeight === undefined ? undefined : clamp(requestedHeight, min, max);
  const maxHeight = height === undefined ? `min(42dvh, ${max}px)` : max;

  useLayoutEffect(() => {
    const splitElement = split.current!;
    const upperElement = upper.current!;
    const measure = () => {
      setAvailableHeight(splitElement.clientHeight);
      setTrackHeight(upperElement.offsetHeight);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(splitElement);
    observer.observe(upperElement);
    return () => observer.disconnect();
  }, []);

  function resize(height: number) {
    setRequestedHeight(clamp(height, min, max));
  }

  return <div className="msSplit" ref={split}>
    <div className="msTrackPane" id={upperId} ref={upper} style={{
      height, maxHeight: availableHeight ? maxHeight : undefined
    }}>
      {arrangement}
    </div>
    <div className="msSplitHandle" role="separator" tabIndex={0} aria-orientation="horizontal"
      aria-label="MIDI 보기 크기 조절" aria-controls={upperId}
      aria-valuemin={min} aria-valuemax={max} aria-valuenow={height ?? trackHeight}
      title="위아래로 끌어 MIDI 보기 크기 조절"
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) return;
        event.currentTarget.focus({preventScroll: true});
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = {pointer: event.pointerId, y: event.clientY, height: upper.current!.offsetHeight};
      }}
      onPointerMove={event => {
        const start = drag.current;
        if (start?.pointer === event.pointerId) resize(start.height + event.clientY - start.y);
      }}
      onLostPointerCapture={() => { drag.current = undefined; }}
      onKeyDown={event => {
        const height = upper.current!.offsetHeight;
        switch (event.key) {
          case "ArrowUp": resize(height - KEY_STEP); break;
          case "ArrowDown": resize(height + KEY_STEP); break;
          case "Home": resize(min); break;
          case "End": resize(max); break;
          default: return;
        }
        event.preventDefault();
      }}
    />
    {children}
  </div>;
}
