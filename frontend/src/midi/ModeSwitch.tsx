import type { MasterVolumeProps } from "../MasterVolume";
import { useState } from "react";
import { Modes } from "./Controls";
import MidiEditor from "./MidiEditor";
import type { Analysis } from "../types";
import "./mode.css";

export function ModeSwitch({analysis, position, pause, seek, volume}: {
  volume: MasterVolumeProps;
  analysis: Analysis | null; position: number; pause: () => void; seek: (seconds: number) => void;
}) {
  const [open, setOpen] = useState(false);
  return <>
    <Modes midi={false} toggle={() => {pause(); setOpen(true);}} />
    {open && <MidiEditor volume={volume} analysis={analysis} position={position} exit={seconds => {
      if (seconds !== undefined) seek(seconds);
      setOpen(false);
    }}/>}
  </>;
}
