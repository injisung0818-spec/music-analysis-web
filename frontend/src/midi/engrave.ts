import { Accidental, Dot, Formatter, Renderer, Stave, StaveNote, StaveTie, Tuplet, Voice } from "vexflow/bravura";
import type { Measure, Notation } from "./notation";

const names = ["c","c#","d","d#","e","f","f#","g","g#","a","a#","b"];
const key = (pitch:number) => names[pitch%12]+"/"+(Math.floor(pitch/12)-1);
export type Point = {tick:number; x:number};

export function engrave(container:HTMLDivElement, bar:Measure, clef:Notation["clef"]) {
  const renderer = new Renderer(container,Renderer.Backends.SVG);
  const ctx = renderer.getContext();
  const rest = clef === "treble" ? "b/4" : "d/3";
  const notes = bar.symbols.map(symbol => {
    const sounding = symbol.heads.length > 0;
    const note = new StaveNote({
      clef, auto_stem:true, keys:sounding ? symbol.heads.map(h=>key(h.pitch)) : [rest],
      duration:String(symbol.denominator)+(symbol.dotted ? "d" : "")+(sounding ? "" : "r"),
    });
    if (symbol.dotted) Dot.buildAndAttach([note],{all:true});
    return note;
  });
  const tuplets:Tuplet[] = [];
  bar.symbols.forEach(({triplet},i)=>{
    if (triplet !== undefined && triplet !== bar.symbols[i-1]?.triplet)
      tuplets.push(new Tuplet(notes.slice(i,i+3),{num_notes:3,notes_occupied:2,bracketed:true}));
  });
  const voice = new Voice({num_beats:bar.beats,beat_value:bar.denominator}).setStrict(false).addTickables(notes);
  Accidental.applyAccidentals([voice],"C");
  const formatter = new Formatter().joinVoices([voice]);
  const width = Math.ceil(Math.max(260,120+notes.length*38,140+formatter.preCalculateMinTotalWidth([voice])));
  renderer.resize(width,150);
  const stave = new Stave(8,13,width-16).addClef(clef).addTimeSignature(bar.beats+"/"+bar.denominator);
  stave.setContext(ctx).draw();
  formatter.formatToStave([voice],stave);
  voice.draw(ctx,stave);
  tuplets.forEach(t=>t.setContext(ctx).draw());

  bar.symbols.forEach((symbol,i)=>symbol.heads.forEach((head,j)=>{
    if (head.tieIn && !i)
      new StaveTie({last_note:notes[i],last_indices:[j]}).setContext(ctx).draw();
    if (!head.tieOut) return;
    const target = bar.symbols[i+1]?.heads.findIndex(h=>h.id===head.id);
    if (target === -1) return;
    new StaveTie({first_note:notes[i],first_indices:[j],last_note:notes[i+1],last_indices:[target ?? j]})
      .setContext(ctx).draw();
  }));

  // Include ledger lines, stems and tuplet brackets outside the normal stave.
  const svg = container.querySelector("svg")!;
  const box = svg.getBBox();
  const top = Math.min(0,Math.floor(box.y)-8);
  const height = Math.max(141,Math.ceil(box.y+box.height)+8)-top;
  svg.setAttribute("viewBox",`0 ${top} ${width} ${height}`);
  svg.setAttribute("height",String(height));
  const length = bar.symbols.reduce((sum,s)=>sum+s.units,0);
  const points:Point[] = notes.map((note,i)=>({
    tick:bar.start+bar.symbols[i].offset/length*(bar.end-bar.start),
    x:note.getAbsoluteX()/width*100,
  }));
  points.push({tick:bar.end,x:98});
  return points;
}

export function tempoLabel(bar:Measure) {
  return bar.tempos.map(({bpm,tick})=>{
    const beat = 1+(tick-bar.start)/bar.beatTicks;
    return (tick===bar.start ? "" : Number(beat.toFixed(2))+"박부터 ")+"♩ = "+Number(bpm.toFixed(2));
  }).join("  ·  ");
}
