import { describe, expect, it } from 'vitest';
import type { GameEvent } from '@generals/game-core';
import { kingDiscoveryNoticeFor } from './kingDiscoveryNotice.js';

function sighting(observerId: number, ownerId: number): GameEvent {
  return {
    type: 'kingDiscovered',
    tick: 9,
    observerId,
    ownerId,
    king: { x: 4, y: 3 },
    triggerTile: { x: 3, y: 3 },
    armyBefore: 12,
    armyAfter: 1,
  };
}

describe('king discovery HUD notices', () => {
  it('gives the observer the exact passive-defense prompt', () => {
    expect(kingDiscoveryNoticeFor([sighting(1, 2)], 1)).toEqual({
      tone: 'discovery',
      text: '你发现了对方的王！触发被动防御',
      durationMs: 3200,
    });
  });

  it('gives the owner only a red danger alert, with no observer identity', () => {
    const notice = kingDiscoveryNoticeFor([sighting(1, 2)], 2);
    expect(notice).toEqual({
      tone: 'danger',
      text: '你的王城已被对手发现！',
      durationMs: 3600,
    });
    expect(notice?.text).not.toContain('Alpha');
  });

  it('shows nothing to uninvolved seats and prioritises the defensive alert in mutual sight', () => {
    expect(kingDiscoveryNoticeFor([sighting(1, 2)], 3)).toBeNull();
    expect(kingDiscoveryNoticeFor([sighting(1, 2), sighting(2, 1)], 1)).toMatchObject({
      tone: 'danger',
    });
    expect(kingDiscoveryNoticeFor([sighting(1, 2), sighting(2, 1)], 2)).toMatchObject({
      tone: 'danger',
    });
  });
});
