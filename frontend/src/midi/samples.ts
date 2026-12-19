type Voice = { roots: number[]; gain: number; loop: boolean };
type Clip = { buffer: AudioBuffer; offset: number; loopStart: number; loopEnd: number };
type Entry = { pending?: Promise<void>; clip?: Clip };

const directory = "/midi-samples/";
const maxClips = 64;

function prepareClip(buffer: AudioBuffer, drums: boolean, sustain: boolean): Clip {
  const rate = buffer.sampleRate;
  const clip = { buffer, offset: 0, loopStart: 0, loopEnd: 0 };
  if (drums) {
    // The kit has MP3 padding before the transient. Leave 1 ms for the attack.
    const data = buffer.getChannelData(0);
    const limit = Math.min(data.length, Math.floor(rate * .05));
    for (let i = 0; i < limit; i++) {
      if (Math.abs(data[i]) > .01) {
        clip.offset = Math.max(0, i / rate - .001);
        break;
      }
    }
  } else if (sustain && buffer.duration > 1) {
    // Blend the end into the audio immediately preceding the loop start.
    // Keep the original attack and avoid the rendered note's release.
    const start = Math.floor(buffer.length * .4);
    const end = Math.floor(buffer.length * .85);
    const fade = Math.round(rate * .05);
    for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
      const data = buffer.getChannelData(channel);
      for (let i = 0; i < fade; i++) {
        const t = (i + 1) / fade;
        data[end - fade + i] = data[end - fade + i] * (1 - t) + data[start - fade + i] * t;
      }
    }
    clip.loopStart = start / rate;
    clip.loopEnd = end / rate;
  }
  return clip;
}

export class SampleBank {
  private voices: Record<string, Voice> = {};
  private cache = new Map<string, Entry>();
  private controller = new AbortController();
  readonly ready: Promise<void>;
  private context: AudioContext;

  constructor(context: AudioContext) {
    this.context = context;
    this.ready = this.loadIndex();
  }

  private async loadIndex() {
    try {
      const res = await fetch(directory + "index.json", { signal: this.controller.signal });
      if (res.ok) this.voices = await res.json() ?? {};
    } catch { /* The editor can run with just the built-in synth. */ }
  }

  private async load(file: string, drums: boolean, loop: boolean, entry: Entry) {
    try {
      const res = await fetch(directory + file, { signal: this.controller.signal });
      if (!res.ok) return;
      const buffer = await this.context.decodeAudioData(await res.arrayBuffer());
      entry.clip = prepareClip(buffer, drums, loop);
    } catch { /* A failed sample stays on the synth while cached. */ }
    finally { entry.pending = undefined; }
  }

  // Used by both lookahead and playback. Only the standard kit has recordings.
  request(program: number, drums: boolean, pitch: number) {
    if (drums && program !== 0) return;
    const id = drums ? "drums" : program;
    const voice = this.voices[id];
    if (!voice?.roots?.length) return;
    const root = drums ? pitch : Math.max(24, Math.round(pitch / 4) * 4);
    if (Math.abs(pitch - root) > 3 || !voice.roots.includes(root)) return;
    const file = id + "-" + root + ".mp3";
    let entry = this.cache.get(file);
    if (entry) {
      this.cache.delete(file);
    } else {
      if (this.cache.size >= maxClips) {
        // Keep in-flight decodes shared, even for very dense imported scores.
        for (const [key, item] of this.cache) {
          if (!item.pending) { this.cache.delete(key); break; }
        }
        if (this.cache.size >= maxClips) return;
      }
      entry = {};
      entry.pending = this.load(file, drums, voice.loop, entry);
    }
    this.cache.set(file, entry);
    return { entry, gain: voice.gain, rate: 2 ** ((pitch - root) / 12) };
  }

  close() {
    this.controller.abort();
    this.cache.clear();
  }
}
