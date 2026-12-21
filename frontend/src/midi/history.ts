import type { Score } from "./model.ts";

export type RecordingView = { ids: Set<string>; position: number; focus: string; target: string };
export type RecordingViews = { before: RecordingView; after: RecordingView };
type Snapshot = { score: Score; recording?: RecordingViews };
export type EditHistory = { edit: Score; past: Snapshot[]; future: Snapshot[] };

export function commitEdit(history: EditHistory, next: Score, sliding: boolean, recording?: RecordingViews): EditHistory {
  if (history.edit === next) return history;
  // A take must never coalesce with a preceding range gesture.
  const past = sliding && !recording ? history.past :
    [...history.past.slice(-59), {score: history.edit, recording}];
  return { edit: next, past, future: [] };
}

export function travelEdit(history: EditHistory, back: boolean) {
  const { edit, past, future } = history;
  const stack = back ? past : future;
  const next = stack[stack.length - 1];
  if (!next) return;
  const reverse = {score: edit, recording: next.recording};
  return {
    history: {
      edit: next.score,
      past: back ? past.slice(0, -1) : [...past, reverse],
      future: back ? [...future, reverse] : future.slice(0, -1),
    },
    view: back ? next.recording?.before : next.recording?.after,
  };
}
