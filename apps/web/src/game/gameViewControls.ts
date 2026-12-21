import { TileType } from '@generals/game-core';

export interface GridPoint {
  x: number;
  y: number;
}

export interface BaseSearchGame {
  width: number;
  height: number;
  terrain: ArrayLike<number>;
  owner: ArrayLike<number>;
}

export interface SplitTileView extends BaseSearchGame {
  visible: ArrayLike<number>;
  army: ArrayLike<number>;
}

export type MoveAxis = 'x' | 'y';

/**
 * AWSD 与方向键映射到同一组单步方向：每次新按下走一格，长按不连发。
 * 方向键用浏览器标准 `KeyboardEvent.key` 的小写值（arrowup 等），
 * 仅作 AWSD 的单步别名；IJKL 仍是唯一的按住连发键，Space 不参与移动。
 */
export const SINGLE_STEP_KEYS: Record<string, readonly [number, number]> = {
  w: [0, -1],
  a: [-1, 0],
  s: [0, 1],
  d: [1, 0],
  arrowup: [0, -1],
  arrowleft: [-1, 0],
  arrowdown: [0, 1],
  arrowright: [1, 0],
};

/**
 * IJKL: each fresh keydown takes one immediate step, then the key keeps
 * walking at the local continuous rate while held. I/K are the vertical axis
 * (last pressed wins) and J/L the horizontal axis.
 */
export interface ContinuousMoveKey {
  dx: number;
  dy: number;
  axis: MoveAxis;
}

export const CONTINUOUS_MOVE_KEYS: Record<string, ContinuousMoveKey> = {
  i: { dx: 0, dy: -1, axis: 'y' },
  k: { dx: 0, dy: 1, axis: 'y' },
  j: { dx: -1, dy: 0, axis: 'x' },
  l: { dx: 1, dy: 0, axis: 'x' },
};

export function isSingleStepKey(key: string): boolean {
  return Object.hasOwn(SINGLE_STEP_KEYS, key);
}

export function isContinuousMoveKey(key: string): boolean {
  return Object.hasOwn(CONTINUOUS_MOVE_KEYS, key);
}

export function findOwnBase(game: BaseSearchGame, playerId: number): GridPoint | null {
  for (let y = 0; y < game.height; y += 1) {
    for (let x = 0; x < game.width; x += 1) {
      const idx = y * game.width + x;
      if (game.terrain[idx] === TileType.Base && game.owner[idx] === playerId) {
        return { x, y };
      }
    }
  }
  return null;
}

export function sameTile(a: GridPoint | null | undefined, b: GridPoint | null | undefined): boolean {
  return Boolean(a && b && a.x === b.x && a.y === b.y);
}

export function isEditableTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element) return false;
  return (
    element.tagName === 'INPUT' ||
    element.tagName === 'TEXTAREA' ||
    element.tagName === 'SELECT' ||
    element.isContentEditable
  );
}

/**
 * Split mode is a property of the currently selected launch tile: the tile
 * must be currently visible, owned by the local player, and hold more than one
 * troop so a 50% order leaves a non-zero reserve.
 */
export function canToggleSplit(
  game: SplitTileView | null | undefined,
  playerId: number | null | undefined,
  selection: GridPoint | null | undefined,
): boolean {
  if (!game || !playerId || !selection) return false;
  if (selection.x < 0 || selection.y < 0 || selection.x >= game.width || selection.y >= game.height) {
    return false;
  }
  const idx = selection.y * game.width + selection.x;
  return game.visible[idx] === 1
    && game.owner[idx] === playerId
    && game.army[idx] > 1;
}

export function splitModeNotice(enabled: boolean): string {
  return enabled ? '已切换为 50% 出兵' : '恢复全军出兵';
}
