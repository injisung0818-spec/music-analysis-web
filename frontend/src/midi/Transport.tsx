import { TempoEditor } from "./TempoEditor";
import { beatAt } from "./tempo";
import type { Score } from "./model";
import { useEffect, useState, type MutableRefObject } from "react";
import { Paperclip, Pause, Play, Square } from "lucide-react";
import { MasterVolume, type MasterVolumeProps } from "../MasterVolume";
import { exportMixUrl } from "../api";
import { clockText, type TimeMap } from "./model";
import type { RecordingTiming } from "./recording";
import { FileInput } from "./Controls";
import { type Mix, type Player } from "./synth";
import type { Project } from "./storage";
import { decodeReference, reconnectReference, restoreReference, type Reference } from "./reference";

type Props = {
  score:Score; readonly:boolean; applyTiming:(score:Score,seconds:boolean)=>void;
  recording?: { active: boolean; remaining: number; enabled: boolean; grid: string; toggle: (bars: number, timing: RecordingTiming) => void };
  volume: MasterVolumeProps;
  player: MutableRefObject<Player | undefined>; project: Project; duration: number; position: number;
  toggle: () => void; stop: () => void; seek: (time: number) => void; map: TimeMap;
  saved:boolean; stageAudio:(file:File)=>void;
  loading:boolean; setLoading:(loading:boolean)=>void;
  original:boolean; onReference: (seconds: number) => void;
};
export function Transport(p: Props) {
  const {project, map, position, recording} = p;
  const [timing, setTiming] = useState<RecordingTiming>("original");
  const [bars, setBars] = useState(1);
  const [mix, setMix] = useState<Mix>("midi");
  const {loading, setLoading} = p;
  const [reference,setReference] = useState<Reference>();
  const [problem,setProblem] = useState("");
  const source = reference?.status==="linked" ? "연결 음원" :
    reference?.status==="stored" ? "원음" : project.jobId ? "스템 믹스" : undefined;
  const missing = reference && !reference.buffer;
  const [editing,setEditing] = useState(false);
  const [click,setClick] = useState(false);

  const tick = map.ticks(position);
  const meter = map.meter(tick);
  const {bar,beat} = beatAt(map,tick);
  useEffect(()=>{
    let active = true;
    void restoreReference(project.id,data=>{
      if (!active || !p.player.current) throw Error();
      return p.player.current.context.decodeAudioData(data);
    }).then(result=>{if (active) setReference(result);});
    return ()=>{active=false;};
  },[project.id,p.player]);

  async function change(mode:Mix, file?:File) {
    const player = p.player.current;
    if (!player || !reference || recording?.active || loading || (file && p.readonly)) return;
    const current = ()=>p.player.current===player;
    const decode = (data:ArrayBuffer)=>player.context.decodeAudioData(data);
    setLoading(true);
    setProblem("");
    try {
      let next = reference;
      if (file) {
        const buffer = await reconnectReference(p.saved ? project.id : undefined,file,decode,current);
        if (!buffer) return;
        next = {status:"linked",buffer};
      } else if (mode!=="midi" && !reference.buffer && project.jobId) {
        const res = await fetch(exportMixUrl(project.jobId,"mp3"));
        if (!res.ok || !current()) throw Error();
        next = {status:"stem",buffer:await decodeReference(await res.blob(),decode)};
      }
      if (!current()) return;
      if (mode!=="midi") {
        if (!next.buffer) throw Error();
        p.onReference(player.setReference(next.buffer));
        if (file && !p.saved) p.stageAudio(file);
        setReference(next);
      }
      player.setMix(mode);
      setMix(mode);
    } catch (error) {
      if (current()) setProblem(file && error instanceof Error ? error.message :
        "스템 믹스를 열 수 없습니다. 비교할 로컬 음원을 연결하세요.");
    } finally { if (current()) setLoading(false); }
  }
  const playing = p.player.current?.playing;
  return <><section className="msBar msTransport">
    <button className="primary" aria-label={playing ? "일시정지" : "재생"} onClick={p.toggle}>{playing ? <Pause/> : <Play/>}</button>
    <button aria-label="정지" title="정지" onClick={p.stop}><Square/></button>
    {recording && <>
      <button className="msRecord" disabled={!recording.active && (!recording.enabled || loading)}
        aria-label={recording.active ? "녹음 중지" : "녹음 시작"}
        title={recording.enabled ? undefined : "내 편집본에서 MIDI 입력 장치와 트랙을 선택하세요."}
        aria-pressed={recording.active} onClick={() => recording.toggle(bars, timing)}>
        {recording.active ? "■ 녹음 중지" : "● 녹음 시작"}
      </button>
      {recording.active ? <span role="status" className="msCounting">
        {recording.remaining ? "카운트인 " + recording.remaining : "녹음 중"}
      </span> : <select aria-label="카운트인" value={bars} onChange={e => setBars(Number(e.target.value))}>
        <option value={0}>카운트인 없음</option>
        <option value={1}>카운트인 1마디</option>
        <option value={2}>카운트인 2마디</option>
      </select>}
      <select aria-label="녹음 타이밍" value={timing} disabled={recording.active}
        onChange={e => setTiming(e.target.value === "grid" ? "grid" : "original")}>
        <option value="original">원본 연주 타이밍</option>
        <option value="grid">박자 정렬 · {recording.grid}</option>
      </select>
    </>}
    <strong>{clockText(position)}</strong>
    <input type="range" min={0} max={p.duration} step=".001" value={position} disabled={recording?.active} aria-label="재생 위치" onChange={e => p.seek(Number(e.target.value))}/>
    <span>{clockText(p.duration)}</span>
    <MasterVolume {...p.volume}/>
    <button disabled={p.readonly || loading || !reference} onClick={()=>setEditing(true)}>템포·박자</button>
    {editing && <TempoEditor score={p.score} seconds={!!source} position={position}
      apply={next=>p.applyTiming(next,!!source)} close={()=>setEditing(false)}/>}
    <button aria-pressed={click} onClick={()=>{
      p.player.current?.setMetronome(!click);
      setClick(!click);
    }}>메트로놈</button>
    <span>{bar}마디 {beat}박</span>
    <b>{Number((6e7 / map.tempo(tick).us).toFixed(1))} BPM</b>
    <b>{meter.beats}/{meter.denominator}</b>
    <div className="msGroup">
      {(["midi","audio","both"] as const).map(m => <button key={m} disabled={recording?.active || loading || !reference || (m !== "midi" && !source)}
        aria-pressed={m === mix} onClick={() => change(m)}>{m === "midi" ? "MIDI" : m === "audio" ? source ?? "원음" : "함께"}</button>)}
    </div>
  </section>
  <div className="msReference">
    <span role={problem ? "alert" : "status"}>
      {problem || (loading ? "음원 확인 중…" : !reference ? "저장된 비교 음원 확인 중…" :
        reference.status==="missing" ? "저장된 비교 음원 없음 · MIDI 편집은 계속할 수 있습니다." :
        reference.status==="unreadable" ? "저장된 비교 음원을 읽을 수 없습니다. 파일을 다시 연결하세요." :
        reference.status==="stem" ? "비교 음원 대신 스템 믹스를 사용합니다." :
        reference.status==="linked" ? (p.saved ? "비교 음원을 저장하고 연결했습니다." :
          "임시 비교 음원 · 프로젝트를 저장하면 함께 보관됩니다. 저장하지 않고 나가면 연결이 해제됩니다.") :
        "저장된 비교 음원 사용 가능")}
    </span>
    {missing && project.jobId && <span>스템 믹스로도 비교할 수 있습니다.</span>}
    {p.original ? <span>읽기 전용 · 내 편집본에서 음원을 연결하세요.</span> :
      <FileInput disabled={!reference || loading || p.readonly} label={p.saved ? "비교 음원 연결 · 브라우저에 저장" : "비교 음원 임시 연결 · 프로젝트 저장 시 보관"}
        accept="audio/*,.wav,.mp3" read={file=>change("both",file)}>
        <Paperclip/>{missing && p.saved ? "음원 재연결" : "음원 연결"}
      </FileInput>}
  </div></>;
}
