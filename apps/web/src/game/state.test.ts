import { describe, expect, it } from 'vitest';
import { createClientGame, applyClientDiffs } from './state.js';

describe('client game state', () => {
  it('applies visibility changes together with terrain, owner and army', () => {
    const game = createClientGame(
      'ROOM',
      [{ id: 1, nickname: 'Alpha', color: '#fff' }],
      3,
      2,
    );
    applyClientDiffs(game, [
      { x: 2, y: 1, terrain: 1, owner: 1, army: 4, visible: 1 },
      { x: 0, y: 0, terrain: 0, owner: 0, army: 0, visible: 0 },
    ]);

    expect(game.visible[5]).toBe(1);
    expect(game.terrain[5]).toBe(1);
    expect(game.owner[5]).toBe(1);
    expect(game.army[5]).toBe(4);
    expect(game.visible[0]).toBe(0);
  });

  it('ignores out-of-bounds diffs', () => {
    const game = createClientGame('ROOM', [], 2, 2);
    applyClientDiffs(game, [
      { x: -1, y: 0, terrain: 1, owner: 1, army: 1, visible: 1 },
      { x: 2, y: 0, terrain: 1, owner: 1, army: 1, visible: 1 },
    ]);
    expect(Array.from(game.owner)).toEqual([0, 0, 0, 0]);
  });

  it('defaults preset to false and carries the flag for preset-map matches', () => {
    const randomGame = createClientGame('ROOM', [], 4, 4);
    expect(randomGame.preset).toBe(false);
    const presetGame = createClientGame('ROOM', [], 4, 4, 0, true);
    expect(presetGame.preset).toBe(true);
    // Diffs never touch the flag.
    applyClientDiffs(presetGame, [{ x: 0, y: 0, terrain: 1, owner: 1, army: 2, visible: 1 }]);
    expect(presetGame.preset).toBe(true);
  });
});
