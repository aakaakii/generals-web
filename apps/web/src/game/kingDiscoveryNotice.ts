import type { GameEvent } from '@generals/game-core';

export type KingDiscoveryTone = 'danger' | 'discovery';

export interface KingDiscoveryNotice {
  tone: KingDiscoveryTone;
  text: string;
  durationMs: number;
}

/**
 * Turn private, server-authoritative first-sighting events into one HUD
 * notice. A player who is both observer and owner in the same tick gets the
 * defensive warning first; the exact observer prompt is never shown for a
 * neighbouring pair. This is presentation only: it never edits tile state.
 */
export function kingDiscoveryNoticeFor(
  events: readonly GameEvent[],
  playerId: number,
): KingDiscoveryNotice | null {
  const mine = events.filter(
    (event): event is Extract<GameEvent, { type: 'kingDiscovered' }> =>
      event.type === 'kingDiscovered' &&
      (event.observerId === playerId || event.ownerId === playerId),
  );
  if (mine.length === 0) return null;
  if (mine.some((event) => event.ownerId === playerId)) {
    return {
      tone: 'danger',
      text: '你的王城已被对手发现！',
      durationMs: 3600,
    };
  }
  return {
    tone: 'discovery',
    text: '你发现了对方的王！触发被动防御',
    durationMs: 3200,
  };
}
