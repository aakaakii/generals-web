import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatchHistoryItem, UserProfile } from '@generals/protocol';
import { ProfileView, formatInvitePrice, inviteBalanceForRating } from './ProfileView.js';

const mockStore = vi.hoisted(() => ({
  profile: null as { id: number } | null,
}));

vi.mock('../store.js', () => ({
  useAppStore: (selector: (state: typeof mockStore) => unknown) => selector(mockStore),
}));

beforeEach(() => {
  mockStore.profile = null;
});

const PROFILE: UserProfile = {
  id: 7,
  username: 'Alpha',
  role: 'user',
  rating: 2,
  createdAt: 1_700_000_000_000,
  stats: { games: 2, wins: 1, losses: 1, bestRating: 2 },
  matches: [],
  matchesTotal: 0,
  matchesHasMore: false,
  ratingHistory: [],
  ratingHistoryTotal: 0,
  invites: [],
  invitePrice: 0.1234,
};

const MATCH: MatchHistoryItem = {
  id: 'own-match-1',
  roomId: 'RK7',
  mapName: 'Own Map',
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

describe('invite price presentation', () => {
  it('shows the exact four-decimal price that the request confirms', () => {
    expect(formatInvitePrice(1)).toBe('1.00');
    expect(formatInvitePrice(0.5)).toBe('0.50');
    expect(formatInvitePrice(0.1234)).toBe('0.1234');
    expect(formatInvitePrice(0)).toBe('0.00');
  });

  it('renders the current price in the invite budget instead of a rounded-looking cheap price', () => {
    const html = renderToStaticMarkup(
      <ProfileView
        profile={PROFILE}
        onGenerateInvite={vi.fn(async () => null)}
        onLogout={vi.fn()}
        onBack={vi.fn()}
      />,
    );
    expect(html).toContain('0.1234 rating');
    expect(html).toContain('可生成 16 个');
    expect(html).not.toContain('0.12 rating');
  });

  it('keeps the free and insufficient-balance rules at the configured price', () => {
    expect(inviteBalanceForRating(0, 0)).toBeNull();
    expect(inviteBalanceForRating(0, 0.1234)).toBe(0);
    expect(inviteBalanceForRating(0.25, 0.1234)).toBe(2);
    const free = renderToStaticMarkup(
      <ProfileView
        profile={{ ...PROFILE, rating: 0, invitePrice: 0 }}
        onGenerateInvite={vi.fn(async () => null)}
        onLogout={vi.fn()}
        onBack={vi.fn()}
      />,
    );
    expect(free).toContain('免费生成（不消耗 rating）');
    const broke = renderToStaticMarkup(
      <ProfileView
        profile={{ ...PROFILE, rating: 0.1, invitePrice: 0.1234 }}
        onGenerateInvite={vi.fn(async () => null)}
        onLogout={vi.fn()}
        onBack={vi.fn()}
      />,
    );
    expect(broke).toContain('生成一个邀请码至少需要 0.1234 rating');
  });
});

describe('own profile match history', () => {
  it('renders owner rk badges in blue (never green) and wires participant links', () => {
    mockStore.profile = { id: 7 };
    const onOpenProfile = vi.fn();
    const html = renderToStaticMarkup(
      <ProfileView
        profile={{ ...PROFILE, matches: [MATCH], matchesTotal: 1, matchesHasMore: false }}
        onGenerateInvite={vi.fn(async () => null)}
        onLogout={vi.fn()}
        onBack={vi.fn()}
        onOpenProfile={onOpenProfile}
      />,
    );
    expect(html).toContain('class="profile-match-result is-owner"');
    expect(html).toContain('class="profile-match-rk is-owner" title="你（主页主人）"');
    expect(html).not.toContain('is-viewer');
    expect(html).not.toContain('is-rk1');
    expect(html).toContain('aria-label="查看 Beta 的主页"');
  });

  it('does not turn participants into links without an onOpenProfile handler', () => {
    const html = renderToStaticMarkup(
      <ProfileView
        profile={{ ...PROFILE, matches: [MATCH], matchesTotal: 1, matchesHasMore: false }}
        onGenerateInvite={vi.fn(async () => null)}
        onLogout={vi.fn()}
        onBack={vi.fn()}
      />,
    );
    expect(html).not.toContain('profile-match-player-link');
  });
});
