import { readEffects, type Effects } from "./effects.ts";
import type { Track } from "./model.ts";

// Reuse the same locally synthesized stereo room response across tracks.
const rooms = new WeakMap<BaseAudioContext,AudioBuffer>();
function room(ctx:BaseAudioContext) {
  const cached = rooms.get(ctx);
  if (cached) return cached;
  const buffer = ctx.createBuffer(2,Math.round(ctx.sampleRate*1.6),ctx.sampleRate);
  let seed = 12345;
  for (let c=0;c<2;c++) {
    const data = buffer.getChannelData(c);
    for (let i=0;i<data.length;i++) {
      seed = (Math.imul(seed,1664525)+1013904223)>>>0;
      data[i] = (seed/2147483648-1)*(1-i/data.length)**3;
    }
  }
  rooms.set(ctx,buffer);
  return buffer;
}

function smooth(param:AudioParam, value:number, now:number) {
  param.cancelScheduledValues(now);
  param.setTargetAtTime(value,now,.008);
}

type Branch<T> = { nodes:AudioNode[]; update:(values:T,now:number)=>void };

// Fixed endpoints let held keys and AudioWorklets survive bypass changes.
// Crossfade before releasing the expensive branch. A rapid re-enable reuses it.
class Stage<T> {
  readonly input:GainNode;
  private dry:GainNode;
  private branch?:Branch<T> & {wet:GainNode};
  private timer?:ReturnType<typeof setTimeout>;
  private ctx:BaseAudioContext;
  private output:AudioNode;
  private create:()=>Branch<T>;
  constructor(ctx:BaseAudioContext, output:AudioNode, create:()=>Branch<T>) {
    this.ctx = ctx;
    this.output = output;
    this.create = create;
    this.input = ctx.createGain();
    this.dry = ctx.createGain();
    this.input.connect(this.dry).connect(output);
  }

  set(values:T, mix:number) {
    if (!this.branch && !mix) return;
    if (!this.branch) {
      const wet = this.ctx.createGain();
      wet.gain.value = 0;
      const branch = this.create();
      let source:AudioNode = this.input;
      for (const node of branch.nodes) source = source.connect(node);
      source.connect(wet).connect(this.output);
      this.branch = {...branch,wet};
    }
    const now = this.ctx.currentTime;
    clearTimeout(this.timer);
    this.branch.update(values,now);
    smooth(this.dry.gain,1-mix,now);
    smooth(this.branch.wet.gain,mix,now);
    if (!mix) this.timer = setTimeout(()=>this.release(),100);
  }

  release() {
    clearTimeout(this.timer);
    if (!this.branch) return;
    this.input.disconnect(this.branch.nodes[0]);
    for (const node of this.branch.nodes) node.disconnect();
    this.branch.wet.disconnect();
    this.branch = undefined;
  }

  close() {
    this.release();
    this.input.disconnect();
    this.dry.disconnect();
  }
}

export class TrackStrip {
  readonly input:GainNode;
  private fader:GainNode;
  private eq:Stage<Effects["eq"]>;
  private compressor:Stage<Effects["compressor"]>;
  private reverb:Stage<Effects["reverb"]>;
  private settings?:Effects;
  private level?:number;

  private ctx:BaseAudioContext;
  constructor(ctx:BaseAudioContext, output:AudioNode) {
    this.ctx = ctx;
    this.fader = ctx.createGain();
    this.fader.connect(output);
    this.reverb = new Stage(ctx,this.fader,()=>{
      const tone = ctx.createBiquadFilter();
      tone.type = "lowpass";
      const convolver = ctx.createConvolver();
      convolver.buffer = room(ctx);
      return {nodes:[tone,convolver],update:(v,t)=>smooth(tone.frequency,Math.min(v.tone,ctx.sampleRate/2),t)};
    });
    this.compressor = new Stage(ctx,this.reverb.input,()=>{
      const node = ctx.createDynamicsCompressor();
      return {nodes:[node],update:(v,t)=>{
        smooth(node.threshold,v.threshold,t);
        smooth(node.ratio,v.ratio,t);
        smooth(node.attack,v.attack/1000,t);
        smooth(node.release,v.release/1000,t);
      }};
    });
    this.eq = new Stage(ctx,this.compressor.input,()=>{
      const filter = (type:BiquadFilterType,hz:number)=>{
        const node = ctx.createBiquadFilter();
        node.type = type;
        node.frequency.value = Math.min(hz,ctx.sampleRate/2);
        return node;
      };
      const low = filter("lowshelf",200), mid = filter("peaking",1000), high = filter("highshelf",5000);
      return {nodes:[low,mid,high],update:(v,t)=>{
        smooth(low.gain,v.low,t);
        smooth(mid.gain,v.mid,t);
        smooth(high.gain,v.high,t);
      }};
    });
    this.input = this.eq.input;
  }

  update(settings:Effects|undefined, level:number) {
    if (this.level===undefined) this.fader.gain.value = level;
    else if (this.level!==level) smooth(this.fader.gain,level,this.ctx.currentTime);
    this.level = level;
    if (settings===this.settings) return;
    this.settings = settings;
    const {eq,compressor,reverb} = readEffects(settings);
    this.eq.set(eq,Number(eq.enabled));
    this.compressor.set(compressor,Number(compressor.enabled));
    this.reverb.set(reverb,reverb.enabled ? reverb.mix/100 : 0);
  }

  clearTail() {
    if (!this.settings?.reverb?.enabled) return;
    this.reverb.release();
    const {reverb} = readEffects(this.settings);
    this.reverb.set(reverb,reverb.mix/100);
  }

  close() {
    this.eq.close();
    this.compressor.close();
    this.reverb.close();
    this.fader.disconnect();
  }
}

export class TrackMixer {
  private strips = new Map<string,TrackStrip>();
  private ctx:BaseAudioContext;
  private bus:AudioNode;
  constructor(ctx:BaseAudioContext, bus:AudioNode) {
    this.ctx = ctx;
    this.bus = bus;
  }

  sync(tracks:Track[]) {
    const solo = tracks.some(t=>t.solo);
    const present = new Set<string>();
    for (const track of tracks) {
      present.add(track.id);
      let strip = this.strips.get(track.id);
      if (!strip) {
        strip = new TrackStrip(this.ctx,this.bus);
        this.strips.set(track.id,strip);
      }
      const muted = track.muted || (solo && !track.solo);
      strip.update(muted ? undefined : track.effects,muted ? 0 : track.volume/100);
    }
    for (const [id,strip] of this.strips) {
      if (present.has(id)) continue;
      strip.close();
      this.strips.delete(id);
    }
  }

  input(id:string) { return this.strips.get(id)!.input; }
  clearTails() { for (const strip of this.strips.values()) strip.clearTail(); }
  close() {
    for (const strip of this.strips.values()) strip.close();
    this.strips.clear();
  }
}

// Only fader and effect edits can skip rebuilding the scheduler's lanes.
export function sameTimeline(previous:Track[], next:Track[]) {
  return previous.length===next.length && next.every((t,i)=>{
    const old = previous[i];
    return t.id===old.id && t.notes===old.notes && t.events===old.events &&
      t.program===old.program && t.channel===old.channel && t.muted===old.muted &&
      t.solo===old.solo && t.plugin===old.plugin;
  });
}
