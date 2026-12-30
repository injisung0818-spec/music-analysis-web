import { EffectPanel } from "./EffectPanel";
import { DrumSequencer } from "./DrumSequencer";
import { addDrumTrack } from "./drumSteps";
import type { Generation } from "./songProject";
import type { MasterVolumeProps } from "../MasterVolume";
import { PluginCatalog, PluginPlayback } from "./PluginHost";
import type { RouteState } from "./pluginRoute";
import { lazy, Suspense, useContext, useEffect, useMemo, useRef, useState, type ReactNode, type MutableRefObject } from "react";
import { ClipboardPaste, Copy, Magnet, MoveHorizontal, MousePointer2, Pencil, Redo2, Save, Trash2, Undo2, ZoomIn, ZoomOut } from "lucide-react";
import { clamp, durationTicks, pitchName, snap, timeMap, type Score, type Track } from "./model";
import { editVelocity, type VelocityMode, type VelocityScope, entries, replaceNotes, type Change, type Entry } from "./editing";
import { type Project, save, saveFailure } from "./storage";
import { handleSaveShortcut } from "./saveShortcut";
import { capture, insertRecording, type RecordingTiming } from "./recording";
import { commitEdit, travelEdit, type EditHistory, type RecordingView, type RecordingViews } from "./history";
import { Player } from "./synth";
import { PianoRoll } from "./PianoRoll";
import { Modes } from "./Controls";
import { Transport } from "./Transport";
import { ExportMidi, Mixer } from "./Mixer";
import { VelocitySlider } from "./VelocitySlider";
import { EditorSplit } from "./EditorSplit";

const Staff = lazy(() => import("./Staff"));

type Props = {
  generation?:Generation;
  input?: MIDIInput; inputMenu: ReactNode;
  volume: MasterVolumeProps;
  project: Project; initialTime: number; menu: ReactNode; exit: (time: number) => void;
  dirty: MutableRefObject<boolean>; onSaved: () => void; report: (text: string) => void;
};
const DEFAULT_ZOOM = 104;
const MAX_ZOOM = 720;
let serial = 0;
const newId = () => "new-" + Date.now() + "-" + ++serial;
const grids: Record<string, number> = {"1/4":1,"1/8":2,"1/16":4,"1/32":8,"1/4 셋잇단":1.5,"1/8 셋잇단":3,"1/16 셋잇단":6,"1/32 셋잇단":12};

function Field({label, value, min, max, apply, disabled, mixed}: {
  label: string; value: number; min: number; max: number; apply: (n: number) => void; disabled: boolean; mixed?: boolean;
}) {
  return <label>{label}<input type="number" key={mixed ? "mixed" : value} min={min} max={max} placeholder="여러 값" defaultValue={mixed ? "" : value} disabled={disabled}
    onKeyDown={e => {
      if (e.key === "Escape") e.currentTarget.value = mixed ? "" : String(value);
      if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
    }}
    onBlur={e => {
      const n = e.target.valueAsNumber;
      e.target.value = mixed ? "" : String(value);
      if (Number.isInteger(n) && (mixed || n !== value)) apply(clamp(n, min, max));
    }}/></label>;
}

export function Session({generation, input, inputMenu, project, initialTime, menu, exit, dirty, report, onSaved, volume}: Props) {
  const [history, setHistory] = useState<EditHistory>(() => {
    const base = {edit:project.edit,past:[],future:[]};
    if (!generation) return base;
    const view = {ids:new Set<string>(), position:initialTime};
    return commitEdit(base,generation.score,false,{
      before:{...view,focus:"",target:project.edit.tracks[0]?.id ?? ""},
      after:{...view,focus:generation.trackId,target:generation.trackId},
    });
  });
  const { edit, past, future } = history;
  const [saved, setSaved] = useState<Score | undefined>(project.updated ? project.edit : undefined);
  // Session is keyed by project ID. A discarded session drops its staged file.
  const [pendingAudio, setPendingAudio] = useState<File>();
  const [loadingAudio, setLoadingAudio] = useState(false);
  const [saving, setSaving] = useState(false);
  const [original, setOriginal] = useState(false);
  const [recording, setRecording] = useState(false);
  const [remaining, setRemaining] = useState(0);
  const take = useRef<{
    input: MIDIInput; track: Track; finish: ReturnType<typeof capture>;
    remaining: () => number; wasDirty: boolean; gridStep: number; before: RecordingView;
  }>();
  const readonly = original || recording;
  const saveDisabled = readonly || saving || loadingAudio;
  const saveInFlight = useRef(false);
  const score = original ? project.original : edit;
  const [focus, setFocus] = useState(generation?.trackId ?? "");
  const [target, setTarget] = useState(generation?.trackId ?? score.tracks[0]?.id ?? "");
  const [ids, select] = useState(new Set<string>());
  const [clipboard, copy] = useState<Entry[]>([]);
  const [grid, setGrid] = useState("1/16");
  const [magnet, setMagnet] = useState(true);
  const [view, setView] = useState<"roll"|"staff"|"drums">("roll");
  const staff = view==="staff";
  const drums = view==="drums";
  const [draw, setDraw] = useState(false);
  const [manualZoom, setManualZoom] = useState<number>(DEFAULT_ZOOM);
  const [fitTimeline, setFitTimeline] = useState(false);
  const [timelineWidth, setTimelineWidth] = useState(0);
  const [audioDuration, setAudioDuration] = useState(0);
  const [position, setPosition] = useState(initialTime);
  const [playing, setPlaying] = useState(false);
  const player = useRef<Player>();
  const catalog = useContext(PluginCatalog);
  const {phase,items,ticket} = catalog;
  const [states, setStates] = useState<Record<string, RouteState>>({});
  useEffect(() => {
    player.current?.reconcilePlugins(catalog);
  }, [phase,items]);
  function togglePlugin(track:Track) {
    const status = states[track.id]?.phase;
    if (status === "active" || status === "loading") player.current?.disablePlugin(track.id);
    else if (ticket && items.some(item=>item.cid===track.plugin?.cid)) player.current?.enablePlugin(track, ticket, state =>
      setStates(prev => ({...prev, [track.id]:state})));
  }
  const [effectId,showEffects] = useState("");
  const effectTrack = score.tracks.find(t=>t.id===effectId);
  const [previewId, setPreviewId] = useState("");
  const selected = useMemo(() => entries(score, ids), [score, ids]);
  const map = useMemo(() => timeMap(score.ppq, score.meta), [score.ppq, score.meta]);
  const tick = map.ticks(position);
  const length = useMemo(() => durationTicks(score), [score]);
  const duration = Math.max(map.seconds(length), audioDuration, recording ? position : 0);
  const end = Math.max(length, map.ticks(duration));
  const fitZoom = timelineWidth
    ? Math.min(DEFAULT_ZOOM, Math.max(1, timelineWidth - 2) / (end / score.ppq + 4))
    : DEFAULT_ZOOM;
  const zoom = fitTimeline ? fitZoom : manualZoom;
  useEffect(() => {
    if (position > duration) {
      player.current?.pause(duration);
      setPosition(duration);
      setPlaying(false);
    }
  }, [position, duration]);
  const gridStep = score.ppq / grids[grid];
  const step = magnet ? gridStep : 0;
  const first = selected[0]?.note;

  useEffect(() => {
    const engine = new Player();
    player.current = engine;
    return () => { take.current?.finish(); take.current = undefined; player.current = undefined; engine.close(); };
  }, []);
  useEffect(() => { player.current!.setVolume(volume.value); }, [volume.value]);
  useEffect(() => { player.current!.configure(score, map); }, [score, map]);
  const liveTrack = score.tracks.find(track => track.id === target);
  const audible = liveTrack && !liveTrack.muted && (liveTrack.solo || !score.tracks.some(t => t.solo));
  const [needsAudio, setNeedsAudio] = useState(false);
  useEffect(() => {
    if (!input || !audible) return;
    const engine = player.current!;
    const context = engine.context;
    const update = () => setNeedsAudio(context.state !== "running");
    context.addEventListener("statechange", update);
    update();
    if (context.state !== "running") void context.resume().catch(() => {});
    const detach = engine.connectInput(input, target);
    return () => {
      context.removeEventListener("statechange", update);
      detach();
    };
  }, [input, target, audible, liveTrack?.program, original]);

  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    function update() {
      const engine = player.current!;
      setPosition(engine.time);
      if (take.current) setRemaining(take.current.remaining());
      if (engine.playing) frame = requestAnimationFrame(update);
      else setPlaying(false);
    }
    frame = requestAnimationFrame(update);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  function changeZoom(factor: number) {
    const next = zoom * factor;
    setFitTimeline(next <= fitZoom);
    setManualZoom(clamp(next, fitZoom, MAX_ZOOM));
  }

  function togglePreview(track: Track) {
    const engine = player.current!;
    if (previewId === track.id) {
      engine.stopPreview();
      return;
    }
    engine.stopPreview();
    setPreviewId(track.id);
    void engine.previewVoice(track, () => setPreviewId("")).catch(() => report("음색 미리듣기를 시작하지 못했습니다."));
  }

  function stopRecording() {
    const current = take.current;
    if (!current) return;
    take.current = undefined;
    const engine = player.current!;
    const notes = current.finish();
    const time = engine.time;
    engine.pause(time);
    setPosition(time);
    setPlaying(false);
    setRecording(false);
    dirty.current = current.wasDirty;
    const result = insertRecording(edit, current.track, notes, map, current.gridStep);
    if (result.ids.size) {
      commit(result.score, {
        before: current.before,
        after: { ids: result.ids, position: time, focus, target },
      });
      select(result.ids);
    }
    if (result.excluded)
      report("같은 트랙에서 음높이와 시간이 겹쳐 녹음 음표 " + result.excluded + "개를 제외했습니다.");
  }

  function toggleRecording(bars: number, timing: RecordingTiming) {
    if (take.current) return stopRecording();
    if (!input || !liveTrack || original || saving) return;
    const engine = player.current!;
    if (engine.context.state !== "running") {
      void engine.context.resume().catch(() => report("오디오를 시작하지 못했습니다."));
      report("오디오를 활성화한 뒤 녹음 시작을 다시 누르세요.");
      return;
    }
    const start = engine.playing ? engine.time : position;
    const clock = engine.startRecording(start, bars);
    take.current = { input, track: liveTrack, remaining: clock.remaining, wasDirty: dirty.current,
      before: {ids, position: start, focus, target},
      gridStep: timing === "grid" ? gridStep : 0,
      finish: capture(input, map, start, clock.positionAt, newId) };
    dirty.current = true;
    report("");
    setRemaining(clock.remaining());
    setRecording(true);
    setPlaying(true);
  }

  useEffect(() => {
    const current = take.current;
    if (current && (current.input !== input || current.track.id !== target)) stopRecording();
  }, [input, target]);

  function toggle() {
    if (take.current) return stopRecording();
    const engine = player.current!;
    if (engine.playing) {
      engine.pause(engine.time);
      setPosition(engine.time);
    } else {
      void engine.context.resume();
      engine.start(position);
    }
    setPlaying(engine.playing);
  }
  function seek(time: number) {
    if (take.current) return;
    const next = clamp(time, 0, duration);
    setPosition(next);
    const engine = player.current!;
    if (engine.playing && next < duration) engine.start(next);
    else { engine.pause(next); setPlaying(false); }
  }
  // Continuous range input should be undone as one gesture.
  const sliding = useRef(false);
  function commit(next: Score, views?: RecordingViews, rangeGesture = false) {
    if (original || take.current) return;
    setHistory(commitEdit(history, next, rangeGesture && sliding.current, views));
    sliding.current = rangeGesture;
    dirty.current = !!pendingAudio || next !== (saved ?? project.edit);
    report("");
  }
  function updateTrack(track:Track, patch:Partial<Track>, slider=false) {
    commit({...score,tracks:score.tracks.map(t=>t===track ? {...t,...patch} : t)},undefined,slider);
  }
  function changeTiming(next:Score, seconds:boolean) {
    if (readonly) return;
    const engine = player.current!;
    const at = engine.playing ? engine.time : position;
    const after = seconds ? at : timeMap(next.ppq,next.meta).seconds(map.ticks(at));
    const before = {ids,focus,target,position:at};
    engine.pause(after);
    setPlaying(false);
    setPosition(after);
    commit(next,{before,after:{...before,position:after}});
  }
  function applyVelocity(scope: VelocityScope, mode: VelocityMode, value: number) {
    if (readonly) return;
    const next = editVelocity(edit, scope, mode, value);
    if (next === edit) return;
    commit(next);
  }
  function travel(back: boolean) {
    if (readonly) return;
    const result = travelEdit(history, back);
    if (!result) return;
    sliding.current = false;
    setHistory(result.history);
    dirty.current = !!pendingAudio || result.history.edit !== (saved ?? project.edit);
    const view = result.view;
    select(view?.ids ?? new Set());
    if (view) {
      setTarget(view.target);
      setFocus(view.focus);
      player.current!.pause(view.position);
      setPlaying(false);
      setPosition(view.position);
    }
    report("");
  }
  function change(changes: Map<string, Change | null>, additions: Entry[] = []) {
    if (readonly) return;
    try {
      commit(replaceNotes(edit, changes, additions));
      if (additions.length) select(new Set(additions.map(x => x.note.id)));
    } catch (e) { report((e as Error).message); }
  }
  function erase() {
    if (ids.size && !readonly) {
      change(new Map([...ids].map(id => [id, null])));
      select(new Set());
    }
  }
  function paste() {
    if (!clipboard.length || readonly) return;
    const start = clipboard.reduce((min, x) => Math.min(min, x.note.start), Infinity);
    const offset = snap(tick, step, map) - start;
    change(new Map(), clipboard.map(x => ({track: focus || x.track,
      note: {...x.note, id:newId(), start:x.note.start + offset}})));
  }
  async function store() {
    // A second event can arrive before React renders the disabled button.
    if (saveDisabled || saveInFlight.current) return;
    saveInFlight.current = true;
    setSaving(true);
    try {
      await save({...project, edit, updated:Date.now()}, pendingAudio);
      setPendingAudio(undefined);
      setSaved(edit);
      onSaved();
      report("");
    } catch (error) { report(saveFailure(error)); }
    finally {
      saveInFlight.current = false;
      setSaving(false);
    }
  }
  useEffect(() => {
    dirty.current = recording || !!pendingAudio || edit !== (saved ?? project.edit);
  }, [recording, pendingAudio, edit, saved, project.edit, dirty]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (handleSaveShortcut(e, saveDisabled, store)) return;
      if (e.isComposing) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.code;
      const control = e.target as HTMLElement;
      if (control.closest(".msTempo")) return;
      const historyKey = mod && (k === "KeyZ" || k === "KeyY");
      const rangeHistory = control.matches("input[type=range]") && historyKey;
      if (control.matches("input,select,textarea") && !rangeHistory) return;
      if (k === "Space" && (e.target as HTMLElement).closest("button,a")) return;
      if (drums && k !== "Space" && !historyKey) return;
      if (staff && k !== "Space" && !(effectTrack && historyKey)) return;
      if (k === "Space") toggle();
      else if (k === "Delete" || k === "Backspace") erase();
      else if (mod && k === "KeyZ") travel(!e.shiftKey);
      else if (mod && k === "KeyY") travel(false);
      else if (mod && k === "KeyC") copy(selected);
      else if (mod && k === "KeyV") paste();
      else if (mod && k === "KeyA") select(new Set(score.tracks.filter(t => !focus || focus === t.id)
        .flatMap(t => t.notes.map(n => n.id))));
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  const btn = (label: string, icon: ReactNode, run: () => void, disabled = false, active?: boolean) =>
    <button title={label} aria-label={label} disabled={disabled} aria-pressed={active} onClick={run}>{icon}</button>;
  const historyButtons = <>
    {btn("실행 취소", <Undo2/>, () => travel(true), readonly || !past.length)}
    {btn("다시 실행", <Redo2/>, () => travel(false), readonly || !future.length)}
  </>;
  const version = (original: boolean) => {
    const tracks = (original ? project.original : edit).tracks;
    if (!tracks.some(t => t.id === target)) {
      setTarget(tracks[0]?.id ?? "");
      setFocus("");
    }
    setOriginal(original); select(new Set()); setDraw(false); report("");
  };
  const [velocityMode, setVelocityMode] = useState<VelocityMode>("absolute");
  const relative = velocityMode === "relative";
  const velocity = (value: number) => applyVelocity({ids}, velocityMode, value);
  const range = useMemo(() => {
    let low = 127, high = 1;
    for (const {note} of selected) {
      low = Math.min(low, note.velocity);
      high = Math.max(high, note.velocity);
    }
    return { low, high, mixed: low !== high };
  }, [selected]);
  const focusedTrack = score.tracks.find(t => t.id === focus);
  const staffTrack = focusedTrack ?? score.tracks.find(t=>t.id===target) ?? score.tracks[0];
  function chooseTrack(id:string) {
    setFocus(id);
    if (id) setTarget(id);
    select(new Set());
  }
  const drumTracks = score.tracks.filter(t=>t.channel===9);
  const drumTrack = drumTracks.find(t=>t.id===target) ?? drumTracks[0];
  function createDrums() {
    if (readonly || drumTrack) return;
    const id = newId();
    const before = {ids,focus,target,position};
    commit(addDrumTrack(score,id),{before,after:{ids:new Set(),focus:id,target:id,position}});
    chooseTrack(id);
  }
  const singleOff = readonly || selected.length !== 1;
  return <>
    <header className="msBar">
      <Modes midi toggle={() => { stopRecording(); exit(position); }}/>
      {inputMenu}
      {input && <span className="msLive" role="status" title={liveTrack?.name}>
        {liveTrack ? "→ " + liveTrack.name + (audible ? "" : " (음소거)") : "연주 트랙 없음"}
      </span>}
      {input && audible && needsAudio && <button onClick={() => void player.current!.context.resume()
        .catch(() => report("오디오를 시작하지 못했습니다."))}>연주 소리 켜기</button>}
      {!recording && menu}
      <div className="msGroup">
        <button disabled={recording} aria-pressed={original} onClick={() => version(true)}>{project.jobId ? "자동 분석" : "가져온 원본"}</button>
        <button disabled={recording} aria-pressed={!original} onClick={() => version(false)}>내 편집본</button>
      </div>
      <span className="msStatus">{recording ? "편집 잠금" : original ? "읽기 전용" : saving ? "저장 중…" : pendingAudio ? "음원 임시 연결" : saved === edit ? "저장됨" : "저장 안 됨"}</span>
      <button disabled={saveDisabled} onClick={store}><Save/>저장</button>
      {!recording && <ExportMidi score={score} name={project.name}/>}
    </header>
    <Transport saved={!!saved} stageAudio={setPendingAudio} loading={loadingAudio} setLoading={setLoadingAudio}
      score={score} readonly={readonly || saving} applyTiming={changeTiming} volume={volume} player={player} position={position} duration={duration} project={project} toggle={toggle} seek={seek}
      recording={{active: recording, remaining, grid, enabled: !!input && !!liveTrack && !original && !saving, toggle: toggleRecording}}
      stop={() => {if (take.current) return stopRecording(); player.current!.pause(0); setPlaying(false); setPosition(0);}} map={map} original={original} onReference={setAudioDuration}/>
    <div className="msWork" onPointerUpCapture={() => { sliding.current = false; }}
      onPointerCancel={() => { sliding.current = false; }} onBlur={() => { sliding.current = false; }}
      onKeyUp={() => { sliding.current = false; }}>
      {effectTrack && <EffectPanel track={effectTrack} readonly={readonly} close={()=>showEffects("")}
        change={(effects,slider)=>updateTrack(effectTrack,{effects},slider)}/>}
      <EditorSplit arrangement={
        <PluginPlayback.Provider value={{states, toggle:togglePlugin}}>
        <Mixer effectId={effectId} showEffects={showEffects} previewId={previewId} togglePreview={togglePreview} score={score} focus={focus} name={project.name} readonly={readonly} map={map} duration={duration} position={position} seek={seek}
          choose={chooseTrack}
          adjustVelocity={(track, delta) => applyVelocity({track:track.id}, "relative", delta)}
          update={(track,patch)=>updateTrack(track,patch,patch.volume!==undefined)}/>
        </PluginPlayback.Provider>
      }>
        <section className="msMain" aria-label={drums ? "드럼 스텝" : staff ? "오선보" : "피아노 롤"}>
          <div className="msBar msTools">
            <div className="msGroup" role="group" aria-label="MIDI 보기">
              <button aria-pressed={view==="roll"} onClick={()=>setView("roll")}>피아노 롤</button>
              <button aria-pressed={drums} onClick={()=>{
                if (!drums && drumTrack && !recording) chooseTrack(drumTrack.id);
                setView("drums");
              }}>드럼 스텝</button>
              <button aria-pressed={staff} onClick={()=>setView("staff")}>오선보</button>
            </div>
            {drums ? <>
              {drumTrack && <select aria-label="드럼 트랙" value={drumTrack.id} disabled={recording}
                onChange={e=>chooseTrack(e.target.value)}>
                {drumTracks.map((t,i)=><option key={t.id} value={t.id}>{i+1}. {t.name}</option>)}
              </select>}
              <select value={grid} disabled={recording} aria-label="스텝 격자" onChange={e=>setGrid(e.target.value)}>
                {Object.keys(grids).map(g=><option key={g}>{g}</option>)}
              </select>
              {historyButtons}
            </> : staff ? <>
              <select aria-label="악보 트랙" value={staffTrack?.id ?? ""} onChange={e=>chooseTrack(e.target.value)}>
                {score.tracks.map((t,i)=><option key={t.id} value={t.id}>{i+1}. {t.name}</option>)}
              </select>
              {effectTrack && historyButtons}
              <span>트랙별 악보 · 재생은 믹서 설정을 따릅니다.</span>
            </> : <>
            <h2 className="msRollTitle" title={focusedTrack?.name}>{focusedTrack?.name ?? "전체 합주"}</h2>
            {btn("선택", <MousePointer2/>, () => setDraw(false), false, !draw)}
            {btn("음표 추가", <Pencil/>, () => setDraw(true), readonly, draw)}
            <select aria-label="음표 추가 트랙" title="건반 연주 및 음표 추가 트랙" value={target} disabled={!!focus || original}
              onChange={e => setTarget(e.target.value)}>
              {score.tracks.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
            <i/>
            {btn("격자 맞춤", <Magnet/>, () => setMagnet(!magnet), false, magnet)}
            <select value={grid} disabled={recording} aria-label="격자" onChange={e => setGrid(e.target.value)}>
              {Object.keys(grids).map(g => <option key={g}>{g}</option>)}
            </select>
            <i/>
            {historyButtons}
            {btn("복사", <Copy/>, () => copy(selected), !selected.length)}
            {btn("재생 위치에 붙여넣기", <ClipboardPaste/>, paste, readonly || !clipboard.length)}
            {btn("삭제", <Trash2/>, erase, readonly || !selected.length)}
            <span style={{marginLeft:"auto"}}/>
            {btn("축소", <ZoomOut/>, () => changeZoom(1 / 1.5), zoom <= fitZoom)}
            {btn("확대", <ZoomIn/>, () => changeZoom(1.5), zoom >= MAX_ZOOM)}
            {btn("곡 전체 보기", <MoveHorizontal/>, () => setFitTimeline(true), false, fitTimeline)}
            </>}
          </div>
          {drums ? drumTrack ?
            <DrumSequencer {...{score,map,tick,readonly,recording,commit,newId,report}} track={drumTrack}
              divisions={grids[grid]} loop={(bar,cursor)=>player.current!.loopDrums(drumTrack.id,bar,cursor)}/> :
            <div className="msBar">채널 10 드럼 트랙이 없습니다.
              <button disabled={readonly} onClick={createDrums}>드럼 트랙 추가</button>
            </div>
          : staff ? <Suspense fallback={<p>악보 준비 중…</p>}>
            <Staff title={project.name} score={score} track={staffTrack} tick={tick} locked={recording}
              seek={start=>seek(map.seconds(start))}/>
          </Suspense> : <>
          <PianoRoll {...{score, map, focus, tick, zoom, step, ids, select, seek, readonly, draw}}
            end={end} edit={change} onTimelineWidth={setTimelineWidth}
            add={(start, pitch) => change(new Map(), [{track:target, note:{
              id:newId(), start, pitch, length:Math.max(1, Math.round(score.ppq / grids[grid])), velocity:90, release:0, bends:[]
            }}])}/>
          <footer className="msBar msInspect">
            {first ? <>
              <b>{ids.size > 1 ? ids.size + "개 선택" : pitchName(first.pitch, score.tracks.find(t => t.id === selected[0].track)?.channel === 9)}</b>
              <Field label="음높이" value={first.pitch} min={0} max={127} disabled={singleOff}
                apply={pitch => change(new Map([[first.id,{pitch}]]))}/>
              <Field label="시작 틱" value={first.start} min={0} max={0xffffff} disabled={singleOff}
                apply={start => change(new Map([[first.id,{start}]]))}/>
              <Field label="길이 틱" value={first.length} min={1} max={0xffffff} disabled={singleOff}
                apply={length => change(new Map([[first.id,{length}]]))}/>
              <div className="msSelectionVelocity">
                <span>{range.mixed ? `강세 혼합 ${range.low}–${range.high}` : `강세 ${first.velocity}`}</span>
                <select aria-label="강세 적용 방식" value={velocityMode} disabled={readonly}
                  onChange={e => setVelocityMode(e.target.value === "relative" ? "relative" : "absolute")}>
                  <option value="absolute">절대값</option>
                  <option value="relative">상대값 ±</option>
                </select>
                <Field key={velocityMode} label={relative ? "변화량" : "Velocity"} value={relative ? 0 : first.velocity}
                  min={relative ? -126 : 1} max={relative ? 126 : 127} disabled={readonly}
                  mixed={!relative && range.mixed} apply={velocity}/>
                <VelocitySlider label="선택 음표 강세" idleText={!relative && range.mixed ? "혼합" : undefined} mode={velocityMode} value={first.velocity}
                  disabled={readonly} apply={velocity}/>
              </div>
            </> : <span>{recording ? "녹음을 중지하면 연주한 음표가 추가됩니다." : readonly ? "원본은 읽기 전용입니다. 내 편집본에서 수정하세요." :
              "볼륨은 트랙 전체 음량을, 강세는 각 음표의 Velocity를 바꿉니다. · 더블클릭으로 추가 · Shift로 다중 선택"}</span>}
            <small>{score.ppq} PPQ</small>
          </footer>
          </>}
        </section>
      </EditorSplit>
    </div>
  </>;
}
