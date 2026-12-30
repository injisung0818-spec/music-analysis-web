import { loadAudio, saveAudio } from "./storage.ts";

type Decode = (data:ArrayBuffer)=>Promise<AudioBuffer>;
export type Reference =
  | {status:"missing"|"unreadable"; buffer?:undefined}
  | {status:"stored"|"linked"|"stem"; buffer:AudioBuffer};

export async function decodeReference(blob:Blob, decode:Decode) {
  if (!(blob instanceof Blob) || !blob.size) throw Error("비어 있거나 읽을 수 없는 음원입니다.");
  const data = await blob.arrayBuffer();
  const buffer = await decode(data);
  if (!Number.isFinite(buffer.duration) || buffer.duration<=0 || !buffer.length || !buffer.numberOfChannels)
    throw Error("재생할 오디오가 없습니다.");
  return buffer;
}

export async function restoreReference(id:string, decode:Decode):Promise<Reference> {
  try {
    const blob = await loadAudio(id);
    if (blob===undefined) return {status:"missing"};
    // Older records may be plain Blobs without a filename or MIME type.
    return {status:"stored",buffer:await decodeReference(blob,decode)};
  } catch {
    return {status:"unreadable"};
  }
}

export async function reconnectReference(savedId:string|undefined, file:File, decode:Decode, current:()=>boolean) {
  if (!/\.(wav|mp3)$/i.test(file.name) && !file.type.startsWith("audio/"))
    throw Error("오디오 파일을 선택하세요. WAV 또는 MP3를 권장합니다.");
  let buffer:AudioBuffer;
  try {
    // Do not rely solely on the extension or the browser's file picker.
    const header = new Uint8Array(await file.slice(0,12).arrayBuffer());
    const tag = String.fromCharCode(...header);
    if (/\.wav$/i.test(file.name) && (!/^(RIFF|RF64|RIFX)/.test(tag) || tag.slice(8)!=="WAVE"))
      throw Error();
    if (/\.mp3$/i.test(file.name) && !tag.startsWith("ID3") &&
        !(header[0]===0xff && (header[1]&0xe0)===0xe0)) throw Error();
    buffer = await decodeReference(file,decode);
  } catch {
    throw Error("음원 형식이나 내용을 읽을 수 없습니다. 재생 가능한 WAV 또는 MP3를 선택하세요.");
  }
  if (!current()) return;
  // A newly imported file has an ID but no persistent project to own this Blob.
  if (savedId===undefined) return buffer;
  try { await saveAudio(savedId,file); }
  catch { throw Error("음원 저장 실패 · 기존 연결을 유지합니다. 브라우저 저장 공간과 권한을 확인하세요."); }
  if (current()) return buffer;
}
