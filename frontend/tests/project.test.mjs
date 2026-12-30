import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import test from "node:test";
import { openDB } from "idb";
import { readProject, ProjectFormatError, projectFormatVersion } from "../src/midi/projectFormat.ts";
import { load, recent, save, saveFailure, loadAudio, saveAudio } from "../src/midi/storage.ts";
import { readEffects } from "../src/midi/effects.ts";
import { handleSaveShortcut } from "../src/midi/saveShortcut.ts";
import { applyTiming, readTiming } from "../src/midi/tempo.ts";
import { decodeMidi, encodeMidi, timeMap } from "../src/midi/model.ts";

function legacy(id) {
  const track={id:"p",name:"Piano",channel:0,program:null,volume:100,muted:false,solo:false,
    notes:[{id:"n",start:120,length:960,pitch:60,velocity:99,release:25,bends:[{fraction:.5,value:-251}]}],
    events:[{tick:0,event:{type:"programChange",channel:0,programNumber:4,deltaTime:0}}]};
  const score={ppq:480,end:3840,tracks:[track],meta:[
    {tick:0,event:{type:"keySignature",key:1,scale:0,deltaTime:0}},
    {tick:120,event:{type:"marker",text:"A",deltaTime:120}},
    {tick:960,event:{type:"sequencerSpecific",data:new Uint8Array([1,2,3]),deltaTime:840}}
  ]};
  return {id,name:"곡 & test.mid",jobId:"job",original:score,edit:structuredClone(score),updated:100};
}

async function database() {
  await recent();
  return openDB("music-analysis-midi");
}

test("unversioned #35 markers and #40 defaults migrate once without rewriting the source",()=>{
  const old=legacy("old");
  old.edit.tracks[0].accompaniment=true;
  const before=structuredClone(old);
  const v1=readProject(old);
  assert.equal(v1.formatVersion,projectFormatVersion);
  assert.deepEqual(v1.original,before.original);
  assert.deepEqual(v1.edit.tracks[0].accompaniment,{pattern:"hold",velocity:99});
  assert.deepEqual(v1.edit.tracks[0].effects,readEffects());
  assert.deepEqual(old,before);
  assert.deepEqual(readProject(v1),v1);
  const empty=legacy("backing");
  empty.original.tracks=[];
  assert.deepEqual(readProject(empty).original.tracks,[]);
});

test("read legacy IndexedDB records lazily, preserve both scores, and upgrade on explicit save",async()=>{
  const db=await database();
  const old=legacy("upgrade");
  const t=old.edit.tracks[0];
  Object.assign(t,{program:40,volume:62,muted:true,solo:true,
    accompaniment:{pattern:"beat",velocity:90},
    plugin:{format:"vst3",cid:"F".repeat(32),name:"Piano",extra:"discard"}});
  t.notes[0]={...t.notes[0],pitch:63,velocity:105,start:480,length:1200};
  t.effects=readEffects({
    eq:{enabled:true,low:-3,mid:5,high:8},
    compressor:{enabled:true,threshold:-33,ratio:8,attack:20,release:270},
    reverb:{enabled:false,tone:5500,mix:34}
  });
  old.edit=applyTiming(old.edit,{tempos:[{at:0,bpm:120},{at:960,bpm:80}],
    meters:[{at:0,numerator:4,denominator:4},{at:1920,numerator:6,denominator:8}]},false);
  await db.put("projects",old,old.id);
  await saveAudio(old.id,new Blob(["reference"]));
  const project=await load(old.id);
  assert.deepEqual(await db.get("projects",old.id),old);
  assert.equal(project.formatVersion,1);
  assert.deepEqual(project.edit.tracks[0].plugin,{format:"vst3",cid:"F".repeat(32),name:"Piano"});
  project.updated=200;
  await save(project);
  const reopened=await load(old.id);
  assert.deepEqual(reopened,project);
  assert.deepEqual(reopened.original,old.original);
  assert.deepEqual(reopened.edit.tracks[0].notes,t.notes);
  assert.deepEqual(reopened.edit.tracks[0].effects,t.effects);
  assert.deepEqual(readTiming(reopened.edit,false),readTiming(old.edit,false));
  assert.equal((await db.get("projects",old.id)).formatVersion,1);
  assert.equal((await recent()).find(x=>x.id===old.id).updated,200);
  assert.equal(await (await loadAudio(old.id)).text(),"reference");
  assert.deepEqual(encodeMidi(old.edit),encodeMidi(reopened.edit));
  const midi=decodeMidi(encodeMidi(reopened.edit).buffer);
  assert.equal(timeMap(midi.ppq,midi.meta).seconds(1920),2.5);
  assert.deepEqual(readTiming(midi,false),readTiming(reopened.edit,false));
  assert.equal(midi.tracks[0].notes[0].velocity,105);
  db.close();
});

test("reject malformed scores before they can replace the last successful save",async()=>{
  const saved=readProject(legacy("invalid"));
  await save(saved);
  for (const mutate of [
    p=>p.formatVersion=null,p=>p.formatVersion=-1,p=>p.original=null,p=>p.edit.ppq=0,
    p=>p.edit.tracks[0].notes[0].velocity=0,p=>p.edit.tracks[0].notes[0].length=0,
    p=>p.edit.tracks[0].notes[0].start=NaN,p=>p.original.tracks[0].notes[0].pitch=128,
    p=>p.edit.tracks[0].volume=101,p=>p.edit.tracks[0].muted="true",
    p=>p.edit.tracks[0].plugin={format:"vst3",cid:"bad",name:"Invalid"},
    p=>p.edit.meta[0].event={type:"setTempo",deltaTime:0,microsecondsPerBeat:0},
    p=>p.edit.meta[0].event={type:"timeSignature",deltaTime:0,numerator:4,denominator:3},
    p=>p.edit.tracks.push(p.edit.tracks[0]),p=>p.edit.meta.reverse()
  ]) {
    const bad=structuredClone(saved);
    mutate(bad);
    await assert.rejects(save(bad),ProjectFormatError);
  }
  assert.deepEqual(await load(saved.id),saved);
  assert.throws(()=>readProject(saved,"not-this-id"),ProjectFormatError);
});

test("future-version records cannot be loaded or overwritten by an already open tab",async()=>{
  const db=await database();
  const stale=readProject(legacy("other-tab"));
  await save(stale);
  const future={formatVersion:projectFormatVersion+1,id:stale.id,payload:"opaque"};
  await db.put("projects",future,stale.id);
  const title=await db.get("titles",stale.id);
  await assert.rejects(load(stale.id),/최신 형식/);
  await assert.rejects(save({...stale,name:"stale"}),/최신 형식/);
  assert.deepEqual(await db.get("projects",stale.id),future);
  assert.deepEqual(await db.get("titles",stale.id),title);
  db.close();
});

test("quota error on the second write rolls back the first, retains memory edits and allows retry",async t=>{
  const db=await database();
  const saved=readProject(legacy("quota"));
  await save(saved);
  const title=await db.get("titles",saved.id);
  const edited=structuredClone(saved);
  edited.name="unsaved";
  edited.updated=500;
  edited.edit.tracks[0].notes[0].pitch=75;
  const put=IDBObjectStore.prototype.put;
  const mock=t.mock.method(IDBObjectStore.prototype,"put",function(...args){
    if (this.name==="titles") throw new DOMException("full","QuotaExceededError");
    return put.apply(this,args);
  });
  await assert.rejects(save(edited),error=>/저장 공간이 부족/.test(saveFailure(error)));
  mock.mock.restore();
  assert.deepEqual(await load(saved.id),saved);
  assert.deepEqual(await db.get("titles",saved.id),title);
  assert.equal(edited.edit.tracks[0].notes[0].pitch,75);
  await save(edited);
  assert.deepEqual(await load(saved.id),edited);
  assert.equal((await db.get("titles",saved.id)).name,"unsaved");
  db.close();
});

test("an asynchronous transaction abort cannot publish either store",async t=>{
  const db=await database();
  const saved=readProject(legacy("abort"));
  await save(saved);
  const title=await db.get("titles",saved.id);
  const put=IDBObjectStore.prototype.put;
  t.mock.method(IDBObjectStore.prototype,"put",function(...args){
    const request=put.apply(this,args);
    if(this.name==="titles") request.addEventListener("success",()=>this.transaction.abort());
    return request;
  });
  await assert.rejects(save({...saved,name:"discard"}),error=>/저장소/.test(saveFailure(error)));
  assert.deepEqual(await load(saved.id),saved);
  assert.deepEqual(await db.get("titles",saved.id),title);
  db.close();
});

function sliderKey(overrides={}) {
  return {
    code:"KeyS",ctrlKey:true,metaKey:false,defaultPrevented:false,
    target:{tagName:"INPUT",type:"range",closest:()=>null},
    preventDefault(){this.defaultPrevented=true;},
    ...overrides
  };
}

test("Ctrl+S and Cmd+S from a mixer range prevent browser save and persist current FX and volume",async()=>{
  const project=readProject(legacy("mixer-shortcut"));
  const track=project.edit.tracks[0];
  track.effects=readEffects();
  track.effects.eq.enabled=true;
  for (const ctrlKey of [true,false]) {
    track.effects.eq.low=ctrlKey ? 9 : 10;
    track.volume=ctrlKey ? 99 : 98;
    const event=sliderKey({ctrlKey,metaKey:!ctrlKey});
    const writes=[];
    assert.ok(handleSaveShortcut(event,false,()=>writes.push(save(project))));
    assert.equal(event.defaultPrevented,true);
    assert.equal(writes.length,1);
    await writes[0];
    const restored=(await load(project.id)).edit.tracks[0];
    assert.deepEqual(restored.effects,track.effects);
    assert.equal(restored.volume,track.volume);
  }
});

test("locked save and held shortcuts suppress browser save without writing",()=>{
  for (const [disabled,repeat] of [[true,false],[false,true]]) {
    const event=sliderKey({repeat});
    assert.ok(handleSaveShortcut(event,disabled,()=>assert.fail("unexpected save")));
    assert.equal(event.defaultPrevented,true);
  }
});

test("save handler leaves text, numbers, tempo dialog, composition and history keys alone",()=>{
  for (const overrides of [
    ...["text","number","password"].map(type=>({target:{...sliderKey().target,type}})),
    {target:{tagName:"BUTTON",closest:()=>({className:"msTempo"})}},
    {isComposing:true},{ctrlKey:false},{code:"KeyZ"},{code:"KeyY"},{code:"ArrowRight"}
  ]) {
    const event=sliderKey(overrides);
    assert.equal(handleSaveShortcut(event,false,()=>assert.fail("unexpected save")),false);
    assert.equal(event.defaultPrevented,false);
  }
});

test("failed mixer shortcut keeps the last saved settings and can retry the current edit",async t=>{
  const project=readProject(legacy("shortcut-quota"));
  await save(project);
  const edited=structuredClone(project);
  edited.edit.tracks[0].effects.eq.low=10;
  const put=IDBObjectStore.prototype.put;
  const fail=t.mock.method(IDBObjectStore.prototype,"put",function(...args){
    if (this.name==="titles") throw new DOMException("full","QuotaExceededError");
    return put.apply(this,args);
  });
  const shortcut=()=>{
    let write;
    const event=sliderKey();
    handleSaveShortcut(event,false,()=>{ write=save(edited); });
    assert.equal(event.defaultPrevented,true);
    return write;
  };
  await assert.rejects(shortcut(),{name:"QuotaExceededError"});
  assert.deepEqual(await load(project.id),project);
  assert.equal(edited.edit.tracks[0].effects.eq.low,10);
  fail.mock.restore();
  await shortcut();
  assert.deepEqual(await load(project.id),edited);
});
