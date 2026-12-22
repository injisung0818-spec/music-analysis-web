import type { Score, Track } from "./model.ts";
import { quarter, type Measure, type Notation } from "./notation.ts";

export type ExportScore = { score:Score; track:Track; title:string; data:Notation };

export function measureLength(bar:Measure) {
  const nominal = bar.beats * 4 * quarter / bar.denominator;
  const partial = bar.end - bar.start < bar.beats * bar.beatTicks;
  // A meter change cuts short the previous bar. A final rest, by contrast,
  // belongs to the full bar even when the transport ends before it.
  const actual = (bar.end-bar.start)*4*quarter/(bar.denominator*bar.beatTicks);
  const expected = partial ? Math.max(3,Math.round(actual/3)*3) : nominal;
  let sum = 0;
  for (const s of bar.symbols) {
    const written = 4*quarter/s.denominator*(s.dotted ? 1.5 : 1);
    const duration = s.triplet === undefined ? written : written*2/3;
    if (s.offset !== sum || s.units !== duration || !(s.units > 0))
      throw Error(bar.number+"마디의 음가를 확인하세요.");
    sum += s.units; // A chord advances the cursor only once.
  }
  if (sum !== expected) throw Error(bar.number+"마디의 길이가 맞지 않습니다.");
  return {partial, units:sum};
}

export function validateExport({track,data}:ExportScore) {
  if (track.channel === 9) throw Error("GM 드럼은 오선보 출력이 지원되지 않습니다.");
  if (!track.notes.length || !data.measures.length) throw Error("이 트랙에는 출력할 음표가 없습니다.");
  if (data.truncated) throw Error("10,000마디를 초과해 전체 악보를 출력할 수 없습니다.");
  for (const bar of data.measures) measureLength(bar);
}
