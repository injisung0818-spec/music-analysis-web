import { useEffect, useRef, useState } from "react";
import type { Correction, Segment } from "./chords";
import type { Analysis } from "./types";
import type { PreviewOutput } from "./ChordPreview";
import { timeMap } from "./midi/model";
import { audition, accompany, harmony, type Pattern, type Settings } from "./midi/accompaniment";
import { jobKey, load } from "./midi/storage";
import { songProject, type OpenGeneration } from "./midi/songProject";
import { instruments, Player } from "./midi/synth";

export function Accompaniment({raw, edit, items, index, generate, output, invalid}: {
  invalid:boolean;
  output:PreviewOutput;
  raw:Analysis; edit?:Correction; items:Segment[]; index:number; generate:OpenGeneration;
}) {
  const [name,setName] = useState("코드 반주");
  const [program,setProgram] = useState(0);
  const [velocity,setVelocity] = useState("88");
  const [pattern,setPattern] = useState<Pattern>("hold");
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  // Restore the last generation settings without overwriting newer user input.
  const touched = useRef(false);
  useEffect(() => {
    let active = true;
    void load(jobKey(raw.job_id)).then(project => {
      const track = project?.edit.tracks.find(t => t.accompaniment);
      if (!active || touched.current || !track?.accompaniment) return;
      setName(track.name);
      setProgram(track.program ?? 0);
      setVelocity(String(track.accompaniment.velocity));
      setPattern(track.accompaniment.pattern);
    }).catch(() => { /* The explicit project read on generate reports storage failures. */ });
    return () => { active = false; };
  }, [raw.job_id]);
  const request = useRef(0);
  useEffect(() => () => { request.current++; }, [raw, edit, items, index]);
  const settings:Settings = {name, program, velocity:Number(velocity), pattern};

  const [playing,setPlaying] = useState("");
  const cancel = useRef<() => void>();
  useEffect(() => {
    setError("");
    const stop = () => cancel.current?.();
    window.addEventListener("pagehide",stop);
    return () => {
      window.removeEventListener("pagehide",stop);
      stop();
    };
  }, [raw,edit,items,index,program,pattern,velocity]);

  async function compare(version:string) {
    cancel.current?.();
    const target = output();
    if (!target) return setError("오디오를 시작할 수 없습니다.");
    const {signal,context,master} = target;
    let engine:Player | undefined;
    let timer = 0;
    const stop = () => {
      signal.removeEventListener("abort",stop);
      clearInterval(timer);
      engine?.close();
      cancel.current = undefined;
      setPlaying("");
    };
    signal.addEventListener("abort",stop);
    cancel.current = stop;
    setPlaying(version);
    setError("");
    try {
      const [,project] = await Promise.all([context.resume(), songProject(raw,edit)]);
      if (cancel.current !== stop) return;
      const song = harmony(raw,edit,version === "원본" ? raw.chords : items);
      const score = audition(project.edit,song,settings,items[index]);
      const map = timeMap(score.ppq,score.meta);
      engine = new Player(master);
      engine.configure(score,map);
      engine.start(map.seconds(map.ticks(items[index].start)));
      timer = window.setInterval(() => { if (!engine?.playing) stop(); },50);
    } catch (e) {
      if (cancel.current !== stop) return;
      stop();
      setError(e instanceof Error ? e.message : "반주를 재생할 수 없습니다.");
    }
  }

  async function create() {
    cancel.current?.();
    const token = ++request.current;
    setBusy(true);
    setError("");
    try {
      const project = await songProject(raw,edit);
      if (request.current !== token) return;
      const {track,score} = accompany(project.edit,harmony(raw,edit,items),settings);
      const previous = project.edit.tracks.find(t => t.accompaniment);
      if (previous && !confirm("기존 반주 ‘" + previous.name + "’의 이름·음색과 직접 편집한 음표를 교체할까요? 다른 트랙은 유지됩니다.")) return;
      generate({project,score,trackId:track.id,position:items[index].start});
    } catch (e) {
      if (token === request.current) setError(e instanceof Error ? e.message : "반주 생성에 실패했습니다.");
    } finally { setBusy(false); }
  }

  return <fieldset className="chordEditor" disabled={busy || invalid} onChange={()=>{touched.current=true; setError("");}}>
    <legend>MIDI 반주</legend>
    <label>트랙 이름<input maxLength={60} value={name} onChange={e=>setName(e.target.value)}/></label>
    <label>반주 음색<select aria-label="반주 음색" value={program} onChange={e=>setProgram(Number(e.target.value))}>
      {Object.entries(instruments).map(([id,label])=><option key={id} value={id}>{label}</option>)}
    </select></label>
    <label>패턴<select aria-label="패턴" value={pattern} onChange={e=>setPattern(e.target.value as Pattern)}>
      <option value="hold">블록 · 코드마다</option>
      <option value="bar">블록 · 마디마다</option>
      <option value="beat">블록 · 박마다</option>
    </select></label>
    <label>Velocity<input type="number" min="1" max="127" value={velocity} onChange={e=>setVelocity(e.target.value)}/></label>
    {!invalid && <small>반주 비교 · {items[index].start}–{items[index].end}초</small>}
    <div className="chordActions">
      {["원본","편집"].map(version => <button key={version} type="button" aria-pressed={playing === version}
        onClick={()=>void compare(version)}>{version} 반주</button>)}
      <button type="button" disabled={!playing} onClick={()=>cancel.current?.()}>반주 중지</button>
    </div>
    <small>편집 중인 곡 전체로 반주 한 트랙을 만듭니다. 재생성하면 확인 후 기존 반주만 교체합니다. MIDI 편집기에서 실행 취소하거나 저장하세요.</small>
    <button type="button" className="saveChord" onClick={create}>{busy ? "여는 중…" : "반주 생성 · 피아노 롤 열기"}</button>
    {error && <span role="alert" className="lowScore">{error}</span>}
  </fieldset>;
}
