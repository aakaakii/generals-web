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

export const MOVE_KEYS: Record<string, [number, number]> = {
  w: [0, -1],
  arrowup: [0, -1],
  i: [0, -1],
  s: [0, 1],
  arrowdown: [0, 1],
  k: [0, 1],
  a: [-1, 0],
  arrowleft: [-1, 0],
  j: [-1, 0],
  d: [1, 0],
  arrowright: [1, 0],
  l: [1, 0],
};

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