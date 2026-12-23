import test from "node:test";
import assert from "node:assert/strict";
import { applyTiming, beatAt, readTiming, tempoEvents } from "../src/midi/tempo.ts";
import { analysisClock, seedTiming } from "../src/midi/analysisTiming.ts";
import { decodeMidi, encodeMidi, performanceEvents, timeMap } from "../src/midi/model.ts";
import { commitEdit, travelEdit } from "../src/midi/history.ts";
import { backingScore, blocks } from "../src/midi/accompaniment.ts";
import { countIn } from "../src/midi/recording.ts";
import { notation } from "../src/midi/notation.ts";
import { musicXML } from "../src/midi/musicxml.ts";

const meter = (at,numerator=4,denominator=4)=>({at,numerator,denominator});
const tempo = (at,bpm)=>({at,bpm});
const timing = at=>({tempos:[tempo(0,120),tempo(at,80)],meters:[meter(0),meter(at,6,8)]});
const source = {
  ppq:480,end:3840,
  meta:[{tick:1440,event:{type:"marker",text:"A",deltaTime:0}},
    {tick:1920,event:{type:"keySignature",key:-2,scale:0,deltaTime:0}}],
  tracks:[{id:"t",name:"Keys",channel:0,volume:100,program:null,solo:false,muted:false,
    events:[{tick:1440,event:{type:"controller",controllerType:64,value:127,channel:0,deltaTime:0}},
      {tick:2400,event:{type:"pitchBend",value:120,channel:0,deltaTime:0}}],
    notes:[{start:480,length:1440,pitch:60,id:"n",velocity:100,release:0,bends:[{fraction:2/3,value:400}]}]}]
};
const clock = s=>timeMap(s.ppq,s.meta);
const events = s=>performanceEvents(s.tracks[0]).map(({tick,event})=>[tick,event.type,event.value]);

test("reference seconds survive a tempo boundary for note endpoints, CC, both kinds of bend and metadata",()=>{
  const before=structuredClone(source);
  const s=applyTiming(source,timing(1),true);
  assert.deepEqual(source,before);
  const map=clock(s);
  assert.deepEqual([480,960,1280,1600,s.end].map(t=>map.seconds(t)),[.5,1,1.5,2,4]);
  assert.deepEqual([.5,1,1.5,2,4].map(t=>map.ticks(t)),[480,960,1280,1600,s.end]);
  const n=s.tracks[0].notes[0];
  assert.deepEqual([n.start,n.length,n.velocity],[480,1120,100]);
  assert.deepEqual(events(s),[[1280,"controller",127],[1280,"pitchBend",400],[1920,"pitchBend",120]]);
  assert.deepEqual(s.meta.slice(-2).map(m=>[m.tick,m.event]),[[1280,source.meta[0].event],[1600,source.meta[1].event]]);
  assert.deepEqual(readTiming(applyTiming(s,timing(1),true),true),readTiming(s,true));
});

test("MIDI-only edits keep every tick and change musical time, beat accents and count-in",()=>{
  const s=applyTiming(source,timing(960),false);
  assert.equal(s.tracks,source.tracks);
  assert.equal(s.end,source.end);
  const map=clock(s);
  assert.equal(map.seconds(1920),2.5);
  assert.equal(map.ticks(2.5),1920);
  assert.deepEqual(beatAt(map,959),{bar:1,beat:2,start:480,next:960});
  assert.deepEqual(beatAt(map,960),{bar:2,beat:1,start:960,next:1200});
  assert.equal(beatAt(map,2400).bar,3);
  assert.deepEqual(countIn(map,1,1),{beats:6,interval:.375});
  const partial=clock(applyTiming(source,{...timing(960),meters:[meter(0),meter(610,3),meter(850)]},false));
  assert.equal(beatAt(partial,480).next,610);
  assert.equal(beatAt(partial,610).next,850);
  assert.equal(beatAt(partial,850).bar,3);
});

test("export and reread both conductor and performance events in full and per-track MIDI",()=>{
  for (const seconds of [true,false]) {
    const s=applyTiming(source,timing(seconds ? 1 : 960),seconds);
    for (const id of [undefined,"t"]) {
      const reopened=decodeMidi(encodeMidi(s,id).buffer);
      assert.deepEqual(readTiming(reopened,false),readTiming(s,false));
      assert.deepEqual(events(reopened),events(s));
      assert.deepEqual(reopened.meta.map(m=>[m.tick,m.event.type]),s.meta.map(m=>[m.tick,m.event.type]));
      const {start,length}=reopened.tracks[0].notes[0];
      assert.equal(start,480);
      assert.equal(length,seconds ? 1120 : 1440);
    }
  }
});

test("one history entry restores score, selection and playhead, including after a structured clone",()=>{
  const edit=applyTiming(source,timing(960),false);
  const before={position:2,ids:new Set(["n"]),target:"t",focus:"t"};
  const after={...before,position:2.5};
  const h=commitEdit({edit:source,past:[],future:[]},edit,false,{before,after});
  const undo=travelEdit(h,true);
  assert.equal(undo.history.edit,source);
  assert.equal(undo.history.past.length,0);
  assert.deepEqual(undo.view,before);
  const redo=travelEdit(undo.history,false);
  assert.deepEqual(redo.view,after);
  assert.deepEqual(structuredClone(redo.history.edit),edit);
  const reset=applyTiming(edit,{tempos:[tempo(0,90)],meters:[meter(0,3)]},false);
  assert.equal(reset.meta.length,4);
  assert.equal(clock(reset).meter(2400).beats,3);
});

test("reject missing defaults, duplicates, invalid values, overflow and notes collapsed by rounding atomically",()=>{
  const copy=structuredClone(source);
  const base=timing(1);
  for (const patch of [
    {tempos:[]},{meters:[meter(1)]},{tempos:[tempo(0,120),tempo(0,80)]},
    {meters:[meter(0),meter(.00001)]},{tempos:[tempo(0,120),tempo(.00001,90)]},
    {meters:[meter(0,0)]},{meters:[meter(0,256)]},{meters:[meter(0,2.5)]},{meters:[meter(0,4,3)]},
    ...[NaN,Infinity,-1,0,3,1000].map(bpm=>({tempos:[tempo(0,bpm)]}))
  ]) assert.throws(()=>applyTiming(source,{...base,...patch},true));
  for (const tick of [-1,1.5,0x10000000]) assert.throws(()=>applyTiming(source,timing(tick),false));
  const tiny=structuredClone(source);
  tiny.tracks[0].notes[0].length=1;
  assert.throws(()=>applyTiming(tiny,{...base,tempos:[tempo(0,4)]},true),/짧은/);
  assert.deepEqual(source,copy);
  const max=applyTiming(source,{...base,tempos:[tempo(0,999)]},true);
  assert.equal(readTiming(max,true).tempos[0].bpm,999);
  assert.doesNotThrow(()=>applyTiming(max,readTiming(max,true),true));
});

test("fractional second anchors do not accumulate rounding error",()=>{
  const rows=Array.from({length:200},(_,i)=>tempo(i*.12345,i%2 ? 93 : 137));
  const meta=tempoEvents(480,rows,true);
  const map=timeMap(480,meta);
  meta.forEach(({tick},i)=>assert.ok(Math.abs(map.seconds(tick)-rows[i].at)<.00068));
});

test("analysis, browser overrides, new MIDI and accompaniment use the same clock",()=>{
  const raw={duration:4,bpm:120,meter:4,key:"C",mode:"major",tempo_segments:[
    {start:0,bpm:120},{start:1,bpm:80}]};
  assert.equal(analysisClock(raw).ticks(2.5),3840);
  assert.equal(analysisClock(raw,{bpm:60}).ticks(2.5),2400);
  const edit={bpm:90,tempos:[tempo(0,120),tempo(1,60)]};
  const s=seedTiming(source,raw,edit);
  assert.equal(clock(s).ticks(2),1440);
  assert.equal(backingScore(raw,edit).end,4800);
  const song={duration:4,tonality:"C major",chords:[{start:0,end:4,label:"C"}]};
  const notes=blocks(s,song,{pattern:"hold",velocity:80});
  assert.equal(notes[0].length,2400);
  assert.equal(source.end,3840);
});

test("staff and MusicXML reflect truncated bars, changed BPM and new meter",()=>{
  const score=applyTiming(source,timing(960),false);
  const track=score.tracks[0];
  const data=notation(score,track);
  assert.deepEqual(data.measures.map(b=>[b.start,b.end,b.tempos[0].bpm]),[[0,960,120],[960,2400,80],[2400,3840,80]]);
  const xml=musicXML({score,track,title:"Timing",data});
  assert.ok(xml.includes('<measure number="1" implicit="yes">'));
  assert.ok(xml.includes('<sound tempo="80"/>'));
  assert.ok(xml.includes('<beats>6</beats><beat-type>8</beat-type>'));
});
