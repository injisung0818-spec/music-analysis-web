import { projectFormatVersion } from "./projectFormat";
import { seedTiming } from "./analysisTiming";
import type { Correction } from "../chords";
import type { Generation } from "./songProject";
import type { MasterVolumeProps } from "../MasterVolume";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FileMusic, FolderOpen, Trash2, Upload, X } from "lucide-react";
import type { Analysis } from "../types";
import { assetUrl } from "../api";
import { Modes, FileInput } from "./Controls";
import { decodeMidi } from "./model";
import { jobKey, load, recent, removeProject, type Project, type Listing } from "./storage";
import { Session } from "./Session";
import { PluginCatalog, usePluginHost } from "./PluginHost";
import { useInputMenu } from "./InputMenu";
import "./midi.css";

type Props = { correction?:Correction; generation?:Generation; volume: MasterVolumeProps; analysis: Analysis | null; position: number; exit: (seconds?: number) => void };

export default function MidiEditor({correction,analysis, position, exit, volume, generation}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [project, setProject] = useState<Project | undefined>(generation?.project);
  const [saved, setSaved] = useState<Listing[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const dirty = useRef(!!generation);
  const initial = useRef(generation);
  const request = useRef(0);
  const songId = analysis ? jobKey(analysis.job_id) : "";
  const canLeave = () => !dirty.current || confirm("저장하지 않은 MIDI 변경 사항과 임시 비교 음원을 버릴까요?");
  const leave = (time?: number) => {
    if (canLeave()) exit(project?.id === songId ? time : undefined);
  };
  function refresh() {
    recent().then(setSaved).catch(() => setError("브라우저 저장소에 접근할 수 없습니다. MIDI를 다운로드해 보관하세요."));
  }
  async function open(source: string | File, optional = false) {
    if (!canLeave()) return;
    const token = ++request.current;
    setLoading(true);
    setError("");
    try {
      const fromFile = typeof source !== "string";
      const id = fromFile ? "file:" + Date.now() : source;
      let next = fromFile ? undefined : await load(id);
      if (!next && optional && !analysis?.all_midi_url) return;
      if (!next) {
        let bytes: ArrayBuffer;
        if (fromFile) {
          if (source.size > 8 * 1024 * 1024) throw Error("8 MB 이하의 MIDI를 선택하세요.");
          bytes = await source.arrayBuffer();
        } else {
          if (id !== songId || !analysis?.all_midi_url) throw Error("저장된 프로젝트를 찾을 수 없습니다.");
          const res = await fetch(assetUrl(analysis.all_midi_url)!);
          if (!res.ok) throw Error("분석 MIDI를 불러올 수 없습니다.");
          bytes = await res.arrayBuffer();
        }
        const original = decodeMidi(bytes);
        let edit = original;
        if (!fromFile) {
          try { edit = seedTiming(original,analysis!,correction); }
          catch { if (token===request.current) setError("분석 템포를 적용할 수 없어 원본 MIDI 맵을 사용합니다."); }
        }
        next = {formatVersion:projectFormatVersion, id, name: fromFile ? source.name : analysis!.original_filename,
          original, edit, updated: 0, jobId: fromFile ? undefined : analysis!.job_id};
      }
      if (token === request.current) {
        initial.current = undefined;
        setProject(next);
        dirty.current = false;
      }
    } catch (err) {
      if (token === request.current) setError(err instanceof Error ? err.message : "MIDI 파일을 읽을 수 없습니다.");
    } finally {
      if (token === request.current) setLoading(false);
    }
  }
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    refresh();
    if (songId && !generation) void open(songId,true);
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty.current) { e.preventDefault(); e.returnValue = true; }
    };
    window.addEventListener("beforeunload", warn);
    return () => { request.current++; el.close(); window.removeEventListener("beforeunload", warn); };
  }, []);
  async function forget() {
    if (!project || !confirm("이 브라우저의 편집본과 연결된 비교 음원을 삭제할까요? 서버의 분석 결과는 유지됩니다.")) return;
    try {
      await removeProject(project.id);
      dirty.current = false;
      initial.current = undefined;
      setProject(undefined);
      refresh();
    } catch { setError("저장된 편집본을 삭제하지 못했습니다."); }
  }
  const { input, menu: inputMenu } = useInputMenu();
  const {catalog, controls} = usePluginHost();
  const menu = <>
    {controls}
    <FolderOpen size={17} />
    <select aria-label="저장한 MIDI 열기" value={project?.id ?? ""} onChange={e => void open(e.target.value)}>
      <option disabled value="">저장한 MIDI 열기</option>
      {songId && (analysis?.all_midi_url || project?.id === songId || saved.some(s=>s.id===songId)) && <option value={songId}>{analysis!.original_filename} · 현재 곡</option>}
      {project && !project.updated && project.id !== songId && !saved.some(s => s.id === project.id) &&
        <option value={project.id}>{project.name}</option>}
      {saved.filter(s => s.id !== songId).map(s => <option key={s.id} value={s.id}>
        {s.name} · {new Date(s.updated).toLocaleString("ko-KR")}
      </option>)}
    </select>
    <FileInput label="MIDI 가져오기" accept=".mid,.midi,audio/midi" read={open}><Upload />가져오기</FileInput>
    {project && <button title="로컬 프로젝트 삭제" aria-label="로컬 프로젝트 삭제" onClick={forget}><Trash2 /></button>}
  </>;
  return createPortal(<dialog className="midiStudio" ref={dialog} aria-label="MIDI 편집기" onCancel={e => e.preventDefault()}>
    {error && <div className="msError" role="alert">{error}<button onClick={() => setError("")}><X /></button></div>}
    {loading && <div className="msLoading">MIDI 여는 중…</div>}
    <PluginCatalog.Provider value={catalog}>
    {project ? <Session generation={initial.current} input={input} inputMenu={inputMenu} key={project.id} volume={volume} project={project} menu={menu} initialTime={initial.current?.position ?? (project.id === songId ? position : 0)}
      exit={leave} dirty={dirty} onSaved={refresh} report={setError} /> :
      <><header className="msBar"><Modes midi toggle={() => leave()} />{inputMenu}{input && <span>연주할 MIDI 파일을 여세요.</span>}{menu}</header>
        <div className="msEmpty"><FileMusic size={54}/><h2>피아노 롤</h2>
          <p>음원 모드에서 MIDI 분석을 마친 곡을 고르거나 MIDI 파일을 여세요.</p>
          <FileInput label="MIDI 파일 열기" accept=".mid,.midi,audio/midi" read={open}><Upload />MIDI 파일 열기</FileInput>
        </div></>}
    </PluginCatalog.Provider>
  </dialog>, document.body);
}
