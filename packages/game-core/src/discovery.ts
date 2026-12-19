import { TileType, type GameEvent, type GameState, type Position } from './types.js';

/** Stable identity for one observer/owner discovery pair inside a single match. */
export function kingDiscoveryPairKey(observerId: number, ownerId: number): string {
  return `${observerId}:${ownerId}`;
}

interface PendingKingDiscovery {
  observerId: number;
  ownerId: number;
  kingIndex: number;
  triggerIndex: number;
}

function positionOf(index: number, width: number): Position {
  return { x: index % width, y: Math.floor(index / width) };
}

/**
 * Resolve first-time capital sightings for one authoritative tick.
 *
 * Every observer/owner pair triggers at most once per match. The trigger is
 * the first end-of-tick state where any territory of `observerId` has the
 * opposing Base inside its 3x3 sight square. The observer's own Base still
 * counts as sight (so the pair is marked and both sides are notified), but it
 * is never chosen for the defensive penalty. Among eligible observer tiles
 * (ordinary land, City, or occupied Ocean), the first in row-major order is
 * pinned to one army. This is deterministic because every observing tile is
 * one Chebyshev step from the Base, and row-major order is the stable
 * tie-breaker.
 *
 * `discoveredPairs` is owned by the room for the duration of one match and is
 * updated in place. Callers must run this on the server's post-move state;
 * clients only apply the returned events and authoritative tile diffs.
 */
export function resolveKingDiscoveries(
  state: GameState,
  discoveredPairs: Set<string>,
): GameEvent[] {
  if (state.ended) return [];
  const maximumPairs = state.players.length * Math.max(0, state.players.length - 1);
  if (maximumPairs === 0 || discoveredPairs.size >= maximumPairs) return [];

  const { width, height, terrain, owner } = state;
  const pending = new Map<string, PendingKingDiscovery>();
  for (let index = 0; index < owner.length; index += 1) {
    const observerId = owner[index]!;
    if (observerId === 0) continue;
    const x = index % width;
    const y = Math.floor(index / width);
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const kingIndex = ny * width + nx;
        if (terrain[kingIndex] !== TileType.Base) continue;
        const ownerId = owner[kingIndex]!;
        if (ownerId === 0 || ownerId === observerId) continue;
        const key = kingDiscoveryPairKey(observerId, ownerId);
        if (discoveredPairs.has(key)) continue;
        let entry = pending.get(key);
        if (!entry) {
          entry = { observerId, ownerId, kingIndex, triggerIndex: -1 };
          pending.set(key, entry);
        }
        // The observer's throne contributes sight and triggers the pair, but
        // is protected from the army reduction by design.
        if (terrain[index] !== TileType.Base && entry.triggerIndex === -1) {
          entry.triggerIndex = index;
        }
      }
    }
  }

  const ordered = [...pending.values()].sort(
    (a, b) => a.observerId - b.observerId || a.ownerId - b.ownerId,
  );
  const events: GameEvent[] = [];
  for (const entry of ordered) {
    discoveredPairs.add(kingDiscoveryPairKey(entry.observerId, entry.ownerId));
    const king = positionOf(entry.kingIndex, width);
    if (entry.triggerIndex >= 0) {
      const armyBefore = state.army[entry.triggerIndex]!;
      state.army[entry.triggerIndex] = 1;
      events.push({
        type: 'kingDiscovered',
        tick: state.tick,
        observerId: entry.observerId,
        ownerId: entry.ownerId,
        king,
        triggerTile: positionOf(entry.triggerIndex, width),
        armyBefore,
        armyAfter: 1,
      });
    } else {
      events.push({
        type: 'kingDiscovered',
        tick: state.tick,
        observerId: entry.observerId,
        ownerId: entry.ownerId,
        king,
        triggerTile: null,
        armyBefore: 0,
        armyAfter: 0,
      });
    }
  }
  return events;
}
