import type { Effects } from "./effects.ts";
import type { Plugin } from "./plugins.ts";
import { parseMidi, writeMidi, type MidiEvent } from "midi-file";

export type Timed = { tick: number; event: MidiEvent };
export type Note = {
  id: string; start: number; length: number; pitch: number; velocity: number; release: number;
  // Channel bends inside an isolated note follow its start and duration when edited.
  bends: { fraction: number; value: number }[];
};
export type Track = {
  effects?: Effects;
  accompaniment?: { pattern:"hold" | "bar" | "beat"; velocity:number };
  plugin?: Plugin;
  id: string; name: string; channel: number; notes: Note[]; events: Timed[];
  program: number | null; muted: boolean; solo: boolean; volume: number;
};
export type Score = { ppq: number; end: number; meta: Timed[]; tracks: Track[] };
export const colors = ["#70d7ed", "#f4b86b", "#b09bff", "#70dca2", "#f38eab", "#e3d377"];
export const drums: Record<number, string> = {
  35:"어쿠스틱 킥", 36:"킥", 37:"사이드 스틱", 38:"스네어", 39:"클랩", 40:"전자 스네어",
  41:"플로어 톰 L", 42:"닫힌 하이햇", 43:"플로어 톰 H", 44:"페달 하이햇", 45:"로우 톰",
  46:"열린 하이햇", 47:"미드 톰 L", 48:"미드 톰 H", 49:"크래시 1", 50:"하이 톰", 51:"라이드 1",
  52:"차이나", 53:"라이드 벨", 54:"탬버린", 55:"스플래시", 56:"카우벨", 57:"크래시 2", 59:"라이드 2"
};
const pitchNames = ["C","C♯","D","D♯","E","F","F♯","G","G♯","A","A♯","B"];
export const pitchName = (pitch: number, drum = false) => drum
  ? drums[pitch] ?? `타악기 ${pitch}` : pitchNames[pitch % 12] + (Math.floor(pitch / 12) - 1);
export const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(b, n));
export const endOf = (note: Note) => note.start + note.length;
export const durationTicks = (score: Score) => score.tracks.reduce((end, track) =>
  track.notes.reduce((last, n) => Math.max(last, endOf(n)), end), score.end);
export const byStart = (a: Note, b: Note) => a.start - b.start || a.pitch - b.pitch;
const byTick = (a: Timed, b: Timed) => a.tick - b.tick;
export const initialProgram = (track: Track) => {
  const event = track.events.find(t => t.event.type === "programChange")?.event;
  return event?.type === "programChange" ? event.programNumber : 0;
};
export const clockText = (seconds: number) => {
  const cs = Math.max(0, Math.floor(seconds * 100));
  const pad = (x: number) => String(x).padStart(2, "0");
  return `${pad(Math.floor(cs / 6000))}:${pad(Math.floor(cs / 100) % 60)}.${pad(cs % 100)}`;
};

function bindBends(track: Track) {
  const notes = track.notes;
  let end = 0;
  const isolated = notes.filter((n, i) => {
    const ok = n.start >= end && (!notes[i + 1] || notes[i + 1].start >= endOf(n));
    end = Math.max(end, endOf(n));
    return ok;
  });
  let i = 0;
  track.events = track.events.filter(({ tick, event }) => {
    if (event.type !== "pitchBend") return true;
    while (isolated[i] && (endOf(isolated[i]) < tick ||
      (endOf(isolated[i]) === tick && event.value !== 0))) i++;
    const note = isolated[i];
    if (!note || tick < note.start) return true;
    note.bends.push({ fraction: (tick - note.start) / note.length, value: event.value });
    return false;
  });
}

// midi-file represents text as byte strings. Preserve UTF-8 names on round trips.
function trackName(text:string) {
  try {
    return new TextDecoder("utf-8",{fatal:true}).decode(Uint8Array.from(text,c=>c.charCodeAt(0)));
  } catch { return text; }
}

export function decodeMidi(buffer: ArrayBuffer): Score {
  if (buffer.byteLength > 8 * 1024 * 1024) throw Error("8 MB 이하의 MIDI 파일을 선택하세요.");
  const { header, tracks } = parseMidi(new Uint8Array(buffer));
  if (!header.ticksPerBeat || header.format > 1 || tracks.length !== header.numTracks)
    throw Error("PPQ 방식의 표준 MIDI Type 0·1 파일만 지원합니다.");
  const score: Score = { ppq: header.ticksPerBeat, end: 0, meta: [], tracks: [] };
  let noteId = 0;
  tracks.forEach((events, index) => {
    let tick = 0;
    const title = events.find(e => e.type === "trackName");
    const name = title?.type === "trackName" ? trackName(title.text) : "";
    const channels = new Map<number, Track>();
    const open = new Map<number, Note[]>();
    const local: Timed[] = [];
    const global: Timed[] = [];
    for (const event of events) {
      tick += event.deltaTime;
      if (event.deltaTime < 0 || tick > 0x0fffffff) throw Error("MIDI 시간 범위가 올바르지 않습니다.");
      if (event.type === "endOfTrack") continue;
      if (event.type === "setTempo" && !event.microsecondsPerBeat) throw Error("잘못된 MIDI 템포입니다.");
      if (event.type === "timeSignature" && (!event.numerator || event.denominator < 1 || event.denominator > 128))
        throw Error("잘못된 박자표입니다.");
      if (["setTempo","timeSignature","keySignature","smpteOffset","marker","cuePoint"].includes(event.type)) {
        global.push({ tick, event });
      } else if (!("channel" in event) || event.type === "channelPrefix") {
        local.push({ tick, event });
      } else {
        const channel = event.channel;
        if (!channels.has(channel)) channels.set(channel, {
          id: index + "-" + channel, name: name || (channel === 9 ? "Drums" : `Track ${index + 1}`),
          channel, notes: [], events: [], program: null, muted: false, solo: false, volume: 100
        });
        const track = channels.get(channel)!;
        if (event.type === "noteOn" || event.type === "noteOff") {
          const key = channel * 128 + event.noteNumber;
          const queue = open.get(key) ?? [];
          if (event.noteNumber > 127 || event.velocity > 127) throw Error("잘못된 음표 값입니다.");
          if (event.type === "noteOn") {
            const note = { id: String(++noteId), start: tick, pitch: event.noteNumber,
              velocity: event.velocity, length: 1, release: 0, bends: [] };
            queue.push(note);
            open.set(key, queue);
            track.notes.push(note);
          } else {
            const note = queue.shift();
            if (note) {
              note.length = Math.max(1, tick - note.start);
              note.release = event.velocity;
            }
          }
        } else track.events.push({ tick, event });
      }
    }
    for (const notes of open.values()) for (const note of notes) note.length = Math.max(1, tick - note.start);
    score.end = Math.max(score.end, tick);
    if (channels.size) {
      for (const item of global) score.meta.push(item);
    } else {
      // Keep the conductor track in input order, including equal-tick events.
      let time = 0;
      for (const event of events) {
        time += event.deltaTime;
        if (event.type !== "endOfTrack") score.meta.push({tick: time, event});
      }
    }
    let first = true;
    for (const track of channels.values()) {
      if (first) track.events = [...local.filter(e => e.event.type !== "trackName"), ...track.events].sort(byTick);
      first = false;
      track.notes.sort(byStart);
      bindBends(track);
      score.tracks.push(track);
    }
  });
  if (!noteId) throw Error("편집할 음표가 없는 MIDI입니다.");
  score.meta.sort(byTick);
  return score;
}

// Absolute tick coordinates are shared by the roll, Web Audio scheduler and SMF writer.
export function performanceEvents(track: Track): Timed[] {
  const channel = track.channel;
  const events = track.events.filter(({event}) => track.program === null || event.type !== "programChange");
  if (track.program !== null) events.unshift({tick: 0, event: {
    type: "programChange", channel, programNumber: track.program, deltaTime: 0
  }});
  if (track.volume !== 100) {
    let hasInitial = false;
    for (let i = 0; i < events.length; i++) {
      const { tick, event } = events[i];
      if (event.type !== "controller" || event.controllerType !== 7) continue;
      if (!tick) hasInitial = true;
      events[i] = { tick, event: { ...event, value: Math.round(event.value * track.volume / 100) } };
    }
    if (!hasInitial) events.push({tick: 0, event: {
      type: "controller", controllerType: 7, value: track.volume, channel, deltaTime: 0
    }});
  }
  for (const n of track.notes) for (const bend of n.bends) {
    events.push({tick: n.start + Math.round(n.length * bend.fraction),
      event: {type: "pitchBend", channel, value: bend.value, deltaTime: 0}});
  }
  return events.sort(byTick);
}

function toDelta(events: Timed[], end: number) {
  let last = 0;
  const result: MidiEvent[] = events.sort(byTick).map(({tick, event}) => {
    const deltaTime = tick - last;
    last = tick;
    return { ...event, deltaTime };
  });
  result.push({type: "endOfTrack", deltaTime: Math.max(0, end - last)});
  return result;
}

export function encodeMidi(score: Score, only?: string) {
  const end = durationTicks(score);
  const tracks = [toDelta([...score.meta], end)];
  for (const track of score.tracks) {
    if (only && only !== track.id) continue;
    const events: Timed[] = [{tick: 0, event: {type: "trackName", text: Array.from(new TextEncoder().encode(track.name),b=>String.fromCharCode(b)).join(""), deltaTime: 0}}];
    // Release before resetting bends or retriggering a note at the same tick.
    for (const n of track.notes) events.push({tick: endOf(n), event: {
      type: "noteOff", channel: track.channel, noteNumber: n.pitch, velocity: n.release, deltaTime: 0
    }});
    events.push(...performanceEvents(track));
    for (const n of track.notes) events.push({tick: n.start, event: {
      type: "noteOn", channel: track.channel, noteNumber: n.pitch, velocity: n.velocity, deltaTime: 0
    }});
    tracks.push(toDelta(events, end));
  }
  return new Uint8Array(writeMidi({
    header: {format: 1, ticksPerBeat: score.ppq, numTracks: tracks.length}, tracks
  }, {running: false}));
}

export function timeMap(ppq: number, meta: Timed[]) {
  const tempos = [{ tick: 0, sec: 0, us: 500000 }];
  const meters = [{ tick: 0, bar: 1, beats: 4, unit: ppq, denominator: 4 }];
  function lastAt<T>(list: T[], before: (x: T) => boolean) {
    let lo = 0, hi = list.length;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (before(list[mid])) lo = mid;
      else hi = mid;
    }
    return lo;
  }
  const tempo = (tick: number) => tempos[lastAt(tempos, t => t.tick <= tick)];
  const meter = (tick: number) => meters[lastAt(meters, t => t.tick <= tick)];
  const nextMeter = (tick:number) => meters[lastAt(meters, t=>t.tick<=tick)+1];
  const seconds = (tick: number) => {
    const t = tempo(tick);
    return t.sec + (tick - t.tick) * t.us / (ppq * 1e6);
  };
  for (const {tick, event} of meta) {
    if (event.type === "setTempo") tempos.push({tick, sec: seconds(tick), us: event.microsecondsPerBeat});
    if (event.type === "timeSignature") {
      const prev = meter(tick);
      const bar = prev.bar + Math.ceil((tick - prev.tick) / (prev.beats * prev.unit));
      meters.push({tick, bar, beats: event.numerator, unit: ppq * 4 / event.denominator, denominator: event.denominator});
    }
  }
  function ticks(seconds: number) {
    const t = tempos[lastAt(tempos, t => t.sec <= seconds)];
    return Math.round(t.tick + (seconds - t.sec) * ppq * 1e6 / t.us);
  }
  return { ticks, seconds, tempo, meter, meters, nextMeter };
}

export type TimeMap = ReturnType<typeof timeMap>;
export function snap(tick: number, step: number, map: TimeMap) {
  const origin = map.meter(tick).tick;
  return Math.max(0, Math.round(step ? origin + Math.round((tick - origin) / step) * step : tick));
}
