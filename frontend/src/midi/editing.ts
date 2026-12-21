import { byStart, clamp, endOf, type Note, type Score } from "./model.ts";

export type Entry = { track: string; note: Note };
export type Change = { start?: number; pitch?: number; length?: number; velocity?: number };
export type Gesture = "move" | "left" | "right";
export function entries(score: Score, ids: Set<string>): Entry[] {
  return score.tracks.flatMap(t => t.notes.filter(n => ids.has(n.id)).map(note => ({track: t.id, note})));
}
export function dragChanges(selected: Entry[], mode: Gesture, delta: number, semitones: number) {
  const changes = new Map<string, Change>();
  for (const {note} of selected) {
    if (mode !== "right") delta = Math.max(delta, -note.start);
    if (mode === "left") delta = Math.min(delta, note.length - 1);
    if (mode === "right") delta = Math.max(delta, 1 - note.length);
    semitones = clamp(semitones, -note.pitch, 127 - note.pitch);
  }
  for (const {note} of selected) {
    changes.set(note.id, mode === "move" ? {start: note.start + delta, pitch: note.pitch + semitones}
      : mode === "left" ? {start: note.start + delta, length: note.length - delta}
      : {length: note.length + delta});
  }
  return changes;
}

export function replaceNotes(score: Score, changes: Map<string, Change | null>, additions: Entry[] = []): Score {
  const tracks = score.tracks.map(t => {
    const extra = additions.filter(e => e.track === t.id);
    if (!extra.length && !t.notes.some(n => changes.has(n.id))) return t;
    const notes = t.notes.filter(n => changes.get(n.id) !== null)
      .map(n => changes.has(n.id) ? {...n, ...changes.get(n.id)} : n);
    notes.push(...extra.map(e => e.note));
    notes.sort(byStart);
    // MIDI note-offs have no note ID. Don't create ambiguously overlapping equal pitches.
    const moved = new Set(extra.map(e => e.note.id));
    for (const [id, patch] of changes)
      if (patch && (patch.start !== undefined || patch.length !== undefined || patch.pitch !== undefined)) moved.add(id);
    const last = new Map<number, Note>();
    for (const n of notes) {
      const prev = last.get(n.pitch);
      if (prev && endOf(prev) > n.start &&
          (moved.has(n.id) || moved.has(prev.id))) {
        throw Error("같은 트랙에서 같은 높이의 음이 겹칩니다. 위치나 길이를 바꿔 주세요.");
      }
      if (!prev || endOf(prev) <= endOf(n)) last.set(n.pitch, n);
    }
    return {...t, notes};
  });
  return {...score, tracks};
}

export type VelocityMode = "relative" | "absolute";
export type VelocityScope = {track: string} | {ids: Set<string>};

export function editVelocity(score: Score, scope: VelocityScope, mode: VelocityMode, value: number): Score {
  if (!Number.isInteger(value)) return score;
  const changes = new Map<string, Change>();
  for (const track of score.tracks) {
    if ("track" in scope && track.id !== scope.track) continue;
    for (const note of track.notes) {
      if ("ids" in scope && !scope.ids.has(note.id)) continue;
      const velocity = clamp(mode === "relative" ? note.velocity + value : value, 1, 127);
      if (velocity !== note.velocity) changes.set(note.id, {velocity});
    }
  }
  return changes.size ? replaceNotes(score, changes) : score;
}
