import { durationTicks, endOf, performanceEvents, type Note, type Score, type TimeMap, type Track } from "./model";

export const instruments: Record<number, string> = {
  0: "그랜드 피아노", 4: "일렉트릭 피아노", 11: "비브라폰", 16: "오르간",
  24: "나일론 기타", 25: "어쿠스틱 기타", 27: "클린 기타", 30: "디스토션 기타",
  32: "어쿠스틱 베이스", 33: "일렉트릭 베이스", 38: "신스 베이스", 40: "바이올린",
  48: "스트링", 53: "보컬", 56: "트럼펫", 65: "색소폰", 73: "플루트", 80: "스퀘어 리드", 81: "신스 리드", 89: "패드"
};
export const kits: Record<number, string> = {0:"GM 드럼", 16:"록 드럼", 24:"전자 드럼", 40:"브러시 드럼"};
export type Mix = "midi" | "audio" | "both";

type Point = { time: number; value: number };
type Lane = {
  notes: Note[]; cursor: number; drums: boolean;
  program: Point[]; bends: Point[]; volume: Point[];
};

function laneFor(track: Track, map: TimeMap): Lane {
  const lane: Lane = {notes: track.notes, cursor: 0, drums: track.channel === 9,
    program: [], bends: [], volume: []};
  let rpnMSB = 127, rpnLSB = 127, range = 2;
  for (const {event, tick} of performanceEvents(track)) {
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

// Web Audio voices. The spectrum and envelope vary by GM family, without network samples.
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
  readonly context = new AudioContext();
  private bus = this.context.createGain();
  private master = this.context.createGain();
  private reference = this.context.createGain();
  private noise = this.context.createBuffer(1, this.context.sampleRate, this.context.sampleRate);
  private sources = new Set<AudioScheduledSourceNode>();
  private timer = 0;
  private origin = 0;
  private until = 0;
  private midiDuration = 0;
  private paused = 0;
  private lanes: Lane[] = [];
  private map!: TimeMap;
  private original?: AudioBuffer;
  constructor() {
    const compressor = this.context.createDynamicsCompressor();
    this.bus.connect(compressor);
    this.reference.connect(compressor);
    compressor.connect(this.master).connect(this.context.destination);
    const samples = this.noise.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    this.setMix("midi");
  }

  get playing() { return !!this.timer; }
  get time() {
    return this.playing ? Math.max(0, Math.min(this.until, this.context.currentTime - this.origin)) : this.paused;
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

  async setReference(blob: Blob) {
    const buffer = await this.context.decodeAudioData(await blob.arrayBuffer());
    this.original = buffer;
    this.until = Math.max(this.midiDuration, buffer.duration);
    if (this.playing) this.start(this.time);
    return buffer.duration;
  }

  configure(score: Score, map: TimeMap) {
    this.map = map;
    this.midiDuration = map.seconds(durationTicks(score));
    this.until = Math.max(this.midiDuration, this.original?.duration ?? 0);
    const solo = score.tracks.some(t => t.solo);
    this.lanes = score.tracks
      .filter(t => !t.muted && (!solo || t.solo))
      .map(t => laneFor(t, map));
    if (this.playing) this.start(this.time);
  }

  private schedule(source: AudioScheduledSourceNode, start: number, stop: number, offset = 0) {
    this.sources.add(source);
    source.onended = () => { source.disconnect(); this.sources.delete(source); };
    if (source instanceof AudioBufferSourceNode) source.start(start, offset);
    else source.start(start);
    source.stop(stop);
  }

  private sound(lane: Lane, note: Note, from: number, to: number, at: number) {
    const ctx = this.context;
    const pitch = note.pitch;
    const level = (lane.volume[upper(lane.volume, from) - 1]?.value ?? 1) * note.velocity / 127;
    const gain = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.connect(gain).connect(this.bus);
    const end = at + Math.max(.008, to - from);
    const program = lane.program[upper(lane.program, this.map.seconds(note.start)) - 1]?.value ?? 0;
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
        this.schedule(drum, at, tail);
      } else {
        const noise = ctx.createBufferSource();
        noise.buffer = this.noise;
        noise.connect(filter);
        this.schedule(noise, at, tail);
      }
      return;
    }
    const [type, rise, sustain, cutoff] = voice(program);
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.value = 440 * 2 ** ((pitch - 69) / 12);
    const i = upper(lane.bends, from);
    osc.detune.setValueAtTime(lane.bends[i - 1]?.value ?? 0, at);
    for (let j = i; j < lane.bends.length && lane.bends[j].time < to; j++)
      osc.detune.linearRampToValueAtTime(lane.bends[j].value, at + lane.bends[j].time - from);
    filter.frequency.value = cutoff;
    const peak = Math.max(.00001, level * (type === "square" ? .085 : .14));
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(peak, Math.min(at + rise, end));
    gain.gain.exponentialRampToValueAtTime(peak * sustain, end);
    gain.gain.linearRampToValueAtTime(0, end + .035);
    osc.connect(filter);
    this.schedule(osc, at, end + .04);
  }

  private pump = () => {
    const now = this.time;
    if (now >= this.until) { this.pause(0); return; }
    for (const lane of this.lanes) {
      while (lane.cursor < lane.notes.length) {
        const note = lane.notes[lane.cursor];
        const start = this.map.seconds(note.start);
        if (start > now + .14) break;
        lane.cursor++;
        const end = this.map.seconds(endOf(note));
        if (end <= now || (lane.drums && start < now - .05)) continue;
        const from = Math.max(now, start);
        this.sound(lane, note, from, end, this.origin + from);
      }
    }
  };

  start(position: number) {
    this.pause(position);
    if (position >= this.until) position = 0;
    this.origin = this.context.currentTime + .024 - position;
    for (const lane of this.lanes) lane.cursor = 0;
    if (this.original && position < this.original.duration) {
      const source = this.context.createBufferSource();
      source.buffer = this.original;
      source.connect(this.reference);
      this.schedule(source, this.origin + position, this.origin + this.original.duration, position);
    }
    this.timer = window.setInterval(this.pump, 30);
    this.pump();
  }

  pause(position: number) {
    clearInterval(this.timer);
    this.timer = 0;
    this.paused = position;
    for (const source of this.sources) { source.stop(); source.disconnect(); }
    this.sources.clear();
  }

  close() {
    this.pause(0);
    void this.context.close();
  }
}
