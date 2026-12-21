// AudioContext frames are the clock. Never wait for the native renderer here.
class PluginOutput extends AudioWorkletProcessor {
  constructor({processorOptions: {block, ahead}}) {
    super();
    this.block = block;
    this.ahead = ahead;
    this.channel = null;
    this.generation = 1;
    this.blocks = new Map();
    this.total = this.gaps = this.missing = 0;
    this.first = Infinity;
    this.request = 0;
    this.started = false;
    this.port.onmessage = e => {
      if (e.data === "close") { this.closed = true; this.channel?.close(); return; }
      if (e.data.generation) {
        if (e.data.generation > this.generation) this.waiting = e.data.generation;
        return;
      }
      this.channel = e.data;
      this.channel.onmessage = ({data}) => this.receive(data);
    };
  }

  receive(data) {
      if (data.generation < this.generation) return;
      if (data.generation > this.generation) {
        this.generation = data.generation;
        this.blocks.clear();
        this.request = 0;
        this.first = Infinity;
        this.missing = 0;
      }
      if (data.pcm && data.frame + this.block > currentFrame) {
        this.blocks.set(data.frame, new Float32Array(data.pcm, 12));
      }
  }

  process(_, [output]) {
    if (this.closed) return false;
    if (!this.channel || this.waiting > this.generation) return true;
    const end = currentFrame + output[0].length;
    if (!this.request) this.first = this.request = Math.ceil(currentFrame / this.block + this.ahead) * this.block;
    while (this.request < end + this.ahead * this.block) {
      this.channel.postMessage({generation:this.generation, frame:this.request});
      this.request += this.block;
    }
    for (let i = 0; i < output[0].length;) {
      const frame = currentFrame + i;
      const offset = frame % this.block;
      const start = frame - offset;
      const count = Math.min(this.block - offset, output[0].length - i);
      const pcm = this.blocks.get(start);
      if (start >= this.first) {
        if (!offset) {
          this.total++;
          if (!pcm) {
            this.gaps++;
            if (++this.missing === Math.ceil(sampleRate / (2 * this.block))) this.port.postMessage({type:"failed"});
          } else this.missing = 0;
          if (this.total % 375 === 0) this.port.postMessage({type:"stats", total:this.total, gaps:this.gaps});
        }
        if (pcm) {
          if (!this.started) {
            this.started = true;
            this.port.postMessage({type:"active"});
          }
          for (let j = 0; j < count; j++) {
            const k = (offset + j) * 2;
            output[0][i+j] = pcm[k];
            output[1][i+j] = pcm[k+1];
          }
        }
      }
      if (offset + count === this.block) this.blocks.delete(start);
      i += count;
    }
    return true;
  }
}
registerProcessor("plugin-output", PluginOutput);
