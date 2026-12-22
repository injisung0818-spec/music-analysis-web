import assert from "node:assert/strict";
import test from "node:test";
import { notation } from "../src/midi/notation.ts";
import { musicXML } from "../src/midi/musicxml.ts";
import { layout, pageSize, gap } from "../src/midi/printLayout.ts";

const meter = (tick,numerator,denominator=4)=>({tick,event:{type:"timeSignature",numerator,denominator}});
function fixture(notes,meta=[],end=1920) {
  const track = {name:"Keys & <Strings>",channel:0,notes:notes.map(([start,length,pitch=60],i)=>
    ({id:String(i),pitch,start,length,velocity:80,release:0,bends:[]}))};
  const score = {ppq:480,meta,end,tracks:[track]};
  return {title:"🎵 'A' \"B\"\x01",score,track,data:notation(score,track)};
}

// Read actual cursor movement from the serialized notes, independently of the model.
function lengths(xml) {
  return [...xml.matchAll(/<measure .*?>(.*?)<\/measure>/gs)].map(([,bar])=>
    [...bar.matchAll(/<note>(.*?)<\/note>/gs)].reduce((sum,[,note])=>
      sum+(note.includes("<chord/>") ? 0 : Number(note.match(/<duration>(\d+)/)[1])),0));
}

test("MusicXML preserves chord pitches, dotted values, rests, ties and escaped names",()=>{
  const input=fixture([[0,480],[0,480,64],[480,720,61],[1440,960,67]],[],2400);
  const before=structuredClone(input);
  const xml=musicXML(input);
  assert.deepEqual(input,before);
  assert.deepEqual(lengths(xml),[384,384]);
  assert.ok(xml.includes("🎵 &apos;A&apos; &quot;B&quot;</work-title>"));
  assert.ok(xml.includes("<part-name>Keys &amp; &lt;Strings&gt;</part-name>"));
  assert.ok(xml.includes("<chord/><pitch><step>E</step><octave>4</octave>"));
  assert.ok(xml.includes("<step>C</step><alter>1</alter><octave>4</octave>"));
  assert.ok(xml.includes("<duration>144</duration><voice>1</voice><type>quarter</type><dot/>"));
  assert.ok(xml.includes("<rest/>"));
  for (const tag of ["tie","tied"]) for (const kind of ["start","stop"])
    assert.ok(xml.includes('<'+tag+' type="'+kind+'"/>'));
});

test("triplet notes and rest use the actual 32 divisions once each",()=>{
  const xml=musicXML(fixture([[0,160],[320,160,64]]));
  assert.deepEqual(lengths(xml),[384]);
  assert.equal(xml.match(/<duration>32<\/duration>/g)?.length,3);
  assert.equal(xml.match(/<actual-notes>3<\/actual-notes>/g)?.length,3);
  assert.ok(xml.includes("<rest/><duration>32</duration>"));
  assert.equal(xml.match(/<tuplet /g)?.length,2);
});

test("meter, key and tempo changes retain their positions inside sustained notes",()=>{
  const xml=musicXML(fixture([[0,4800]],[
    meter(0,4),{tick:0,event:{type:"keySignature",key:1,scale:0}},
    {tick:480,event:{type:"keySignature",key:-3,scale:1}},
    {tick:960,event:{type:"setTempo",microsecondsPerBeat:750000}},
    meter(1920,3),meter(3360,6,8)],4800));
  assert.deepEqual(lengths(xml),[384,288,288]);
  assert.equal(xml.match(/<time>/g)?.length,3);
  assert.ok(xml.includes("<beats>6</beats><beat-type>8</beat-type>"));
  assert.ok(xml.includes('<offset sound="yes">192</offset><sound tempo="80"/>'));
  assert.ok(xml.includes("<fifths>1</fifths><mode>major</mode>"));
  assert.match(xml,/<forward><duration>96.*<fifths>-3<\/fifths><mode>minor.*<backup><duration>96/s);
});

test("only the interrupted bar is implicit, the last bar has padding",()=>{
  const xml=musicXML(fixture([[0,1440]],[meter(960,3)],1440));
  assert.deepEqual(lengths(xml),[192,288]);
  assert.ok(xml.includes('<measure number="1" implicit="yes">'));
  assert.ok(xml.includes('<measure number="2">'));
  assert.ok(xml.includes("<rest/><duration>192</duration>"));
});

test("reject empty, percussion, clipped and inconsistent notation before export",()=>{
  assert.throws(()=>musicXML(fixture([])),/음표/);
  const input=fixture([[0,480]]);
  assert.throws(()=>musicXML({...input,track:{...input.track,channel:9}}),/드럼/);
  assert.throws(()=>musicXML({...input,data:{...input.data,truncated:true}}),/10,000/);
  input.data.measures[0].symbols.pop();
  assert.throws(()=>musicXML(input),/길이/);
  input.data.measures[0].symbols[0].units++;
  assert.throws(()=>musicXML(input),/음가/);
});

for (const paper of ["A4","Letter"]) test(paper+" lays out every bar exactly once within margins",()=>{
  const sizes=Array.from({length:101},(_,i)=>({width:200+i%4*50,height:150+i%3*20}));
  const {width,available}=pageSize(paper);
  const pages=layout(sizes,paper);
  assert.ok(pages.length>1);
  assert.deepEqual(pages.flat(2),sizes.map((_,i)=>i));
  for (const page of pages) {
    let height=-gap;
    for (const row of page) {
      assert.ok(row.reduce((n,i)=>n+sizes[i].width+gap,-gap)<=width);
      height+=Math.max(...row.map(i=>sizes[i].height))+gap;
    }
    assert.ok(height<=available);
  }
  assert.throws(()=>layout([{width,height:available+1}],paper),/용지/);
});
