import { listenForNotes } from "./live.ts";
import { byStart, snap, type Note, type TimeMap } from "./model.ts";

// Event timestamps and performance.now() share a clock. The transport supplies
// the corresponding song position, including negative lead-in before tick zero.
export function capture(input: MIDIInput, map: TimeMap, start: number,
  positionAt: (stamp: number) => number, newId: () => string) {
  const notes: Note[] = [];
  const detach = listenForNotes(input, (pitch, velocity, stamp) => {
    const position = positionAt(stamp);
    if (position < start) return () => {};
    const tick = map.ticks(position);
    return (end, release) => {
      notes.push({ id: newId(), pitch, velocity, release, start: tick,
        length: Math.max(1, map.ticks(positionAt(end)) - tick), bends: [] });
    };
  });
  return (stamp = performance.now()) => {
    detach(stamp);
    return notes.sort(byStart);
  };
}

export function countIn(map: TimeMap, position: number, bars: number) {
  const tick = map.ticks(position);
  const { beats, denominator } = map.meter(tick);
  const interval = map.tempo(tick).us / 1e6 * 4 / denominator;
  return { beats: beats * bars, interval };
}

export type RecordingTiming = "original" | "grid";

// Capture returns notes in start order. A meter change is also a grid line,
// even when it cuts the previous grid interval short.
export function timeRecording(notes: Note[], map: TimeMap, step: number) {
  if (!step) return notes;
  let boundary = 0;
  return notes.map(note => {
    while (map.meters[boundary]?.tick <= note.start) boundary++;
    const next = map.meters[boundary]?.tick ?? Infinity;
    const line = snap(note.start, step, map);
    const start = next - note.start <= Math.abs(line - note.start) ? next : line;
    return { ...note, start };
  }).sort(byStart);
}

// The editor cannot pair overlapping note-offs on the same output channel.
// Keep original notes and accept every non-conflicting note from this take.
export function availableNotes(existing: Note[], recorded: Note[]) {
  const occupied = new Map<number, Note[]>();
  for (const note of existing) {
    const group = occupied.get(note.pitch) ?? [];
    group.push(note);
    occupied.set(note.pitch, group);
  }
  const cursor = new Map<number, number>();
  const lastEnd = new Map<number, number>();
  return recorded.filter(({pitch, start, length}) => {
    if ((lastEnd.get(pitch) ?? 0) > start) return false;
    const group = occupied.get(pitch) ?? [];
    let i = cursor.get(pitch) ?? 0;
    while (i < group.length && group[i].start + group[i].length <= start) i++;
    cursor.set(pitch, i);
    if (group[i] && group[i].start < start + length) return false;
    lastEnd.set(pitch, start + length);
    return true;
  });
}
