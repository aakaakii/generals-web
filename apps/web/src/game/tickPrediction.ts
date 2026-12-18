/**
 * Pure local tick projection used only for the HUD turn counter.
 *
 * The server may skip ticks that produced no changes. Between two authoritative
 * `game.tick` snapshots, the displayed turn advances once per room.tickMs and
 * is reset immediately whenever a new authoritative tick arrives. This never
 * drives game state, movement, fog or command timing.
 */
export function projectAuthoritativeTick(
  anchorTick: number,
  elapsedMs: number,
  tickMs: number,
): number {
  if (!Number.isFinite(anchorTick)) return 0;
  if (!Number.isFinite(tickMs) || tickMs <= 0) return anchorTick;
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) return anchorTick;
  return anchorTick + Math.floor(elapsedMs / tickMs);
}