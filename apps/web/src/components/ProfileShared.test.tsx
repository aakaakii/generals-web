import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { MatchHistoryItem, PublicUserProfile } from '@generals/protocol';
import {
  ProfileMatchHistory,
  ProfileStats,
  appendProfileHistoryPage,
  applyProfileRefresh,
  mergeProfileMatches,
  startProfileHistory,
} from './ProfileShared.js';
import { getRatingPalette } from './ratingColors.js';

const match: MatchHistoryItem = {
  id: 'match-1',
  roomId: 'RK42',
  mapName: 'Rank Map',
  rated: true,
  startedAt: 1_700_000_000_000,
  endedAt: 1_700_000_090_000,
  durationMs: 90_000,
  winnerUserId: 7,
  winnerUsername: 'Alpha',
  participants: [
    {
      userId: 8,
      username: 'Beta',
      rank: 2,
      kills: 2,
      deathTick: 50,
      ratingBefore: 4,
      ratingAfter: 3.5,
      ratingDelta: -0.5,
    },
    {
      userId: 7,
      username: 'Alpha',
      rank: 1,
      kills: 5,
      deathTick: null,
      ratingBefore: 6.5,
      ratingAfter: 7,
      ratingDelta: 0.5,
    },
  ],
};

const profile: PublicUserProfile = {
  id: 7,
  username: 'Alpha',
  role: 'user',
  rating: 7,
  createdAt: 1_700_000_000_000,
  stats: { games: 4, wins: 3, losses: 1, bestRating: 20 },
  matches: [match],
};

function pageOf(count: number): MatchHistoryItem[] {
  return Array.from({ length: count }, (_, index) => ({
    ...match,
    id: `match-${index + 1}`,
    roomId: `RK${index + 1}`,
    mapName: `Rank Map ${index + 1}`,
    endedAt: 1_700_000_090_000 - index * 1_000,
  }));
}

describe('profile summary UI', () => {
  it('colours current rating, peak rating, and win rate with their own semantics', () => {
    const html = renderToStaticMarkup(<ProfileStats profile={profile} />);
    expect(html).toContain('data-rating-tier="purple"');
    expect(html).toContain(`color:${getRatingPalette(7).name}`);
    expect(html).toContain('data-rating-tier="crimson"');
    expect(html).toContain(`color:${getRatingPalette(20).name}`);
    expect(html).toContain('data-winrate-band="high"');
    expect(html).toContain('color:#17633d');
  });

  it('uses rk labels and sorts match participants by rank', () => {
    const html = renderToStaticMarkup(<ProfileMatchHistory profile={profile} />);
    expect(html).toContain('rk1');
    expect(html).toContain('rk2');
    expect(html).toContain('is-rk1');
    expect(html.indexOf('Alpha')).toBeLessThan(html.indexOf('Beta'));
    expect(html).not.toContain('>胜<');
    expect(html).not.toContain('>负<');
    expect(html).toContain('+0.50');
  });
});

describe('profile match history paging', () => {
  it('shows the plain count and no button when everything is loaded', () => {
    const html = renderToStaticMarkup(
      <ProfileMatchHistory profile={{ ...profile, matchesTotal: 1, matchesHasMore: false }} />,
    );
    expect(html).toContain('1 场');
    expect(html).not.toContain('加载更多');
  });

  it('renders the first page of ten and offers the rest', () => {
    const html = renderToStaticMarkup(
      <ProfileMatchHistory
        profile={{ ...profile, matches: pageOf(10), matchesTotal: 24, matchesHasMore: true }}
      />,
    );
    expect(html).toContain('已显示 10 / 24 场');
    expect(html).toContain('加载更多');
    expect(html.match(/class="profile-match"/g)).toHaveLength(10);
    expect(html).toContain('Rank Map 10');
    expect(html).not.toContain('Rank Map 11');
  });

  it('keeps unrated matches visible without a rating delta', () => {
    const casual: MatchHistoryItem = { ...match, id: 'casual-1', rated: false };
    const html = renderToStaticMarkup(
      <ProfileMatchHistory profile={{ ...profile, matches: [casual], matchesTotal: 1 }} />,
    );
    expect(html).toContain('不计分');
    expect(html).not.toContain('+0.50');
  });

  it('merges pages by id, newest first, with incoming rows winning', () => {
    const merged = mergeProfileMatches(
      [
        { ...match, id: 'old', endedAt: 1_000, mapName: 'stale' },
        { ...match, id: 'new', endedAt: 3_000 },
      ],
      [
        { ...match, id: 'new', endedAt: 3_000, mapName: 'fresh' },
        { ...match, id: 'older', endedAt: 500 },
      ],
    );
    expect(merged.map((item) => item.id)).toEqual(['new', 'old', 'older']);
    expect(merged[0]!.mapName).toBe('fresh');
  });

  function records(count: number, newestNumber: number): MatchHistoryItem[] {
    return Array.from({ length: count }, (_, index) => {
      const n = newestNumber - index;
      return {
        ...match,
        id: `p-${n}`,
        roomId: `PR${n}`,
        mapName: `Rank Map ${n}`,
        endedAt: n * 1_000,
      };
    });
  }

  /** Mirrors the server's exclusive before cursor over newest-first records. */
  function pageBefore(all: readonly MatchHistoryItem[], limit: number, before?: string | null) {
    const cursor = before ? all.findIndex((item) => item.id === before) : -1;
    const start = before ? cursor + 1 : 0;
    const items = all.slice(start, start + limit);
    const hasMore = start + items.length < all.length;
    return {
      items,
      total: all.length,
      limit,
      offset: 0,
      hasMore,
      nextBefore: hasMore ? items[items.length - 1]!.id : null,
    };
  }

  it('derives first-page hasMore from the total when the page-local flag is stale', () => {
    const state = startProfileHistory({
      ...profile,
      matches: records(10, 24),
      matchesTotal: 24,
      matchesHasMore: false,
    });
    expect(state.matches).toHaveLength(10);
    expect(state.total).toBe(24);
    expect(state.hasMore).toBe(true);
  });

  it('keeps an exhausted profile unlit across a refresh and restarts instead of leaving a hole after >10 new matches', () => {
    let all = records(24, 24);
    const initialProfile: PublicUserProfile = {
      ...profile,
      matches: all.slice(0, 10),
      matchesTotal: all.length,
      matchesHasMore: true,
    };
    let state = startProfileHistory(initialProfile);
    expect(state).toMatchObject({ total: 24, hasMore: true });

    // Load older pages with the oldest loaded id as the cursor.
    const firstCursor = state.matches[state.matches.length - 1]!.id;
    expect(firstCursor).toBe('p-15');
    state = appendProfileHistoryPage(state, pageBefore(all, 10, firstCursor));
    expect(state.matches).toHaveLength(20);
    expect(state.hasMore).toBe(true);
    const secondCursor = state.matches[state.matches.length - 1]!.id;
    expect(secondCursor).toBe('p-5');
    state = appendProfileHistoryPage(state, pageBefore(all, 10, secondCursor));
    expect(state.matches).toHaveLength(24);
    expect(state.hasMore).toBe(false);
    expect(state.matches.map((item) => item.id)).toEqual(all.map((item) => item.id));

    // A same-profile refresh still returns only the newest server page. It
    // overlaps the loaded prefix, so all 24 pages stay and the pager stays off.
    const refreshed = applyProfileRefresh(state, {
      ...profile,
      matches: all.slice(0, 10),
      matchesTotal: 24,
      matchesHasMore: true,
    });
    expect(refreshed.restarted).toBe(false);
    expect(refreshed.state.matches).toHaveLength(24);
    expect(refreshed.state.hasMore).toBe(false);
    state = refreshed.state;

    // Fifteen new matches arrive (> the 10-row refresh window). There is no
    // overlap with the loaded prefix, so merging would create an unreachable
    // hole; restart from the fresh window instead and page with a cursor.
    all = [...records(15, 39), ...all];
    expect(all).toHaveLength(39);
    const jumped = applyProfileRefresh(state, {
      ...profile,
      matches: all.slice(0, 10),
      matchesTotal: all.length,
      matchesHasMore: true,
    });
    expect(jumped.restarted).toBe(true);
    expect(jumped.state.matches).toHaveLength(10);
    expect(jumped.state.total).toBe(39);
    expect(jumped.state.hasMore).toBe(true);
    state = jumped.state;

    let guard = 0;
    while (state.hasMore && guard < 10) {
      guard += 1;
      const cursor = state.matches[state.matches.length - 1]!.id;
      state = appendProfileHistoryPage(state, pageBefore(all, 10, cursor));
    }
    expect(guard).toBe(3);
    expect(state.matches).toHaveLength(39);
    expect(state.matches.map((item) => item.id)).toEqual(all.map((item) => item.id));
    expect(state.hasMore).toBe(false);
  });
});
