import { aheadBlocks, blockSize, type KeyEvent } from "./pluginEvents";
import workletURL from "./pluginWorklet.js?url";

export type RouteState = {
  cid: string; phase:"idle" | "loading" | "active" | "failed"; latency:number; total:number; gaps:number;
};
export type Ticket = (cid:string, rate:number) => Promise<string>;
const modules = new WeakMap<AudioContext, Promise<void>>();

export class PluginRoute {
  readonly gain: GainNode;
  private worker?: Worker;
  private node?: AudioWorkletNode;
  private timeout = 0;
  private closed = false;
  private generation = 1;
  private serial = 0;
  private context: AudioContext;
  private report: (state: RouteState) => void;
  state: RouteState;

  constructor(context: AudioContext, cid: string, report: (state:RouteState) => void) {
    this.context = context;
    this.gain = context.createGain();
    this.state = {cid, phase:"loading", latency:0, total:0, gaps:0};
    this.report = report;
  }

  async open(ticket: Ticket) {
    const ctx = this.context;
    const fail = () => {
      if (!this.closed) this.report({...this.state, phase:"failed"});
    };
    this.timeout = window.setTimeout(fail, 20000);
    try {
      await ctx.resume();
      if (!modules.has(ctx)) modules.set(ctx, ctx.audioWorklet.addModule(workletURL));
      await modules.get(ctx);
      if (this.closed) return;
      const grant = await ticket(this.state.cid, ctx.sampleRate);
      if (this.closed) return;
      const worker = this.worker = new Worker(new URL("./pluginWorker.ts", import.meta.url), {type:"module"});
      const {port1, port2} = new MessageChannel();
      worker.onerror = fail;
      worker.onmessage = ({data}) => {
        if (this.closed) return;
        if (data.type !== "renderReady") return fail();
        this.state.latency = data.latency;
        try {
          const node = this.node = new AudioWorkletNode(ctx, "plugin-output", {
            numberOfInputs:0, numberOfOutputs:1, outputChannelCount:[2],
            processorOptions:{block:blockSize, ahead:aheadBlocks},
          });
          node.onprocessorerror = fail;
          node.port.onmessage = ({data: msg}) => {
            if (this.closed) return;
            if (msg.type === "failed") return fail();
            if (msg.type === "active") {
              clearTimeout(this.timeout);
              this.state = {...this.state, phase:"active"};
            } else if (msg.type === "stats") {
              this.state = {...this.state, total:msg.total, gaps:msg.gaps};
            }
            this.report(this.state);
          };
          node.port.postMessage(port1, [port1]);
          node.connect(this.gain);
        } catch { fail(); }
      };
      worker.postMessage({type:"open", ticket:grant, rate:ctx.sampleRate, port:port2}, [port2]);
    } catch { fail(); }
  }

  key(event: KeyEvent) { this.worker?.postMessage({type:"key", event}); }
  nextId() { return ++this.serial; }
  reset() {
    if (this.state.phase !== "active") return;
    // Invalidate buffered sound immediately, even if the worker is busy.
    this.node?.port.postMessage({generation:++this.generation});
    this.worker?.postMessage({type:"reset"});
  }

  close() {
    this.closed = true;
    clearTimeout(this.timeout);
    this.node?.port.postMessage("close");
    this.node?.disconnect();
    this.node?.port.close();
    this.gain.disconnect();
    this.worker?.terminate();
  }
}
