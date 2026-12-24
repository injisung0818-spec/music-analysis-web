import test from "node:test";
import assert from "node:assert/strict";
import { parseMidi } from "midi-file";
import { addDrumTrack, drumBar, drumCells, drumPhrase, drumPitches, editStep } from "../src/midi/drumSteps.ts";
import { decodeMidi, encodeMidi, timeMap } from "../src/midi/model.ts";
import { commitEdit, travelEdit } from "../src/midi/history.ts";
import { replaceNotes } from "../src/midi/editing.ts";

const meter=(tick,numerator,denominator)=>({tick,event:{type:"timeSignature",numerator,denominator,
  metronome:24,thirtyseconds:8,deltaTime:0}});
const meta=[meter(0,4,4),{tick:960,event:{type:"setTempo",microsecondsPerBeat:750000,deltaTime:0}},
  meter(1920,6,8)];
const clock=timeMap(480,meta);
const bar=drumBar(clock,1,480,4);
const hit=(id,pitch,start,length)=>({id,pitch,start,length,velocity:83,release:4,bends:[]});
const drums={id:"d",channel:9,name:"Drums",program:null,volume:100,muted:false,solo:false,
  events:[{tick:110,event:{type:"controller",channel:9,controllerType:7,value:90,deltaTime:0}}],
  notes:[hit("a",36,0,67),hit("b",42,157,40),hit("c",49,360,120)]};
const other={...drums,id:"m",channel:0,name:"Other",events:[],notes:[hit("x",36,0,300)]};
const score={ppq:480,end:3360,tracks:[drums,other],meta};
const summary=t=>t.notes.map(n=>[n.pitch,n.start,n.length,n.velocity,n.release]);

test("bar boundaries follow PPQ, tempo, changing meters and interrupted beats",()=>{
  assert.equal(bar.steps.length,16);
  assert.deepEqual(bar.steps.filter(s=>s.beat).map(s=>s.start),[0,480,960,1440]);
  const second=drumBar(clock,2,480,4);
  assert.deepEqual([second.start,second.end,second.steps.length],[1920,3360,12]);
  assert.deepEqual(second.steps.filter(s=>s.beat).map(s=>s.start),[1920,2160,2400,2640,2880,3120]);
  const map=timeMap(481,[meter(720,3,4)]);
  const short=drumBar(map,1,481,3);
  assert.deepEqual(short.steps.map(s=>s.start),[0,160,321,481,641]);
  assert.equal(short.steps.at(-1).end,720);
  assert.equal(drumBar(map,2,481,3).start,720);
  const low=drumBar(timeMap(1,[]),1,1,12);
  assert.deepEqual(low.steps.map(s=>s.start),[0,1,2,3]);
});

test("only exact GM hits are editable, including alternate kicks, snares and hats",()=>{
  const {cells,outside}=drumCells(drums,bar);
  assert.equal(cells.get(36).get(0)[0].id,"a");
  assert.equal(cells.get(42).size,0);
  assert.equal(outside,2);
  assert.deepEqual([...drumPitches].sort(),[35,36,38,40,42,44,46]);
  assert.throws(()=>editStep(score,"m",bar.steps[0],36,{toggle:"n"}));
  assert.throws(()=>editStep(score,"d",bar.steps[3],49,{toggle:"n"}));
  const duplicate={...drums,notes:[hit("z",36,0,20),...drums.notes]};
  assert.throws(()=>editStep({...score,tracks:[duplicate]},"d",bar.steps[0],36,{toggle:"n"}));
});

test("toggle shortens only the added hit and rejects an earlier overlapping tail",()=>{
  const next=editStep(score,"d",bar.steps[1],42,{toggle:"new"});
  const added=next.tracks[0].notes[1];
  assert.deepEqual([added.start,added.length,added.velocity],[120,37,100]);
  assert.equal(next.tracks[1],other);
  assert.equal(next.tracks[0].events,drums.events);
  assert.deepEqual(editStep(next,"d",bar.steps[1],42,{toggle:"unused"}),score);
  const long=replaceNotes(score,new Map([["a",{length:200}]]));
  assert.throws(()=>editStep(long,"d",bar.steps[1],36,{toggle:"new"}),/겹칩니다/);
  assert.equal(long.tracks[0].notes[0].length,200);
});

test("a missing drum track can be added once, without changing melodic data",()=>{
  const original={...score,tracks:[other]};
  const next=addDrumTrack(original,"new");
  assert.equal(next.tracks[1].channel,9);
  assert.equal(next.tracks[0],other);
  assert.equal(addDrumTrack(next,"again"),next);
  assert.equal(original.tracks.length,1);
});

test("step, velocity, undo/redo and piano-roll edits share the stored score",()=>{
  const next=editStep(score,"d",bar.steps[0],36,{velocity:127});
  assert.deepEqual(summary(next.tracks[0])[0],[36,0,67,127,4]);
  const h=commitEdit({edit:score,past:[],future:[]},next,false);
  const undo=travelEdit(h,true);
  assert.equal(undo.history.edit,score);
  const restored=structuredClone(travelEdit(undo.history,false).history.edit);
  assert.equal(drumCells(restored.tracks[0],bar).cells.get(36).get(0)[0].velocity,127);
  const moved=replaceNotes(restored,new Map([["a",{start:1,velocity:1}]]));
  assert.equal(drumCells(moved.tracks[0],bar).outside,3);
  assert.equal(editStep(moved,"d",bar.steps[0],36,{velocity:50}),moved);
  assert.equal(moved.tracks[0].notes[0].velocity,1);
});

test("loop timing includes off-grid and other percussion, excluding the next downbeat",()=>{
  const notes=[...drums.notes,hit("late",38,1440,600),hit("next",38,1920,10)];
  const phrase=drumPhrase(clock,notes,bar);
  assert.equal(phrase.duration,2.5);
  assert.deepEqual(phrase.hits.map(h=>h.time),[0,157/960,.375,1.75]);
  assert.equal(phrase.hits.at(-1).stop,2.5);
  assert.equal(notes[3].length,600);
  const second=drumPhrase(clock,notes,drumBar(clock,2,480,4));
  assert.equal(second.duration,2.25);
  assert.equal(second.hits[0].time,second.start);
});

test("import, edit, export and reread track and full SMF with exact on/off events",()=>{
  const imported=decodeMidi(encodeMidi(score).buffer);
  const id=imported.tracks[0].id;
  const added=editStep(imported,id,bar.steps[1],42,{toggle:"new"});
  const edited=editStep(added,id,bar.steps[0],36,{velocity:1});
  for (const only of [id,undefined]) {
    const bytes=encodeMidi(edited,only);
    const raw=parseMidi(bytes);
    let tick=0;
    const events=[];
    for (const event of raw.tracks[1]) {
      tick+=event.deltaTime;
      if (event.type==="noteOn" || event.type==="noteOff")
        events.push([event.type,event.channel,tick,event.noteNumber,event.velocity]);
    }
    assert.deepEqual(events,[
      ["noteOn",9,0,36,1],["noteOff",9,67,36,4],
      ["noteOn",9,120,42,100],["noteOff",9,157,42,0],
      ["noteOn",9,157,42,83],["noteOff",9,197,42,4],
      ["noteOn",9,360,49,83],["noteOff",9,480,49,4]
    ]);
    const back=decodeMidi(bytes.buffer);
    assert.equal(back.ppq,480);
    assert.equal(back.tracks.length,only ? 1 : 2);
    assert.deepEqual(summary(back.tracks[0]),summary(edited.tracks[0]));
    assert.deepEqual(back.tracks[0].events,imported.tracks[0].events);
    if (!only) assert.deepEqual(summary(back.tracks[1]),summary(other));
  }
});
