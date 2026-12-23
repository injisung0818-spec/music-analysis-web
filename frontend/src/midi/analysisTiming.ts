import type { Analysis } from "../types.ts";
import type { Correction } from "../chords.ts";
import { timeMap, type Score } from "./model.ts";
import { applyTiming, readTiming, tempoEvents, type Tempo } from "./tempo.ts";

export function analysisTempos(raw:Analysis, edit?:Correction):Tempo[] {
  if (edit?.tempos) return edit.tempos;
  if (edit?.bpm) return [{at:0,bpm:edit.bpm}];
  const points = new Map([[0,raw.bpm || 120]]);
  for (const {start,bpm} of raw.tempo_segments ?? []) {
    if (start>=0 && start<raw.duration && bpm>0) points.set(start,bpm);
  }
  return Array.from(points,([at,bpm])=>({at,bpm})).sort((a,b)=>a.at-b.at);
}

export function analysisClock(raw:Analysis|null,edit?:Correction) {
  // Old browser corrections may be outside the MIDI tempo range.
  try { return timeMap(960,raw ? tempoEvents(960,analysisTempos(raw,edit),true) : []); }
  catch { return timeMap(960,[]); }
}

export function seedTiming(original:Score,raw:Analysis,edit?:Correction) {
  if (!edit?.tempos && !edit?.bpm && !raw.tempo_segments?.length) return original;
  return applyTiming(original,{tempos:analysisTempos(raw,edit),meters:readTiming(original,true).meters},true);
}
