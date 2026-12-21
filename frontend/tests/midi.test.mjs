import assert from "node:assert/strict";
import { PluginEvents, packet, timelineEvents } from "../src/midi/pluginEvents.ts";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import test from "node:test";
import { writeMidi, parseMidi } from "midi-file";
import { decodeMidi, encodeMidi, performanceEvents, snap, timeMap } from "../src/midi/model.ts";
import { dragChanges, editVelocity, entries, replaceNotes } from "../src/midi/editing.ts";
import { requestInputs, updateInputs, watchInputs } from "../src/midi/inputs.ts";
import { listenForNotes } from "../src/midi/live.ts";
import { availableNotes, capture, countIn, insertRecording, timeRecording } from "../src/midi/recording.ts";
import { commitEdit, travelEdit } from "../src/midi/history.ts";
import { offline, pluginList, receive } from "../src/midi/plugins.ts";

function midi() {
  const events = [
    {type:"trackName",text:"Mixed",deltaTime:0},
    {type:"setTempo",microsecondsPerBeat:500000,deltaTime:0},
    {type:"timeSignature",numerator:4,denominator:4,metronome:24,thirtyseconds:8,deltaTime:0},
    {type:"programChange",channel:2,programNumber:25,deltaTime:0},
    {type:"controller",channel:2,controllerType:7,value:88,deltaTime:0},
    {type:"noteOn",channel:2,noteNumber:52,velocity:97,deltaTime:120},
    {type:"noteOn",channel:9,noteNumber:36,velocity:100,deltaTime:0},
    {type:"noteOff",channel:9,noteNumber:36,velocity:0,deltaTime:60},
    {type:"pitchBend",channel:2,value:-1234,deltaTime:60},
    {type:"noteOff",channel:2,noteNumber:52,velocity:4,deltaTime:120},
    {type:"pitchBend",channel:2,value:0,deltaTime:0},
    {type:"setTempo",microsecondsPerBeat:750000,deltaTime:120},
    {type:"timeSignature",numerator:6,denominator:8,metronome:24,thirtyseconds:8,deltaTime:1440},
    {type:"endOfTrack",deltaTime:480}
  ];
  return decodeMidi(new Uint8Array(writeMidi({
    header:{format:0,numTracks:1,ticksPerBeat:480}, tracks:[events]
  })).buffer);
}
const events = t => performanceEvents(t).map(({tick,event}) => [tick,{...event,deltaTime:0}]);
const notes = t => t.notes.map(({id,...note}) => note);
test("Type 0 channel split and Type 1 part / ensemble round-trip retain timing, bends and note edits", () => {
  const original = midi();
  const [part, drums] = original.tracks;
  assert.equal(drums.channel, 9);
  const edit = replaceNotes(original, new Map([[part.notes[0].id,{start:600,length:720,pitch:53,velocity:111}]]));
  const file = encodeMidi(edit);
  assert.equal(parseMidi(file).header.format,1);
  const reopened = decodeMidi(file.buffer);
  const solo = decodeMidi(encodeMidi(edit,part.id).buffer);
  assert.equal(solo.tracks.length,1);
  assert.equal(reopened.ppq,480);
  assert.equal(solo.ppq,480);
  assert.equal(original.tracks[0].notes[0].start,120);
  assert.deepEqual(notes(reopened.tracks[1]),notes(drums));
  for (const result of [reopened,solo]) {
    const track = result.tracks[0];
    assert.equal(track.channel,2);
    assert.deepEqual(notes(track), notes(edit.tracks[0]));
    assert.deepEqual(events(track), events(edit.tracks[0]));
    assert.deepEqual(events(track).filter(([,e]) => e.type === "pitchBend").map(([t,e]) => [t,e.value]), [[960,-1234],[1320,0]]);
    assert.deepEqual(result.meta.map(({tick,event}) => [tick,event.type]),original.meta.map(({tick,event}) => [tick,event.type]));
  }
});

test("meter, tempo and free/triplet tick mapping", () => {
  const score = midi(), map = timeMap(score.ppq,score.meta);
  assert.equal(map.seconds(960),1.25);
  assert.equal(map.ticks(1.25),960);
  assert.equal(map.meter(1920).unit,240);
  assert.equal(map.meter(1920).bar,2);
  assert.equal(snap(2063,160,map),2080);
  assert.equal(snap(2063,0,map),2063);
});

test("move, trim both edges, add, reject overlapping pitch, apply velocity and delete", () => {
  let score = midi();
  const track = score.tracks[0], n = track.notes[0], ids = new Set([n.id]);
  function drag(mode, delta, pitch = 0) {
    score = replaceNotes(score,dragChanges(entries(score,ids),mode,delta,pitch));
  }
  drag("move",120,3);
  drag("left",-60);
  drag("right",60);
  const changed = score.tracks[0].notes[0];
  assert.deepEqual([changed.start,changed.length,changed.pitch],[180,360,55]);
  const copy = {track:track.id,note:{...changed,id:"copy"}};
  assert.throws(() => replaceNotes(score,new Map(),[copy]), /겹칩니다/);
  copy.note.start = 540;
  score = replaceNotes(score,new Map(),[copy]);
  score = replaceNotes(score,new Map([[n.id,{velocity:78}],["copy",{velocity:78}]]));
  assert.deepEqual(score.tracks[0].notes.map(x => x.velocity),[78,78]);
  score = replaceNotes(score,new Map([["copy",null]]));
  assert.equal(score.tracks[0].notes.length,1);
});

test("program and volume override shared by synth and export without baking mute/solo", () => {
  const score = midi();
  const track = score.tracks[0];
  Object.assign(track,{volume:50,program:40,muted:true});
  const result = decodeMidi(encodeMidi(score).buffer).tracks[0];
  assert.deepEqual(events(track), events(result));
  assert.equal(result.events.find(e => e.event.type==="programChange").event.programNumber,40);
  assert.equal(result.events.find(e => e.event.type==="controller").event.value,44);
  assert.deepEqual(notes(track),notes(result));
});

test("reject invalid, empty and oversized imports", () => {
  assert.throws(() => decodeMidi(new ArrayBuffer(4)));
  assert.throws(() => decodeMidi(new ArrayBuffer(8*1024*1024+1)), /8 MB/);
  const score=midi();
  for (const t of score.tracks) t.notes=[];
  assert.throws(() => decodeMidi(encodeMidi(score).buffer), /음표/);
});

test("Web MIDI requires a secure context and handles missing API and rejected access", async () => {
  assert.equal(await requestInputs({}, false), "insecure");
  assert.equal(await requestInputs({}, true), "unsupported");
  for (const name of ["SecurityError", "NotAllowedError", "AbortError"]) {
    const browser = { async requestMIDIAccess() { throw new DOMException("", name); } };
    assert.equal(await requestInputs(browser, true), name === "AbortError" ? "failed" : "denied");
  }
});

test("input monitoring preserves selection by ID until disconnect and stops on cleanup", async () => {
  const access = new EventTarget();
  access.inputs = new Map();
  assert.equal(await requestInputs({ async requestMIDIAccess() { return access; } }, true), access);
  const change = () => access.dispatchEvent(new Event("statechange"));
  let state = { inputs: [], selected: "", lost: false };
  let updates = 0;
  const stop = watchInputs(access, inputs => {
    state = updateInputs(state, inputs);
    updates++;
  });
  assert.equal(updates, 1);
  assert.deepEqual(state.inputs, []);
  const a = { id: "a", name: "Keys", state: "connected" };
  const b = { ...a, id: "b" };
  access.inputs.set(a.id, a).set(b.id, b);
  change();
  assert.deepEqual(state.inputs, [a, b]);
  state.selected = b.id;
  access.inputs.delete(a.id);
  change();
  assert.equal(state.selected, b.id);
  b.state = "disconnected";
  change();
  assert.deepEqual(state, { inputs: [], selected: "", lost: true });
  b.state = "connected";
  change();
  assert.equal(state.selected, "");
  stop();
  const before = updates;
  change();
  assert.equal(updates, before);
});

function keyboard() {
  const input = new EventTarget();
  input.state = "connected";
  const send = (...bytes) => input.dispatchEvent(Object.assign(new Event("midimessage"), {
    data: new Uint8Array(bytes)
  }));
  return { input, send };
}

test("live chords, retrigger and note-offs are isolated by channel and pitch", () => {
  const { input, send } = keyboard();
  const started = [], released = [];
  const stop = listenForNotes(input, (pitch, velocity) => {
    const voice = started.push([pitch, velocity]);
    return () => released.push(voice);
  });
  send(0x90, 60, 80);
  send(0x90, 64, 90);
  send(0x91, 60, 30);
  send(0xb0, 64, 0);
  send(0x90, 60);
  assert.deepEqual(released, []);
  send(0x90, 60, 120);
  assert.deepEqual(started, [[60,80], [64,90], [60,30], [60,120]]);
  assert.deepEqual(released, [1]);
  send(0x91, 60, 0);
  send(0x80, 64, 48);
  send(0x80, 64, 0);
  assert.deepEqual(released, [1,3,2]);
  send(0x90, 60, 0);
  stop();
  assert.deepEqual(released, [1,3,2,4]);
});

test("switching, unplugging and closing release held voices and detach listeners once", () => {
  const a = keyboard(), b = keyboard();
  const events = [];
  const play = pitch => {
    events.push(pitch);
    return () => events.push(-pitch);
  };
  const detach = listenForNotes(a.input, play);
  a.send(0x90, 50, 100);
  detach();
  const close = listenForNotes(b.input, play);
  a.send(0x90, 55, 100);
  b.send(0x90, 60, 90);
  b.send(0x92, 67, 90);
  b.input.state = "disconnected";
  b.input.dispatchEvent(new Event("statechange"));
  assert.deepEqual(events, [50,-50,60,67,-60,-67]);
  b.send(0x90, 72, 100);
  close();
  const exit = listenForNotes(a.input, play);
  a.send(0x90, 70, 100);
  exit();
  a.send(0x90, 71, 100);
  assert.deepEqual(events, [50,-50,60,67,-60,-67,70,-70]);
});

function timedInput() {
  const { input } = keyboard();
  const dispatch = (timeStamp, ...bytes) => {
    const event = new Event(bytes.length ? "midimessage" : "statechange");
    Object.defineProperty(event, "timeStamp", {value: timeStamp});
    input.dispatchEvent(Object.assign(event, {data: new Uint8Array(bytes)}));
  };
  return { input, dispatch };
}

test("count-in uses the starting tempo and meter, ignores early keys and cancels cleanly", () => {
  const score = midi();
  const map = timeMap(score.ppq, score.meta);
  assert.deepEqual(countIn(map, 0, 1), { beats: 4, interval: .5 });
  assert.deepEqual(countIn(map, map.seconds(1920), 2), { beats: 12, interval: .375 });
  assert.equal(countIn(map, 0, 0).beats, 0);
  const {input, dispatch} = timedInput();
  const finish = capture(input, map, 2, stamp => stamp / 1000, () => "early");
  dispatch(1200, 0x90, 60, 90);
  assert.deepEqual(finish(1600), []);
  dispatch(2100, 0x90, 63, 70);
  assert.deepEqual(finish(2400), []);
});

test("capture maps chord, retrigger, release velocity and held notes across a tempo change", () => {
  const score = midi();
  const map = timeMap(score.ppq, score.meta);
  const {input, dispatch} = timedInput();
  let id = 0;
  const finish = capture(input, map, .25, stamp => (stamp - 1000) / 1000, () => "rec" + ++id);
  dispatch(1100, 0x90, 65, 54);
  dispatch(1250, 0x90, 60, 72);
  dispatch(1250, 0x91, 64, 108);
  dispatch(1300, 0x80, 65, 0);
  dispatch(1500, 0x90, 60, 91);
  dispatch(1875, 0x81, 64, 32);
  dispatch(1875, 0x90, 60, 0);
  dispatch(1875, 0x90, 70, 67);
  const recorded = finish(2250);
  assert.deepEqual(recorded.map(n => [n.pitch,n.start,n.length,n.velocity,n.release]), [
    [60,240,240,72,0], [64,240,480,108,32], [60,480,240,91,0], [70,720,240,67,0]
  ]);
  const track = score.tracks[0];
  const next = replaceNotes(score, new Map(), recorded.map(note => ({track:track.id, note})));
  const reopened = decodeMidi(encodeMidi(next).buffer);
  // A bend on a newly polyphonic passage belongs to the channel on import.
  const timing = track => notes(track).map(({bends, ...note}) => note);
  assert.deepEqual(timing(reopened.tracks[0]), timing(next.tracks[0]));
  assert.deepEqual(events(reopened.tracks[0]), events(next.tracks[0]));
  assert.deepEqual(notes(reopened.tracks[1]), notes(score.tracks[1]));
});

test("disconnect closes held notes once and same-pitch conflicts preserve original notes", () => {
  const {input, dispatch} = timedInput();
  const finish = capture(input, timeMap(480, []), 0, stamp => stamp / 1000, () => "rec");
  dispatch(250, 0x90, 60, 88);
  input.state = "disconnected";
  dispatch(500);
  dispatch(750, 0x90, 61, 99);
  const recorded = finish(1000);
  assert.equal(recorded.length, 1);
  const [note] = recorded;
  assert.equal(note.length, 240);
  const original = {...note, id:"original", start:120};
  const adjacent = {...note, id:"next", start:360};
  const chord = {...note, id:"chord", pitch:64};
  assert.deepEqual(availableNotes([original], [note, chord, adjacent]), [chord, adjacent]);
  assert.equal(original.length, 240);
});

test("zero timestamp MIDI packets fall back to the browser clock", () => {
  const {input, dispatch} = timedInput();
  const start = performance.now();
  const finish = capture(input, timeMap(480, []), 0, stamp => (stamp - start) / 1000, () => "now");
  dispatch(0, 0x90, 60, 80);
  dispatch(0, 0x80, 60, 0);
  assert.ok(finish()[0].length >= 1);
});

function played(id, start, pitch = 60, length = 90) {
  return {id, start, pitch, length, velocity:93, release:27, bends:[]};
}

test("original and straight/triplet recording timing preserve durations and velocities across tempo changes", () => {
  const score = midi();
  const map = timeMap(score.ppq, score.meta);
  const {input, dispatch} = timedInput();
  const finish = capture(input, map, 0, ms => ms / 1000, () => "take");
  dispatch(420, 0x90, 61, 101);
  dispatch(650, 0x80, 61, 29);
  const raw = finish(800);
  assert.equal(map.tempo(480).us, 750000);
  assert.equal(raw[0].length, 576 - 403);
  for (const [step, start] of [[0,403], [120,360], [160,480], [80,400]]) {
    assert.deepEqual(timeRecording(raw, map, step), [{...raw[0], start}]);
    assert.equal(raw[0].start, 403);
  }
});

test("a meter change ends a partial grid interval and restarts triplet spacing", () => {
  const map = timeMap(480, [{tick:530, event:{type:"timeSignature", numerator:3, denominator:8}}]);
  const raw = [470, 501, 515, 529, 535, 619].map(tick => played(String(tick), tick));
  assert.deepEqual(timeRecording(raw, map, 160).map(n => n.start), [480,480,530,530,530,690]);
});

test("recording protects original notes after snapping and allows chords and touching boundaries", () => {
  const score = midi(), track = score.tracks[0];
  const map = timeMap(score.ppq, score.meta);
  const before = structuredClone(score);
  // The existing pitch 52 occupies [120,360). Only grid mode moves this note into it.
  const near = played("near", 61, 52, 45);
  assert.equal(insertRecording(score, track, [near], map, 0).excluded, 0);
  const blocked = insertRecording(score, track, [near], map, 120);
  assert.equal(blocked.score, score);
  assert.equal(blocked.excluded, 1);
  const result = insertRecording(score, track, [
    played("left", 4, 52, 120), near, played("chord", 115, 61, 25),
    played("duplicate", 149, 61, 20), played("right", 350, 52),
  ], map, 120);
  assert.equal(result.excluded, 2);
  assert.deepEqual([...result.ids], ["left", "chord", "right"]);
  assert.deepEqual(score, before);
  assert.equal(result.score.tracks[1], score.tracks[1]);
  assert.ok(result.score.tracks[0].notes.includes(track.notes[0]));
});

test("one recording is one history entry even after a slider edit, redo reuses the exact take", () => {
  const score = midi(), track = score.tracks[0];
  const map = timeMap(score.ppq, score.meta);
  const edited = replaceNotes(score, new Map([[track.notes[0].id, {velocity:76}]]));
  const previous = commitEdit({edit:score, past:[], future:[]}, edited, false);
  const result = insertRecording(edited, edited.tracks[0], [
    played("one", 702), played("two", 705, 67)
  ], map, 160);
  const before = {ids:new Set([track.notes[0].id]), position:.6, target:track.id, focus:track.id};
  const after = {...before, ids:result.ids, position:1.5};
  const recorded = commitEdit(previous, result.score, true, {before, after});
  assert.equal(recorded.past.length, 2);
  const undo = travelEdit(recorded, true);
  assert.equal(undo.history.edit, edited);
  assert.deepEqual(undo.view, before);
  assert.equal(travelEdit(undo.history, true).history.edit, score);
  // A fully rejected take must preserve redo.
  const empty = insertRecording(edited, edited.tracks[0], [played("blocked", 120, 52)], map, 0);
  assert.equal(commitEdit(undo.history, empty.score, false), undo.history);
  const redo = travelEdit(undo.history, false);
  assert.deepEqual(redo.view, after);
  assert.equal(redo.history.edit, result.score);
  const file = encodeMidi(redo.history.edit);
  assert.deepEqual(notes(decodeMidi(file.buffer).tracks[0]), notes(result.score.tracks[0]));
  assert.deepEqual(result.score.tracks[0].notes.slice(-2).map(n => n.start), [640,640]);
});

function dynamicScore() {
  const score = midi();
  return replaceNotes(score, new Map(), [8, 65, 120].map((velocity, i) => ({
    track: score.tracks[0].id, note: {...played("dynamic-" + i, 600 + 120 * i), velocity},
  })));
}

const velocities = score => score.tracks[0].notes.map(note => note.velocity);

test("track velocity offsets preserve dynamics, clamp at MIDI limits and isolate other tracks", () => {
  const score = dynamicScore();
  const scope = {track: score.tracks[0].id};
  const louder = editVelocity(score, scope, "relative", 12);
  assert.deepEqual(velocities(louder), [109, 20, 77, 127]);
  assert.deepEqual(velocities(editVelocity(score, scope, "relative", -20)), [77, 1, 45, 100]);
  assert.deepEqual(velocities(score), [97, 8, 65, 120]);
  assert.equal(louder.tracks[1], score.tracks[1]);
  assert.equal(louder.tracks[0].volume, score.tracks[0].volume);
  assert.deepEqual(louder.tracks[0].notes.map(({velocity, ...rest}) => rest),
    score.tracks[0].notes.map(({velocity, ...rest}) => rest));
  assert.equal(editVelocity(score, scope, "relative", 0), score);
  assert.equal(editVelocity(score, scope, "relative", NaN), score);
});

test("mixed selection supports absolute and relative velocity and each batch undoes in one step", () => {
  const score = dynamicScore();
  const both = {ids: new Set(["dynamic-0", "dynamic-1"])};
  const track = editVelocity(score, {track:score.tracks[0].id}, "relative", 5);
  const offset = editVelocity(track, both, "relative", -15);
  assert.deepEqual(velocities(offset), [102, 1, 55, 125]);
  const fixed = editVelocity(offset, both, "absolute", 91);
  assert.deepEqual(velocities(fixed), [102, 91, 91, 125]);
  assert.equal(editVelocity(fixed, both, "absolute", 91), fixed);
  assert.deepEqual(velocities(editVelocity(fixed, both, "absolute", 0)), [102, 1, 1, 125]);
  assert.deepEqual(velocities(editVelocity(fixed, both, "absolute", 128)), [102, 127, 127, 125]);
  let history = {edit:score, past:[], future:[]};
  for (const edit of [track, offset, fixed]) history = commitEdit(history, edit, false);
  for (const expected of [offset, track, score]) {
    history = travelEdit(history, true).history;
    assert.equal(history.edit, expected);
  }
  for (const expected of [track, offset, fixed]) {
    history = travelEdit(history, false).history;
    assert.equal(history.edit, expected);
  }
});

test("volume writes CC7 independently of edited Note On velocity in ensemble and track exports", () => {
  const score = dynamicScore();
  const track = score.tracks[0];
  const edited = editVelocity(score, {track:track.id}, "relative", 12);
  const mixed = {...edited, tracks:[{...edited.tracks[0], volume:50, muted:true}, edited.tracks[1]]};
  for (const only of [undefined, track.id]) {
    const bytes = encodeMidi(mixed, only);
    const channel = parseMidi(bytes).tracks[1];
    assert.deepEqual(channel.filter(e => e.type === "noteOn").map(e => e.velocity), [109,20,77,127]);
    // The imported track starts at CC7 88. The 50% mixer setting scales it to 44.
    assert.ok(channel.some(e => e.type === "controller" && e.controllerType === 7 && e.value === 44));
    const reopened = decodeMidi(bytes.buffer);
    assert.deepEqual(notes(reopened.tracks[0]), notes(edited.tracks[0]));
    if (!only) assert.deepEqual(notes(reopened.tracks[1]), notes(score.tracks[1]));
  }
});

test("VST3 catalog identifies equal names by CID and ignores stale scan results", () => {
  const items = ["A","B"].map(key => ({cid:key.repeat(32), name:"Synth"}));
  const scan = receive(offline, 4, {v:1, id:4, type:"progress", done:1, total:2, error:"timeout"});
  assert.match(scan.failures[0], /시간 초과/);
  const done = receive(scan, 4, {v:1, id:4, type:"complete", items, total:2});
  assert.deepEqual(done.items.map(p => p.cid), items.map(p => p.cid));
  assert.equal(receive(done, 4, {v:1, id:2, type:"complete", items:[]}), done);
  const cancelled = receive(scan, 5, {v:1, id:5, type:"cancelled"});
  assert.equal(receive(cancelled, 5, {v:1, id:4, type:"complete", items}), cancelled);
  assert.equal(cancelled.items.length, 0);
  assert.throws(() => receive(scan, 4, {v:2, id:4, type:"complete", items}));
  assert.throws(() => pluginList([items[0],items[0]]));
  assert.throws(() => pluginList([{cid:items[0].cid,name:"/private/path"}]));
});

test("track plugin choice retains only display identity and never modifies GM export", () => {
  const original = midi();
  const [plugin] = pluginList([{cid:"F".repeat(32), name:"Keys", path:"ignored", session:"ignored"}]);
  const edited = {...original, tracks:original.tracks.map((track,i) => i ? track : {...track, plugin})};
  const restored = structuredClone(edited);
  assert.deepEqual(restored.tracks[0].plugin, {format:"vst3", cid:"F".repeat(32), name:"Keys"});
  assert.equal(restored.tracks[1].plugin, undefined);
  assert.deepEqual(encodeMidi(restored), encodeMidi(original));
  assert.equal(decodeMidi(encodeMidi(restored).buffer).tracks[0].plugin, undefined);
  const history = commitEdit({edit:original, past:[], future:[]}, edited, false);
  assert.equal(travelEdit(history, true).history.edit, original);
});


const key = {id:1, pitch:60, velocity:97, channel:2, live:false};
test("plugin endpoints cross a tempo change and compensate instrument latency", () => {
  const score = midi(), map = timeMap(score.ppq, score.meta);
  const events = timelineEvents(key, 48000, 48, 1+map.seconds(240), 1+map.seconds(960));
  assert.deepEqual(events.map(e=>e.frame), [59952,107952]);
  const queue = new PluginEvents();
  events.forEach(e => queue.push(e));
  assert.deepEqual(queue.block(59776), []);
  const first = queue.block(59904);
  assert.deepEqual(first, [{...key, on:true, frame:48}]);
  const view = new DataView(packet(3,59904,first));
  assert.equal(view.getUint32(0,true),3);
  assert.equal(view.getBigUint64(4,true),59904n);
  assert.deepEqual([...new Uint8Array(view.buffer,16)], [48,0,2,60,97,1,60,1]);
  assert.equal(queue.block(107904)[0].frame,48);
});

test("seek drops future piano notes and retains overlapping live keys through unplug", () => {
  const q = new PluginEvents();
  const live = {...key, live:true, id:2, frame:0, on:true};
  q.push({...key,on:true,frame:1});
  q.push({...key,id:3,on:true,frame:2,pitch:64});
  q.push({...key,id:4,on:true,frame:800,pitch:67});
  assert.equal(q.block(0).length,2);
  q.push(live);
  assert.deepEqual(q.block(128),[]);
  q.resetTimeline();
  assert.deepEqual(q.block(256).map(e=>[e.pitch,e.on]),[[64,false]]);
  assert.deepEqual(q.block(768),[]);
  q.push({...live,on:false,velocity:0});
  assert.deepEqual(q.block(896).map(e=>[e.pitch,e.on,e.id]),[[60,false,1]]);
});

test("plugin voices separate channels and order a retrigger before a distant release", () => {
  const q = new PluginEvents();
  q.push({...key,on:true,frame:1});
  q.push({...key,id:2,channel:3,on:true,frame:1});
  q.push({...key,id:2,channel:3,on:false,frame:900});
  q.push({...key,id:3,on:true,frame:130});
  q.push({...key,on:false,frame:130});
  assert.equal(q.block(0).length,2);
  assert.deepEqual(q.block(128).map(e=>[e.id,e.on,e.frame]),[[1,false,2],[3,true,2]]);
  assert.equal(q.block(896)[0].channel,3);
});

test("Worklet rejects stale PCM, tolerates a short gap and reports sustained starvation", () => {
  const messages = [];
  let Output;
  const clock = {
    currentFrame:0, sampleRate:48000,
    AudioWorkletProcessor:class {port = {postMessage:m=>messages.push(m.type)}},
    registerProcessor:(_, ctor)=>{ Output = ctor; },
  };
  runInNewContext(readFileSync(new URL("../src/midi/pluginWorklet.js",import.meta.url),"utf8"),clock);
  const node = new Output({processorOptions:{block:128,ahead:1}});
  const channel = {postMessage(){},close(){}};
  node.port.onmessage({data:channel});
  function process() {
    const output = [new Float32Array(128),new Float32Array(128)];
    node.process([], [output]);
    clock.currentFrame += 128;
    return output[0][0];
  }
  const pcm = new ArrayBuffer(1036);
  new Float32Array(pcm,12).fill(.5);
  process();
  channel.onmessage({data:{generation:1,frame:128,pcm}});
  assert.equal(process(),.5);
  node.port.onmessage({data:{generation:2}});
  channel.onmessage({data:{generation:2}});
  process();
  channel.onmessage({data:{generation:1,frame:384,pcm}});
  assert.equal(process(),0);
  for (let i=0; i<20; i++) process();
  assert.deepEqual(messages,["active"]);
  channel.onmessage({data:{generation:2,frame:clock.currentFrame,pcm}});
  assert.equal(process(),.5);
  for (let i=0; i<188; i++) process();
  assert.deepEqual(messages,["active","failed"]);
});
