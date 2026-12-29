import { useMemo, type CSSProperties } from "react";
import { Download, Layers, Drum, Piano, Volume2, Square } from "lucide-react";
import { clamp, clockText, colors, encodeMidi, endOf, initialProgram, type Score, type TimeMap, type Track } from "./model";
import { PluginChoice } from "./PluginHost";
import { VelocitySlider } from "./VelocitySlider";
import { instruments, kits } from "./synth";

export function ExportMidi({score, track, name}: {score: Score; track?: Track; name: string}) {
  if (track ? !track.notes.length : score.tracks.every(t => !t.notes.length))
    return <button title="내보낼 음표가 없습니다" disabled><Download />{!track && "전체 MIDI"}</button>;
  const title = (track?.name ?? "전체") + " MIDI 다운로드";
  const filename = name.replace(/\.[^.]+$/, "") + "_" + (track?.name ?? "all_tracks") + ".mid";
  return <a href="#" download={filename.replace(/[/\\:*?"<>|]/g, "_")} aria-label={title} title={title}
    onClick={e => {
      const url = URL.createObjectURL(new Blob([encodeMidi(score, track?.id)], {type:"audio/midi"}));
      e.currentTarget.href = url;
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    }}><Download />{!track && "전체 MIDI"}</a>;
}

function NotePreview({notes, map, duration}: {notes: Track["notes"]; map: TimeMap; duration: number}) {
  const path = useMemo(() => {
    if (!notes.length || !duration) return "";
    let low = 127, high = 0;
    for (const {pitch} of notes) {
      low = Math.min(low, pitch);
      high = Math.max(high, pitch);
    }
    return notes.map(note => {
      const start = Math.min(999, Math.round(map.seconds(note.start) / duration * 1000));
      const end = Math.max(start + 1, Math.round(map.seconds(endOf(note)) / duration * 1000));
      const y = Math.round(24 - 18 * (note.pitch - low + 2) / (high - low + 4));
      return `M${start} ${y}H${end}`;
    }).join(" ");
  }, [notes, map, duration]);
  return path ? (
    <svg viewBox="0 0 1000 30" preserveAspectRatio="none" aria-hidden="true">
      <path d={path}/>
    </svg>
  ) : <span>음표 없음</span>;
}

function TrackVelocity({track, disabled, apply}: {track: Track; disabled: boolean; apply: (delta: number) => void}) {
  const range = useMemo(() => {
    if (!track.notes.length) return "—";
    let low = 127, high = 1;
    for (const {velocity} of track.notes) {
      low = Math.min(low, velocity);
      high = Math.max(high, velocity);
    }
    return low === high ? String(low) : low + "–" + high;
  }, [track.notes]);
  return <div className="msTrackVelocity" title="트랙의 모든 음표에 같은 값을 더하거나 뺍니다. 놓으면 강세 범위가 표시됩니다.">
    <span>강세 ±</span>
    <VelocitySlider label={track.name+" 전체 강세 조절"} disabled={disabled || !track.notes.length}
      mode="relative" value={0} idleText={range} apply={apply}/>
  </div>;
}

export function Mixer({score, effectId, showEffects, previewId, togglePreview, focus, choose, update, adjustVelocity, readonly, name, map, duration, position, seek}: {
  score: Score; name: string; focus: string; choose: (id: string) => void; readonly: boolean;
  effectId:string; showEffects:(id:string)=>void;
  previewId: string; togglePreview: (track: Track) => void;
  adjustVelocity: (track: Track, delta: number) => void;
  update: (track: Track, patch: Partial<Track>) => void;
  map: TimeMap; duration: number; position: number; seek: (seconds: number) => void;
}) {
  return <section className="msMixer" aria-label="MIDI 트랙 타임라인"
    style={{"--ms-position": (duration ? position / duration * 100 : 0) + "%"} as CSSProperties}>
    <div className="msArrangementRuler">
      <button className="msAll" aria-pressed={!focus} onClick={() => choose("")}><Layers/>전체 합주 <span>{score.tracks.length} 트랙</span></button>
      <div className="msTimeRuler" onClick={event => {
        const {left, width} = event.currentTarget.getBoundingClientRect();
        seek(clamp((event.clientX - left) / width, 0, 1) * duration);
      }}>
        {Array.from({length: 6}, (_, index) =>
          <span key={index} style={{left: index * 20 + "%"}}>{clockText(duration * index / 5).slice(0, duration < 10 ? -1 : -3)}</span>
        )}
      </div>
    </div>
    {score.tracks.map((t, i) => {
      const color = colors[i % colors.length], drum = t.channel === 9;
      const program = initialProgram(t);
      const voices = drum ? kits : instruments;
      const previewing = previewId === t.id;
      const voiceName = voices[t.program ?? program] ?? "GM " + (program + 1);
      const previewLabel = t.name + " " + voiceName + " 미리듣기" + (previewing ? " 중지" : "");
      return <div key={t.id} className={"msTrackRow" + (t.id === focus ? " focused" : "")}
        style={{"--ms-track-color":color} as CSSProperties}>
        <div className="msTrackControls">
          <div>
            <button style={{color}} className="msTrack" aria-pressed={focus === t.id} onClick={() => choose(t.id)}>
              {drum ? <Drum/> : <Piano/>}<b>{t.name}</b></button>
            <small>CH {t.channel + 1}</small>
            <button aria-label={t.name+" 효과"} title="트랙 효과" aria-expanded={effectId===t.id}
              aria-pressed={Object.values(t.effects ?? {}).some(f=>f?.enabled)}
              onClick={()=>showEffects(effectId===t.id ? "" : t.id)}>FX</button>
            <ExportMidi score={score} track={t} name={name}/>
          </div>
          <div>
            <button disabled={readonly} aria-label={t.name+" 음소거"} title="음소거" aria-pressed={t.muted}
              onClick={() => update(t,{muted:!t.muted})}>M</button>
            <button disabled={readonly} aria-label={t.name+" 단독 재생"} title="단독 재생" aria-pressed={t.solo}
              onClick={() => update(t,{solo:!t.solo})}>S</button>
            <span>볼륨</span>
            <input title="트랙 전체의 음량을 조절합니다. 음표 강세는 유지됩니다." aria-label={t.name+" 볼륨"} disabled={readonly} type="range" min="0" max="100" value={t.volume}
              style={{accentColor:color}} onChange={e => update(t,{volume:Number(e.target.value)})}/>
            <small>{t.volume}%</small>
          </div>
          <TrackVelocity track={t} disabled={readonly} apply={delta => adjustVelocity(t, delta)}/>
          <PluginChoice track={t} disabled={readonly} choose={plugin => update(t, {plugin})}/>
          <div className="msVoice">
            <select disabled={readonly} aria-label={t.name+" 음색"} value={t.program ?? ""}
              onChange={e => update(t,{program: e.target.value ? Number(e.target.value) : null})}>
              <option value="">원본 · {voices[program] ?? "GM " + (program+1)}</option>
              {Object.entries(voices).map(([n, label]) => <option key={n} value={n}>{label}</option>)}
            </select>
            <button type="button" aria-label={previewLabel} title={previewLabel} aria-pressed={previewing}
              onClick={() => togglePreview(t)}>
              {previewing ? <Square/> : <Volume2/>}{previewing ? "중지" : "듣기"}
            </button>
          </div>
        </div>
        <div className="msLane">
          <button className="msClip" aria-label={t.name + " 피아노 롤"} aria-pressed={focus === t.id} onClick={() => choose(t.id)}>
            <NotePreview notes={t.notes} map={map} duration={duration}/>
          </button>
        </div>
      </div>;
    })}
  </section>;
}
