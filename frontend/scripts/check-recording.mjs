// Exercise the editor's actual import, piano-roll gesture and export paths.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { decodeMidi, encodeMidi, timeMap } from "../src/midi/model.ts";
import { dragChanges, entries, replaceNotes } from "../src/midi/editing.ts";

const [directory, reference] = process.argv.slice(2);
const json = path => JSON.parse(readFileSync(path, "utf8"));
const result = json(join(directory, "analysis.json"));
const {sha256, ...groups} = reference ? json(reference) : {};
if (reference) {
  assert.ok(sha256);
  assert.equal(json(join(directory, "evaluation.json")).sha256, sha256, "Wrong recording for markers");
}
const read = name => decodeMidi(Uint8Array.from(readFileSync(join(directory, "midi", name + ".mid"))).buffer);
const notes = track => track.notes.map(({start, length, pitch, velocity}) =>
  [start, length, pitch, velocity]).sort((a,b) => a[0]-b[0] || a[2]-b[2]);
const snapshot = score => ({
  ppq: score.ppq,
  tempos: score.meta.filter(m => m.event.type === "setTempo").map(m => [m.tick, m.event.microsecondsPerBeat]),
  parts: score.tracks.map(t => [t.channel, t.program, notes(t)])
});

function verify(score) {
  const reopened = decodeMidi(encodeMidi(score).buffer);
  assert.deepEqual(snapshot(reopened), snapshot(score));
  return reopened;
}

function measure(score, markers) {
  const {seconds} = timeMap(score.ppq, score.meta);
  const available = new Set(score.tracks.flatMap(t => t.notes.map(n => ({
    channel: t.channel, pitch: n.pitch, start: seconds(n.start), end: seconds(n.start + n.length)
  }))));
  const errors = [];
  for (const [channel, pitch, start, end] of markers) {
    const distance = n => Math.abs(n.start - start);
    const match = [...available].filter(n => n.channel === channel && n.pitch === pitch &&
      distance(n) <= 0.1).sort((a,b) => distance(a) - distance(b))[0];
    if (!match) continue;
    available.delete(match);
    errors.push([distance(match), end == null ? null : Math.abs(match.end - end)]);
  }
  function mae(index) {
    const values = errors.map(row => row[index]).filter(v => v != null);
    return values.length ? +(1000 * values.reduce((sum,v) => sum + v, 0) / values.length).toFixed(2) : null;
  }
  return {matched: errors.length, total: markers.length, startMs: mae(0), endMs: mae(1)};
}

const channels = {vocals:0, bass:1, guitar:2, piano:3, other:4, drums:9};
for (const suffix of ["", "_quantized"]) {
  const score = verify(read("all_tracks" + suffix));
  const parts = result.stems.filter(s => s.midi_status === "ready");
  assert.equal(score.tracks.length, parts.length);
  for (const stem of parts) {
    const track = score.tracks.find(t => t.channel === channels[stem.name]);
    assert.equal(track.notes.length, stem.note_count);
    const solo = verify(read(stem.name + suffix));
    assert.deepEqual(snapshot(solo), snapshot({...score, tracks:[track]}));
    // Shorten the last sufficiently long note without introducing an overlap.
    const note = track.notes.findLast(n => n.length > 1);
    assert.ok(note);
    const selected = entries(score, new Set([note.id]));
    const edited = replaceNotes(score, dragChanges(selected, "right", -1, 0));
    assert.equal(entries(edited, new Set([note.id]))[0].note.length, note.length - 1);
    verify(edited);
  }
  console.log("all_tracks" + suffix, parts.map(s => [s.name, s.note_count]));
  if (reference) {
    for (const [label, markers] of Object.entries(groups)) {
      console.log(label, measure(score, markers));
    }
  }
}
