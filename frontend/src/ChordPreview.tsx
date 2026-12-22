import { useEffect, useRef, useState } from "react";
import { pitches, type Segment } from "./chords";

export type PreviewOutput = () => {context: AudioContext; master: GainNode; signal: AbortSignal} | null;

export function ChordPreview({original, edited, output}: {
  original: Segment[]; edited: Segment; output: PreviewOutput;
}) {
  const [playing, setPlaying] = useState("");
  const [failed, setFailed] = useState(false);
  const cancel = useRef<() => void>();
  useEffect(() => {
    const cleanup = () => cancel.current?.();
    window.addEventListener("pagehide", cleanup);
    return () => {
      window.removeEventListener("pagehide", cleanup);
      cleanup();
    };
  }, []);

  async function play(version:string) {
    cancel.current?.();
    const sources: OscillatorNode[] = [];
    let signal: AbortSignal | undefined;
    const stop = () => {
      signal?.removeEventListener("abort", stop);
      cancel.current = undefined;
      for (const source of sources) {
        source.onended = null;
        source.stop();
        source.disconnect();
      }
      setPlaying("");
    };
    cancel.current = stop;
    setFailed(false);
    setPlaying(version);
    try {
      const target = output();
      if (!target) throw Error();
      const {context, master} = target;
      signal = target.signal;
      signal.addEventListener("abort", stop);
      await context.resume();
      if (cancel.current !== stop) return;
      const origin = context.currentTime + .02;
      for (const section of version === "원본" ? original : [edited]) {
        const from = Math.max(edited.start, section.start);
        const to = Math.min(edited.end, section.end);
        if (from >= to) continue;
        const start = origin + (from - edited.start);
        const end = origin + (to - edited.start);
        const fade = Math.min(.015, (end-start)/3);
        for (const note of pitches(section.label) ?? []) {
          const source = context.createOscillator();
          sources.push(source);
          source.type = "triangle";
          source.frequency.value = 440 * 2 ** ((note - 69)/12);
          const gain = context.createGain();
          gain.gain.setValueAtTime(0, start);
          gain.gain.linearRampToValueAtTime(.065, start + fade);
          gain.gain.setValueAtTime(.065, end - fade);
          gain.gain.linearRampToValueAtTime(0, end);
          source.connect(gain).connect(master);
          source.start(start);
          source.stop(end);
        }
      }
      // A silent final section still occupies the same comparison window.
      const clock = context.createOscillator();
      sources.push(clock);
      clock.onended = () => { if (cancel.current === stop) stop(); };
      clock.start(origin);
      clock.stop(origin + (edited.end - edited.start));
    } catch {
      if (cancel.current === stop) { stop(); setFailed(true); }
    }
  }

  return <>
    <small>비교 재생 · {edited.start}–{edited.end}초</small>
    <div className="chordActions">
      {["원본","편집"].map(version => <button key={version} type="button"
        aria-pressed={playing === version} onClick={() => void play(version)}>{version} 듣기</button>)}
      <button type="button" disabled={!playing} onClick={() => cancel.current?.()}>미리듣기 중지</button>
    </div>
    {failed && <span role="alert">오디오를 시작할 수 없습니다.</span>}
  </>;
}
