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
import { loadAudio, saveAudio, type Project } from "./storage";

type Props = {
  score:Score; readonly:boolean; applyTiming:(score:Score,seconds:boolean)=>void;
  recording?: { active: boolean; remaining: number; enabled: boolean; grid: string; toggle: (bars: number, timing: RecordingTiming) => void };
  volume: MasterVolumeProps;
  player: MutableRefObject<Player | undefined>; project: Project; duration: number; position: number;
  toggle: () => void; stop: () => void; seek: (time: number) => void; map: TimeMap;
  report: (text: string) => void; onReference: (seconds: number) => void;
};
export function Transport(p: Props) {
  const {project, map, position, recording} = p;
  const [timing, setTiming] = useState<RecordingTiming>("original");
  const [bars, setBars] = useState(1);
  const [mix, setMix] = useState<Mix>("midi");
  const [loading, setLoading] = useState(false);
  const [source, setSource] = useState<"원음" | "스템 믹스" | "연결 음원">();
  const [checked,setChecked] = useState(false);
  const [editing,setEditing] = useState(false);
  const [click,setClick] = useState(false);
  const [ready, setReady] = useState(false);
  const tick = map.ticks(position);
  const meter = map.meter(tick);
  const {bar,beat} = beatAt(map,tick);
  useEffect(() => {
    let active = true;
    loadAudio(project.id).catch(() => undefined).then(audio => {
      if (active) setChecked(true);
      if (active) setSource(audio ? "원음" : project.jobId ? "스템 믹스" : undefined);
    });
    return () => { active = false; };
  }, [project]);
  async function change(mode: Mix, file?: File) {
    if (recording?.active || loading || !p.player.current) return;
    const player = p.player.current;
    setLoading(true);
    try {
      if (mode !== "midi" && (!ready || file)) {
        let blob = file ?? await loadAudio(project.id).catch(() => undefined);
        if (!blob && project.jobId) {
          const res = await fetch(exportMixUrl(project.jobId, "mp3"));
          if (!res.ok) throw Error();
          blob = await res.blob();
          setSource("스템 믹스");
        }
        if (!blob) throw Error();
        const duration = await player.setReference(blob);
        p.onReference(duration);
        setReady(true);
        if (file) {
          setSource("연결 음원");
          await saveAudio(project.id, file).catch(() => p.report("음원을 이 브라우저에 저장하지 못했습니다."));
        }
      }
      player.setMix(mode);
      setMix(mode);
    } catch { p.report("비교 음원을 열 수 없습니다. WAV 또는 MP3를 연결하세요."); }
    finally { setLoading(false); }
  }
  const playing = p.player.current?.playing;
  return <section className="msBar msTransport">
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
    <button disabled={p.readonly || loading || !checked} onClick={()=>setEditing(true)}>템포·박자</button>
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
      {(["midi","audio","both"] as const).map(m => <button key={m} disabled={recording?.active || loading || (m !== "midi" && !source)}
        aria-pressed={m === mix} onClick={() => change(m)}>{m === "midi" ? "MIDI" : m === "audio" ? source ?? "원음" : "함께"}</button>)}
    </div>
    {!recording?.active && <FileInput label="비교 음원 연결 · 브라우저에 저장" accept="audio/*,.wav,.mp3" read={file => change("both",file)}>
      <Paperclip/>{loading ? "준비 중" : "음원 연결"}
    </FileInput>}
  </section>;
}
