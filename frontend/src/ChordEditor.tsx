import { Accompaniment } from "./Accompaniment";
import type { OpenGeneration } from "./midi/songProject";
import { ChordPreview, type PreviewOutput } from "./ChordPreview";
import { useMemo, useState } from "react";
import { chordChanges, chordError, restoreChords, type Correction, type Segment } from "./chords";
import type { Analysis } from "./types";

type Row = { label:string; start:string; end:string };
function rows(items: Segment[]): Row[] {
  return items.map(({label, start, end}) => ({label, start:String(start), end:String(end)}));
}

export function ChordEditor({raw, edit, save, seek, output, generate, storageFailed}: {
  generate:OpenGeneration;
  storageFailed:boolean;
  output: PreviewOutput;
  raw: Analysis; edit?: Correction; save:(value:Correction)=>void; seek:(time:number)=>void;
}) {
  const source = raw.chords;
  const saved = restoreChords(source, raw.duration, edit?.chords);
  const [draft, setDraft] = useState(() => rows(saved));
  const [index, select] = useState(0);
  const [linked, setLinked] = useState(true);
  const [status, setStatus] = useState("");
  const items = useMemo(() => draft.map(row => ({
    label:row.label.trim(), start:parseFloat(row.start), end:parseFloat(row.end),
  })), [draft]);
  const error = chordError(items, raw.duration);
  const row = draft[index];
  const original = source[index];
  const current = items[index];
  const key = raw.key_segments?.find(s => s.start <= current.start && current.start < s.end);

  function change(field:keyof Row, value:string) {
    setStatus("");
    const next = draft.slice();
    next[index] = {...row, [field]:value};
    if (linked && field === "start" && index > 0) next[index-1] = {...next[index-1], end:value};
    if (linked && field === "end" && next[index+1]) next[index+1] = {...next[index+1], start:value};
    setDraft(next);
  }

  function choose(i:number) {
    select(i);
    if (Number.isFinite(items[i].start)) seek(items[i].start);
  }

  function apply(reset:boolean) {
    if (!reset && error) return;
    const chords = reset ? undefined : chordChanges(source, items);
    save({...edit, chords});
    setDraft(rows(reset ? source : items));
    setStatus(reset ? "원본 코드를 복원했습니다." : "코드를 저장했습니다.");
  }

  return <fieldset className="chordEditor">
    <legend>코드 구간 편집</legend>
    <span>조성 {edit?.tonality || key?.label || [raw.key, raw.mode].join(" ").trim() || "—"}
      {" · "}박자 {raw.meter ? raw.meter + "/4" : "—"}{raw.uncertain?.includes("meter") && "?"}</span>
    {edit?.chords && saved === source && <span className="lowScore">저장된 구간이 현재 분석과 맞지 않아 원본을 표시합니다.</span>}
    <div className="chordActions">
      <button type="button" aria-label="이전 코드" disabled={!index} onClick={() => choose(index-1)}>‹</button>
      <select aria-label="코드 구간" value={index} onChange={e => choose(Number(e.target.value))}>
        {draft.map((item,i) => <option value={i} key={i}>{i+1}. {item.label} · {item.start}–{item.end}초</option>)}
      </select>
      <button type="button" aria-label="다음 코드" disabled={!draft[index+1]} onClick={() => choose(index+1)}>›</button>
    </div>
    <small>원본 {original.label} · {original.start}–{original.end}초 · 신뢰도 {original.confidence.toFixed(2)}</small>
    <label>코드 이름<input value={row.label} maxLength={12} onChange={e => change("label",e.target.value)}/></label>
    <small>예시 C, F#m7, Bbmaj7, Dsus4, N(무음)</small>
    {!!original.candidates?.length && <div className="chordActions">후보
      {original.candidates.map(c => <button type="button" key={c.label} aria-pressed={current.label === c.label}
        onClick={() => change("label", c.label)}>{c.label} · {c.score.toFixed(2)}</button>)}
    </div>}
    <label>시작(초)<input type="number" step="any" value={row.start} onChange={e => change("start",e.target.value)}/></label>
    <label>종료(초)<input type="number" step="any" value={row.end} onChange={e => change("end",e.target.value)}/></label>
    <label>이웃 구간 경계도 함께 이동<input type="checkbox" checked={linked} onChange={e => setLinked(e.target.checked)}/></label>
    {!error && <ChordPreview key={[index,current.start,current.end,current.label].join("/")}
      original={source} edited={current} output={output}/>}
    {error && <span className="lowScore" role="alert">{error}</span>}
    <div className="chordActions">
      <button type="button" className="saveChord" disabled={!!error} onClick={() => apply(false)}>코드 저장</button>
      <button type="button" onClick={() => apply(true)}>원본 코드 복원</button>
    </div>
    {status && !storageFailed && <span role="status">{status}</span>}
    <Accompaniment invalid={!!error} raw={raw} edit={edit} items={items} index={index}
      generate={generate} output={output}/>
  </fieldset>;
}
