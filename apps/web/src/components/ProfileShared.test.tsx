import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatchHistoryItem, PublicUserProfile } from '@generals/protocol';
import {
  ProfileMatchHistory,
  ProfileStats,
  appendProfileHistoryPage,
  applyProfileRefresh,
  fillProfileRefreshGap,
  mergeProfileMatches,
  rkIdentityFor,
  startProfileHistory,
} from './ProfileShared.js';
import {
  clearProfileNavigationCache,
  getCachedProfileHistory,
  popProfileTrail,
  pushProfileTrail,
  setCachedProfileHistory,
  startProfileTrail,
  updateProfileTrailScroll,
} from './profileNavigation.js';
import { getRatingPalette } from './ratingColors.js';

const mockStore = vi.hoisted(() => ({
  profile: null as { id: number } | null,
}));

vi.mock('../store.js', () => ({
  useAppStore: (selector: (state: typeof mockStore) => unknown) => selector(mockStore),
}));

const css = readFileSync(
  fileURLToPath(new URL('../styles/auth-profile.css', import.meta.url)),
  'utf8',
);

beforeEach(() => {
  mockStore.profile = null;
  clearProfileNavigationCache();
});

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
    expect(html).toContain('is-owner');
    expect(html).not.toContain('is-rk1');
    expect(html.indexOf('Alpha')).toBeLessThan(html.indexOf('Beta'));
    expect(html).not.toContain('>胜<');
    expect(html).not.toContain('>负<');
    expect(html).toContain('+0.50');
  });
});

describe('rk 身份高亮', () => {
  it('gives the owner blue and the signed-in visitor green without any rk1 semantics', () => {
    mockStore.profile = { id: 8 };
    const html = renderToStaticMarkup(<ProfileMatchHistory profile={profile} />);

    // Top result is always the page owner's own rank.
    expect(html).toContain('class="profile-match-result is-owner"');
    expect(html).toContain('title="主页主人名次"');
    // Owner Alpha (rk1) is blue; visitor Beta (rk2) is green.
    expect(html).toContain('class="profile-match-rk is-owner" title="主页主人" aria-label="rk1，主页主人"');
    expect(html).toContain(
      'class="profile-match-rk is-viewer" title="你（当前登录）" aria-label="rk2，你（当前登录）"',
    );
    expect(html).not.toContain('is-rk1');
    // Only the badge is tinted, never the row.
    expect(html).not.toMatch(/class="profile-match [^"]*is-(?:owner|viewer)/);
  });

  it('shows only blue on the owner’s own profile even when owner == visitor', () => {
    mockStore.profile = { id: 7 };
    const html = renderToStaticMarkup(<ProfileMatchHistory profile={profile} />);
    expect(html).toContain('class="profile-match-result is-owner"');
    expect(html).toContain('title="你的名次（主页主人）"');
    expect(html).toContain(
      'class="profile-match-rk is-owner" title="你（主页主人）" aria-label="rk1，你（主页主人）"',
    );
    expect(html).not.toContain('is-viewer');
    expect(html).not.toContain('is-rk1');
  });

  it('has no green badge when signed out or when the visitor is not in the match', () => {
    const signedOut = renderToStaticMarkup(<ProfileMatchHistory profile={profile} />);
    expect(signedOut).not.toContain('is-viewer');
    expect(signedOut).toContain('is-owner');

    mockStore.profile = { id: 99 };
    const outsider = renderToStaticMarkup(<ProfileMatchHistory profile={profile} />);
    expect(outsider).not.toContain('is-viewer');
    expect(outsider).toContain('is-owner');
  });

  it('resolves identity with the owner taking priority over the visitor', () => {
    expect(rkIdentityFor(7, 7, 7)).toBe('owner');
    expect(rkIdentityFor(7, 7, 8)).toBe('owner');
    expect(rkIdentityFor(8, 7, 8)).toBe('viewer');
    expect(rkIdentityFor(8, 7, null)).toBe('neutral');
    expect(rkIdentityFor(9, 7, 8)).toBe('neutral');
  });

  it('styles both identity colours with accessible contrast and removes the old rk1 rules', () => {
    expect(css).not.toMatch(/\.is-rk1\b/);
    expect(css).toMatch(/\.profile-match-rk\.is-owner\s*\{[^}]*color:\s*#1c4f8a[^}]*background:\s*#e8f1fb/s);
    expect(css).toMatch(/\.profile-match-rk\.is-viewer\s*\{[^}]*color:\s*#17633d[^}]*background:\s*#e3f3e8/s);
    expect(css).toMatch(/\.profile-match-result\.is-owner\s*\{[^}]*color:\s*#1c4f8a/s);
  });
});

describe('participant profile links', () => {
  it('wraps only non-owner PlayerLabels in a button and leaves the rk badge outside', () => {
    mockStore.profile = { id: 8 };
    const html = renderToStaticMarkup(
      <ProfileMatchHistory profile={profile} onOpenProfile={vi.fn()} />,
    );
    const buttons = [
      ...html.matchAll(/<button[^>]*class="profile-match-player-link"[^>]*>([\s\S]*?)<\/button>/g),
    ];
    expect(buttons).toHaveLength(1);
    const [whole, inner] = buttons[0]!;
    expect(whole).toContain('type="button"');
    expect(whole).toContain('aria-label="查看 Beta 的主页"');
    expect(inner).toContain('Beta');
    expect(inner).not.toContain('profile-match-rk');
    // Owner Alpha stays plain text; the row itself is never a button.
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).toContain('Alpha');
  });

  it('keeps labels non-interactive when no handler is supplied', () => {
    const html = renderToStaticMarkup(<ProfileMatchHistory profile={profile} />);
    expect(html).not.toContain('profile-match-player-link');
    expect(html.match(/<button/g)).toBeNull();
  });

  it('keeps a focus-visible style for the participant buttons', () => {
    expect(css).toMatch(/\.profile-match-player-link:focus-visible\s*\{[^}]*outline:/s);
  });
});

describe('profile trail and history cache', () => {
  it('keeps each stop’s scroll position and restores it when Back pops', () => {
    let trail = startProfileTrail(7);
    trail = pushProfileTrail(updateProfileTrailScroll(trail, 480), 8);
    expect(trail.map((entry) => entry.userId)).toEqual([7, 8]);
    expect(trail[0]!.scrollY).toBe(480);
    // A newly opened profile starts at the top.
    expect(trail[1]!.scrollY).toBe(0);

    trail = updateProfileTrailScroll(trail, 900);
    trail = popProfileTrail(trail);
    expect(trail).toEqual([{ userId: 7, scrollY: 480 }]);
    // Leaving the first profile goes back to the lobby / room.
    expect(popProfileTrail(trail)).toEqual([]);
  });

  it('treats repeated visits to the same user as independent stops', () => {
    let trail = startProfileTrail(7);
    trail = pushProfileTrail(updateProfileTrailScroll(trail, 300), 8);
    trail = pushProfileTrail(updateProfileTrailScroll(trail, 120), 7);
    expect(trail.map((entry) => [entry.userId, entry.scrollY])).toEqual([
      [7, 300],
      [8, 120],
      [7, 0],
    ]);
    trail = popProfileTrail(trail);
    expect(trail[trail.length - 1]).toEqual({ userId: 8, scrollY: 120 });
    trail = popProfileTrail(trail);
    expect(trail[trail.length - 1]).toEqual({ userId: 7, scrollY: 300 });
  });

  it('caches paged history per user and clears it on logout', () => {
    const state = { matches: pageOf(20), total: 24, hasMore: true };
    setCachedProfileHistory(7, state);
    expect(getCachedProfileHistory(7)).toBe(state);
    expect(getCachedProfileHistory(8)).toBeUndefined();
    clearProfileNavigationCache();
    expect(getCachedProfileHistory(7)).toBeUndefined();
  });

  it('starts a returning profile from cached keyset pages instead of only the first page', () => {
    setCachedProfileHistory(7, { matches: pageOf(24), total: 24, hasMore: false });
    const html = renderToStaticMarkup(
      <ProfileMatchHistory
        profile={{ ...profile, matches: pageOf(10), matchesTotal: 24, matchesHasMore: true }}
      />,
    );
    expect(html).toContain('Rank Map 24');
    expect(html.match(/class="profile-match"/g)).toHaveLength(24);
    expect(html).toContain('<span>24 场</span>');
    expect(html).not.toContain('加载更多');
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

  it('fills the gap after a jump instead of discarding already loaded keyset pages', async () => {
    const oldPages = records(20, 24);
    const prev = {
      matches: oldPages,
      total: 24,
      hasMore: true,
    };
    const all = records(39, 39);
    const refreshedProfile: PublicUserProfile = {
      ...profile,
      matches: all.slice(0, 10),
      matchesTotal: all.length,
      matchesHasMore: true,
    };
    expect(applyProfileRefresh(prev, refreshedProfile).restarted).toBe(true);

    const cursors: string[] = [];
    const filled = await fillProfileRefreshGap(prev, refreshedProfile, async (before) => {
      cursors.push(before);
      return pageBefore(all, 10, before);
    });
    // One cursor page bridges the 15 new matches back into the cached prefix.
    expect(cursors).toEqual(['p-30']);
    expect(filled?.matches.map((item) => item.id)).toEqual(all.slice(0, 35).map((item) => item.id));
    expect(filled?.total).toBe(39);
    expect(filled?.hasMore).toBe(true);
  });

  it('discards a gap fill when its request generation is no longer current', async () => {
    const prev = { matches: records(20, 24), total: 24, hasMore: true };
    const all = records(39, 39);
    const refreshedProfile: PublicUserProfile = {
      ...profile,
      matches: all.slice(0, 10),
      matchesTotal: all.length,
    };
    let current = true;
    const pending = fillProfileRefreshGap(
      prev,
      refreshedProfile,
      async (before) => {
        current = false;
        return pageBefore(all, 10, before);
      },
      () => current,
    );
    await expect(pending).resolves.toBeNull();
  });
});
