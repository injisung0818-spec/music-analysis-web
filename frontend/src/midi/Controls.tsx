import { useRef, type ReactNode } from "react";

export function Modes({midi, toggle}: {midi: boolean; toggle: () => void}) {
  return <nav className="studioModes" aria-label="작업 모드">
    <button aria-pressed={!midi} onClick={midi ? toggle : undefined}>음원 모드</button>
    <button aria-pressed={midi} onClick={midi ? undefined : toggle}>MIDI 모드</button>
  </nav>;
}

export function FileInput({accept, label, children, read, disabled}: {
  disabled?: boolean; accept: string; label: string; children: ReactNode; read: (file: File) => void;
}) {
  const file = useRef<HTMLInputElement>(null);
  return <>
    <input hidden disabled={disabled} type="file" ref={file} accept={accept} onChange={e => {
      const f = e.target.files?.[0];
      if (f) read(f);
      e.target.value = "";
    }}/>
    <button disabled={disabled} title={label} aria-label={label} onClick={() => file.current?.click()}>{children}</button>
  </>;
}
