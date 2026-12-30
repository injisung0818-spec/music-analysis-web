import { shouldReleasePlugin, type Catalog } from "./plugins";
import { sameTimeline, TrackMixer, TrackStrip } from "./effectGraph";
import { drumPhrase, type DrumBar } from "./drumSteps";
import { beatAt } from "./tempo";
import { PluginRoute, type RouteState, type Ticket } from "./pluginRoute";
import { aheadBlocks, blockSize, timelineEvents } from "./pluginEvents";
import { countIn } from "./recording.ts";
import { listenForNotes } from "./live.ts";
import { durationTicks, endOf, initialProgram, performanceEvents, type Note, type Score, type TimeMap, type Track } from "./model.ts";
import { SampleBank } from "./samples.ts";

export const instruments: Record<number, string> = {
  0: "그랜드 피아노", 4: "일렉트릭 피아노", 11: "비브라폰", 16: "오르간",
  24: "나일론 기타", 25: "어쿠스틱 기타", 27: "클린 기타", 30: "디스토션 기타",
  32: "어쿠스틱 베이스", 33: "일렉트릭 베이스", 38: "신스 베이스", 40: "바이올린",
  48: "스트링", 53: "보컬", 56: "트럼펫", 65: "색소폰", 73: "플루트", 80: "스퀘어 리드", 81: "신스 리드", 89: "패드"
};
export const kits: Record<number, string> = {0:"GM 드럼", 16:"록 드럼", 24:"전자 드럼", 40:"브러시 드럼"};
export type Mix = "midi" | "audio" | "both";

type Point = { time: number; value: number };
type Preview = {
  trackId:string;
  strip:TrackStrip;
  loopTrack?: string;
  sources: Set<()=>void>;
  finished: () => void;
};
type Voice = { drums: boolean; bends: Point[]; pitch: number; level: number; program: number };
type Lane = {
  channel:number;
  id: string;
  notes: Note[]; cursor: number; preload: number; drums: boolean;
  program: Point[]; bends: Point[]; volume: Point[];
};

function laneFor(track: Track, map: TimeMap): Lane {
  const lane: Lane = {channel:track.channel, id: track.id, notes: track.notes, cursor: 0, preload: 0, drums: track.channel === 9,
    program: [], bends: [], volume: []};
  let rpnMSB = 127, rpnLSB = 127, range = 2;
  // Audio uses a post-effects fader. Only the MIDI writer bakes it into CC7.
  for (const {event, tick} of performanceEvents({...track,volume:100})) {
    const time = map.seconds(tick);
    if (event.type === "programChange") lane.program.push({time, value: event.programNumber});
    if (event.type === "controller") {
      if (event.controllerType === 101) rpnMSB = event.value;
      if (event.controllerType === 100) rpnLSB = event.value;
      if (event.controllerType === 6 && !rpnMSB && !rpnLSB) range = event.value;
      if (event.controllerType === 7) lane.volume.push({time, value: event.value / 100});
    }
    if (event.type === "pitchBend") lane.bends.push({time, value: event.value * 100 * range / 8192});
  }
  return lane;
}

function upper(points: Point[], at: number) {
  let low = 0, high = points.length;
  while (low < high) {
    const i = (low + high) >> 1;
    if (points[i].time <= at) low = i + 1;
    else high = i;
  }
  return low;
}

function programAt(lane: Lane, time: number) {
  return lane.program[upper(lane.program, time) - 1]?.value ?? 0;
}

function volumeAt(lane: Lane, time: number) {
  return lane.volume[upper(lane.volume, time) - 1]?.value ?? 1;
}

function bend(detune: AudioParam, lane: Pick<Lane, "bends">, from: number, to: number, at: number) {
  const i = upper(lane.bends, from);
  detune.setValueAtTime(lane.bends[i - 1]?.value ?? 0, at);
  for (let j = i; j < lane.bends.length && lane.bends[j].time < to; j++)
    detune.linearRampToValueAtTime(lane.bends[j].value, at + lane.bends[j].time - from);
}

// Fallback voices for missing recordings and unsupported GM programs.
function voice(program: number): [OscillatorType, number, number, number] {
  if (program === 4) return ["sine", .006, .25, 2100];
  if (program < 8) return ["triangle", .005, .16, 3700];
  if (program < 16) return ["sine", .002, .04, 6000];
  if (program < 24) return ["square", .018, .8, 1800];
  if (program < 32) return [program < 27 ? "triangle" : "sawtooth", .003, program === 30 ? .78 : .18, 900 + 250 * (program - 24)];
  if (program < 40) return [program < 33 ? "triangle" : "square", .005, .54, program < 38 ? 480 : 920];
  if (program < 52) return ["sawtooth", .045, .8, program === 40 ? 4300 : 2000];
  if (program < 56) return ["triangle", .025, .85, 1700];
  if (program < 64) return ["sawtooth", .012, .7, 2900];
  if (program < 72) return ["square", .02, .65, 2200];
  if (program < 80) return ["sine", .018, .9, 5000];
  return [program === 80 ? "square" : "sawtooth", program < 88 ? .008 : .09, .72, program < 88 ? 4000 : 1100];
}

export class Player {
  readonly context:AudioContext;
  private owned:boolean;
  private samples:SampleBank;
  private mixer:TrackMixer;
  private score?:Score;
  private compressor:DynamicsCompressorNode;
  private bus:GainNode;
  private master:GainNode;
  private reference:GainNode;
  private noise:AudioBuffer;
  private sources = new Set<()=>void>();
  private preview?: Preview;
  private detachInput?: () => void;
  private held = new Map<GainNode, string>();
  private liveSources = new Set<()=>void>();
  private timer = 0;
  private preparing = 0;
  private origin = 0;
  private until = 0;
  private recording = false;
  private midiDuration = 0;
  private paused = 0;
  private plugins = new Map<string, {
    route:PluginRoute; first:number; report:(state:RouteState)=>void;
  }>();
  private externalKeys = new Set<{
    target:string; pitch:number; velocity:number; release:(velocity:number)=>void;
  }>();
  private lanes: Lane[] = [];
  private map!: TimeMap;
  private original?: AudioBuffer;
  constructor(output?:GainNode) {
    this.owned = !output;
    this.context = output ? output.context as AudioContext : new AudioContext();
    this.samples = new SampleBank(this.context);
    this.bus = this.context.createGain();
    this.master = this.context.createGain();
    this.reference = this.context.createGain();
    this.noise = this.context.createBuffer(1, this.context.sampleRate, this.context.sampleRate);
    this.mixer = new TrackMixer(this.context,this.bus);
    const compressor = this.compressor = this.context.createDynamicsCompressor();
    this.bus.connect(compressor);
    this.reference.connect(compressor);
    compressor.connect(this.master).connect(output ?? this.context.destination);
    const samples = this.noise.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    this.setMix("midi");
  }

  get playing() { return !!this.timer || !!this.preparing; }
  get time() {
    return this.timer ? Math.max(this.paused, Math.min(this.recording ? Infinity : this.until, this.context.currentTime - this.origin)) : this.paused;
  }

  setVolume(volume: number) {
    const now = this.context.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setTargetAtTime(volume, now, .015);
  }

  setMix(mix: Mix) {
    const now = this.context.currentTime;
    this.reference.gain.setTargetAtTime(mix === "midi" ? 0 : mix === "both" ? .42 : .8, now, .008);
    this.bus.gain.setTargetAtTime(mix === "audio" ? 0 : mix === "both" ? .75 : 1, now, .008);
  }

  setReference(buffer: AudioBuffer) {
    if (this.original===buffer) return buffer.duration;
    this.original = buffer;
    this.until = Math.max(this.midiDuration, buffer.duration);
    if (this.playing) this.start(this.time);
    return buffer.duration;
  }

  configure(score: Score, map: TimeMap) {
    this.mixer.sync(score.tracks);
    const previous = this.score;
    this.score = score;
    const preview = this.preview;
    if (preview) {
      const track = score.tracks.find(t=>t.id===preview.trackId);
      if (track) preview.strip.update(track.effects,preview.loopTrack ? track.volume/100 : 1);
      else this.stopPreview();
    }
    if (previous && this.map===map && previous.end===score.end && sameTimeline(previous.tracks,score.tracks)) return;
    if (!this.preview?.loopTrack || this.map!==map) this.stopPreview();
    this.map = map;
    this.midiDuration = map.seconds(durationTicks(score));
    this.until = Math.max(this.midiDuration, this.original?.duration ?? 0);
    const solo = score.tracks.some(t => t.solo);
    this.lanes = score.tracks
      .filter(t => !t.muted && (!solo || t.solo))
      .map(t => laneFor(t, map));
    if (this.preview?.loopTrack && !this.lanes.some(l=>l.id===this.preview?.loopTrack)) this.stopPreview();
    for (const [id, {route}] of this.plugins) {
      const track = score.tracks.find(t => t.id === id);
      if (track?.plugin?.cid !== route.state.cid || track.events.some(e => e.event.type === "pitchBend") ||
          track.notes.some(n => n.bends.length)) this.disablePlugin(id, false, false);
      else this.pluginVolume(id, route);
    }
    for (const [gate, target] of this.held) {
      const lane = this.lanes.find(item => item.id === target);
      gate.gain.setTargetAtTime(lane ? volumeAt(lane, this.time) : 0, this.context.currentTime, .01);
    }
    if (this.playing) this.start(this.time);
    else void this.samples.ready.then(() => {
      if (!this.playing) this.preload(this.paused);
    });
  }

  private preload(now: number, opening?: Set<Promise<void>>) {
    for (const lane of this.lanes) {
      while (lane.preload < lane.notes.length) {
        const note = lane.notes[lane.preload];
        const start = this.map.seconds(note.start);
        if (start > now + 1.5) break;
        lane.preload++;
        if (this.map.seconds(endOf(note)) <= now || (lane.drums && start < now - .05)) continue;
        const sample = this.samples.request(programAt(lane, start), lane.drums, note.pitch);
        if (sample?.entry.pending && start <= now + .14) opening?.add(sample.entry.pending);
      }
    }
  }

  stopPreview() {
    const preview = this.preview;
    if (!preview) return;
    this.preview = undefined;
    for (const stop of preview.sources) stop();
    preview.strip.close();
    preview.finished();
  }

  // Auditions stay independent of the transport and reference mix.
  private audition(track:Track, finished:()=>void, loop=false):Preview {
    const strip = new TrackStrip(this.context,this.master);
    strip.update(track.effects,loop ? track.volume/100 : 1);
    return {trackId:track.id,loopTrack:loop ? track.id : undefined,strip,sources:new Set(),finished};
  }

  loopDrums(id:string, bar:DrumBar, cursor:(tick:number|null)=>void) {
    const findLane = ()=>this.lanes.find(l=>l.id===id && l.drums);
    let lane = findLane();
    if (!lane) throw Error("드럼 트랙의 음소거·솔로 설정을 확인하세요.");
    const map = this.map;
    let phrase = drumPhrase(map,lane.notes,bar);
    const {start,duration} = phrase;
    if (duration<.05) throw Error("50ms 미만인 마디는 반복할 수 없습니다.");
    this.pause(this.time);
    this.stopPreview();
    const preview = this.audition(this.score!.tracks.find(t=>t.id===id)!,()=>{
      clearInterval(timer);
      cursor(null);
    },true);
    this.preview = preview;
    const stop = ()=>{ if (this.preview===preview) this.stopPreview(); };
    const origin = this.context.currentTime+.04;
    let through = 0;
    const pump = ()=>{
      if (this.preview!==preview) return;
      const current = findLane();
      if (!current) return stop();
      if (current!==lane) {
        lane = current;
        phrase = drumPhrase(map,lane.notes,bar);
      }
      // Schedule on the audio clock across wraps. Do not restart the transport
      // or replay missed cycles after the browser suspends a background tab.
      const now = Math.max(0,this.context.currentTime-origin);
      cursor(map.ticks(start+now%duration));
      const from = Math.max(through,now);
      through = now+.1;
      for (let cycle=Math.floor(from/duration);cycle*duration<through;cycle++) {
        for (const {note,time,stop:end} of phrase.hits) {
          const at = cycle*duration+(time-start);
          if (at>=through) break;
          if (at<from) continue;
          const level = volumeAt(current,time)*note.velocity/127;
          this.sound({drums:true,bends:[],pitch:note.pitch,level,program:programAt(current,time)},
            time,time,end,origin+at,preview.strip.input,preview);
        }
      }
    };
    const timer = window.setInterval(pump,30);
    void this.context.resume().catch(stop);
    pump();
    return stop;
  }

  async previewVoice(track: Track, finished: () => void) {
    this.stopPreview();
    const preview = this.audition(track,finished);
    this.preview = preview;
    const program = track.program ?? initialProgram(track);
    const drums = track.channel === 9;
    const pitches = drums ? [36, 42, 38, 46] : program >= 32 && program < 40 ? [36, 40, 43] : [60, 64, 67];
    try {
      const loading = this.samples.ready.then(() => {
        if (this.preview !== preview) return;
        return Promise.all(pitches.map(p => this.samples.request(program, drums, p)?.entry.pending));
      });
      await Promise.all([this.context.resume(), Promise.race([
        loading, new Promise(resolve => window.setTimeout(resolve, 300))
      ])]);
      // A later click or session change may have cancelled this phrase during decoding.
      if (this.preview !== preview) return;
      const at = this.context.currentTime + .015;
      pitches.forEach((pitch, i) => {
        const duration = drums ? .14 : i === pitches.length - 1 ? .44 : .23;
        const voice = { drums, program, pitch, level: .65, bends: [] };
        this.sound(voice, 0, 0, duration, at + i * (drums ? .2 : .26), preview.strip.input, preview);
      });
    } catch (error) {
      if (this.preview !== preview) return;
      this.stopPreview();
      throw error;
    }
  }

  private pluginVolume(id:string, route:PluginRoute) {
    const lane = this.lanes.find(item => item.id === id);
    const gain = route.gain.gain;
    gain.cancelScheduledValues(0);
    const time = this.time;
    gain.setValueAtTime(lane ? volumeAt(lane, time) : 0, this.context.currentTime);
    if (lane && this.timer) {
      for (const point of lane.volume) {
        if (point.time > time) gain.setValueAtTime(point.value, this.origin + point.time);
      }
    }
  }

  enablePlugin(track:Track, ticket:Ticket, report:(state:RouteState)=>void) {
    const id = track.id;
    if (!track.plugin || this.plugins.has(id)) return;
    const route = new PluginRoute(this.context, track.plugin.cid, state => {
      const entry = this.plugins.get(id);
      if (entry?.route !== route) return;
      if (state.phase === "failed") return this.disablePlugin(id, true);
      if (!state.total) {
        // Already scheduled built-in notes keep their original release.
        entry.first = this.lanes.find(l => l.id === id)?.cursor ?? 0;
        this.pluginVolume(id, route);
      }
      report(state);
    });
    this.plugins.set(id, {route, first:0, report});
    report(route.state);
    route.gain.connect(this.mixer.input(id));
    void route.open(ticket);
  }

  disablePlugin(id:string, failed = false, recover = true) {
    const entry = this.plugins.get(id);
    if (!entry) return;
    this.plugins.delete(id);
    entry.route.close();
    entry.report({...entry.route.state, phase:failed ? "failed" : "idle"});
    const lane = this.lanes.find(l => l.id === id);
    for (const key of this.externalKeys) {
      if (key.target !== id) continue;
      this.externalKeys.delete(key);
      key.release = this.builtinLive(id, key.pitch, key.velocity);
    }
    if (recover && this.timer && lane && entry.route.state.phase === "active") {
      lane.cursor = entry.first;
      this.pump();
    }
  }

  reconcilePlugins(catalog:Catalog) {
    for (const [id,{route}] of this.plugins) {
      if (shouldReleasePlugin(route.state.cid,catalog)) this.disablePlugin(id);
    }
  }

  private get lead() {
    let seconds = 0;
    for (const {route} of this.plugins.values()) {
      if (route.state.phase === "active") seconds = Math.max(seconds,
        ((aheadBlocks + 2) * blockSize + route.state.latency) / this.context.sampleRate + .012);
    }
    return seconds;
  }

  connectInput(input: MIDIInput, target: string) {
    this.detachInput?.();
    const detach = listenForNotes(input, (pitch, velocity) => {
      const lane = this.lanes.find(l => l.id === target);
      const route = this.plugins.get(target)?.route;
      if (!lane || route?.state.phase !== "active" || this.context.state !== "running")
        return this.builtinLive(target, pitch, velocity);
      const note = {id:route.nextId(), channel:lane.channel, pitch, velocity, live:true, frame:0};
      route.key({...note, on:true});
      const key = {target, pitch, velocity, release:(value:number) => route.key({...note, on:false, velocity:value})};
      this.externalKeys.add(key);
      return (_, value) => {
        this.externalKeys.delete(key);
        key.release(value);
      };
    });
    this.detachInput = detach;
    return () => {
      detach();
      if (this.detachInput === detach) this.detachInput = undefined;
    };
  }

  private builtinLive(target:string, pitch:number, velocity:number) {
    // Configured lanes already exclude muted and non-solo tracks.
    const lane = this.lanes.find(item => item.id === target);
    const time = this.time;
    if (!lane || this.context.state !== "running") return () => {};
    const gate = this.context.createGain();
    gate.gain.value = volumeAt(lane, time);
    gate.connect(this.mixer.input(target));
    const voice = { drums: lane.drums, bends: [], program: programAt(lane, time),
      pitch, level: velocity / 127 };
    const source = this.sound(voice, 0, 0, Infinity, this.context.currentTime, gate, undefined, gate);
    if (!source) { gate.disconnect(); return () => {}; }
    this.held.set(gate, target);
    return () => {
      if (!this.held.delete(gate)) return;
      const now = this.context.currentTime;
      gate.gain.setTargetAtTime(0, now, .005);
      source.stop(now + .03);
    };
  }

  private schedule(source: AudioScheduledSourceNode, start: number, stop: number, offset = 0,
    preview?: Preview, gate?: GainNode, ...nodes:AudioNode[]) {
    const sources = gate ? this.liveSources : preview?.sources ?? this.sources;
    const cancel = () => { source.stop(); dispose(); };
    const dispose = () => {
      source.onended = null;
      source.disconnect();
      for (const node of nodes) node.disconnect();
      if (gate) {
        this.held.delete(gate);
        gate.disconnect();
      }
      sources.delete(cancel);
    };
    sources.add(cancel);
    source.onended = () => {
      dispose();
      if (preview && !preview.loopTrack && this.preview === preview && !sources.size) this.stopPreview();
    };
    if (source instanceof AudioBufferSourceNode) source.start(start, offset);
    else source.start(start);
    if (Number.isFinite(stop)) source.stop(stop);
    return source;
  }

  private sound(lane: Voice, start: number, from: number, to: number, at: number, destination:GainNode, preview?: Preview, gate?: GainNode) {
    const ctx = this.context;
    const { pitch, level, program } = lane;
    const gain = ctx.createGain();

    const end = at + Math.max(.008, to - from);
    const sample = this.samples.request(program, lane.drums, pitch);
    const clip = sample?.entry.clip;
    if (sample && clip) {
      const source = ctx.createBufferSource();
      source.buffer = clip.buffer;
      source.playbackRate.value = sample.rate;
      if (!lane.drums) bend(source.detune, lane, from, to, at);
      let offset = clip.offset + (from - start) * sample.rate;
      if (clip.loopEnd) {
        source.loop = true;
        source.loopStart = clip.loopStart;
        source.loopEnd = clip.loopEnd;
        if (offset >= clip.loopEnd) offset = clip.loopStart + (offset - clip.loopStart) % (clip.loopEnd - clip.loopStart);
      } else if (offset >= clip.buffer.duration) return;
      const peak = level * sample.gain;
      const release = lane.drums ? .12 : .05;
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(peak, at + .001);
      if (!gate) {
        gain.gain.setValueAtTime(peak, end);
        gain.gain.linearRampToValueAtTime(0, end + release);
      }
      source.connect(gain).connect(destination);
      return this.schedule(source, at, end + release, offset, preview, gate, gain);
    }
    const filter = ctx.createBiquadFilter();
    filter.connect(gain).connect(destination);
    if (lane.drums) {
      const electronic = program === 24, brush = program === 40, rock = program === 16;
      const kick = pitch === 35 || pitch === 36;
      const snare = [37,38,39,40].includes(pitch);
      const tom = [41,43,45,47,48,50].includes(pitch);
      const decay = kick || tom ? .18 : pitch === 42 ? .055 : .27;
      const tail = Math.min(end + (brush ? .12 : .04), at + decay * (electronic ? .68 : rock ? 1.4 : 1));
      gain.gain.setValueAtTime(Math.max(.00001, level * (kick ? .42 : .23)), at);
      gain.gain.exponentialRampToValueAtTime(.0001, tail);
      filter.type = kick || tom ? "lowpass" : "highpass";
      filter.frequency.value = (kick ? 500 : snare ? 850 : tom ? 1400 : 5700) *
        (brush ? 1.45 : electronic ? 1.2 : rock ? .65 : 1);
      if (kick || tom) {
        const drum = ctx.createOscillator();
        drum.type = electronic ? "triangle" : "sine";
        drum.frequency.setValueAtTime(kick ? 150 : 240 + (pitch - 41) * 20, at);
        drum.frequency.exponentialRampToValueAtTime(kick ? 46 : 92 + (pitch - 41) * 14, at + .07);
        drum.connect(filter);
        return this.schedule(drum, at, tail, 0, preview, gate, filter, gain);
      } else {
        const noise = ctx.createBufferSource();
        noise.buffer = this.noise;
        noise.connect(filter);
        return this.schedule(noise, at, tail, 0, preview, gate, filter, gain);
      }
    }
    const [type, rise, sustain, cutoff] = voice(program);
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.value = 440 * 2 ** ((pitch - 69) / 12);
    bend(osc.detune, lane, from, to, at);
    filter.frequency.value = cutoff;
    const peak = Math.max(.00001, level * (type === "square" ? .085 : .14));
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(peak, Math.min(at + rise, end));
    if (gate) gain.gain.setTargetAtTime(peak * sustain, at + rise, .35);
    else {
      gain.gain.exponentialRampToValueAtTime(peak * sustain, end);
      gain.gain.linearRampToValueAtTime(0, end + .035);
    }
    osc.connect(filter);
    return this.schedule(osc, at, end + .04, 0, preview, gate, filter, gain);
  }

  private metronome = false;
  private nextClick = 0;

  setMetronome(enabled:boolean) {
    this.metronome = enabled;
    if (enabled && this.timer) this.nextClick = beatAt(this.map,this.map.ticks(this.time)).start;
  }

  private click(at:number, accent:boolean) {
    const click = this.context.createOscillator();
    click.frequency.value = accent ? 1200 : 800;
    const gain = this.context.createGain();
    gain.gain.setValueAtTime(.13, at);
    gain.gain.exponentialRampToValueAtTime(.0001, at + .055);
    click.connect(gain).connect(this.master);
    this.schedule(click, at, at + .06, 0, undefined, undefined, gain);
  }

  private pump = () => {
    const now = this.time;
    if (!this.recording && now >= this.until) { this.pause(0); return; }
    if (this.metronome) {
      if (this.map.seconds(this.nextClick)<now-.15) this.nextClick = beatAt(this.map,this.map.ticks(now)).start;
      while (this.map.seconds(this.nextClick)<=now+.14) {
        const at = this.map.seconds(this.nextClick);
        const beat = beatAt(this.map,this.nextClick);
        if (at>=now-.005 && (this.recording || at<this.until)) this.click(this.origin+at,beat.beat===1);
        this.nextClick = beat.next;
      }
    }
    this.preload(now);
    for (const lane of this.lanes) {
      while (lane.cursor < lane.notes.length) {
        const note = lane.notes[lane.cursor];
        const start = this.map.seconds(note.start);
        if (start > now + .14) break;
        lane.cursor++;
        const end = this.map.seconds(endOf(note));
        if (end <= now || (lane.drums && start < now - .05)) continue;
        const from = Math.max(now, start);
        const route = this.plugins.get(lane.id)?.route;
        if (route?.state.phase === "active") {
          const key = {id:route.nextId(), pitch:note.pitch, velocity:note.velocity, channel:lane.channel, live:false};
          for (const event of timelineEvents(key, this.context.sampleRate, route.state.latency,
            this.origin + from, this.origin + end)) route.key(event);
          continue;
        }
        const level = volumeAt(lane, from) * note.velocity / 127;
        const voice = { drums: lane.drums, bends: lane.bends, pitch: note.pitch, level, program: programAt(lane, start) };
        this.sound(voice, start, from, end, this.origin + from,this.mixer.input(lane.id));
      }
    }
  };

  start(position: number) {
    if (position >= this.until) position = 0;
    this.pause(position);
    for (const lane of this.lanes) lane.cursor = lane.preload = 0;
    // Both the reference and MIDI start on the same clock, even on a cold cache.
    // A slow or missing sample must never hold up transport indefinitely.
    const begin = () => {
      if (this.preparing !== request) return;
      window.clearTimeout(request);
      this.preparing = 0;
      this.begin(position);
    };
    const request = window.setTimeout(begin, 300);
    this.preparing = request;
    void this.samples.ready.then(() => {
      if (this.preparing !== request) return;
      const opening = new Set<Promise<void>>();
      this.preload(position, opening);
      void Promise.all(opening).then(begin);
    });
  }

  startRecording(position: number, bars: number) {
    this.pause(position);
    this.stopPreview();
    this.recording = true;
    for (const lane of this.lanes) lane.cursor = lane.preload = 0;
    const { beats, interval } = countIn(this.map, position, bars);
    const first = this.context.currentTime + Math.max(this.lead, beats ? .024 : 0);
    for (let i = 0; i < beats; i++) {
      const at = first + i * interval;
      this.click(at,i % (beats / bars) === 0);
    }
    const downbeat = first + beats * interval;
    this.begin(position, downbeat);
    // A retrigger closes and opens notes at exactly the same event timestamp.
    let previousStamp = -1;
    let previousPosition = 0;
    return {
      remaining: () => Math.max(0, Math.min(beats, Math.ceil((downbeat - this.context.currentTime) / interval))),
      positionAt: (stamp: number) => {
        if (stamp !== previousStamp) {
          previousStamp = stamp;
          previousPosition = this.context.currentTime - this.origin + (stamp - performance.now()) / 1000;
        }
        return previousPosition;
      },
    };
  }

  private begin(position: number, at = this.context.currentTime + Math.max(.024, this.lead)) {
    this.origin = at - position;
    this.nextClick = beatAt(this.map,this.map.ticks(position)).start;
    if (this.original && position < this.original.duration) {
      const source = this.context.createBufferSource();
      source.buffer = this.original;
      source.connect(this.reference);
      this.schedule(source, this.origin + position, this.origin + this.original.duration, position);
    }
    this.timer = window.setInterval(this.pump, 30);
    for (const [id, {route}] of this.plugins) this.pluginVolume(id, route);
    this.pump();
  }

  pause(position: number) {
    if (this.preview?.loopTrack) this.stopPreview();
    this.recording = false;
    clearTimeout(this.preparing);
    this.preparing = 0;
    if (this.timer) this.mixer.clearTails();
    clearInterval(this.timer);
    this.timer = 0;
    this.paused = position;
    for (const [id, entry] of this.plugins) {
      entry.first = 0;
      entry.route.reset();
      this.pluginVolume(id, entry.route);
    }
    for (const stop of this.sources) stop();
  }

  close() {
    this.detachInput?.();
    for (const stop of this.liveSources) stop();
    this.stopPreview();
    this.mixer.close();
    this.pause(0);
    for (const {route} of this.plugins.values()) route.close();
    this.plugins.clear();
    this.lanes = [];
    this.score = undefined;
    this.bus.disconnect();
    this.reference.disconnect();
    this.compressor.disconnect();
    this.samples.close();
    this.master.disconnect();
    if (this.owned) void this.context.close();
  }
}
