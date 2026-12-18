import { describe, expect, it } from 'vitest';
import {
  HISTORY_LIMIT,
  canRedoHistory,
  canUndoHistory,
  commitHistory,
  createHistory,
  finishTransactionHistory,
  isHistoryDirty,
  previewHistory,
  redoHistory,
  replacePresentHistory,
  undoHistory,
} from './mapHistory.js';

describe('map history', () => {
  it('records commits, clears redo on a new edit, and ignores no-op commits', () => {
    const initial = createHistory(0);
    expect(canUndoHistory(initial)).toBe(false);
    expect(canRedoHistory(initial)).toBe(false);
    expect(commitHistory(initial, 0)).toBe(initial);

    const one = commitHistory(initial, 1);
    const two = commitHistory(one, 2);
    expect(two.past).toEqual([0, 1]);
    expect(two.present).toBe(2);

    const undone = undoHistory(two);
    expect(undone.present).toBe(1);
    expect(canRedoHistory(undone)).toBe(true);

    const branched = commitHistory(undone, 9);
    expect(branched.past).toEqual([0, 1]);
    expect(branched.present).toBe(9);
    expect(branched.future).toEqual([]);
  });

  it('undoes and redoes in order', () => {
    let state = createHistory('a');
    state = commitHistory(state, 'b');
    state = commitHistory(state, 'c');
    state = undoHistory(state);
    expect(state.present).toBe('b');
    state = undoHistory(state);
    expect(state.present).toBe('a');
    expect(undoHistory(state)).toBe(state);
    state = redoHistory(state);
    expect(state.present).toBe('b');
    state = redoHistory(state);
    expect(state.present).toBe('c');
    expect(redoHistory(state)).toBe(state);
  });

  it('keeps at most 64 undo steps and drops the oldest history entry', () => {
    let state = createHistory(0);
    for (let value = 1; value <= 70; value += 1) state = commitHistory(state, value);
    expect(state.past).toHaveLength(HISTORY_LIMIT);

    let undone = 0;
    while (canUndoHistory(state)) {
      state = undoHistory(state);
      undone += 1;
    }
    expect(undone).toBe(HISTORY_LIMIT);
    expect(state.present).toBe(70 - HISTORY_LIMIT);

    let redone = 0;
    while (canRedoHistory(state)) {
      state = redoHistory(state);
      redone += 1;
    }
    expect(redone).toBe(HISTORY_LIMIT);
    expect(state.present).toBe(70);
  });

  it('turns a previewed drag into one history step and preserves redo for a no-op gesture', () => {
    let state = createHistory(10);
    state = commitHistory(state, 20);
    state = undoHistory(state);
    expect(state.present).toBe(10);
    expect(state.future).toEqual([20]);

    const before = state.present;
    state = previewHistory(state, 11);
    state = previewHistory(state, 12);
    state = finishTransactionHistory(state, before);
    expect(state.past).toEqual([10]);
    expect(state.present).toBe(12);
    expect(state.future).toEqual([]);
    expect(undoHistory(state).present).toBe(10);

    const noOpBefore = state.present;
    state = previewHistory(state, state.present);
    const noOp = finishTransactionHistory(state, noOpBefore);
    expect(noOp.present).toBe(noOpBefore);
    expect(noOp.past).toEqual(state.past);
  });

  it('replaces text state without adding a step but clears redo', () => {
    let state = createHistory({ name: 'a', draft: 1 });
    state = commitHistory(state, { name: 'a', draft: 2 });
    state = undoHistory(state);
    expect(canRedoHistory(state)).toBe(true);

    state = replacePresentHistory(state, { name: 'b', draft: 1 });
    expect(state.past).toEqual([]);
    expect(state.present).toEqual({ name: 'b', draft: 1 });
    expect(state.future).toEqual([]);
  });
});


describe('history dirty derivation', () => {
  it('tracks dirty after undo and redo relative to a clean baseline', () => {
    let state = createHistory(0);
    state = commitHistory(state, 1);
    expect(isHistoryDirty(state.present, 0)).toBe(true);
    state = undoHistory(state);
    expect(isHistoryDirty(state.present, 0)).toBe(false);
    state = redoHistory(state);
    expect(isHistoryDirty(state.present, 0)).toBe(true);
  });
});
