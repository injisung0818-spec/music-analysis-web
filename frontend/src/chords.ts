import type { Tempo } from "./midi/tempo.ts";
import type { Chord } from "./types";

export type Segment = Pick<Chord, "label" | "start" | "end">;
export type ChordChange = { index: number; before: Segment; after: Segment };
export type Correction = { tempos?:Tempo[]; bpm?: number; tonality?: string; chords?: ChordChange[] };

const roots: Record<string, number> = { C:0, D:2, E:4, F:5, G:7, A:9, B:11 };
const intervals: Record<string, number[]> = {
  "":[0,4,7], m:[0,3,7], "7":[0,4,7,10], m7:[0,3,7,10], maj7:[0,4,7,11],
  dim:[0,3,6], sus4:[0,5,7], sus2:[0,2,7], aug:[0,4,8], add9:[0,4,7,14],
};

export function pitches(label: string) {
  if (label === "N") return [];
  const match = /^([A-G])([#b]?)(.*)$/.exec(label);
  if (!match || !Object.hasOwnProperty.call(intervals, match[3])) return null;
  const root = roots[match[1]] + (match[2] === "#" ? 1 : match[2] === "b" ? -1 : 0);
  return intervals[match[3]].map(offset => 48 + (root + 12) % 12 + offset);
}

export function chordError(items: Segment[], duration: number) {
  let previous = 0;
  for (const [i, item] of items.entries()) {
    const {label, start, end} = item;
    const prefix = (i + 1) + "번 구간 · ";
    if (typeof label !== "string" || !pitches(label)) return prefix + "코드 이름을 확인하세요.";
    if (!Number.isFinite(start) || !Number.isFinite(end)) return prefix + "시작과 종료 시각을 입력하세요.";
    if (start < 0 || end < 0 || start > duration || end > duration)
      return prefix + "0초부터 곡 끝(" + duration + "초) 사이로 입력하세요.";
    if (end <= start) return prefix + "종료는 시작보다 늦어야 합니다.";
    if (start < previous) return prefix + "앞 구간과 겹칩니다.";
    if (start > previous) return prefix + "앞에 빈 구간이 있습니다.";
    previous = end;
  }
  return previous === duration ? "" : "곡 끝에 빈 구간이 있습니다.";
}

function same(a: Segment, b: Segment) {
  return a.label === b.label && a.start === b.start && a.end === b.end;
}

export function chordChanges(raw: Chord[], draft: Segment[]) {
  const changes: ChordChange[] = [];
  raw.forEach(({label, start, end}, index) => {
    const before = {label, start, end};
    const after = draft[index];
    if (!same(before, after)) changes.push({index, before, after});
  });
  return changes.length ? changes : undefined;
}

// Never attach old indices to a different analysis or apply half of a shared boundary.
export function restoreChords(raw: Chord[], duration: number, changes?: ChordChange[]) {
  if (!Array.isArray(changes) || !changes.length) return raw;
  const result = raw.slice();
  for (const change of changes) {
    if (!change?.before || !change.after || !Number.isInteger(change.index)) return raw;
    const {index, before, after} = change;
    const source = raw[index];
    if (!source || !same(source, before) || result[index] !== source) return raw;
    result[index] = {...source, label:after.label, start:after.start, end:after.end, edited:true,
      uncertain:after.label === source.label ? source.uncertain : false};
  }
  return chordError(result, duration) ? raw : result;
}
