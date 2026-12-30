import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import test from "node:test";
import { readProject } from "../src/midi/projectFormat.ts";
import { save, load, saveAudio, loadAudio } from "../src/midi/storage.ts";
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
