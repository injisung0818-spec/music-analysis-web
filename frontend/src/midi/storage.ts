import { openDB, type DBSchema } from "idb";
import { ProjectFormatError, readProject, type Project } from "./projectFormat.ts";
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
    },
    blocking(_current,_next,event) {
      (event.target as IDBDatabase).close();
      db = undefined;
    },
    terminated() { db = undefined; }
  }).catch(error=>{
    db = undefined; // A failed open must not poison retries in this session.
    throw error;
  });
}
export const jobKey = (id: string) => "job:" + id;
export async function recent() {
  const titles = await (await open()).getAll("titles");
  return titles.filter(t=>t && typeof t.id==="string" && typeof t.name==="string" && Number.isFinite(t.updated))
    .sort((a, b) => b.updated - a.updated);
}
export async function load(id: string):Promise<Project|undefined> {
  let project:unknown;
  try { project = await (await open()).get("projects", id); }
  catch { throw Error("브라우저 저장소에서 프로젝트를 읽지 못했습니다. 사이트 저장 권한을 확인하고 다시 열어 주세요."); }
  return project===undefined ? undefined : readProject(project,id);
}
export async function save(project: Project, pendingAudio?: Blob) {
  const record = readProject(project);
  const { id, name, updated, jobId } = record;
  const tx = (await open()).transaction(["projects", "titles", "audio"], "readwrite");
  try {
    const projects = tx.objectStore("projects");
    // A different tab may have upgraded this record since we opened it.
    const existing = await projects.get(id);
    if (existing!==undefined) readProject(existing,id);
    await projects.put(record,id);
    await tx.objectStore("titles").put({id,name,updated,jobId},id);
    // An ordinary score save must leave any existing reference or upload intact.
    if (pendingAudio) await tx.objectStore("audio").put(pendingAudio,id);
    await tx.done;
  } catch (error) {
    // A synchronous put failure does not automatically abort earlier writes.
    try { tx.abort(); } catch { /* A failed request may already have aborted it. */ }
    await tx.done.catch(()=>undefined);
    throw error;
  }
}

export function saveFailure(error:unknown) {
  const reason = error instanceof ProjectFormatError ? error.message :
    error instanceof DOMException && error.name==="QuotaExceededError"
      ? "브라우저 저장 공간이 부족합니다. 공간을 확보한 뒤 다시 저장하세요."
      : "브라우저 저장소에 쓰지 못했습니다. 사이트 저장 권한과 남은 공간을 확인하세요.";
  return "저장 실패 · "+reason+" 현재 편집은 이 화면에 남아 있습니다. 닫기 전에 다시 저장하거나 MIDI를 내려받으세요.";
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
