import { Download, Layers, Drum, Piano } from "lucide-react";
import { colors, encodeMidi, initialProgram, type Score, type Track } from "./model";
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

export function Mixer({score, focus, choose, update, readonly, name}: {
  score: Score; name: string; focus: string; choose: (id: string) => void; readonly: boolean;
  update: (track: Track, patch: Partial<Track>) => void;
}) {
  return <aside className="msMixer">
    <button className="msAll" aria-pressed={!focus} onClick={() => choose("")}><Layers/>전체 합주 <span>{score.tracks.length} 트랙</span></button>
    {score.tracks.map((t, i) => {
      const color = colors[i % colors.length], drum = t.channel === 9;
      const program = initialProgram(t);
      const voices = drum ? kits : instruments;
      return <section key={t.id} className={t.id === focus ? "focused" : ""} style={{borderLeftColor:color}}>
        <div>
          <button style={{color}} className="msTrack" aria-pressed={focus === t.id} onClick={() => choose(t.id)}>
            {drum ? <Drum/> : <Piano/>}<b>{t.name}</b></button>
          <small>CH {t.channel + 1}</small>
          <ExportMidi score={score} track={t} name={name}/>
        </div>
        <div>
          <button disabled={readonly} aria-label={t.name+" 음소거"} title="음소거" aria-pressed={t.muted}
            onClick={() => update(t,{muted:!t.muted})}>M</button>
          <button disabled={readonly} aria-label={t.name+" 단독 재생"} title="단독 재생 · 트랙 선택보다 우선" aria-pressed={t.solo}
            onClick={() => update(t,{solo:!t.solo})}>S</button>
          <input aria-label={t.name+" 볼륨"} disabled={readonly} type="range" min="0" max="100" value={t.volume}
            style={{accentColor:color}} onChange={e => update(t,{volume:Number(e.target.value)})}/>
          <small>{t.volume}%</small>
        </div>
        <select disabled={readonly} aria-label={t.name+" 음색"} value={t.program ?? ""}
            onChange={e => update(t,{program: e.target.value ? Number(e.target.value) : null})}>
            <option value="">원본 · {voices[program] ?? "GM " + (program+1)}</option>
            {Object.entries(voices).map(([n, label]) => <option key={n} value={n}>{label}</option>)}
        </select>
      </section>;
    })}
  </aside>;
}
