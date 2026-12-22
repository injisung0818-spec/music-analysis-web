import { quarter, type Head, type Measure, type SymbolData } from "./notation.ts";
import { measureLength, validateExport, type ExportScore } from "./scoreExport.ts";

function text(value:string) {
  return value.replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu,"")
    .replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")
    .replace(/"/g,"&quot;").replace(/'/g,"&apos;");
}

const types:Record<number,string> = {1:"whole",2:"half",4:"quarter",8:"eighth",16:"16th",32:"32nd",64:"64th",128:"128th"};
const steps = "CCDDEFFGGAAB";
function pitch(head:Head) {
  const pc = head.pitch % 12;
  const octave = Math.floor(head.pitch/12)-1;
  if (octave < 0) throw Error("MIDI 12 미만 음높이는 MusicXML 옥타브 범위를 벗어납니다.");
  const alter = steps[pc] === steps[pc-1] ? "<alter>1</alter>" : "";
  return `<pitch><step>${steps[pc]}</step>${alter}<octave>${octave}</octave></pitch>`;
}

function symbolXML(s:SymbolData) {
  const triplet = s.triplet !== undefined;
  const heads = s.heads.length ? s.heads : [null];
  return heads.map((head,index)=>{
    const ties = [];
    if (head?.tieIn) ties.push("stop");
    if (head?.tieOut) ties.push("start");
    const marks = ties.map(t=>`<tied type="${t}"/>`);
    if (triplet && index===0) {
      if (s.offset===s.triplet) marks.push('<tuplet type="start" bracket="yes"/>');
      if (s.offset===s.triplet!+2*s.units) marks.push('<tuplet type="stop"/>');
    }
    // units already includes the 3:2 ratio. time-modification specifies spelling.
    return "<note>"+(index ? "<chord/>" : "")+(head ? pitch(head) : "<rest/>")+
      `<duration>${s.units}</duration>`+ties.map(t=>`<tie type="${t}"/>`).join("")+
      `<voice>1</voice><type>${types[s.denominator]}</type>`+(s.dotted ? "<dot/>" : "")+
      (triplet ? "<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>" : "")+
      (marks.length ? "<notations>"+marks.join("")+"</notations>" : "")+"</note>";
  }).join("\n");
}

function tempoXML(bpm:number, offset:number) {
  const speed = Number(bpm.toFixed(6));
  return '<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit>'+
    `<per-minute>${speed}</per-minute></metronome></direction-type>`+
    (offset ? `<offset sound="yes">${offset}</offset>` : "")+`<sound tempo="${speed}"/></direction>`;
}

export function musicXML(input:ExportScore) {
  validateExport(input);
  const {title,track,score,data} = input;
  const name = text(title);
  const out = ['<?xml version="1.0" encoding="UTF-8"?>','<score-partwise version="4.0">',
    `<work><work-title>${name}</work-title></work><movement-title>${name}</movement-title>`,
    `<part-list><score-part id="P1"><part-name>${text(track.name)}</part-name></score-part></part-list>`,
    '<part id="P1">'];
  const keys = score.meta.flatMap(({tick,event})=>event.type==="keySignature" ? [{tick,event}] : []);
  let k = 0, lastTempo = 0;
  let previous:Measure | undefined;
  for (const bar of data.measures) {
    const {partial,units} = measureLength(bar);
    const at = (tick:number)=>Math.min(units, Math.round((tick-bar.start)*quarter/score.ppq));
    const changes = new Map<number,string>();
    while (k<keys.length && keys[k].tick<bar.end) {
      const {tick,event} = keys[k++];
      if (Math.abs(event.key)>7 || ![0,1].includes(event.scale)) throw Error("지원하지 않는 MIDI 조표입니다.");
      changes.set(at(tick),`<key><fifths>${event.key}</fifths><mode>${event.scale ? "minor" : "major"}</mode></key>`);
    }
    out.push(`<measure number="${bar.number}"${partial ? ' implicit="yes"' : ""}>`);
    const attrs = [];
    if (!previous) attrs.push(`<divisions>${quarter}</divisions>`);
    if (changes.has(0)) attrs.push(changes.get(0));
    changes.delete(0);
    if (previous?.beats !== bar.beats || previous.denominator !== bar.denominator)
      attrs.push(`<time><beats>${bar.beats}</beats><beat-type>${bar.denominator}</beat-type></time>`);
    if (!previous) attrs.push(data.clef==="bass" ? "<clef><sign>F</sign><line>4</line></clef>" : "<clef><sign>G</sign><line>2</line></clef>");
    if (attrs.length) out.push("<attributes>"+attrs.join("")+"</attributes>");
    for (const {tick,bpm} of bar.tempos) {
      if (bpm !== lastTempo) out.push(tempoXML(bpm,at(tick)));
      lastTempo = bpm;
    }
    const pending = [...changes];
    for (const symbol of bar.symbols) {
      // Position an attribute inside a sustained note without retriggering it.
      while (pending.length && pending[0][0] < symbol.offset+symbol.units) {
        const [offset,key] = pending.shift()!;
        const delta = offset-symbol.offset;
        if (delta) out.push(`<forward><duration>${delta}</duration></forward>`);
        out.push("<attributes>"+key+"</attributes>");
        if (delta) out.push(`<backup><duration>${delta}</duration></backup>`);
      }
      out.push(symbolXML(symbol));
    }
    for (const [,key] of pending) out.push("<attributes>"+key+"</attributes>");
    out.push("</measure>");
    previous = bar;
  }
  return [...out,"</part>","</score-partwise>"].join("\n");
}
