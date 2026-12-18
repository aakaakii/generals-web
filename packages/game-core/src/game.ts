import { computeView, createFullView, diffViews } from './fog.js';
import {
  createMapState,
  inBounds,
  isAdjacent,
  isImpassableTerrain,
  tileIndex,
} from './map.js';
import {
  TileType,
  type GameConfig,
  type GameEvent,
  type GamePlayer,
  type GameState,
  type MapBlueprint,
  type MoveCommand,
  type MoveResult,
  type Position,
  type ViewState,
} from './types.js';

export function createGame(
  config: GameConfig,
  players: GamePlayer[],
  seed: number,
  blueprint?: MapBlueprint | null,
): GameState {
  return createMapState(config, players, seed, blueprint);
}

/**
 * Advance the authoritative clock by one tick: first income and ocean decay,
 * then (when applicable) elimination / winner checks. The returned events are
 * the `playerEliminated` / `gameEnded` outcomes caused by the tick itself; the
 * room merges them with the move-resolution events of the same tick.
 *
 * A player whose last remaining territory was an occupied Ocean tile is
 * eliminated here once that tile decays to unowned Ocean.
 */
export function advanceTick(state: GameState): GameEvent[] {
  if (state.ended) return [];
  state.tick += 1;

  const { width, height, config } = state;
  const size = width * height;
  const globalTick = state.tick % config.globalIncomeEveryTicks === 0;
  const ownersBefore = new Set(activePlayerIds(state));

  for (let idx = 0; idx < size; idx += 1) {
    if (state.owner[idx] === 0) continue;
    if (state.terrain[idx] === TileType.Ocean) {
      // An occupied Ocean is passable territory only while it has troops: it
      // loses one army per tick and, at zero, reverts to unowned Ocean rather
      // than turning into Empty land. It never pays terrain income, base
      // income or the global bonus.
      state.army[idx] -= 1;
      if (state.army[idx] <= 0) {
        state.terrain[idx] = TileType.Ocean;
        state.owner[idx] = 0;
        state.army[idx] = 0;
      }
      continue;
    }
    // Neutral garrisons are static and unowned. Capture turns them into
    // Empty, so a (defensive) owned Neutral entry must never pay out either.
    if (state.terrain[idx] === TileType.Neutral) continue;
    if (state.terrain[idx] === TileType.Base) {
      state.army[idx] += config.baseIncome;
    } else if (state.terrain[idx] === TileType.City) {
      state.army[idx] += config.cityIncome;
    }
    if (globalTick) {
      state.army[idx] += 1;
    }
  }

  const events: GameEvent[] = [];
  for (const playerId of [...ownersBefore].sort((a, b) => a - b)) {
    if (countPlayerTiles(state, playerId) === 0) {
      events.push({ type: 'playerEliminated', tick: state.tick, playerId });
    }
  }
  events.push(...evaluateWinner(state));
  return events;
}

export function countPlayerTiles(state: GameState, playerId: number): number {
  let count = 0;
  for (let idx = 0; idx < state.owner.length; idx += 1) {
    if (state.owner[idx] === playerId) count += 1;
  }
  return count;
}

export function activePlayerIds(state: GameState): number[] {
  const active = new Set<number>();
  for (let idx = 0; idx < state.owner.length; idx += 1) {
    const owner = state.owner[idx];
    if (owner > 0) active.add(owner);
  }
  return [...active];
}

export function evaluateWinner(state: GameState): GameEvent[] {
  if (state.ended || state.players.length < 2) return [];
  const active = activePlayerIds(state);
  if (active.length > 1) return [];

  state.ended = true;
  state.winnerId = active.length === 1 ? active[0] : null;
  return [
    {
      type: 'gameEnded',
      tick: state.tick,
      winnerId: state.winnerId,
      reason: active.length === 1 ? 'lastPlayerStanding' : 'noPlayers',
    },
  ];
}

export function eliminatePlayer(state: GameState, playerId: number): GameEvent[] {
  if (state.ended) return [];

  let removed = 0;
  for (let idx = 0; idx < state.owner.length; idx += 1) {
    if (state.owner[idx] !== playerId) continue;
    state.owner[idx] = 0;
    state.army[idx] = 0;
    // A throne that leaves the match cannot later be captured as a living
    // king's base. Its former capital becomes ordinary neutral city terrain.
    if (state.terrain[idx] === TileType.Base) state.terrain[idx] = TileType.City;
    removed += 1;
  }
  if (removed === 0) return [];

  return [
    { type: 'playerEliminated', tick: state.tick, playerId },
    ...evaluateWinner(state),
  ];
}

/**
 * Resolve capital captures after every ordinary move in the tick has been
 * applied. Losing one's capital ends that player's kingdom immediately: all
 * remaining holdings follow a deterministic inheritance graph to the captor.
 *
 * If A takes B's throne while B takes A's, or the capture graph contains a
 * cycle, those thrones have no surviving successor and their crowns pass to
 * nobody. Every involved throne and its holdings become neutral. A captor
 * who was also defeated passes what it gained to its own successor, so order
 * of commands and player ids can never decide a winner.
 */
function settleAnnexations(
  state: GameState,
  originalOwner: Uint32Array,
  ownersBefore: Set<number>,
): GameEvent[] {
  const successor = new Map<number, number>();

  for (let idx = 0; idx < state.terrain.length; idx += 1) {
    if (state.terrain[idx] !== TileType.Base) continue;
    const formerOwner = originalOwner[idx];
    const finalOwner = state.owner[idx];
    if (formerOwner === 0) {
      // Neutral capitals are not dormant players. Taking one only gives the
      // attacker an ordinary city.
      if (finalOwner > 0) state.terrain[idx] = TileType.City;
      continue;
    }
    if (finalOwner === formerOwner || !ownersBefore.has(formerOwner)) continue;

    // This also covers a contested capital left neutral by a multi-attacker
    // tie: the former owner has still lost the throne and is eliminated.
    if (!successor.has(formerOwner)) successor.set(formerOwner, finalOwner);
    state.terrain[idx] = TileType.City;
  }

  if (successor.size > 0) {
    const heirOf = (playerId: number): number => {
      let current = playerId;
      const seen = new Set<number>();
      while (successor.has(current)) {
        if (seen.has(current)) return 0;
        seen.add(current);
        const next = successor.get(current)!;
        if (next === 0 || !ownersBefore.has(next)) return 0;
        current = next;
      }
      return current;
    };

    const heirs = new Map<number, number>();
    for (const victim of successor.keys()) heirs.set(victim, heirOf(victim));

    // Read from the final post-combat owner and write in one pass. This keeps
    // the result independent of tile iteration order and preserves territory
    // legitimately taken by a surviving third party in the same tick.
    const transferredOwners = Uint32Array.from(state.owner);
    for (let idx = 0; idx < transferredOwners.length; idx += 1) {
      const heir = heirs.get(transferredOwners[idx]);
      if (heir === undefined) continue;
      state.owner[idx] = heir;
      if (heir === 0) state.army[idx] = 0;
    }
  }

  const events: GameEvent[] = [];
  for (const playerId of [...ownersBefore].sort((a, b) => a - b)) {
    if (countPlayerTiles(state, playerId) === 0) {
      events.push({ type: 'playerEliminated', tick: state.tick, playerId });
    }
  }
  events.push(...evaluateWinner(state));
  return events;
}

function movedTroops(sourceArmy: number, split: boolean): number {
  return split ? Math.floor(sourceArmy / 2) : sourceArmy - 1;
}

function applyMoveInternal(
  state: GameState,
  playerId: number,
  from: Position,
  to: Position,
  split: boolean,
): { ok: boolean; events: GameEvent[] } {
  if (state.ended) return { ok: false, events: [] };
  if (!inBounds(state.width, state.height, from.x, from.y)) return { ok: false, events: [] };
  if (!inBounds(state.width, state.height, to.x, to.y)) return { ok: false, events: [] };
  if (!isAdjacent(from, to)) return { ok: false, events: [] };

  const fromIdx = tileIndex(from.x, from.y, state.width);
  const toIdx = tileIndex(to.x, to.y, state.width);

  if (state.owner[fromIdx] !== playerId) return { ok: false, events: [] };
  const sourceArmy = state.army[fromIdx];
  const troopsMoved = movedTroops(sourceArmy, split);
  if (troopsMoved <= 0) return { ok: false, events: [] };
  if (isImpassableTerrain(state.terrain[toIdx]!)) return { ok: false, events: [] };

  const previousTargetOwner = state.owner[toIdx];
  const previousTargetArmy = state.army[toIdx];
  const targetTerrain = state.terrain[toIdx];
  const originalOwner = Uint32Array.from(state.owner);
  const ownersBefore = new Set(activePlayerIds(state));
  state.army[fromIdx] = sourceArmy - troopsMoved;

  let result: 'moved' | 'repelled' | 'captured';
  if (previousTargetOwner === playerId) {
    state.army[toIdx] = previousTargetArmy + troopsMoved;
    result = 'moved';
  } else if (previousTargetArmy > troopsMoved) {
    state.army[toIdx] = previousTargetArmy - troopsMoved;
    result = 'repelled';
  } else {
    state.owner[toIdx] = playerId;
    state.army[toIdx] = troopsMoved - previousTargetArmy;
    result = 'captured';
    // A Neutral garrison is ordinary land with defenders: defeating it leaves
    // plain captured ground, not a lasting Neutral tile.
    if (targetTerrain === TileType.Neutral) state.terrain[toIdx] = TileType.Empty;
  }

  const events: GameEvent[] = [
    {
      type: 'moveResolved',
      tick: state.tick,
      playerId,
      from: { ...from },
      to: { ...to },
      result,
      troopsMoved,
      targetArmy: state.army[toIdx],
    },
  ];

  if (result === 'captured') {
    events.push({
      type: 'tileCaptured',
      tick: state.tick,
      playerId,
      x: to.x,
      y: to.y,
      // Report the terrain after capture (Neutral has already turned Empty).
      terrain: state.terrain[toIdx]!,
      fromOwner: previousTargetOwner,
      army: state.army[toIdx],
    });
    if (targetTerrain === TileType.City) {
      events.push({
        type: 'cityCaptured',
        tick: state.tick,
        playerId,
        x: to.x,
        y: to.y,
        army: state.army[toIdx],
      });
    } else if (targetTerrain === TileType.Base) {
      events.push({
        type: 'baseCaptured',
        tick: state.tick,
        playerId,
        x: to.x,
        y: to.y,
        army: state.army[toIdx],
      });
    }

  }

  events.push(...settleAnnexations(state, originalOwner, ownersBefore));
  return { ok: true, events };
}

export function applyMove(
  state: GameState,
  playerId: number,
  from: Position,
  to: Position,
  split = false,
): { ok: boolean; events: GameEvent[] } {
  return applyMoveInternal(state, playerId, from, to, split);
}

export function resolveMoves(state: GameState, commands: MoveCommand[]): GameEvent[] {
  if (state.ended) return [];

  // Every command is validated against the tick-start state. The resulting
  // troop movements are then resolved together, so command/player order cannot
  // change the outcome of a contested tile.
  const orderedCommands = [...commands].sort(
    (a, b) =>
      a.playerId - b.playerId ||
      a.from.y - b.from.y ||
      a.from.x - b.from.x ||
      a.to.y - b.to.y ||
      a.to.x - b.to.x,
  );
  const uniqueCommands: MoveCommand[] = [];
  const seenPlayers = new Set<number>();
  for (const command of orderedCommands) {
    if (seenPlayers.has(command.playerId)) continue;
    seenPlayers.add(command.playerId);
    uniqueCommands.push(command);
  }

  interface ValidatedMove {
    playerId: number;
    from: Position;
    to: Position;
    fromIdx: number;
    toIdx: number;
    troopsMoved: number;
    sourceRemaining: number;
    previousTargetOwner: number;
    targetTerrain: number;
  }

  const validMoves: ValidatedMove[] = [];
  for (const command of uniqueCommands) {
    const { playerId, from, to, split = false } = command;
    if (!inBounds(state.width, state.height, from.x, from.y)) continue;
    if (!inBounds(state.width, state.height, to.x, to.y)) continue;
    if (!isAdjacent(from, to)) continue;
    const fromIdx = tileIndex(from.x, from.y, state.width);
    const toIdx = tileIndex(to.x, to.y, state.width);
    if (state.owner[fromIdx] !== playerId) continue;
    const sourceArmy = state.army[fromIdx];
    const troopsMoved = movedTroops(sourceArmy, split);
    if (troopsMoved <= 0) continue;
    if (isImpassableTerrain(state.terrain[toIdx]!)) continue;
    validMoves.push({
      playerId,
      from: { ...from },
      to: { ...to },
      fromIdx,
      toIdx,
      troopsMoved,
      sourceRemaining: sourceArmy - troopsMoved,
      previousTargetOwner: state.owner[toIdx],
      targetTerrain: state.terrain[toIdx],
    });
  }

  const events: GameEvent[] = [];
  if (validMoves.length === 0) {
    events.push(...evaluateWinner(state));
    return events;
  }

  // Head-on pairs (A -> B and B -> A between adjacent hostile tiles) do not
  // pass through each other. Their committed troops collide first: the larger
  // moving force survives with the difference and continues into the target,
  // while the smaller move is repelled. Equal moving forces cancel both moves.
  // The survivors still have to defeat any garrison left at home, so a split
  // move that keeps troops behind is not silently bypassed.
  const suppressedMoves = new Set<ValidatedMove>();
  const headOnSurvivors = new Map<ValidatedMove, number>();
  const bySource = new Map<number, ValidatedMove>();
  for (const move of validMoves) bySource.set(move.fromIdx, move);
  const paired = new Set<ValidatedMove>();
  for (const move of validMoves) {
    if (paired.has(move)) continue;
    const other = bySource.get(move.toIdx);
    if (
      !other ||
      paired.has(other) ||
      other.toIdx !== move.fromIdx ||
      other.playerId === move.playerId
    ) {
      continue;
    }
    paired.add(move);
    paired.add(other);
    if (move.troopsMoved === other.troopsMoved) {
      suppressedMoves.add(move);
      suppressedMoves.add(other);
    } else if (move.troopsMoved > other.troopsMoved) {
      suppressedMoves.add(other);
      headOnSurvivors.set(move, move.troopsMoved - other.troopsMoved);
    } else {
      suppressedMoves.add(move);
      headOnSurvivors.set(other, other.troopsMoved - move.troopsMoved);
    }
  }

  const ownersBefore = new Set(activePlayerIds(state));
  const originalOwner = Uint32Array.from(state.owner);
  const remainingArmy = Int32Array.from(state.army);
  const incoming = new Map<number, Array<{ playerId: number; troops: number }>>();

  for (const move of validMoves) {
    remainingArmy[move.fromIdx] = move.sourceRemaining;
  }
  for (const move of validMoves) {
    if (suppressedMoves.has(move)) continue;
    const force = headOnSurvivors.get(move) ?? move.troopsMoved;
    const list = incoming.get(move.toIdx);
    if (list) list.push({ playerId: move.playerId, troops: force });
    else incoming.set(move.toIdx, [{ playerId: move.playerId, troops: force }]);
  }

  for (const [toIdx, arrivals] of incoming) {
    const targetOwner = originalOwner[toIdx];
    let defenderForce = remainingArmy[toIdx];
    const hostile = new Map<number, number>();

    for (const arrival of arrivals) {
      if (arrival.playerId === targetOwner) {
        defenderForce += arrival.troops;
      } else {
        hostile.set(arrival.playerId, (hostile.get(arrival.playerId) ?? 0) + arrival.troops);
      }
    }

    let finalOwner = targetOwner;
    let finalArmy = defenderForce;
    if (hostile.size > 0) {
      const groups = [...hostile.entries()].sort((a, b) => a[0] - b[0]);
      const totalHostile = groups.reduce((sum, [, force]) => sum + force, 0);
      if (groups.length === 1) {
        const [attackerId, force] = groups[0];
        if (force >= defenderForce) {
          finalOwner = attackerId;
          finalArmy = force - defenderForce;
        } else {
          finalArmy = defenderForce - force;
        }
      } else if (defenderForce > totalHostile) {
        finalArmy = defenderForce - totalHostile;
      } else {
        const dominant = groups.find(
          ([, force]) => force > defenderForce + (totalHostile - force),
        );
        if (dominant) {
          finalOwner = dominant[0];
          finalArmy = dominant[1] - defenderForce - (totalHostile - dominant[1]);
        } else {
          // No single force can defeat all others; the contested tile is left neutral.
          finalOwner = 0;
          finalArmy = 0;
        }
      }
    }

    state.owner[toIdx] = finalOwner;
    remainingArmy[toIdx] = finalArmy;
    // The same capture rule as applyMoveInternal: a Neutral tile only turns
    // into Empty land when a player actually takes it. A tie that wipes out
    // the garrison (owner 0, army 0) leaves the Neutral terrain in place.
    if (
      finalOwner !== 0 &&
      finalOwner !== targetOwner &&
      state.terrain[toIdx] === TileType.Neutral
    ) {
      state.terrain[toIdx] = TileType.Empty;
    }
  }

  state.army.set(remainingArmy);

  for (const move of validMoves) {
    const finalOwner = state.owner[move.toIdx];
    const finalArmy = state.army[move.toIdx];
    let result: MoveResult;
    if (suppressedMoves.has(move)) {
      result = 'repelled';
    } else if (move.previousTargetOwner === move.playerId) {
      result = finalOwner === move.playerId ? 'moved' : 'repelled';
    } else {
      result = finalOwner === move.playerId ? 'captured' : 'repelled';
    }

    events.push({
      type: 'moveResolved',
      tick: state.tick,
      playerId: move.playerId,
      from: move.from,
      to: move.to,
      result,
      troopsMoved: move.troopsMoved,
      targetArmy: finalArmy,
    });

    if (result !== 'captured') continue;
    events.push({
      type: 'tileCaptured',
      tick: state.tick,
      playerId: move.playerId,
      x: move.to.x,
      y: move.to.y,
      // Report the terrain after capture (Neutral has already turned Empty).
      terrain: state.terrain[move.toIdx]!,
      fromOwner: move.previousTargetOwner,
      army: finalArmy,
    });
    if (move.targetTerrain === TileType.City) {
      events.push({
        type: 'cityCaptured',
        tick: state.tick,
        playerId: move.playerId,
        x: move.to.x,
        y: move.to.y,
        army: finalArmy,
      });
    } else if (move.targetTerrain === TileType.Base) {
      events.push({
        type: 'baseCaptured',
        tick: state.tick,
        playerId: move.playerId,
        x: move.to.x,
        y: move.to.y,
        army: finalArmy,
      });
    }
  }

  events.push(...settleAnnexations(state, originalOwner, ownersBefore));
  return events;
}

export function createViews(
  state: GameState,
  terrainMemory?: Map<number, Uint8Array>,
  spectatorIds?: ReadonlySet<number>,
): Map<number, ViewState> {
  const views = new Map<number, ViewState>();
  const preset = state.presetIntel;
  for (const player of state.players) {
    if (spectatorIds?.has(player.id)) {
      views.set(player.id, createFullView(state));
      continue;
    }
    let remembered: Uint8Array | undefined;
    if (terrainMemory) {
      remembered = terrainMemory.get(player.id);
      if (!remembered) {
        remembered = preset
          ? Uint8Array.from(preset.terrain)
          : new Uint8Array(state.width * state.height);
        terrainMemory.set(player.id, remembered);
      }
    } else if (preset) {
      remembered = Uint8Array.from(preset.terrain);
    }
    views.set(player.id, computeView(state, player.id, remembered, preset?.cityArmy));
  }
  return views;
}

export function buildTickDiffs(
  previousViews: Map<number, ViewState>,
  nextViews: Map<number, ViewState>,
): Map<number, ReturnType<typeof diffViews>> {
  const result = new Map<number, ReturnType<typeof diffViews>>();
  for (const [playerId, nextView] of nextViews) {
    const previous = previousViews.get(playerId);
    if (!previous) continue;
    result.set(playerId, diffViews(previous, nextView));
  }
  return result;
}

export function stateHash(state: GameState): string {
  let hash = 2166136261;
  const mix = (value: number) => {
    hash ^= value & 0xff;
    hash = Math.imul(hash, 16777619);
    hash ^= (value >>> 8) & 0xff;
    hash = Math.imul(hash, 16777619);
    hash ^= (value >>> 16) & 0xff;
    hash = Math.imul(hash, 16777619);
    hash ^= (value >>> 24) & 0xff;
    hash = Math.imul(hash, 16777619);
  };

  mix(state.tick);
  mix(state.winnerId ?? 0);
  mix(state.ended ? 1 : 0);
  for (let i = 0; i < state.terrain.length; i += 1) {
    mix(state.terrain[i]);
    mix(state.owner[i]);
    mix(state.army[i]);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}
