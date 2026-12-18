import { describe, expect, it } from 'vitest';
import { nextDialogFocusIndex } from './dialogFocus.js';

describe('result dialog focus cycle (继续旁观 / 返回大厅)', () => {
  it('cycles forward through both buttons and wraps to the primary', () => {
    expect(nextDialogFocusIndex(0, false, 2)).toBe(1); // 继续旁观 -> 返回大厅
    expect(nextDialogFocusIndex(1, false, 2)).toBe(0); // 返回大厅 -> 继续旁观
  });

  it('cycles backward with Shift+Tab, wrapping to the secondary', () => {
    expect(nextDialogFocusIndex(1, true, 2)).toBe(0);
    expect(nextDialogFocusIndex(0, true, 2)).toBe(1);
  });

  it('enters the dialog when focus is on body or an index is stale', () => {
    expect(nextDialogFocusIndex(-1, false, 2)).toBe(0); // first Tab focuses primary
    expect(nextDialogFocusIndex(-1, true, 2)).toBe(1); // first Shift+Tab focuses secondary
    expect(nextDialogFocusIndex(5, false, 2)).toBe(0);
    expect(nextDialogFocusIndex(5, true, 2)).toBe(1);
  });

  it('never returns an out-of-range index', () => {
    expect(nextDialogFocusIndex(0, false, 0)).toBe(-1);
    for (const shift of [false, true]) {
      for (const current of [-2, -1, 0, 1, 2, 9]) {
        const next = nextDialogFocusIndex(current, shift, 2);
        expect(next === 0 || next === 1).toBe(true);
      }
    }
  });
});
