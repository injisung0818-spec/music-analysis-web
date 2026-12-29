import { readEffects } from "./effects";
import { openDB, type DBSchema } from "idb";
import type { Score } from "./model";

export interface Project {
  id: string;
  name: string;
  original: Score;
  edit: Score;
  updated: number;
  jobId?: string;
}
export type Listing = Pick<Project, "id" | "name" | "updated" | "jobId">;
interface MidiDB extends DBSchema {
  projects: { key: string; value: Project };
  titles: { key: string; value: Listing };
  audio: { key: string; value: Blob };
}
let db: ReturnType<typeof openDB<MidiDB>> | undefined;
function open() {
  return db ??= openDB<MidiDB>("music-analysis-midi", 1, {
    upgrade(database) {
      database.createObjectStore("projects");
      database.createObjectStore("titles");
      database.createObjectStore("audio");
    }
  });
}
export const jobKey = (id: string) => "job:" + id;
export async function recent() {
  const titles = await (await open()).getAll("titles");
  return titles.sort((a, b) => b.updated - a.updated);
}
export async function load(id: string):Promise<Project|undefined> {
  const project = await (await open()).get("projects", id);
  if (!project) return;
  // Keep v1 records and original MIDI untouched. Hydrate only the editable copy.
  const tracks = project.edit.tracks.map(track=>({...track,effects:readEffects(track.effects)}));
  return {...project,edit:{...project.edit,tracks}};
}
export async function save(project: Project) {
  const { id, name, updated, jobId } = project;
  const tx = (await open()).transaction(["projects", "titles"], "readwrite");
  await Promise.all([tx.objectStore("projects").put(project, id),
    tx.objectStore("titles").put({id, name, updated, jobId}, id), tx.done]);
}
export async function saveAudio(id: string, file: Blob) {
  await (await open()).put("audio", file, id);
}
export async function loadAudio(id: string) {
  return (await open()).get("audio", id);
}
export async function removeProject(id: string) {
  const tx = (await open()).transaction(["projects", "titles", "audio"], "readwrite");
  await Promise.all([tx.objectStore("projects").delete(id), tx.objectStore("titles").delete(id),
    tx.objectStore("audio").delete(id), tx.done]);
}
