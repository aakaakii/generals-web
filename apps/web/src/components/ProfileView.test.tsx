import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { UserProfile } from '@generals/protocol';
import { ProfileView, formatInvitePrice, inviteBalanceForRating } from './ProfileView.js';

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
