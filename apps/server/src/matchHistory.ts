import type { MatchHistoryItem, MatchHistoryParticipant } from '@generals/protocol';
import type { Persistence, SettledMatch } from './persistence/index.js';

function mapSnapshotName(snapshot: unknown): string | null {
  if (!snapshot || typeof snapshot !== 'object') return null;
  const record = snapshot as { mapName?: unknown; name?: unknown };
  if (typeof record.mapName === 'string') return record.mapName;
  if (typeof record.name === 'string') return record.name;
  return null;
}

function historyParticipants(match: SettledMatch): MatchHistoryParticipant[] {
  return [...match.participants]
    .sort((a, b) => a.rank - b.rank || a.userId - b.userId)
    .map((participant) => ({
      userId: participant.userId,
      username: participant.usernameSnapshot,
      banned: participant.banned === true,
      rank: participant.rank,
      kills: participant.kills,
      deathTick: participant.winner ? null : participant.deathTick,
      ratingBefore: participant.ratingBefore,
      ratingAfter: participant.ratingAfter,
      ratingDelta: participant.ratingDelta,
    }));
}

export function toMatchHistoryItem(match: SettledMatch): MatchHistoryItem {
  const participants = historyParticipants(match);
  const winner = participants.find((participant) => participant.rank === 1) ?? null;
  return {
    id: match.matchId,
    roomId: match.roomId,
    mapName: mapSnapshotName(match.mapSnapshot),
    rated: match.rated,
    startedAt: Math.max(0, match.playedAt - match.durationMs),
    endedAt: match.playedAt,
    durationMs: match.durationMs,
    winnerUserId: winner?.userId ?? null,
    winnerUsername: winner?.username ?? null,
    participants,
  };
}

export function listRecentMatchHistory(persistence: Persistence, limit = 10): MatchHistoryItem[] {
  return persistence.listRecentMatches(limit).map(toMatchHistoryItem);
}

export interface MatchHistoryPageResult {
  items: MatchHistoryItem[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
  /** Exclusive cursor of the oldest item on this page; null when exhausted. */
  nextBefore: string | null;
}

/** Newest-first page of ended matches, with the totals the lobby needs to page. */
export function listRecentMatchHistoryPage(
  persistence: Persistence,
  query: { limit?: number; offset?: number; before?: string | null } = {},
): MatchHistoryPageResult {
  const page = persistence.listRecentMatchesPage(query);
  return {
    items: page.items.map(toMatchHistoryItem),
    total: page.total,
    limit: page.limit,
    offset: page.offset,
    hasMore: page.hasMore,
    nextBefore: page.nextBefore,
  };
}
