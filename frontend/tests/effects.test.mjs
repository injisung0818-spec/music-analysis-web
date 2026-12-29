import test from "node:test";
import assert from "node:assert/strict";
import { readEffects, resetEffect, parameters, effectNames } from "../src/midi/effects.ts";
import { TrackMixer, sameTimeline } from "../src/midi/effectGraph.ts";
import { encodeMidi, decodeMidi } from "../src/midi/model.ts";
import { commitEdit, travelEdit } from "../src/midi/history.ts";

function track(id,patch={}) {
  return {id,name:id,channel:0,volume:100,muted:false,solo:false,program:null,events:[],
    notes:[{id:"a",start:0,length:120,pitch:60,velocity:90,release:0,bends:[]}],...patch};
}
function enabled() {
  const fx=readEffects();
  for (const name of effectNames) fx[name].enabled=true;
  return fx;
}

// Minimal Web Audio graph with strict connection accounting and target values.
function audio() {
  const nodes=[];
  const param=()=>({value:1,cancelScheduledValues(){},setTargetAtTime(value,time,constant){
    assert.equal(time,3);
    assert.ok(Number.isFinite(value) && constant>0);
    this.value=value;
  }});
  function node(kind) {
    const item={kind,targets:new Set(),gain:param(),frequency:param(),threshold:param(),ratio:param(),attack:param(),release:param(),
      connect(target){
        assert.ok(!this.targets.has(target),"duplicate edge");
        this.targets.add(target);
        return target;
      },
      disconnect(target){
        if (target) assert.ok(this.targets.delete(target),"unknown edge");
        else this.targets.clear();
      }};
    nodes.push(item);
    return item;
  }
  const ctx={currentTime:3,sampleRate:44100,
    createBuffer:(channels,length)=>({getChannelData:()=>new Float32Array(length)}),
    createGain:()=>node("gain"),createConvolver:()=>node("room"),
    createDynamicsCompressor:()=>node("compressor"),createBiquadFilter:()=>node("filter")};
  const bus=node("bus");
  const mixer=new TrackMixer(ctx,bus);
  const active=kind=>nodes.filter(n=>n.kind===kind && n.targets.size);
  const faders=()=>nodes.filter(n=>n.targets.has(bus));
  const close=()=>{
    mixer.close();
    mixer.close();
    assert.ok(nodes.every(n=>!n.targets.size));
  };
  return {mixer,nodes,active,faders,close};
}

test("legacy defaults are bypassed, independent and bounded for every parameter",()=>{
  const defaults=readEffects();
  assert.deepEqual(defaults.eq,{enabled:false,low:0,mid:0,high:0});
  for (const name of effectNames) {
    assert.equal(defaults[name].enabled,false);
    for (const [key,[,min,max,initial]] of Object.entries(parameters[name])) {
      for (const [input,want] of [[max+1,max],[min-1,min],[NaN,initial],["1",initial],[Infinity,initial]]) {
        const fx=readEffects({[name]:{enabled:1,[key]:input}});
        assert.equal(fx[name][key],want);
        assert.equal(fx[name].enabled,false);
      }
    }
  }
  const other=readEffects();
  other.eq.low=11;
  assert.equal(defaults.eq.low,0);
});

test("bypass retains values, reset affects only one processor, and history is serializable",()=>{
  const effects=enabled();
  effects.eq.low=9;
  effects.reverb.mix=67;
  const bypass=readEffects({...effects,eq:{...effects.eq,enabled:false}});
  assert.equal(bypass.eq.low,9);
  const reset=resetEffect(bypass,"eq");
  assert.deepEqual(reset.eq,readEffects().eq);
  assert.deepEqual(reset.reverb,effects.reverb);
  const edit={ppq:480,end:480,meta:[],tracks:[track("t",{effects}),track("b")]};
  const next={...edit,tracks:[{...edit.tracks[0],effects:reset},edit.tracks[1]]};
  const history=commitEdit({edit,past:[],future:[]},next,false);
  const undo=travelEdit(history,true);
  assert.equal(undo.history.edit,edit);
  const restored=structuredClone(travelEdit(undo.history,false).history.edit);
  assert.deepEqual(readEffects(restored.tracks[0].effects),reset);
  assert.deepEqual(restored.tracks[1],edit.tracks[1]);
});

test("bypassed tracks allocate no processors and live edits preserve input identity",()=>{
  const {mixer,nodes,active,faders,close}=audio();
  const a=track("a"), b=track("b");
  mixer.sync([a,b]);
  const input=mixer.input("a");
  assert.notEqual(input,mixer.input("b"));
  assert.ok(nodes.every(n=>n.kind==="gain" || n.kind==="bus"));
  const effects=enabled();
  mixer.sync([{...a,effects},b]);
  const count=nodes.length;
  for (let i=0;i<100;i++) mixer.sync([{...a,effects:{...effects,eq:{...effects.eq,mid:i%12}}},b]);
  assert.equal(nodes.length,count);
  assert.equal(mixer.input("a"),input);
  assert.equal(faders().length,2);
  assert.deepEqual(active("filter").map(n=>n.type).sort(),["highshelf","lowpass","lowshelf","peaking"]);
  assert.equal(active("filter").find(n=>n.type==="peaking").gain.value,3);
  assert.equal(active("compressor")[0].attack.value,.01);
  assert.equal(active("compressor")[0].release.value,.25);
  assert.equal(active("room").length,1);
  mixer.sync([b]);
  assert.equal(input.targets.size,0);
  assert.equal(active("room").length,0);
  assert.equal(faders().length,1);
  close();
});

test("bypass cancels pending disposal on re-enable, then releases all wet branches",async()=>{
  const {mixer,active,close}=audio();
  const a=track("a",{effects:enabled()});
  mixer.sync([a]);
  const room=active("room")[0];
  mixer.sync([track("a")]);
  mixer.sync([a]);
  await new Promise(resolve=>setTimeout(resolve,120));
  assert.equal(active("room")[0],room);
  mixer.clearTails();
  assert.equal(room.targets.size,0);
  assert.equal(active("room").length,1);
  mixer.sync([track("a")]);
  await new Promise(resolve=>setTimeout(resolve,120));
  for (const name of ["room","compressor","filter"]) assert.equal(active(name).length,0);
  close();
});

test("post-effect faders honor volume, mute and solo independently",()=>{
  const {mixer,active,faders,close}=audio();
  const a=track("a",{effects:enabled(),volume:45}), b=track("b",{effects:enabled(),volume:75});
  const levels=()=>faders().map(f=>f.gain.value);
  mixer.sync([a,b]);
  assert.deepEqual(levels(),[.45,.75]);
  const rooms=active("room");
  assert.notEqual(rooms[0],rooms[1]);
  assert.equal(rooms[0].buffer,rooms[1].buffer);
  mixer.sync([a,{...b,solo:true}]);
  assert.deepEqual(levels(),[0,.75]);
  mixer.sync([a,{...b,muted:true}]);
  assert.deepEqual(levels(),[.45,0]);
  mixer.sync([{...a,volume:0},b]);
  assert.deepEqual(levels(),[0,.75]);
  close();
});

test("effect and fader updates preserve scheduling and MIDI export keeps CC7 and velocity",()=>{
  const t=track("a",{volume:50,events:[{tick:0,event:{type:"controller",channel:0,controllerType:7,value:90,deltaTime:0}}]});
  const fx={...t,effects:enabled()};
  assert.ok(sameTimeline([t],[fx]));
  assert.ok(sameTimeline([t],[{...fx,volume:12}]));
  for (const patch of [{muted:true},{solo:true},{notes:[]},{program:4},{events:[]},{plugin:{cid:"x"}}])
    assert.equal(sameTimeline([t],[{...fx,...patch}]),false);
  const score={ppq:480,end:480,meta:[],tracks:[t]};
  for (const id of ["a",undefined]) {
    const bytes=encodeMidi({...score,tracks:[fx]},id);
    assert.deepEqual(bytes,encodeMidi(score,id));
    const result=decodeMidi(bytes.buffer).tracks[0];
    assert.equal(result.notes[0].velocity,90);
    assert.equal(result.events[0].event.value,45);
    assert.equal(result.effects,undefined);
  }
});
