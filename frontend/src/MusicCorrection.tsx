import { analysisTempos } from "./midi/analysisTiming";
import { TempoRows } from "./midi/TempoEditor";
import { tempoEvents } from "./midi/tempo";
import type { OpenGeneration } from "./midi/songProject";
import { useState } from "react";
import type { Analysis, MusicSegment } from "./types";
import "./musicCorrection.css";

import { ChordEditor } from "./ChordEditor";
import type { PreviewOutput } from "./ChordPreview";
import { restoreChords, type Correction } from "./chords";
export type { Correction } from "./chords";

const notes = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
const keys = notes.flatMap(note => [note + " major", note + " minor"]);

export function corrected(raw: Analysis | null, edit?: Correction) {
  if (!raw || !edit) return raw;
  const [key, mode] = edit.tonality?.split(" ") ?? [raw.key, raw.mode];
  return {
    ...raw, chords:restoreChords(raw.chords, raw.duration, edit.chords), key, mode, bpm: edit.tempos?.[0]?.bpm ?? edit.bpm ?? raw.bpm,
    uncertain: raw.uncertain?.filter(f => !(f === "bpm" && (edit.bpm || edit.tempos) || f === "key" && edit.tonality))
  };
}

function time(seconds: number) {
  const tenths = Math.round(seconds * 10);
  return Math.floor(tenths / 600) + ":" + ((tenths % 600) / 10).toFixed(1).padStart(4, "0");
}

function Sections<T extends MusicSegment>({ title, items, label, seek, threshold = .6 }: {
  title: string; items?: T[]; label: (item: T) => string; seek: (time: number) => void; threshold?: number;
}) {
  const [expanded, setExpanded] = useState(false);
  if (!items?.length) return null;
  return <details onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary>{title} · {items.length}구간</summary>
    <div className="analysisSections">
      {expanded && items.map(item => (
        <button type="button" key={item.start} onClick={() => seek(item.start)}>
          <span>{time(item.start)} – {time(item.end)}</span>
          <span className={item.confidence < threshold ? "lowScore" : ""}>
            {item.confidence < threshold && "낮음 · "}신뢰도 {item.confidence.toFixed(2)}
          </span>
          <span>{label(item)}</span>
        </button>
      ))}
    </div>
  </details>;
}

export function MusicCorrection({ raw, edit, save, seek, output, generate, storageFailed }: {
  generate:OpenGeneration;
  storageFailed:boolean;
  output: PreviewOutput;
  seek: (time: number) => void;
  raw: Analysis; edit?: Correction; save: (value?: Correction) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState(false);
  const [points,setPoints] = useState(()=>analysisTempos(raw,{tempos:edit?.tempos}));
  const [custom,setCustom] = useState(!!edit?.tempos);
  const [error,setError] = useState("");
  const confidence = (field: "bpm" | "key") => {
    const score = raw.confidence?.[field];
    if (score == null || !(field === "bpm" ? raw.bpm : raw.key)) return "정보 없음";
    return <span className={score < .6 ? "lowScore" : ""}>{score < .6 && "낮음 · "}{score.toFixed(2)}</span>;
  };
  const tempos = raw.candidates?.bpm;
  const profiles = raw.candidates?.key;
  return <section className="musicCorrection">
    {storageFailed && <span role="alert" className="lowScore">곡 정보를 저장하지 못했습니다. 브라우저 저장 공간과 권한을 확인하세요.</span>}
    <span>BPM 신뢰도 {confidence("bpm")}{(edit?.bpm || edit?.tempos) && " · 수동"}</span>
    <span>키 신뢰도 {confidence("key")}{edit?.tonality && " · 수동"}</span>
    {tempos?.ambiguous && <span className="lowScore">반속·배속 후보를 확인하세요.</span>}
    {!!raw.tempo_segments?.length && <span className="lowScore">구간마다 추정 템포가 다릅니다.</span>}
    {raw.modulation && <span className="lowScore">전조 가능성이 있습니다.</span>}
    <button aria-expanded={open} onClick={() => {
      setCustom(!!edit?.tempos);
      setPoints(analysisTempos(raw,{tempos:edit?.tempos}));
      setError("");
      setOpen(!open);
    }}>{open ? "닫기" : "분석 비교 및 수정"}</button>
    {!!raw.chords.length && <button aria-expanded={editing} onClick={() => setEditing(!editing)}>
      {editing ? "코드 편집 닫기" : edit?.chords ? "코드 편집 · 수동" : "코드 편집"}
    </button>}
    {editing && !!raw.chords.length && <ChordEditor generate={generate} storageFailed={storageFailed} raw={raw} edit={edit} save={save} seek={seek} output={output}/>}
    {open && <form onSubmit={event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      const bpm = Number(data.get("bpm")) || undefined;
      const tonality = String(data.get("tonality") || "") || undefined;
      if (custom) {
        try {
          tempoEvents(960,points,true);
          if (points.some(p=>p.at>=raw.duration)) throw Error("곡이 끝나기 전의 시각을 입력하세요.");
        } catch (e) { setError(e instanceof Error ? e.message : "템포를 확인하세요."); return; }
      }
      save(bpm || custom || tonality || edit?.chords ? { bpm, tonality, chords:edit?.chords,
        tempos:custom ? [...points].sort((a,b)=>a.at-b.at) : undefined } : undefined);
      setOpen(false);
    }}>
      <strong>자동 분석 · {raw.bpm || "—"} BPM · {raw.key || "—"} {raw.mode}</strong>
      <small>신뢰도는 0~1 사이의 추정 점수이며 정답 확률을 뜻하지 않습니다. ?는 불확실한 결과입니다.</small>
      {!!tempos?.beat_mean && <span>{tempos.primary === "drums" ? "드럼" : "믹스"} 비트 평균 {tempos.beat_mean} · 회귀 {tempos.grid_fit} · 반복 주기 {tempos.onset || "—"}</span>}
      {tempos?.sources && <span>반복 주기 비교 · 믹스 {tempos.sources.mix || "—"} / 드럼 {tempos.sources.drums || "—"} BPM</span>}
      {tempos?.ranked?.length ? <div className="candidateList">
        <strong>BPM 후보 · 점수</strong>
        {tempos.ranked.map(item => <span key={item.bpm}>{item.bpm} BPM <b>{item.score.toFixed(2)}</b></span>)}
      </div> : null}
      {profiles?.KK && <span>KK {profiles.KK} · Temperley {profiles.Temperley}</span>}
      {!!raw.candidates?.keys?.length && <div className="candidateList">
        <strong>키 후보 · 평균 상관도</strong>
        {raw.candidates.keys.map(item => <span key={item.label}>{item.label} <b>{item.score.toFixed(2)}</b></span>)}
      </div>}
      {raw.chords.length > 0 && <small>구간을 선택하면 해당 시점으로 이동합니다.</small>}
      <Sections title="템포" items={raw.tempo_segments} label={s => s.bpm + " BPM"} seek={seek} />
      <Sections title="키" items={raw.key_segments} label={s => s.label} seek={seek} />
      <Sections title="코드와 후보" items={raw.chords} threshold={.7} seek={seek}
        label={s => s.candidates?.map(c => c.label + " " + c.score.toFixed(2)).join(" · ") || s.label} />
      {raw.chords.some(c => c.candidates) && <small>코드는 선택한 후보부터 표시합니다. 후보 점수가 비슷하면 신뢰도가 낮아집니다.</small>}
      <label>구간별 템포 보정<input type="checkbox" checked={custom} onChange={e=>setCustom(e.target.checked)}/></label>
      {custom && <TempoRows rows={points} change={setPoints} seconds cursor={0}/>}
      {error && <span role="alert" className="lowScore">{error}</span>}
      <label>전체 BPM<input readOnly={custom} type="number" name="bpm" min="4" max="999" step="0.01" placeholder="자동" defaultValue={edit?.bpm}/></label>
      <label>키<select name="tonality" defaultValue={edit?.tonality ?? ""}>
        <option value="">자동</option>
        {keys.map(key => <option key={key}>{key}</option>)}
      </select></label>
      <small>자동 분석 목록은 서버 원본입니다. 구간 보정 중에는 전체 BPM을 보관만 합니다. 구간 보정을 끄고 전체 BPM을 비우면 자동 템포를 사용합니다. 이 브라우저의 표시·메트로놈과 새 MIDI 프로젝트에 적용되며 저장한 MIDI 맵과 서버 원본은 유지됩니다.</small>
      <button type="submit">저장</button>
      <button type="button" onClick={() => { save(edit?.chords ? {chords:edit.chords} : undefined); setOpen(false); }}>자동 분석값 복원</button>
    </form>}
  </section>;
}
