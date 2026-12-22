import { useMemo } from "react";
import type { CSSProperties, MouseEvent } from "react";
import type { Analysis } from "./types";

function seekAtClick(event: MouseEvent<HTMLDivElement>, duration: number, onSeek: (time: number) => void) {
  const rect = event.currentTarget.getBoundingClientRect();
  onSeek(((event.clientX - rect.left) / rect.width) * duration);
}

function playheadPosition(currentTime: number, duration: number) {
  return `${duration ? (currentTime / duration) * 100 : 0}%`;
}

export function Ruler({ currentTime, duration, onSeek }: { currentTime: number; duration: number; onSeek: (time: number) => void }) {
  return (
    <div
      className="ruler"
      onClick={(event) => seekAtClick(event, duration, onSeek)}
    >
      <div className="rulerTicks">
        {Array.from({ length: 6 }).map((_, index) => {
          const seconds = duration * index / 5;
          const label = `${Math.floor(seconds / 60).toString().padStart(2, "0")}:${Math.floor(seconds % 60).toString().padStart(2, "0")}`;
          return <span key={index}>{label}</span>;
        })}
      </div>
      <b style={{ left: playheadPosition(currentTime, duration) }} />
    </div>
  );
}

export function RegionLane({
  color,
  waveform,
  emptyLabel,
  selected = false,
  duration,
  currentTime,
  onSeek
}: {
  color: string;
  waveform: number[];
  emptyLabel: string;
  selected?: boolean;
  duration: number;
  currentTime: number;
  onSeek: (time: number) => void;
}) {
  const wavePath = useMemo(() => {
    if (!waveform.length) return "";
    const targetLength = Math.max(500, Math.min(3600, Math.round(duration * 9)));
    const peaks = resamplePeaks(waveform, targetLength);
    return peaks.length ? buildWavePath(peaks) : "";
  }, [waveform, duration]);
  return (
    <div
      className={`regionLane ${selected ? "selectedStem" : ""}`}
      style={{ "--accent": color } as CSSProperties}
      onClick={(event) => seekAtClick(event, duration, onSeek)}
    >
      <div className="region">
        <div className={`regionWave relative h-full py-[7px] ${wavePath ? "" : "empty"}`}>
          {wavePath ? (
            <svg className="waveSvg block h-full w-full" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
              <line x1="0" x2="1000" y1="50" y2="50" />
              <path d={wavePath} />
            </svg>
          ) : (
            <small>{emptyLabel}</small>
          )}
        </div>
      </div>
      <i className="playhead" style={{ left: playheadPosition(currentTime, duration) }} />
    </div>
  );
}

export function ChordTimeline({ analysis, currentTime, onSeek, width = 1000 }: { analysis: Analysis | null; currentTime: number; onSeek: (time: number) => void; width?: number }) {
  const duration = analysis?.duration || 30;
  const chords = useMemo(() => summarizeChords(analysis?.chords ?? [], duration, width), [analysis?.chords, duration, width]);
  return (
    <div
      className="chordTimeline"
      onClick={(event) => seekAtClick(event, duration, onSeek)}
    >
      {chords.map((chord, index) => (
        <span
          className={currentTime >= chord.start && currentTime < chord.end ? "activeChord" : ""}
          title={chord.edited ? `${chord.label} · 수동 · ${chord.start}–${chord.end}초` : `${chord.label} · 코드 신뢰도 점수 ${(chord.confidence ?? 0).toFixed(2)}`}
          data-compact={(chord.end - chord.start) * width / duration < 50 || undefined}
          key={`${chord.label}-${chord.start}-${index}`}
          style={{
            left: `${(chord.start / duration) * 100}%`,
            width: `${((chord.end - chord.start) / duration) * 100}%`
          }}
        >
          {chord.label}{(chord.uncertain ?? chord.confidence < .7) ? "?" : ""}
        </span>
      ))}
      <i style={{ left: playheadPosition(currentTime, duration) }} />
    </div>
  );
}

function resamplePeaks(peaks: number[], targetLength: number) {
  if (peaks.length === targetLength) return peaks;
  if (peaks.length === 1) return Array.from({ length: targetLength }, () => peaks[0]);
  return Array.from({ length: targetLength }, (_, index) => {
    const position = (index / Math.max(1, targetLength - 1)) * (peaks.length - 1);
    const left = Math.floor(position);
    const right = Math.min(peaks.length - 1, left + 1);
    const blend = position - left;
    return peaks[left] * (1 - blend) + peaks[right] * blend;
  });
}

function buildWavePath(peaks: number[]) {
  const width = 1000;
  const mid = 50;
  const topPoints: string[] = [];
  const bottomPoints: string[] = [];
  const segments = Math.max(1, peaks.length - 1);
  peaks.forEach((peak, index) => {
    const x = ((index / segments) * width).toFixed(2);
    const amp = Math.max(1, Math.min(48, peak * 58));
    topPoints.push(`${x},${(mid - amp).toFixed(2)}`);
    bottomPoints.push(`${x},${(mid + amp).toFixed(2)}`);
  });
  bottomPoints.reverse();
  return `M ${topPoints.join(" L ")} L ${bottomPoints.join(" L ")} Z`;
}

// Show the dominant chord in each visible-width interval. The analysis events
// remain intact and the overview gains detail when the timeline is zoomed.
function summarizeChords(chords: Analysis["chords"], duration: number, width: number): Analysis["chords"] {
  if (!chords.length || duration <= 0) return [];
  if (chords.some(chord => chord.edited)) return chords;
  // Keep real boundaries when each label fits, including short passing chords.
  if (chords.every(chord => {
    const chars = chord.label.length + ((chord.uncertain ?? chord.confidence < .7) ? 1 : 0);
    return (chord.end - chord.start) * width / duration >= 12 + chars * 9;
  })) return chords;
  const count = Math.max(1, Math.floor(width / 90));
  const step = duration / count;
  const result: Analysis["chords"] = [];
  for (let index = 0; index < count; index++) {
    const start = index * step;
    const end = (index + 1) * step;
    const scores = new Map<string, { weight: number; confidence: number; length: number }>();
    for (const chord of chords) {
      const overlap = Math.max(0, Math.min(end, chord.end) - Math.max(start, chord.start));
      if (!overlap) continue;
      const score = scores.get(chord.label) ?? { weight: 0, confidence: 0, length: 0 };
      score.weight += overlap * Math.max(.1, chord.confidence);
      score.confidence += overlap * chord.confidence;
      score.length += overlap;
      scores.set(chord.label, score);
    }
    const winner = [...scores.entries()].sort((a, b) => b[1].weight - a[1].weight)[0];
    if (!winner) continue;
    const [label, score] = winner;
    const previous = result[result.length - 1];
    if (previous && previous.label === label && Math.abs(previous.end - start) < .001) {
      previous.end = end;
      previous.confidence = Math.min(previous.confidence, score.confidence / score.length);
    } else {
      result.push({ start, end, label, confidence: score.confidence / score.length });
    }
  }
  return result;
}
