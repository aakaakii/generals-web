import { findOwnBase, type BaseSearchGame, type GridPoint } from './gameViewControls.js';
import type { KingDiscoveryNotice } from './kingDiscoveryNotice.js';
import type { BaseReturnLatch } from './moveKeyboard.js';

/** Minimal camera surface the alert drives; the real board provides the rest. */
export interface KingAlertCamera {
  recenter(x: number, y: number): void;
}

export interface OwnKingDiscoveryDeps {
  /** Latest live snapshot and seat, read at event time rather than from a stale closure. */
  game: BaseSearchGame | null;
  playerId: number | null;
  /** Spectating or reviewing a snapshot: the alert is shown but never moves the view. */
  readOnly: boolean;
  replaying: boolean;
  /** Mounted Pixi board; null before it exists. */
  board: KingAlertCamera | null;
  /** Stops an active IJKL hold (the first-G side effect). */
  stopRepeat(): void;
  /** Shared two-press G latch; after the alert it counts as the first press. */
  latch: Pick<BaseReturnLatch, 'clear' | 'press'>;
  /** Drops ownership of the transient "press G again" prompt, if any. */
  clearGWaitNotice(): void;
}

/**
 * Local-only side effects for the owner's private "你的王城已被对手发现" alert.
 * It behaves like the first G press and nothing more: stop any IJKL repeat,
 * recenter the camera on the own capital and arm the two-press G latch so the
 * next G is the second press (focus only). The move plan, selection, focus,
 * route id/sequence and network are never touched; the alert's own HUD notice
 * is still shown by the caller.
 *
 * Returns the capital that was recentered onto, or null when nothing happened:
 * non-danger notices, read-only/replay views, an unmounted board or a seat
 * without its own base are all ignored without side effects.
 */
export function applyOwnKingDiscoveryAlert(
  discovery: Pick<KingDiscoveryNotice, 'tone'> | null,
  deps: OwnKingDiscoveryDeps,
): GridPoint | null {
  if (discovery?.tone !== 'danger') return null;
  const { game, playerId, readOnly, replaying, board } = deps;
  if (!game || playerId === null || readOnly || replaying || !board) return null;
  const base = findOwnBase(game, playerId);
  if (!base) return null;
  deps.stopRepeat();
  board.recenter(base.x, base.y);
  // Treat the alert as exactly one G press regardless of the latch's prior
  // state (fresh, already armed by a real first G, or invalidated): clear any
  // old arm, then arm once without taking the second-press branch.
  deps.latch.clear();
  deps.latch.press();
  deps.clearGWaitNotice();
  return base;
}
