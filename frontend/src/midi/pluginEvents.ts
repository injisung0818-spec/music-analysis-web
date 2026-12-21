export const blockSize = 128;
export const aheadBlocks = 6;
export type Key = { id: number; pitch: number; channel: number; velocity: number; live: boolean };
export type KeyEvent = Key & { frame: number; on: boolean };
type Voice = { note: Key; owners: Map<number, boolean> };

// Keep one sounding key per channel and pitch even for instruments ignoring
// VST note IDs. Live and timeline releases only remove their own claim.
export class PluginEvents {
  private voices = new Map<number, Voice>();
  private queue: KeyEvent[] = [];
  private dirty = false;

  push(event: KeyEvent) {
    if (this.queue.length >= 16384) throw Error("Event queue full");
    this.queue.push(event);
    this.dirty = true;
  }

  resetTimeline() {
    this.queue = this.queue.filter(event => event.live);
    for (const {note, owners} of this.voices.values()) {
      for (const [id, live] of owners) {
        if (!live) this.push({...note, live, id, on:false, velocity:0, frame:0});
      }
    }
  }

  block(frame: number) {
    if (this.dirty) {
      // Preserve live wire order, including a complete tap between two blocks.
      this.queue.sort((a,b) => a.frame - b.frame ||
        (a.live || b.live ? 0 : Number(a.on) - Number(b.on)));
      this.dirty = false;
    }
    const result: KeyEvent[] = [];
    let index = 0;
    while (index < this.queue.length && this.queue[index].frame < frame + blockSize) {
      const event = this.queue[index++];
      const key = event.channel * 128 + event.pitch;
      const voice = this.voices.get(key);
      const offset = Math.max(0, event.frame - frame);
      if (event.on) {
        if (voice) voice.owners.set(event.id, event.live);
        else {
          this.voices.set(key, {note:event, owners:new Map([[event.id, event.live]])});
          result.push({...event, frame:offset});
        }
      } else if (voice?.owners.delete(event.id) && !voice.owners.size) {
        this.voices.delete(key);
        result.push({...event, id:voice.note.id, frame:offset});
      }
    }
    if (index) this.queue.splice(0, index);
    return result;
  }
}

export function packet(generation: number, frame: number, events: KeyEvent[]) {
  if (events.length > 256) throw Error("Block full");
  const view = new DataView(new ArrayBuffer(16 + events.length * 8));
  view.setUint32(0, generation, true);
  view.setBigUint64(4, BigInt(frame), true);
  view.setUint32(12, events.length, true);
  events.forEach((event, i) => {
    const pos = 16 + i * 8;
    view.setUint16(pos, event.frame, true);
    view.setUint8(pos + 2, event.channel);
    view.setUint8(pos + 3, event.pitch);
    view.setUint8(pos + 4, event.velocity);
    view.setUint8(pos + 5, Number(event.on) + 2 * Number(event.live));
    // A key has at most one native voice; ID is stable until its final Off.
    view.setUint16(pos + 6, event.channel * 128 + event.pitch, true);
  });
  return view.buffer;
}

// Convert both tempo-mapped endpoints independently to the context clock.
export function timelineEvents(key: Key, rate:number, latency:number, start:number, end:number): KeyEvent[] {
  const frame = Math.round(start * rate) - latency;
  return [
    {...key, frame, on:true},
    {...key, frame:Math.max(frame + 1, Math.round(end * rate) - latency), on:false, velocity:0},
  ];
}
