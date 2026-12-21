import { describe, expect, it } from 'vitest';
import { TileType } from '@generals/game-core';
import {
  CONTINUOUS_MOVE_KEYS,
  SINGLE_STEP_KEYS,
  canToggleSplit,
  findOwnBase,
  isContinuousMoveKey,
  isEditableTarget,
  isSingleStepKey,
  sameTile,
  splitModeNotice,
  type SplitTileView,
} from './gameViewControls.js';

interface MutableTestGame extends SplitTileView {
  terrain: Uint8Array;
  owner: Uint32Array;
  visible: Uint8Array;
  army: Int32Array;
}

function game(): MutableTestGame {
  const width = 4;
  const height = 3;
  const terrain = new Uint8Array(width * height).fill(TileType.Empty);
  const owner = new Uint32Array(width * height);
  const visible = new Uint8Array(width * height).fill(1);
  const army = new Int32Array(width * height);
  terrain[1 * width + 2] = TileType.Base;
  owner[1 * width + 2] = 7;
  owner[1 * width + 1] = 7;
  army[1 * width + 1] = 10;
  owner[2 * width + 2] = 9;
  army[2 * width + 2] = 10;
  visible[0] = 0;
  owner[0] = 7;
  army[0] = 10;
  return { width, height, terrain, owner, visible, army };
}

describe('GameView control helpers', () => {
  it('finds the local player base without inventing a fallback', () => {
    const state = game();
    expect(findOwnBase(state, 7)).toEqual({ x: 2, y: 1 });
    expect(findOwnBase(state, 9)).toBeNull();
  });

  it('allows split toggling only on a visible owned tile with more than one troop', () => {
    const state = game();
    expect(canToggleSplit(state, 7, { x: 1, y: 1 })).toBe(true);
    // Hidden own tile, one-troop tile, rival tile and no selection are refused.
    expect(canToggleSplit(state, 7, { x: 0, y: 0 })).toBe(false);
    state.army[1 * state.width + 1] = 1;
    expect(canToggleSplit(state, 7, { x: 1, y: 1 })).toBe(false);
    state.army[1 * state.width + 1] = 2;
    expect(canToggleSplit(state, 7, { x: 2, y: 2 })).toBe(false);
    expect(canToggleSplit(state, 7, null)).toBe(false);
    expect(canToggleSplit(state, 7, { x: 99, y: 0 })).toBe(false);
  });

  it('gives one-shot split notices and compares selections by coordinates', () => {
    expect(splitModeNotice(true)).toBe('已切换为 50% 出兵');
    expect(splitModeNotice(false)).toBe('恢复全军出兵');
    expect(sameTile({ x: 1, y: 2 }, { x: 1, y: 2 })).toBe(true);
    expect(sameTile({ x: 1, y: 2 }, { x: 2, y: 1 })).toBe(false);
    expect(sameTile(null, { x: 1, y: 2 })).toBe(false);
  });

  it('treats form controls and contenteditable as editable targets', () => {
    expect(isEditableTarget({ tagName: 'INPUT', isContentEditable: false } as unknown as EventTarget)).toBe(true);
    expect(isEditableTarget({ tagName: 'DIV', isContentEditable: true } as unknown as EventTarget)).toBe(true);
    expect(isEditableTarget({ tagName: 'BUTTON', isContentEditable: false } as unknown as EventTarget)).toBe(false);
    expect(isEditableTarget(null)).toBe(false);
  });

  it('maps AWSD and arrow keys to single-step, keeps IJKL as the only held keys', () => {
    expect(Object.keys(SINGLE_STEP_KEYS).sort()).toEqual([
      'a', 'arrowdown', 'arrowleft', 'arrowright', 'arrowup', 'd', 's', 'w',
    ]);
    expect(SINGLE_STEP_KEYS.w).toEqual([0, -1]);
    expect(SINGLE_STEP_KEYS.a).toEqual([-1, 0]);
    expect(SINGLE_STEP_KEYS.s).toEqual([0, 1]);
    expect(SINGLE_STEP_KEYS.d).toEqual([1, 0]);
    expect(SINGLE_STEP_KEYS.arrowup).toEqual(SINGLE_STEP_KEYS.w);
    expect(SINGLE_STEP_KEYS.arrowleft).toEqual(SINGLE_STEP_KEYS.a);
    expect(SINGLE_STEP_KEYS.arrowdown).toEqual(SINGLE_STEP_KEYS.s);
    expect(SINGLE_STEP_KEYS.arrowright).toEqual(SINGLE_STEP_KEYS.d);

    expect(Object.keys(CONTINUOUS_MOVE_KEYS).sort()).toEqual(['i', 'j', 'k', 'l']);
    expect(CONTINUOUS_MOVE_KEYS.i).toEqual({ dx: 0, dy: -1, axis: 'y' });
    expect(CONTINUOUS_MOVE_KEYS.k).toEqual({ dx: 0, dy: 1, axis: 'y' });
    expect(CONTINUOUS_MOVE_KEYS.j).toEqual({ dx: -1, dy: 0, axis: 'x' });
    expect(CONTINUOUS_MOVE_KEYS.l).toEqual({ dx: 1, dy: 0, axis: 'x' });

    for (const key of ['arrowup', 'arrowdown', 'arrowleft', 'arrowright']) {
      expect(isSingleStepKey(key)).toBe(true);
      expect(isContinuousMoveKey(key)).toBe(false);
    }
    for (const key of [' ', 'enter']) {
      expect(isSingleStepKey(key)).toBe(false);
      expect(isContinuousMoveKey(key)).toBe(false);
    }
    expect(isSingleStepKey('w')).toBe(true);
    expect(isSingleStepKey('i')).toBe(false);
    expect(isContinuousMoveKey('i')).toBe(true);
    expect(isContinuousMoveKey('w')).toBe(false);
    // Object prototype keys must never be treated as movement keys.
    expect(isSingleStepKey('constructor')).toBe(false);
    expect(isContinuousMoveKey('toString')).toBe(false);
  });
});
