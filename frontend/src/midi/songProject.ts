import { projectFormatVersion } from "./projectFormat";
import { seedTiming } from "./analysisTiming";
import { assetUrl } from "../api";
import type { Analysis } from "../types";
import type { Correction } from "../chords";
import { backingScore } from "./accompaniment";
import { decodeMidi, type Score } from "./model";
import { jobKey, load, type Project } from "./storage";

export type Generation = {project:Project; score:Score; trackId:string; position:number};
export type OpenGeneration = (generation:Generation) => void;

export async function songProject(raw:Analysis, edit?:Correction): Promise<Project> {
  const id = jobKey(raw.job_id);
  // A failed read must never silently replace an existing local edit.
  const stored = await load(id);
  if (stored) return stored;
  let original:Score, initial:Score;
  if (raw.all_midi_url) {
    const response = await fetch(assetUrl(raw.all_midi_url)!);
    if (!response.ok) throw Error("분석 MIDI를 불러올 수 없습니다.");
    original = decodeMidi(await response.arrayBuffer());
    initial = seedTiming(original,raw,edit);
  } else {
    original = backingScore(raw);
    initial = edit ? backingScore(raw,edit) : original;
  }
  return {formatVersion:projectFormatVersion, id, jobId:raw.job_id, name:raw.original_filename, original, edit:initial, updated:0};
}
