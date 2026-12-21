import { useRef, useState } from "react";
import type { VelocityMode } from "./editing";

type Props = {
  label: string; idleText?: string; disabled: boolean; mode: VelocityMode; value: number;
  apply: (value: number) => void;
};

// Keep the gesture local until release. Repeatedly applying a delta to the
// score would lose dynamics as soon as any note reached a velocity limit.
export function VelocitySlider({label, idleText, disabled, mode, value, apply}: Props) {
  const relative = mode === "relative";
  const [draft, setDraft] = useState<number>();
  const active = useRef(false);
  const current = draft ?? (relative ? 0 : value);
  function finish(cancel = false) {
    active.current = false;
    setDraft(undefined);
    if (!cancel && !disabled && draft !== undefined) apply(draft);
  }
  return <>
    <input type="range" aria-label={label} disabled={disabled} min={relative ? -126 : 1} max={relative ? 126 : 127}
      value={current}
      onPointerDown={e => {
        active.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerUp={() => finish()} onPointerCancel={() => finish(true)}
      onKeyDown={e => {
        if (e.key === "Escape") finish(true);
        if (["ArrowLeft","ArrowRight","ArrowUp","ArrowDown","PageUp","PageDown","Home","End"].includes(e.key))
          active.current = true;
      }}
      onKeyUp={() => finish()} onBlur={() => finish()}
      onChange={e => {
        const next = e.currentTarget.valueAsNumber;
        if (active.current) setDraft(next);
        else apply(next);
      }}/>
    <output className="msVelocityValue">
      {draft === undefined && idleText ? idleText : (relative && current > 0 ? "+" : "") + current}
    </output>
  </>;
}
