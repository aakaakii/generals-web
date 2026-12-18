export const HISTORY_LIMIT = 64;

export interface HistoryState<T> {
  past: T[];
  present: T;
  future: T[];
}

export type HistoryEquality<T> = (a: T, b: T) => boolean;

function pushBounded<T>(stack: readonly T[], value: T, limit: number = HISTORY_LIMIT): T[] {
  const next = [...stack, value];
  return next.length > limit ? next.slice(next.length - limit) : next;
}

export function createHistory<T>(present: T): HistoryState<T> {
  return { past: [], present, future: [] };
}

/** Record a completed edit. A new edit always clears the redo stack. */
export function commitHistory<T>(
  state: HistoryState<T>,
  next: T,
  equals: HistoryEquality<T> = Object.is,
): HistoryState<T> {
  if (equals(state.present, next)) return state;
  return {
    past: pushBounded(state.past, state.present),
    present: next,
    future: [],
  };
}

/** Replace the present without adding an undo step (used for live previews and text fields). */
export function replacePresentHistory<T>(
  state: HistoryState<T>,
  next: T,
  equals: HistoryEquality<T> = Object.is,
): HistoryState<T> {
  if (equals(state.present, next)) return state;
  return { ...state, present: next, future: [] };
}

/** Update the present during a multi-event gesture without touching either stack. */
export function previewHistory<T>(
  state: HistoryState<T>,
  next: T,
  equals: HistoryEquality<T> = Object.is,
): HistoryState<T> {
  if (equals(state.present, next)) return state;
  return { ...state, present: next };
}

/** Turn a previewed gesture into one history step, or restore the pre-gesture present on a no-op. */
export function finishTransactionHistory<T>(
  state: HistoryState<T>,
  before: T,
  equals: HistoryEquality<T> = Object.is,
): HistoryState<T> {
  const after = state.present;
  if (equals(before, after)) return { ...state, present: before };
  return {
    past: pushBounded(state.past, before),
    present: after,
    future: [],
  };
}

export function undoHistory<T>(state: HistoryState<T>): HistoryState<T> {
  if (state.past.length === 0) return state;
  const previous = state.past[state.past.length - 1];
  return {
    past: state.past.slice(0, -1),
    present: previous,
    future: [state.present, ...state.future].slice(0, HISTORY_LIMIT),
  };
}

export function redoHistory<T>(state: HistoryState<T>): HistoryState<T> {
  if (state.future.length === 0) return state;
  const next = state.future[0];
  return {
    past: pushBounded(state.past, state.present),
    present: next,
    future: state.future.slice(1),
  };
}

export function canUndoHistory<T>(state: HistoryState<T>): boolean {
  return state.past.length > 0;
}

export function canRedoHistory<T>(state: HistoryState<T>): boolean {
  return state.future.length > 0;
}

/** Dirty is derived from the present snapshot versus the last clean baseline. */
export function isHistoryDirty<T>(
  present: T,
  baseline: T,
  equals: HistoryEquality<T> = Object.is,
): boolean {
  return !equals(present, baseline);
}

