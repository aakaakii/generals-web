import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { MatchHistoryItem, RoomSummary } from '@generals/protocol';
import { LobbyView } from './LobbyView.js';

const mockStore = vi.hoisted(() => ({
  state: {
    rooms: [] as RoomSummary[],
    endedMatches: [] as MatchHistoryItem[],
    endedMatchesTotal: 0,
    endedMatchesHasMore: false,
    endedMatchesLoading: false,
    endedMatchesError: null as string | null,
    loadMoreEndedMatches: vi.fn(async () => undefined),
    connection: 'open' as const,
    createRoom: vi.fn(),
    joinRoom: vi.fn(),
    watchRoom: vi.fn(),
    ratingLeaderboard: [],
    ratingLeaderboardTotal: 0,
    ratingLeaderboardLoading: false,
    ratingLeaderboardError: null as string | null,
    profile: null,
    refreshRatingLeaderboard: vi.fn(async () => undefined),
  },
}));

vi.mock('../store.js', () => ({
  useAppStore: (selector: (state: typeof mockStore.state) => unknown) => selector(mockStore.state),
}));

function setEnded(patch: Partial<typeof mockStore.state>): void {
  Object.assign(mockStore.state, {
    endedMatches: [],
    endedMatchesTotal: 0,
    endedMatchesHasMore: false,
    endedMatchesLoading: false,
    endedMatchesError: null,
    ...patch,
  });
}

const ended: MatchHistoryItem = {
  id: 'match-history',
  roomId: 'HIST',
  mapName: 'History Map',
  rated: true,
  startedAt: 1_000,
  endedAt: 5_500,
  durationMs: 4_500,
  winnerUserId: 1,
  winnerUsername: 'Alpha',
  participants: [
    {
      userId: 2,
      username: 'Beta',
      rank: 2,
      kills: 3,
      deathTick: 40,
      ratingBefore: 0,
      ratingAfter: 0,
      ratingDelta: 0,
    },
    {
      userId: 1,
      username: 'Alpha',
      rank: 1,
      kills: 0,
      deathTick: null,
      ratingBefore: 0,
      ratingAfter: 1,
      ratingDelta: 1,
    },
  ],
};

function endedAt(index: number): MatchHistoryItem {
  return { ...ended, id: `match-${index}`, roomId: `EN${index}`, endedAt: 10_000 - index };
}

describe('LobbyView ended history', () => {
  it('keeps finished matches in an ended group with rank-sorted players and rating deltas', () => {
    setEnded({ endedMatches: [ended], endedMatchesTotal: 1 });
    const html = renderToStaticMarkup(<LobbyView />);
    expect(html).toContain('已结束');
    expect(html).toContain('[HIST]');
    expect(html).toContain('History Map');
    expect(html).toContain('rk1');
    expect(html).toContain('rk2');
    expect(html).toContain('+1.00');
    expect(html.indexOf('Alpha')).toBeLessThan(html.indexOf('Beta'));
  });

  it('shows a quiet empty state before any match has ended', () => {
    setEnded({});
    const html = renderToStaticMarkup(<LobbyView />);
    expect(html).toContain('还没有已结束的对局');
    expect(html).not.toContain('加载更多');
  });

  it('renders the newest window and offers more when pages remain', () => {
    const window = Array.from({ length: 10 }, (_, index) => endedAt(index));
    setEnded({ endedMatches: window, endedMatchesTotal: 12, endedMatchesHasMore: true });
    const html = renderToStaticMarkup(<LobbyView />);
    expect(html).toContain('加载更多');
    expect(html).toContain('>10 / 12<');
    expect(html).toContain('[EN9]');
    expect(html).not.toContain('[EN10]');
  });

  it('hides the load-more button once the shelf is complete', () => {
    setEnded({ endedMatches: [ended], endedMatchesTotal: 1, endedMatchesHasMore: false });
    const html = renderToStaticMarkup(<LobbyView />);
    expect(html).not.toContain('加载更多');
  });

  it('shows loading and failure feedback for the shelf', () => {
    setEnded({
      endedMatches: [ended],
      endedMatchesTotal: 12,
      endedMatchesHasMore: true,
      endedMatchesLoading: true,
      endedMatchesError: '加载更多对局失败，请稍后重试',
    });
    const html = renderToStaticMarkup(<LobbyView />);
    expect(html).toContain('加载中…');
    expect(html).toContain('加载更多对局失败');
    expect(html).toContain('disabled');
  });
});