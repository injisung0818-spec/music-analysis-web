import { endOf, type Note, type Score, type TimeMap, type Track } from "./model.ts";
import { editVelocity, replaceNotes } from "./editing.ts";

export const drumPitches = [36,38,42,46,35,40,44];
export type Step = {start:number; end:number; beat:boolean};

export function drumBar(map:TimeMap, number:number, ppq:number, divisions:number) {
  // Meter changes start a new bar, even when the previous bar was incomplete.
  let meter = map.meters[0];
  for (const m of map.meters) {
    if (m.bar>number) break;
    meter = m;
  }
  const width = meter.unit*meter.beats;
  const origin = meter.tick+(number-meter.bar)*width;
  const limit = Math.min(origin+width,map.nextMeter(origin)?.tick ?? Infinity);
  const start = Math.round(origin), end = Math.round(limit);
  const steps:Step[] = [];
  // Round absolute boundaries, never repeated integer increments (odd PPQ).
  const size = ppq/divisions;
  for (let i=0; i*size<limit-origin; i++) {
    const tick = Math.round(origin+i*size);
    const stop = Math.min(end,Math.round(origin+(i+1)*size));
    if (stop>tick) steps.push({start:tick,end:stop,beat:Number.isInteger(i*size/meter.unit)});
  }
  return {start,end,steps,meter};
}

export type DrumBar = ReturnType<typeof drumBar>;

export function drumCells(track:Track, bar:DrumBar) {
  const cells = new Map<number,Map<number,Note[]>>();
  const starts = new Set(bar.steps.map(s=>s.start));
  let outside = 0;
  for (const pitch of drumPitches) cells.set(pitch,new Map());
  for (const note of track.notes) {
    if (note.start<bar.start) continue;
    if (note.start>=bar.end) break;
    const row = cells.get(note.pitch);
    if (!row || !starts.has(note.start)) { outside++; continue; }
    const hits = row.get(note.start) ?? [];
    hits.push(note);
    row.set(note.start,hits);
  }
  return {cells,outside};
}

export function addDrumTrack(score:Score,id:string):Score {
  if (score.tracks.some(t=>t.channel===9)) return score;
  const track:Track = {id,name:"Drums",channel:9,notes:[],events:[],program:null,volume:100,muted:false,solo:false};
  return {...score,tracks:[...score.tracks,track]};
}

export function editStep(score:Score, trackId:string, step:Step, pitch:number,
  action:{toggle:string} | {velocity:number}):Score {
  const track = score.tracks.find(t=>t.id===trackId && t.channel===9);
  if (!track || !drumPitches.includes(pitch)) throw Error("채널 10의 드럼 스텝을 선택하세요.");
  const {start,end} = step;
  const hits = track.notes.filter(n=>n.pitch===pitch && n.start===start);
  if (hits.length>1) throw Error("겹친 음표는 피아노 롤에서 편집하세요.");
  if ("velocity" in action) {
    if (!hits.length) return score;
    return editVelocity(score,{ids:new Set([hits[0].id])},"absolute",action.velocity);
  }
  if (hits.length) return replaceNotes(score,new Map([[hits[0].id,null]]));
  const next = track.notes.find(n=>n.pitch===pitch && n.start>start);
  const length = Math.min(end,next?.start ?? end)-start;
  if (length<=0 || start+length>0x0fffffff) throw Error("MIDI 시간 범위를 확인하세요.");
  // replaceNotes rejects overlap with a preceding hit without trimming it.
  return replaceNotes(score,new Map(),[{track:trackId,note:{
    id:action.toggle,start,length,pitch,velocity:100,release:0,bends:[]
  }}]);
}

// The loop includes every attack in the track, including off-grid percussion.
export function drumPhrase(map:TimeMap, notes:Note[], bar:DrumBar) {
  const start = map.seconds(bar.start), end = map.seconds(bar.end);
  const hits = notes.filter(n=>n.start>=bar.start && n.start<bar.end).map(note=>({
    note, time:map.seconds(note.start), stop:Math.min(end,map.seconds(endOf(note)))
  }));
  return {start,duration:end-start,hits};
}
