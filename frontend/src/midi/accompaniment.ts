import { chordError, pitches, type Correction, type Segment } from "../chords.ts";
import type { Analysis } from "../types.ts";
import { timeMap, type Note, type Score, type Timed, type Track } from "./model.ts";

export type Pattern = NonNullable<Track["accompaniment"]>["pattern"];
export type Settings = {name:string; program:number; velocity:number; pattern:Pattern};
export type Harmony = { chords:Segment[]; duration:number; tonality:string; keys?:Analysis["key_segments"] };

export function harmony(raw:Analysis, edit:Correction | undefined, chords:Segment[]): Harmony {
  return {chords, duration:raw.duration, tonality:edit?.tonality || raw.key + " " + raw.mode,
    keys:edit?.tonality ? undefined : raw.key_segments};
}

function signature(tonality:string) {
  const [root, mode] = tonality.split(" ");
  const pitch = pitches(root)?.[0];
  if (pitch === undefined) return;
  const scale = Number(mode === "minor");
  const relative = (pitch + 3 * scale) % 12;
  const key = [0,-5,2,-3,4,-1,6,1,-4,3,-2,5][relative];
  return {key, scale, relative};
}

// Only seed an empty project. Existing notes must stay on their own tempo map.
export function backingScore(raw:Analysis, edit?:Correction): Score {
  const ppq = 960;
  const meta:Timed[] = [];
  const tempo = (tick:number, bpm:number) => {
    const microsecondsPerBeat = Math.round(60000000 / bpm);
    if (!Number.isFinite(microsecondsPerBeat) || microsecondsPerBeat < 1 || microsecondsPerBeat > 0xffffff)
      throw Error("MIDI로 표현할 수 없는 BPM입니다.");
    meta.push({tick, event:{type:"setTempo", deltaTime:0, microsecondsPerBeat}});
  };
  tempo(0, edit?.bpm || raw.bpm || 120);
  meta.push({tick:0,event:{type:"timeSignature", numerator:raw.meter || 4, denominator:4,
    metronome:24, thirtyseconds:8, deltaTime:0}});
  if (!edit?.bpm) {
    for (const change of raw.tempo_segments ?? []) {
      if (change.bpm > 0 && change.start < raw.duration)
        tempo(timeMap(ppq,meta).ticks(change.start),change.bpm);
    }
  }
  const map = timeMap(ppq,meta);
  function keyAt(seconds:number, label:string) {
    const sig = signature(label);
    if (sig) meta.push({tick:map.ticks(seconds),event:{type:"keySignature",deltaTime:0,key:sig.key,scale:sig.scale}});
  }
  keyAt(0, edit?.tonality || raw.key + " " + raw.mode);
  if (!edit?.tonality) for (const item of raw.key_segments ?? []) keyAt(item.start,item.label);
  meta.sort((a,b)=>a.tick-b.tick);
  return {ppq, meta, end:map.ticks(raw.duration), tracks:[]};
}

export function blocks(score:Score, song:Harmony, settings:Settings): Note[] {
  const error = chordError(song.chords,song.duration);
  if (error) throw Error(error);
  const {velocity,pattern} = settings;
  if (!Number.isInteger(velocity) || velocity < 1 || velocity > 127) throw Error("Velocity는 1~127의 정수로 입력하세요.");
  const map = timeMap(score.ppq,score.meta);
  const notes:Note[] = [];
  for (const chord of song.chords) {
    const tones = pitches(chord.label)!;
    if (!tones.length) continue;
    const key = song.keys?.find(s => s.start <= chord.start && chord.start < s.end);
    // Keep the chord spelling and root position. Anchor its octave to the relative major.
    const tonic = signature(key?.label ?? song.tonality)?.relative ?? 0;
    const low = 48 + (tonic > 5 ? tonic - 12 : tonic);
    const shift = tones[0] < low ? 12 : tones[0] >= low + 12 ? -12 : 0;
    let start = map.ticks(chord.start);
    const end = map.ticks(chord.end);
    if (start >= end) throw Error("한 틱보다 짧은 코드 구간의 경계를 늘려 주세요.");
    while (start < end) {
      let next = end;
      if (pattern !== "hold") {
        const meter = map.meter(start);
        const step = meter.unit * (pattern === "bar" ? meter.beats : 1);
        const boundary = meter.tick + (Math.floor((start - meter.tick) / step) + 1) * step;
        const change = map.meters.find(m => m.tick > start);
        next = Math.min(end, change?.tick ?? end, Math.max(start+1, Math.round(boundary)));
      }
      for (const tone of tones) {
        notes.push({id:"block-" + notes.length, start, length:next-start, pitch:tone+shift,
          velocity, release:0, bends:[]});
      }
      start = next;
    }
  }
  return notes;
}

export function accompany(score:Score, song:Harmony, settings:Settings) {
  const name = settings.name.trim();
  if (!name || !Number.isInteger(settings.program) || settings.program < 0 || settings.program > 127)
    throw Error("트랙 이름과 음색을 확인하세요.");
  const previous = score.tracks.find(t => t.accompaniment);
  const occupied = new Set(score.tracks.filter(t => t !== previous).map(t => t.channel));
  const channel = previous?.channel ?? Array.from({length:16},(_,i)=>i).find(i=>i !== 9 && !occupied.has(i));
  if (channel === undefined || channel === 9 || occupied.has(channel)) throw Error("사용 가능한 멜로디 채널이 없습니다.");
  const notes = blocks(score,song,settings);
  if (!notes.length) throw Error("연주할 코드가 없습니다. N 이외의 코드를 입력하세요.");
  const track:Track = {
    muted:false, solo:false, volume:100, ...previous, id:previous?.id ?? "chord-accompaniment",
    accompaniment:{pattern:settings.pattern, velocity:settings.velocity}, name, channel, notes, program:settings.program, events:[],
  };
  const tracks = previous ? score.tracks.map(t => t === previous ? track : t) : [...score.tracks,track];
  const end = Math.max(score.end,timeMap(score.ppq,score.meta).ticks(song.duration));
  return {score:{...score, tracks, end}, track};
}

// Use absolute project ticks even when the window starts between two beats.
export function audition(score:Score, song:Harmony, settings:Settings, window:Segment): Score {
  const map = timeMap(score.ppq,score.meta);
  const from = map.ticks(window.start);
  const end = map.ticks(window.end);
  if (from >= end) throw Error("비교 구간은 한 틱 이상이어야 합니다.");
  const notes = blocks(score,song,settings).flatMap(note => {
    const start = Math.max(note.start, from);
    const length = Math.min(end,note.start+note.length) - start;
    return length > 0 ? [{...note,start,length}] : [];
  });
  return {...score,end,tracks:[{id:"preview",name:settings.name,channel:0,program:settings.program,
    notes, events:[],volume:100,muted:false,solo:false}]};
}
