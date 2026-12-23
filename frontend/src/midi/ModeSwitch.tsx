import type { Correction } from "../chords";
import type { Generation } from "./songProject";
import { useState } from "react";
import { Modes } from "./Controls";
import MidiEditor from "./MidiEditor";
import type { Analysis } from "../types";
import "./mode.css";

export function ModeSwitch({correction,analysis, position, pause, seek, generation, clearGeneration}: {
  correction?:Correction; generation?:Generation; clearGeneration:()=>void;
  analysis: Analysis | null; position: number; pause: () => void; seek: (seconds: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const [midiVolume, setMidiVolume] = useState(1);
  return <>
    <Modes midi={false} toggle={() => {pause(); setOpen(true);}} />
    {(open || generation) && <MidiEditor correction={correction} generation={generation} volume={{value: midiVolume, onChange: setMidiVolume}} analysis={analysis} position={position} exit={seconds => {
      if (seconds !== undefined) seek(seconds);
      clearGeneration();
      setOpen(false);
    }}/>}
  </>;
}
