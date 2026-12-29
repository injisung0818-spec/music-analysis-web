import { openDB, type DBSchema } from "idb";
import { readProject, type Project } from "./projectFormat.ts";
export type { Project } from "./projectFormat.ts";

const databaseVersion = 1;
export type Listing = Pick<Project, "id" | "name" | "updated" | "jobId">;
interface MidiDB extends DBSchema {
  projects: { key: string; value: unknown };
  titles: { key: string; value: Listing };
  audio: { key: string; value: Blob };
}
let db: ReturnType<typeof openDB<MidiDB>> | undefined;
function open() {
  return db ??= openDB<MidiDB>("music-analysis-midi", databaseVersion, {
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
  return project===undefined ? undefined : readProject(project,id);
}
export async function save(project: Project) {
  const record = readProject(project);
  const { id, name, updated, jobId } = record;
  const tx = (await open()).transaction(["projects", "titles"], "readwrite");
  await Promise.all([tx.objectStore("projects").put(record, id),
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
