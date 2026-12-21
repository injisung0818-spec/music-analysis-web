import { blockSize, packet, PluginEvents } from "./pluginEvents";

const queue = new PluginEvents();
let generation = 1;
let port: MessagePort;
let socket: WebSocket;
let rate = 0;
let ready = false;
let failed = false;
const pending = new Set<number>();

function fail() {
  if (failed) return;
  failed = true;
  self.postMessage({type:"failed"});
  socket?.close();
}

self.onmessage = ({data}) => {
  if (data.type === "key") {
    queue.push(data.event);
  } else if (data.type === "reset") {
    queue.resetTimeline();
    generation++;
    pending.clear();
    port.postMessage({generation});
  } else if (data.type === "open") {
    rate = data.rate;
    port = data.port;
    socket = new WebSocket("ws://127.0.0.1:18333/pcm");
    socket.binaryType = "arraybuffer";
    socket.onopen = () => {
      socket.send(JSON.stringify({v:1, id:1, type:"pcm", ticket:data.ticket}));
      data.ticket = "";
    };
    socket.onclose = socket.onerror = fail;
    socket.onmessage = ({data: message}) => {
      if (!ready) {
        const config = JSON.parse(message);
        if (config.type !== "renderReady" || config.v !== 1 || config.channels !== 2 ||
          config.frames !== blockSize || config.rate !== rate ||
          !Number.isInteger(config.latency) || config.latency < 0 || config.latency > .08 * rate) return fail();
        ready = true;
        self.postMessage(config);
        return;
      }
      if (!(message instanceof ArrayBuffer) || message.byteLength !== 12 + blockSize * 8) return fail();
      const header = new DataView(message);
      if (header.getUint32(0, true) !== generation) return;
      const frame = Number(header.getBigUint64(4, true));
      if (!pending.delete(frame)) return fail();
      port.postMessage({frame, generation, pcm:message}, [message]);
    };
    port.onmessage = ({data: request}) => {
      if (request.generation !== generation || !ready || failed) return;
      if (socket.readyState !== WebSocket.OPEN) return fail();
      // Keep events for the next block when the browser requests a burst.
      if (pending.size >= 32) return;
      pending.add(request.frame);
      socket.send(packet(generation, request.frame, queue.block(request.frame)));
    };
  }
};
