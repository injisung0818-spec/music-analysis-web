import assert from "node:assert/strict";
import test from "node:test";
import { chordChanges, chordError, pitches, restoreChords } from "../src/chords.ts";

const source = [
  {label:"C", start:0, end:2, confidence:.8},
  {label:"Dm", start:2, end:2.08, confidence:.4, uncertain:true, candidates:[{label:"Fmaj7",score:.7}]},
  {label:"G", start:2.08, end:6, confidence:.9},
];

test("short segments and touching boundaries remain editable without a minimum duration", () => {
  assert.equal(chordError(source,6),"");
  const changed = [{...source[0],end:2.079}, {...source[1],start:2.079},source[2]];
  assert.equal(chordError(changed,6),"");
  assert.equal(chordChanges(source, source),undefined);
});

test("reject invalid names, ranges, overlaps and uncovered intervals before save", () => {
  for (const patch of [{start:NaN}, {end:Infinity}, {start:-1}, {end:7}, {end:1.9},
      {end:2}, {label:""}, {label:"H"}, {label:"Cconstructor"}]) {
    assert.ok(chordError([source[0],{...source[1], ...patch},source[2]],6));
  }
  assert.match(chordError([{...source[0],start:.01},...source.slice(1)],6),/빈 구간/);
  assert.match(chordError(source,7),/빈 구간/);
  assert.match(chordError([source[0],{...source[1],start:2.01},source[2]],6),/빈 구간/);
  assert.match(chordError([source[0],{...source[1],start:1.99},source[2]],6),/겹칩니다/);
});

test("restore only matching corrections with original confidence and candidates intact", () => {
  const snapshot = structuredClone(source);
  const draft = [{label:"C",start:0,end:1.95}, {label:"Fmaj7",start:1.95,end:2.08},
    {label:"G",start:2.08,end:6}];
  const correction = {bpm:105,tonality:"G major",chords:chordChanges(source,draft)};
  const {chords} = JSON.parse(JSON.stringify(correction));
  assert.equal(chords.length,2);
  const restored = restoreChords(source,6,chords);
  assert.equal(restored[0].end,restored[1].start);
  assert.equal(restored[1].label,"Fmaj7");
  assert.equal(restored[1].uncertain,false);
  assert.deepEqual(restored[1].candidates,source[1].candidates);
  assert.equal(restored[2],source[2]);
  assert.deepEqual(source,snapshot);
  assert.equal(restoreChords(source,6),source);
  const updated = [{...source[0],label:"Am"},...source.slice(1)];
  assert.equal(restoreChords(updated,6,chords),updated);
  for (const broken of [[null], [chords[0]], [...chords,chords[0]], [{...chords[0],index:-1}]])
    assert.equal(restoreChords(source,6,broken),source);
});

test("preview supports analyzer chord qualities, accidentals and silence", () => {
  assert.deepEqual(pitches("N"),[]);
  assert.deepEqual(pitches("Dm"),[50,53,57]);
  assert.deepEqual(pitches("Fmaj7"),[53,57,60,64]);
  assert.deepEqual(pitches("C#m7"),pitches("Dbm7"));
  for (const suffix of ["","m","7","m7","maj7","dim","sus4"]) assert.ok(pitches("Bb"+suffix).length>=3);
});
