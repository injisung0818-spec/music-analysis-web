import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from "react";
import { clamp, clockText, colors, drums, endOf, pitchName, snap, type Note, type Score, type TimeMap } from "./model";
import { dragChanges, entries, type Change, type Gesture, type Entry } from "./editing";

const ROW = 21, HEADER = 26, KEY = 100;
type Point = { x: number; y: number };
type Drag = { point: Point; selected: Set<string>; anchor?: Note; mode: Gesture; items: Entry[] };

type Props = {
  score: Score; map: TimeMap; focus: string; tick: number; end: number; zoom: number;
  draw: boolean; readonly: boolean; step: number;
  ids: Set<string>; select: (ids: Set<string>) => void; seek: (seconds: number) => void;
  onTimelineWidth: (width: number) => void;
  add: (tick: number, pitch: number) => void; edit: (changes: Map<string, Change>) => void;
};

function marks(map: TimeMap, from: number, to: number, scale: number, step: number) {
  const lines = [], labels = [];
  for (const [index, m] of map.meters.entries()) {
    const limit = Math.min(map.meters[index + 1]?.tick ?? Infinity, to);
    if (limit <= from || m.tick >= to) continue;
    const first = Math.max(0, Math.floor((from - m.tick) / m.unit));
    const beatWidth = m.unit * scale;
    const barWidth = beatWidth * m.beats;
    const barSpacing = (pixels: number) => 2 ** Math.max(0, Math.ceil(Math.log2(pixels / barWidth)));
    const labelBars = barSpacing(92);
    const showBeats = beatWidth >= 52 && labelBars === 1;
    const showTime = !showBeats || beatWidth >= 76;
    const stride = beatWidth >= 14 ? 1 : m.beats * barSpacing(14);
    for (let i = first - first % stride; m.tick + i * m.unit < limit; i += stride) {
      const tick = m.tick + i * m.unit;
      const bar = i % m.beats === 0;
      const left = KEY + tick * scale;
      lines.push(<i key={tick} className={bar ? "mrBar" : "mrBeat"} style={{left}} />);
      const barIndex = Math.floor(i / m.beats);
      const number = m.bar + barIndex;
      if (bar ? barIndex % labelBars === 0 : showBeats) labels.push(<span key={tick} style={{left}}>
        {bar ? number : `${number}.${i % m.beats + 1}`}
        {bar && showTime && <small>{clockText(map.seconds(tick))}</small>}
      </span>);
    }
    if (step && step * scale >= 5) {
      for (let i = Math.max(0, Math.floor((from - m.tick) / step)); m.tick + i * step < limit; i++)
        lines.push(<i className="mrSub" key={"sub" + (m.tick + i * step)} style={{left: KEY + (m.tick + i * step) * scale}} />);
    }
  }
  return {lines, labels};
}

export function PianoRoll(p: Props) {
  const {score, map, ids, focus, tick, zoom, step} = p;
  const scale = zoom / score.ppq;
  const xHead = tick * scale;
  const scroll = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag>();
  const [preview, setPreview] = useState(new Map<string, Change>());
  const [box, setBox] = useState<{left: number; top: number; width: number; height: number}>();
  const [view, setView] = useState({left: 0, top: 0, width: 1000, height: 500});
  const tracks = useMemo(() => score.tracks.filter(t => !focus || t.id === focus), [score, focus]);
  const onlyDrums = tracks.every(t => t.channel === 9);
  const hasDrums = tracks.some(t => t.channel === 9);
  const rows = useMemo(() => {
    if (!onlyDrums) return Array.from({length: 128}, (_, i) => 127 - i);
    const pitches = new Set([...Object.keys(drums).map(Number), ...tracks.flatMap(t => t.notes.map(n => n.pitch))]);
    return [...pitches].sort((a,b) => b - a);
  }, [tracks, onlyDrums]);
  const rowIndex = useMemo(() => new Map(rows.map((n,i) => [n, i])), [rows]);
  const from = Math.max(0, (view.left - 150) / scale);
  const to = Math.min(p.end + score.ppq * 4, (view.left + view.width + 100) / scale);
  const {labels, lines} = useMemo(() => marks(map, from, to, scale, step), [map, from, to, scale, step]);
  function measure() {
    const el = scroll.current!;
    setView({left: el.scrollLeft, top: el.scrollTop, width: el.clientWidth, height: el.clientHeight});
  }
  useLayoutEffect(() => {
    const observer = new ResizeObserver(() => {
      measure();
      p.onTimelineWidth(Math.max(1, scroll.current!.clientWidth - KEY));
    });
    observer.observe(scroll.current!);
    return () => observer.disconnect();
  }, [p.onTimelineWidth]);
  useLayoutEffect(() => {
    const el = scroll.current!;
    const near = tracks.flatMap(t => t.notes.filter(n => endOf(n) >= tick).slice(0, 24));
    const pitches = near.map(n => n.pitch);
    const center = pitches.length ? Math.round((pitches.reduce((a,b) => Math.max(a,b)) + pitches.reduce((a,b) => Math.min(a,b))) / 2) : 60;
    el.scrollTop = (rowIndex.get(center) ?? rows.length / 2) * ROW - el.clientHeight / 2 + HEADER;
    measure();
  }, [focus]);
  useLayoutEffect(() => {
    const el = scroll.current!;
    el.scrollLeft = Math.max(0, xHead - el.clientWidth / 4);
    measure();
  }, [zoom]);
  useLayoutEffect(() => {
    const el = scroll.current!;
    if (xHead < el.scrollLeft || xHead > el.scrollLeft + el.clientWidth - KEY - 12)
      el.scrollLeft = Math.max(0, xHead - 60);
  }, [tick]);

  const xy = (e: MouseEvent) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {x: e.clientX - rect.left - KEY, y: e.clientY - rect.top - HEADER};
  };
  function create(e: MouseEvent) {
    const {x,y} = xy(e);
    const pitch = rows[Math.floor(y / ROW)];
    if (!p.readonly && pitch !== undefined && x >= 0) p.add(snap(x / scale, step, map), pitch);
  }
  function down(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || !e.isPrimary) return;
    const target = e.target as HTMLElement;
    const point = xy(e);
    if (target.closest(".mrHeader")) { p.seek(map.seconds(Math.max(0, point.x / scale))); return; }
    if (target.closest(".mrKey")) return;
    e.currentTarget.focus({preventScroll: true});
    const id = target.closest<HTMLElement>("[data-note]")?.dataset.note;
    const multi = e.shiftKey || e.ctrlKey || e.metaKey;
    const selected = new Set(multi || (id && ids.has(id)) ? ids : []);
    if (id) {
      if (multi && selected.delete(id)) { p.select(selected); return; }
      selected.add(id);
    } else if (p.draw) { create(e); return; }
    p.select(selected);
    if (id && p.readonly) return;
    const items = entries(score, selected);
    drag.current = {point, selected, items, mode: (target.dataset.edge as Gesture) || "move",
      anchor: items.find(x => x.note.id === id)?.note};
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent) {
    if (!drag.current || !e.isPrimary) return;
    const {point, selected, anchor, mode, items} = drag.current;
    const {x,y} = xy(e);
    if (!anchor) {
      const left = Math.min(point.x,x), top = Math.min(point.y,y);
      const width = Math.abs(x - point.x), height = Math.abs(y - point.y);
      setBox({left: left + KEY, top: top + HEADER, width, height});
      const next = new Set(selected);
      for (const track of tracks) for (const n of track.notes) {
        const row = rowIndex.get(n.pitch)! * ROW;
        if (row + ROW > top && row < top + height && endOf(n)*scale > left && n.start*scale < left + width)
          next.add(n.id);
      }
      p.select(next);
      return;
    }
    const base = mode === "right" ? endOf(anchor) : anchor.start;
    const delta = Math.abs(x - point.x) < 2 ? 0 : snap(base + (x - point.x) / scale, step, map) - base;
    const row = clamp(rowIndex.get(anchor.pitch)! + Math.round((y - point.y) / ROW), 0, rows.length - 1);
    setPreview(!delta && rows[row] === anchor.pitch ? new Map() : dragChanges(items, mode, delta, rows[row] - anchor.pitch));
  }
  function finish(cancel: boolean) {
    if (!cancel && drag.current?.anchor && preview.size) p.edit(preview);
    drag.current = undefined;
    setPreview(new Map());
    setBox(undefined);
  }

  const notes = useMemo(() => tracks.flatMap(t => {
    const color = colors[score.tracks.indexOf(t) % colors.length];
    const result = [];
    for (const note of t.notes) {
      const n = preview.has(note.id) ? {...note, ...preview.get(note.id)} : note;
      if (endOf(n) < from || n.start > to) continue;
      const top = HEADER + rowIndex.get(n.pitch)! * ROW;
      if (top < view.top - ROW || top > view.top + view.height) continue;
      const width = Math.max(6, n.length * scale);
      const selected = ids.has(n.id);
      const name = pitchName(n.pitch, t.channel === 9);
      result.push(<div key={n.id} data-note={n.id} className={"mrNote" + (selected ? " selected" : "")}
        title={`${t.name} · ${name} · ${clockText(map.seconds(n.start))} · Velocity ${n.velocity}`}
        style={{top: top+1, left: KEY+n.start*scale, width, height: ROW-2, background: color, opacity: selected ? 1 : .55 + .45*n.velocity/127}}>
        <i data-edge="left" />{width > 28 && name}<i data-edge="right" />
      </div>);
    }
    return result;
  }), [tracks, score, preview, from, to, view.top, view.height, rowIndex, ids, map, scale]);

  return <div className="mrWindow" ref={scroll} onScroll={measure}>
    <div tabIndex={-1} className={"mrCanvas" + (p.draw ? " pen" : "")} style={{"--mr-header-height": HEADER + "px", width: KEY + p.end*scale + zoom*4, height: HEADER + rows.length*ROW} as CSSProperties}
      onPointerDown={down} onPointerMove={move} onPointerUp={() => finish(false)} onPointerCancel={() => finish(true)}
      onDoubleClick={e => {
        if (!p.draw && !(e.target as HTMLElement).closest("[data-note],.mrHeader,.mrKey")) create(e);
      }}>
      <div className="mrHeader">{labels}<b className="mrKey">마디 · 시간</b></div>
      {rows.map((pitch, i) => {
        const top = HEADER + i*ROW;
        if (top + ROW < view.top || top > view.top + view.height) return null;
        const black = !onlyDrums && [1,3,6,8,10].includes(pitch%12);
        return <div key={pitch} className={"mrRow" + (black ? " black" : "")} style={{top, height: ROW}}>
          <div className="mrKey">{!onlyDrums && hasDrums && drums[pitch] && <small>{drums[pitch]}</small>}
            {pitchName(pitch,onlyDrums)} <span>{pitch}</span></div>
        </div>;
      })}
      {lines}{notes}
      {box && <div className="mrBox" style={box} />}
      <div className="mrHead" style={{left: KEY+xHead}} />
    </div>
  </div>;
}
