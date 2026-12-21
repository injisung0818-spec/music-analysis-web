import { listenForNotes } from "./live.ts";
import { byStart, type Note, type TimeMap } from "./model.ts";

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
