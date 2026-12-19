// Vite serves public/ in development and copies it to dist/ for both local servers.
import { copyFileSync, existsSync, mkdirSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const source = fileURLToPath(new URL("../node_modules/soundfont-for-samplers/", import.meta.url));
const output = fileURLToPath(new URL("../public/midi-samples/", import.meta.url));
const names = "C Db D Eb E F Gb G Ab A Bb B".split(" ");
// Zero-based GM program, sample folder, playback gain, sustain loop.
// The Standard kit is recorded considerably louder than the pitched instruments.
const voices = [
  [0, "acoustic_grand_piano", 3],
  [4, "electric_piano_1", 2],
  [24, "acoustic_guitar_nylon", 2],
  [25, "acoustic_guitar_steel", 2],
  [27, "electric_guitar_clean", 2],
  [30, "distortion_guitar", 1.5, true],
  [32, "acoustic_bass", 2],
  [33, "electric_bass_finger", 2, true],
  [38, "synth_bass_1", 2],
  [40, "violin", 1.5, true],
  [48, "string_ensemble_1", 2, true],
  [80, "lead_1_square", 1.5, true],
  [81, "lead_2_sawtooth", 2, true],
  [89, "pad_2_warm", 2, true],
  ["drums", "standard", 0.35],
];

const bank = {};
mkdirSync(output, { recursive: true });
const stale = new Set(readdirSync(output).filter(name => /^(drums|\d+)-\d+\.mp3$/.test(name)));
if (existsSync(join(source, "LICENSE"))) {
  copyFileSync(join(source, "LICENSE"), join(output, "LICENSE.txt"));
  for (const [id, folder, gain, loop = false] of voices) {
    const drums = id === "drums";
    const roots = [];
    // Keep every GM percussion hit. Melodic notes are within two semitones
    // of a recorded root between C1 and C8.
    for (let key = drums ? 35 : 24; key <= (drums ? 81 : 108); key += drums ? 1 : 4) {
      const note = names[key % 12] + (Math.floor(key / 12) - 1);
      const file = join(source, "FluidR3_GM", folder + "-mp3", note + ".mp3");
      if (!existsSync(file)) continue;
      const filename = id + "-" + key + ".mp3";
      copyFileSync(file, join(output, filename));
      stale.delete(filename);
      roots.push(key);
    }
    if (roots.length) bank[id] = { roots, gain, loop };
  }
} else {
  console.warn("MIDI samples unavailable. Using the built-in synth.");
}
for (const filename of stale) unlinkSync(join(output, filename));
writeFileSync(join(output, "index.json"), JSON.stringify(bank));
