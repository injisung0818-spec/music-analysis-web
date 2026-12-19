import { useState } from "react";
import type { Analysis } from "./types";
import "./musicCorrection.css";

export type Correction = { bpm?: number; tonality?: string };
const notes = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
const keys = notes.flatMap(note => [note + " major", note + " minor"]);

export function corrected(raw: Analysis | null, edit?: Correction) {
  if (!raw || !edit) return raw;
  const [key, mode] = edit.tonality?.split(" ") ?? [raw.key, raw.mode];
  return {
    ...raw, key, mode, bpm: edit.bpm ?? raw.bpm,
    uncertain: raw.uncertain?.filter(f => !(f === "bpm" && edit.bpm || f === "key" && edit.tonality))
  };
}

export function MusicCorrection({ raw, edit, save }: {
  raw: Analysis; edit?: Correction; save: (value?: Correction) => void;
}) {
  const [open, setOpen] = useState(false);
  const confidence = (field: "bpm" | "key") => {
    const score = raw.confidence?.[field];
    if (score == null || !(field === "bpm" ? raw.bpm : raw.key)) return "정보 없음";
    return (score < .6 ? "낮음 " : "") + Math.round(score * 100) + "%";
  };
  const tempos = raw.candidates?.bpm;
  const profiles = raw.candidates?.key;
  return <section className="musicCorrection">
    <span>BPM 신뢰도 {confidence("bpm")}{edit?.bpm && " · 수동"}</span>
    <span>키 신뢰도 {confidence("key")}{edit?.tonality && " · 수동"}</span>
    <button aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "닫기" : "분석 비교 및 수정"}</button>
    {open && <form onSubmit={event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      const bpm = Number(data.get("bpm")) || undefined;
      const tonality = String(data.get("tonality") || "") || undefined;
      save(bpm || tonality ? { bpm, tonality } : undefined);
      setOpen(false);
    }}>
      <strong>자동 분석 · {raw.bpm || "—"} BPM · {raw.key || "—"} {raw.mode}</strong>
      {tempos?.beat_mean && <span>비트 평균 {tempos.beat_mean} · 회귀 {tempos.grid_fit} · 반복 주기 {tempos.onset || "—"}</span>}
      {profiles?.KK && <span>KK {profiles.KK} · Temperley {profiles.Temperley}</span>}
      <label>BPM<input type="number" name="bpm" min="1" max="999" step="0.01" placeholder="자동" defaultValue={edit?.bpm}/></label>
      <label>키<select name="tonality" defaultValue={edit?.tonality ?? ""}>
        <option value="">자동</option>
        {keys.map(key => <option key={key}>{key}</option>)}
      </select></label>
      <small>이 브라우저의 곡 표시와 메트로놈에 적용됩니다. MIDI와 내보내기 파일은 원본을 유지합니다.</small>
      <button type="submit">저장</button>
      <button type="button" onClick={() => { save(); setOpen(false); }}>자동 분석값 복원</button>
    </form>}
  </section>;
}
