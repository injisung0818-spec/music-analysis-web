export type InputFailure = "unsupported" | "insecure" | "denied" | "failed";

export async function requestInputs(browser: Navigator, secure: boolean): Promise<MIDIAccess | InputFailure> {
  if (!secure) return "insecure";
  if (!browser.requestMIDIAccess) return "unsupported";
  try {
    return await browser.requestMIDIAccess();
  } catch (error) {
    if (error instanceof DOMException && ["SecurityError", "NotAllowedError"].includes(error.name)) {
      return "denied";
    }
    return "failed";
  }
}

export function watchInputs(access: MIDIAccess, update: (inputs: MIDIInput[]) => void) {
  const refresh = () => update(Array.from(access.inputs.values()).filter(input => input.state === "connected"));
  access.addEventListener("statechange", refresh);
  refresh();
  return () => access.removeEventListener("statechange", refresh);
}

export type InputSelection = { inputs: MIDIInput[]; selected: string; lost: boolean };

export function updateInputs(previous: InputSelection, inputs: MIDIInput[]): InputSelection {
  if (previous.selected && !inputs.some(input => input.id === previous.selected)) {
    return { inputs, selected: "", lost: true };
  }
  return { ...previous, inputs };
}
