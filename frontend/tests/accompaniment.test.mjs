import assert from "node:assert/strict";
import test from "node:test";
import { accompany, audition, backingScore, blocks, harmony } from "../src/midi/accompaniment.ts";
import { commitEdit, travelEdit } from "../src/midi/history.ts";
import { decodeMidi, encodeMidi, initialProgram, timeMap } from "../src/midi/model.ts";

const raw = {
  key:"C",mode:"major",meter:3,bpm:120,duration:4,
  tempo_segments:[{start:1.5,end:4,bpm:60}],
  chords:[{start:0,end:2,label:"C"},{start:2,end:2.5,label:"N"},{start:2.5,end:4,label:"Dm7"}],
};
const score = backingScore(raw);
const song = harmony(raw,undefined,raw.chords);
const settings = {name:"코드 반주",program:4,velocity:101,pattern:"hold"};
const track = {id:"t",name:settings.name, muted:false,solo:false,program:0,events:[],volume:100,
  channel:0,notes:[{id:"n",pitch:50,start:23,length:50,velocity:55,release:0,bends:[]}]};
const notes = t=>t.notes.map(({id,...values})=>values);

test("held blocks convert absolute endpoints across tempo changes and skip N",()=>{
  const result = blocks(score,song,settings);
  assert.deepEqual(result.map(n=>n.pitch),[48,52,55,50,53,57,60]);
  assert.deepEqual(result.map(n=>[n.start,n.length,n.velocity]),
    [...Array(3).fill([0,3360,101]),...Array(4).fill([3840,1440,101])]);
  assert.equal(timeMap(score.ppq,score.meta).seconds(score.end),4);
  assert.throws(()=>accompany(score,{...song,chords:[{start:0,end:4,label:"N"}]},settings));
  for (const velocity of [0,128,1.2,NaN]) assert.throws(()=>blocks(score,song,{...settings,velocity}));
});

test("all chord qualities retain chord tones, with key-based octave and manual BPM",()=>{
  const edit = {bpm:60,tonality:"G major"};
  const manual = backingScore(raw,edit);
  assert.equal(manual.end,3840);
  assert.equal(manual.meta.find(m=>m.event.type==="keySignature").event.key,1);
  for (const [suffix,intervals] of Object.entries({
    "":[0,4,7],m:[0,3,7],"7":[0,4,7,10],m7:[0,3,7,10],maj7:[0,4,7,11],
    dim:[0,3,6],sus4:[0,5,7],sus2:[0,2,7],aug:[0,4,8],add9:[0,4,7,14],
  })) {
    const part = harmony(raw,edit,[{start:0,end:4,label:"G"+suffix}]);
    const result = blocks(manual,part,settings);
    assert.deepEqual(result.map(n=>n.pitch),intervals.map(n=>43+n));
    assert.ok(result.every(n=>n.length===3840));
  }
});

test("bar and beat patterns re-anchor at meter changes and clip at chord boundaries",()=>{
  const meter = {tick:3360,event:{type:"timeSignature",numerator:3,denominator:8,metronome:24,thirtyseconds:8,deltaTime:0}};
  const changed = {...score,meta:[...score.meta,meter]};
  const chord = {...song,chords:[{start:0,end:4,label:"C"}]};
  function times(pattern) {
    return blocks(changed,chord,{...settings,pattern}).filter(n=>n.pitch===48).map(n=>[n.start,n.length]);
  }
  assert.deepEqual(times("bar"),[[0,2880],[2880,480],[3360,1440],[4800,480]]);
  assert.deepEqual(times("beat").map(x=>x[0]),[0,960,1920,2880,3360,3840,4320,4800]);
});

test("comparison clips both arrangements to identical project ticks and voice",()=>{
  const changed = {...song,chords:[{start:0,end:1,label:"N"},{start:1,end:2.5,label:"Fsus4"},{start:2.5,end:4,label:"Dm7"}]};
  const window = changed.chords[1];
  const [a,b] = [song,changed].map(s=>audition(score,s,{...settings,pattern:"beat"},window));
  assert.equal(a.end,b.end);
  assert.equal(a.tracks[0].program,b.tracks[0].program);
  assert.equal(a.tracks[0].notes[0].start,1920);
  assert.equal(b.tracks[0].notes[0].start,1920);
  assert.notEqual(a.tracks[0].notes[0].pitch,b.tracks[0].notes[0].pitch);
  assert.ok(a.tracks[0].notes.every(n=>n.start+n.length<=3360));
  assert.ok(b.tracks[0].notes.every(n=>n.start+n.length<=3840));
});

test("regeneration targets only the tagged track and history restores hand edits",()=>{
  const original = {...score,tracks:[track]};
  const first = accompany(original,song,settings);
  assert.equal(first.score.tracks[0],track);
  assert.equal(first.track.channel,1);
  first.track.notes[0].velocity=31;
  const next = accompany(first.score,song,{...settings,program:25,velocity:77});
  assert.equal(next.score.tracks.length,2);
  assert.equal(next.track.id,first.track.id);
  assert.equal(next.score.tracks[0],track);
  const base = {edit:original,past:[],future:[]};
  const history = commitEdit(commitEdit(base,first.score,false),next.score,false);
  const undo = travelEdit(history,true).history;
  assert.equal(undo.edit.tracks[1].notes[0].velocity,31);
  assert.equal(travelEdit(undo,true).history.edit,original);
  assert.equal(travelEdit(undo,false).history.edit,next.score);
  const full = Array.from({length:16},(_,channel)=>({...track,channel,id:String(channel)}));
  assert.equal(accompany({...score,tracks:full.slice(0,9)},song,settings).track.channel,10);
  assert.throws(()=>accompany({...score,tracks:full.filter(t=>t.channel!==9)},song,settings));
});

test("whole score and single-track SMF round trips preserve Korean name, notes, tempo and program",()=>{
  const result = accompany({...score,tracks:[track]},song,{...settings,pattern:"beat"});
  for (const only of [undefined,result.track.id]) {
    const decoded = decodeMidi(encodeMidi(result.score,only).buffer);
    assert.equal(decoded.tracks.length,only ? 1 : 2);
    if (!only) assert.deepEqual(notes(decoded.tracks[0]),notes(track));
    const last = decoded.tracks.at(-1);
    assert.equal(last.name,settings.name);
    assert.equal(initialProgram(last),settings.program);
    assert.equal(last.channel,result.track.channel);
    assert.deepEqual(notes(last),notes(result.track));
    assert.equal(timeMap(decoded.ppq,decoded.meta).seconds(decoded.end),4);
  }
});
