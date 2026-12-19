import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RatingLeaderboardEntry, UserProfile } from '@generals/protocol';
import { RatingLeaderboard } from './RatingLeaderboard.js';

const mockStore = vi.hoisted(() => ({
  state: {
    ratingLeaderboard: [] as RatingLeaderboardEntry[],
    ratingLeaderboardTotal: 0,
    ratingLeaderboardLoading: false,
    ratingLeaderboardError: null as string | null,
    profile: null as UserProfile | null,
    refreshRatingLeaderboard: vi.fn(async () => undefined),
  },
}));

vi.mock('../store.js', () => ({
  useAppStore: (selector: (state: typeof mockStore.state) => unknown) => selector(mockStore.state),
}));

const css = readFileSync(fileURLToPath(new URL('../styles/lobby-room.css', import.meta.url)), 'utf8');

function rule(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`));
  if (!match) throw new Error(`missing CSS rule: ${selector}`);
  return match[1];
}

function profile(id: number): UserProfile {
  return {
    id,
    username: 'Alpha',
    role: 'user',
    rating: 12.5,
    createdAt: 1,
    stats: { games: 3, wins: 2, losses: 1, bestRating: 12.5 },
    matches: [],
    invites: [],
    invitePrice: 1,
  };
}

const entries: RatingLeaderboardEntry[] = [
  { rank: 1, userId: 7, username: 'Alpha', rating: 12.5, games: 3, wins: 2 },
  { rank: 2, userId: 8, username: 'Beta', rating: 4, games: 2, wins: 1 },
  { rank: 3, userId: 9, username: 'Gamma', rating: 0, games: 0, wins: 0 },
];

beforeEach(() => {
  mockStore.state.ratingLeaderboard = [];
  mockStore.state.ratingLeaderboardTotal = 0;
  mockStore.state.ratingLeaderboardLoading = false;
  mockStore.state.ratingLeaderboardError = null;
  mockStore.state.profile = profile(8);
  mockStore.state.refreshRatingLeaderboard.mockClear();
});

describe('RatingLeaderboard', () => {
  it('renders ranked rows with rating badges, records, and the current user highlighted', () => {
    mockStore.state.ratingLeaderboard = entries;
    mockStore.state.ratingLeaderboardTotal = 3;
    const html = renderToStaticMarkup(<RatingLeaderboard />);
    expect(html).toContain('Rating 排行榜');
    expect(html).toContain('3 位');
    expect(html).toContain('Alpha');
    expect(html).toContain('12.50');
    expect(html).toContain('2 胜 / 3 场');
    expect(html).toContain('新晋');
    expect(html).toContain('rating-board-row is-me');
    expect(html).toContain('aria-current="true"');
    expect(html).toContain('rating-board-row-button');
    expect(html).toContain('查看 Alpha 的主页');
    expect(html.indexOf('Alpha')).toBeLessThan(html.indexOf('Beta'));
    expect(html.indexOf('Beta')).toBeLessThan(html.indexOf('Gamma'));
  });

  it('shows loading, retry, empty, and stale-result states without hiding prior rows', () => {
    mockStore.state.ratingLeaderboardLoading = true;
    expect(renderToStaticMarkup(<RatingLeaderboard />)).toContain('正在读取排行榜');

    mockStore.state.ratingLeaderboardLoading = false;
    mockStore.state.ratingLeaderboardError = '排行榜暂时不可用';
    const failed = renderToStaticMarkup(<RatingLeaderboard />);
    expect(failed).toContain('排行榜暂时不可用');
    expect(failed).toContain('重试');

    mockStore.state.ratingLeaderboardError = null;
    expect(renderToStaticMarkup(<RatingLeaderboard />)).toContain('还没有玩家上榜');

    mockStore.state.ratingLeaderboard = entries;
    mockStore.state.ratingLeaderboardError = '网络错误';
    const stale = renderToStaticMarkup(<RatingLeaderboard />);
    expect(stale).toContain('刷新失败，显示上次结果');
    expect(stale).toContain('Alpha');
  });

  it('uses a three-column desktop lobby with a scrollable paper leaderboard and aligned rows', () => {
    const grid = rule('.app-shell .lobby-dashboard');
    expect(grid.match(/minmax\(/g)?.length).toBe(3);
    const card = rule('.app-shell .lobby-dashboard > .rating-board-card');
    expect(card).toContain('min-height: 570px');
    expect(card).toContain('max-height: 570px');
    expect(rule('.app-shell .rating-board-body')).toMatch(/overflow-y:\s*auto/);
    expect(rule('.app-shell .rating-board-row-button')).toMatch(/grid-template-columns:/);
    expect(rule('.app-shell .rating-board-row.is-me')).toMatch(/var\(--accent\)/);
  });
});