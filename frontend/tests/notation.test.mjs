import assert from "node:assert/strict";
import test from "node:test";
import { notation, quarter } from "../src/midi/notation.ts";
import { encodeMidi, timeMap } from "../src/midi/model.ts";
import { accompany } from "../src/midi/accompaniment.ts";

const meter = (tick,numerator,denominator=4)=>({tick,event:{type:"timeSignature",
  numerator,denominator,metronome:24,thirtyseconds:8,deltaTime:0}});
function example(notes,meta=[],end=1920) {
  const track = {name:"Piano",channel:0,id:"p",events:[],program:0,volume:100,muted:false,solo:false,
    notes:notes.map(([start,length,pitch=60],i)=>({id:String(i),pitch,start,length,velocity:80,release:0,bends:[]}))};
  return {ppq:480,meta,end,tracks:[track]};
}
const convert = score=>notation(score,score.tracks[0]);
const units = bar=>bar.symbols.reduce((n,s)=>n+s.units,0);

test("a lead, a rest, a dotted chord and a final rest fill exactly one measure",()=>{
  const score=example([[0,480],[720,720,64],[720,720,67]]);
  const [bar]=convert(score).measures;
  assert.equal(units(bar),4*quarter);
  assert.deepEqual(bar.symbols.map(s=>[s.denominator,s.dotted,s.heads.map(h=>h.pitch)]),
    [[4,false,[60]],[8,false,[]],[4,true,[64,67]],[4,false,[]]]);
});

test("tie only continuing note IDs across overlaps, barlines and same-pitch retriggers",()=>{
  const score=example([[1440,960],[1440,480,67],[1920,240,67]],[],3840);
  const [a,b]=convert(score).measures;
  assert.deepEqual(a.symbols.at(-1).heads.map(h=>h.tieOut),[true,false]);
  assert.deepEqual(b.symbols[0].heads.map(h=>h.tieIn),[true,false]);
  assert.equal(b.symbols[0].heads[0].tieOut,true);
  assert.equal(b.symbols[1].heads[0].tieIn,true);
  assert.equal(b.symbols[1].heads[0].tieOut,false);
  assert.deepEqual([units(a),units(b)],[384,384]);
});

test("3/4, 4/4 and 6/8 honor exact ticks, tempo changes and empty measures",()=>{
  const score=example([[0,1440]], [meter(0,3),{tick:480,event:{type:"setTempo",microsecondsPerBeat:750000}},
    meter(1440,4),meter(3360,6,8)],4800);
  const bars=convert(score).measures;
  assert.deepEqual(bars.map(b=>[b.start,b.end,b.beats,b.denominator,units(b)]),
    [[0,1440,3,4,288],[1440,3360,4,4,384],[3360,4800,6,8,288]]);
  assert.ok(bars[1].symbols.every(s=>!s.heads.length));
  assert.deepEqual(bars[0].tempos,[{tick:0,bpm:120},{tick:480,bpm:80}]);
  assert.equal(timeMap(480,score.meta).seconds(bars[1].start),2);
});

test("a partial measure ends at the signature event and the final measure is padded",()=>{
  const bars=convert(example([[480,960]],[meter(960,3)],1440)).measures;
  assert.deepEqual(bars.map(b=>[b.start,b.end,units(b)]),[[0,960,192],[960,2400,288]]);
  assert.equal(bars[1].symbols[0].heads[0].tieIn,true);
  assert.equal(bars[1].symbols.at(-1).heads.length,0);
});

test("complete quarter to 32nd triplet groups use 3:2 timing with independent rests",()=>{
  for (const step of [320,160,80,40]) {
    const score=example([[0,step],[2*step,step]]);
    const bar=convert(score).measures[0];
    assert.deepEqual(bar.symbols.slice(0,3).map(s=>[s.triplet,s.denominator,s.heads.length]),
      [1,0,1].map(n=>[0,1280/step,n]));
    assert.equal(units(bar),384);
  }
});

test("display snapping tolerates jitter, keeps short attacks and leaves SMF bytes intact",()=>{
  const score=example([[2,157],[161,158,62],[321,159,64],[720,1,70],[1441,481,72]],[],3840);
  const before=structuredClone(score), bytes=encodeMidi(score);
  const data=convert(score);
  assert.equal(data.approximate,true);
  assert.equal(data.measures[0].symbols.filter(s=>s.triplet===0).length,3);
  assert.ok(data.measures[0].symbols.some(s=>s.heads.some(h=>h.pitch===70)));
  assert.ok(data.measures[1].symbols.every(s=>s.heads.length===0));
  assert.deepEqual(score,before);
  assert.deepEqual(encodeMidi(score),bytes);
});

test("track clefs, drum exclusion and generated accompaniment use the same score",()=>{
  const score=example([[0,1920,40]]);
  const result=accompany(score,{duration:4,chords:[{start:0,end:4,label:"Bmaj7"}],tonality:"C major"},
    {name:"Chord",program:0,pattern:"hold",velocity:98});
  assert.equal(convert(result.score).clef,"bass");
  assert.equal(notation(result.score,{...score.tracks[0],channel:9}).measures.length,0);
  const data=notation(result.score,result.track);
  assert.equal(data.clef,"treble");
  assert.equal(data.measures.length,2);
  assert.deepEqual(data.measures[1].symbols[0].heads.map(h=>h.pitch),[59,63,66,70]);
  assert.ok(data.measures[1].symbols[0].heads.every(h=>h.tieIn));
});
