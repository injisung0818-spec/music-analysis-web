type Release = (timeStamp: number, velocity: number) => void;
type PlayNote = (pitch: number, velocity: number, timeStamp: number) => Release;

export function listenForNotes(input: MIDIInput, play: PlayNote) {
  const active = new Map<number, Release>();

  function message({ data, timeStamp }: MIDIMessageEvent) {
    if (!data || data.length !== 3) return;
    // Some CoreMIDI sources send immediate packets with a zero timestamp.
    const stamp = timeStamp || performance.now();
    const [status, pitch, velocity] = data;
    const command = status & 0xf0;
    if (command !== 0x90 && command !== 0x80) return;

    // Retrigger only this channel/key. Other channels can hold the same pitch.
    const key = (status & 0x0f) * 128 + pitch;
    active.get(key)?.(stamp, command === 0x80 ? velocity : 0);
    active.delete(key);
    if (command === 0x90 && velocity > 0) active.set(key, play(pitch, velocity, stamp));
  }

  function stop(timeStamp = performance.now()) {
    input.removeEventListener("midimessage", message);
    input.removeEventListener("statechange", checkConnection);
    for (const release of active.values()) release(timeStamp, 0);
    active.clear();
  }
  function checkConnection(event: MIDIConnectionEvent) {
    if (input.state === "disconnected") stop(event.timeStamp || performance.now());
  }

  input.addEventListener("statechange", checkConnection);
  input.addEventListener("midimessage", message);
  return stop;
}
