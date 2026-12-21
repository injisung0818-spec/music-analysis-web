type PlayNote = (pitch: number, velocity: number) => () => void;

export function listenForNotes(input: MIDIInput, play: PlayNote) {
  const active = new Map<number, () => void>();

  function message({ data }: MIDIMessageEvent) {
    if (!data || data.length !== 3) return;
    const [status, pitch, velocity] = data;
    const command = status & 0xf0;
    if (command !== 0x90 && command !== 0x80) return;

    // Retrigger only this channel/key. Other channels can hold the same pitch.
    const key = (status & 0x0f) * 128 + pitch;
    active.get(key)?.();
    active.delete(key);
    if (command === 0x90 && velocity > 0) active.set(key, play(pitch, velocity));
  }

  function stop() {
    input.removeEventListener("midimessage", message);
    input.removeEventListener("statechange", checkConnection);
    for (const release of active.values()) release();
    active.clear();
  }
  function checkConnection() {
    if (input.state === "disconnected") stop();
  }

  input.addEventListener("statechange", checkConnection);
  input.addEventListener("midimessage", message);
  return stop;
}
