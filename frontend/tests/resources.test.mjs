import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import test from "node:test";
import { readProject } from "../src/midi/projectFormat.ts";
import { save, load, saveAudio, loadAudio, recent, removeProject, jobKey } from "../src/midi/storage.ts";
import { reconnectReference, restoreReference } from "../src/midi/reference.ts";
import { offline, receive, pluginMatch, shouldReleasePlugin } from "../src/midi/plugins.ts";

const plugin = {format:"vst3",cid:"A".repeat(32),name:"Keys"};
const other = {...plugin,cid:"B".repeat(32)};
const file = new File(["RIFF....WAVEdata"],"test.wav",{type:"audio/wav"});
const buffer = {duration:1,length:8000,numberOfChannels:1};
const decode = async data => {
  if (new TextDecoder().decode(data)!==await file.text()) throw Error();
  return buffer;
};
const current = ()=>true;

function project(id) {
  const track = {id:"t",name:"Keys",channel:0,program:0,volume:80,muted:false,solo:false,
    notes:[{id:"n",start:120,length:240,pitch:60,velocity:93,release:0,bends:[]}],events:[]};
  const original = {ppq:480,end:1920,tracks:[track],meta:[]};
  const edit = structuredClone(original);
  edit.tracks[0].plugin = plugin;
  edit.tracks[0].notes[0].velocity = 100;
  return readProject({id,name:"Song",updated:1,original,edit});
}

test("missing or unreadable audio does not prevent opening and editing MIDI",async()=>{
  const song = project("missing");
  await save(song);
  assert.equal((await restoreReference(song.id,decode)).status,"missing");
  await saveAudio(song.id,new Blob(["corrupt"]));
  assert.equal((await restoreReference(song.id,decode)).status,"unreadable");
  const opened = await load(song.id);
  opened.edit.tracks[0].volume = 60;
  await save(opened);
  assert.deepEqual(await load(song.id),opened);
  assert.deepEqual(opened.original,song.original);
});

test("only a decodable current reference replaces the stored Blob on reopen",async()=>{
  const song = project("replace");
  await save(song);
  await saveAudio(song.id,new Blob(["previous"]));
  for (const bad of [new File(["bad"],"x.txt"),new File([],"x.wav"),new File(["bad"],"x.mp3"),
    new File(["RIFF....WAVE"],"x.wav")]) {
    await assert.rejects(reconnectReference(song.id,bad,decode,current));
  }
  await assert.rejects(reconnectReference(song.id,file,async()=>({...buffer,duration:NaN}),current));
  assert.equal(await reconnectReference(song.id,file,decode,()=>false),undefined);
  assert.equal(await (await loadAudio(song.id)).text(),"previous");
  assert.equal(await reconnectReference(song.id,file,decode,current),buffer);
  assert.deepEqual(await restoreReference(song.id,decode),{status:"stored",buffer});
  assert.deepEqual(await load(song.id),song);
});

test("audio storage errors preserve the previous reference and project",async t=>{
  const song = project("quota");
  await save(song);
  await saveAudio(song.id,new Blob([file]));
  const put = IDBObjectStore.prototype.put;
  t.mock.method(IDBObjectStore.prototype,"put",function(...args){
    if (this.name==="audio") throw new DOMException("full","QuotaExceededError");
    return put.apply(this,args);
  });
  await assert.rejects(reconnectReference(song.id,new File(["RIFF....WAVEnew"],"new.wav"),
    async()=>buffer,current),/저장 실패/);
  assert.equal((await restoreReference(song.id,decode)).status,"stored");
  const get = IDBObjectStore.prototype.get;
  t.mock.method(IDBObjectStore.prototype,"get",function(...args){
    if (this.name==="audio") throw new DOMException("denied","NotAllowedError");
    return get.apply(this,args);
  });
  assert.equal((await restoreReference(song.id,decode)).status,"unreadable");
  assert.deepEqual(await load(song.id),song);
});

test("only completed scans identify missing classes and release affected routes",()=>{
  const scan = {...offline,phase:"scanning"};
  const complete = receive(scan,2,{v:1,id:2,type:"complete",items:[other]});
  for (const state of [offline,scan,{...complete,failures:["timeout"]},
    ...["cancelled","failed"].map(type=>receive(scan,2,{v:1,id:2,type}))])
    assert.equal(pluginMatch(plugin,state).status,"unchecked");
  assert.deepEqual(pluginMatch(plugin,complete),{status:"missing",sameName:true});
  assert.equal(shouldReleasePlugin(plugin.cid,scan),false);
  assert.equal(shouldReleasePlugin(plugin.cid,complete),true);
  assert.equal(shouldReleasePlugin(other.cid,complete),false);
  assert.equal(shouldReleasePlugin(other.cid,offline),true);
});

test("reinstall restores the saved CID even after rename without rewriting the project",async()=>{
  const song = project("reinstall");
  await save(song);
  const saved = (await load(song.id)).edit.tracks[0].plugin;
  const scan = items=>receive(offline,3,{v:1,id:3,type:"complete",items});
  assert.equal(pluginMatch(saved,scan([])).status,"missing");
  assert.equal(pluginMatch(saved,scan([other,plugin])).status,"found");
  const renamed = {...plugin,name:"New Keys"};
  assert.deepEqual(pluginMatch(saved,scan([renamed])),{status:"renamed",item:renamed});
  assert.deepEqual(await load(song.id),song);
});

async function checkStored(id,expected) {
  assert.equal(!!await load(id),expected);
  assert.equal((await recent()).some(item=>item.id===id),expected);
  assert.equal(!!await loadAudio(id),expected);
}

test("repeated unsaved imports decode for immediate playback without writing audio",async t=>{
  const put = t.mock.method(IDBObjectStore.prototype,"put");
  for (const id of ["file:1","file:2"]) {
    const song = {...project(id),updated:0};
    assert.equal(await reconnectReference(undefined,file,decode,current),buffer);
    assert.equal(await reconnectReference(undefined,file,decode,()=>false),undefined);
    await checkStored(song.id,false);
  }
  assert.equal(put.mock.callCount(),0);
});

test("first save publishes the staged reference, reopening and deleting cover all stores",async()=>{
  const song = project("file:3");
  await reconnectReference(undefined,file,decode,current);
  await save(song,file);
  await checkStored(song.id,true);
  assert.deepEqual(await load(song.id),song);
  assert.deepEqual(await restoreReference(song.id,decode),{status:"stored",buffer});
  await removeProject(song.id);
  await checkStored(song.id,false);
});

test("quota failure on the audio write rolls back project and title and allows retry",async t=>{
  const song = project("file:4");
  const put = IDBObjectStore.prototype.put;
  const failure = t.mock.method(IDBObjectStore.prototype,"put",function(...args){
    if (this.name==="audio") throw new DOMException("full","QuotaExceededError");
    return put.apply(this,args);
  });
  await assert.rejects(save(song,file),{name:"QuotaExceededError"});
  await checkStored(song.id,false);
  failure.mock.restore();
  await save(song,file);
  await checkStored(song.id,true);
});

test("an abort after all writes preserves the prior score, listing and audio",async t=>{
  const song = project("file:5");
  await save(song,file);
  const previous = await recent();
  const put = IDBObjectStore.prototype.put;
  t.mock.method(IDBObjectStore.prototype,"put",function(...args){
    const req = put.apply(this,args);
    if (this.name==="audio") req.addEventListener("success",()=>this.transaction.abort());
    return req;
  });
  const changed = {...song,name:"Changed",updated:999,edit:song.original};
  await assert.rejects(save(changed,new Blob(["replacement"])));
  assert.deepEqual(await load(song.id),song);
  assert.deepEqual(await recent(),previous);
  assert.equal(await (await loadAudio(song.id)).text(),await file.text());
});

test("discarding a staged replacement and saving MIDI alone leave analysis uploads intact",async()=>{
  const song = {...project(jobKey("analysis")),jobId:"analysis"};
  await saveAudio(song.id,new Blob(["upload"]));
  await reconnectReference(undefined,file,decode,current);
  assert.equal(await (await loadAudio(song.id)).text(),"upload");
  await save(song);
  await save({...song,updated:200});
  assert.equal(await (await loadAudio(song.id)).text(),"upload");
});
