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

function entryAt(rank: number, userId: number, username = `Player-${String(rank).padStart(2, '0')}`): RatingLeaderboardEntry {
  return { rank, userId, username, rating: 100 - rank, games: 5, wins: 2 };
}

function rowCount(html: string): number {
  return (html.match(/class="rating-board-row(?: is-me)?"/g) ?? []).length;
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

  it('renders a banned account at the bottom with rating -1 and gray strike-through name', () => {
    mockStore.state.ratingLeaderboard = [
      entries[0]!,
      {
        rank: 2,
        userId: 10,
        username: 'BannedOne',
        rating: -1,
        banned: true,
        games: 2,
        wins: 0,
      },
    ];
    mockStore.state.ratingLeaderboardTotal = 2;
    const html = renderToStaticMarkup(<RatingLeaderboard />);
    expect(html).toContain('is-banned');
    expect(html).toContain('player-label-name-banned');
    expect(html).toContain('已封禁 -1.00');
    expect(html).toContain('BannedOne');
    expect(html.indexOf('Alpha')).toBeLessThan(html.indexOf('BannedOne'));
  });

  it('sorts by rank and truncates the board to the top 20', () => {
    mockStore.state.ratingLeaderboard = Array.from({ length: 25 }, (_, index) =>
      entryAt(25 - index, 100 + (25 - index)),
    );
    mockStore.state.ratingLeaderboardTotal = 25;
    const html = renderToStaticMarkup(<RatingLeaderboard />);
    expect(rowCount(html)).toBe(20);
    expect(html).toContain('前 20 · 共 25 位');
    expect(html).toContain('Player-01');
    expect(html).toContain('Player-20');
    expect(html).not.toContain('Player-21');
    expect(html).not.toContain('Player-25');
    expect(html.indexOf('Player-01')).toBeLessThan(html.indexOf('Player-02'));
    expect(html.indexOf('Player-19')).toBeLessThan(html.indexOf('Player-20'));
  });

  it('keeps the ranks supplied by the server instead of renumbering the window', () => {
    mockStore.state.ratingLeaderboard = [entryAt(9, 19), entryAt(7, 17)];
    mockStore.state.ratingLeaderboardTotal = 9;
    const html = renderToStaticMarkup(<RatingLeaderboard />);
    expect(rowCount(html)).toBe(2);
    expect(html).toContain('>07<');
    expect(html).toContain('>09<');
    expect(html).not.toContain('>01<');
    expect(html).toContain('前 2 · 共 9 位');
  });

  it('shows a signed-in user outside the top 20 in a lightweight footer row, not in the list', () => {
    mockStore.state.ratingLeaderboard = Array.from({ length: 25 }, (_, index) =>
      entryAt(index + 1, index + 1),
    );
    mockStore.state.ratingLeaderboardTotal = 25;
    mockStore.state.profile = profile(23);
    const onOpenProfile = vi.fn();
    const html = renderToStaticMarkup(<RatingLeaderboard onOpenProfile={onOpenProfile} />);
    expect(rowCount(html)).toBe(20);
    expect(html).not.toContain('Player-23');
    expect(html).not.toContain('rating-board-row is-me');
    expect(html).not.toContain('aria-current="true"');
    expect(html).toContain('class="rating-board-self"');
    expect(html).toContain('rating-board-self-button');
    expect(html).toContain('查看你的主页，第 23 名');
    const footer = html.slice(html.indexOf('class="rating-board-self"'));
    expect(footer).toContain('你');
    expect(footer).toContain('第 23 名');
    expect(html.indexOf('</ol>')).toBeLessThan(html.indexOf('class="rating-board-self"'));
  });

  it('renders the out-of-top-20 self row as plain content without a profile callback', () => {
    mockStore.state.ratingLeaderboard = Array.from({ length: 25 }, (_, index) =>
      entryAt(index + 1, index + 1),
    );
    mockStore.state.ratingLeaderboardTotal = 25;
    mockStore.state.profile = profile(23);
    const html = renderToStaticMarkup(<RatingLeaderboard />);
    expect(html).toContain('rating-board-self-static');
    expect(html).not.toContain('rating-board-self-button');
    expect(html).toContain('第 23 名');
  });

  it('does not invent a rank when entries are only a partial window and exclude the user', () => {
    mockStore.state.ratingLeaderboard = Array.from({ length: 5 }, (_, index) =>
      entryAt(index + 1, index + 1),
    );
    mockStore.state.ratingLeaderboardTotal = 40;
    mockStore.state.profile = profile(999);
    const html = renderToStaticMarkup(<RatingLeaderboard onOpenProfile={vi.fn()} />);
    expect(rowCount(html)).toBe(5);
    expect(html).toContain('前 5 · 共 40 位');
    expect(html).toContain('rating-board-self-button');
    const footer = html.slice(html.indexOf('class="rating-board-self"'));
    expect(footer).toContain('你');
    expect(footer).toContain('未显示在当前榜单');
    expect(footer).not.toMatch(/第 \d+ 名/);
    expect(html).not.toContain('rating-board-row is-me');
  });

  it('uses a two-column desktop lobby with an unscrolled, flat and compact leaderboard', () => {
    const grid = rule('.app-shell .dashboard-grid.lobby-dashboard');
    expect(grid.match(/minmax\(/g)?.length).toBe(2);
    expect(grid).toContain('align-items: start');
    expect(css).not.toMatch(/\.app-shell \.lobby-dashboard\s*\{/);
    expect(css).not.toContain('minmax(0, 1.02fr)');

    const side = rule('.app-shell .lobby-dashboard > .lobby-side');
    expect(side).toContain('flex-direction: column');
    const hero = rule('.app-shell .lobby-dashboard .lobby-side > .hero-card');
    expect(hero).toContain('min-height: 0');
    expect(hero).toContain('max-height: none');
    expect(hero).toContain('height: auto');

    const card = rule('.app-shell .rating-board-card');
    expect(card).not.toMatch(/(?:^|\n)\s*(?:max-)?height\s*:/);
    const body = rule('.app-shell .rating-board-body');
    expect(body).toContain('overflow: visible');
    expect(body).not.toMatch(/overflow-y:\s*auto/);
    expect(css).not.toContain('rating-board-body::-webkit-scrollbar');

    const row = rule('.app-shell .rating-board-row');
    expect(row).toMatch(/min-height:\s*31px/);
    expect(row).toContain('border: 0');
    expect(row).toContain('border-radius: 0');
    expect(row).toContain('background: transparent');
    expect(row).toContain('box-shadow: none');
    expect(row).not.toContain('linear-gradient');
    expect(rule('.app-shell .rating-board-row + .rating-board-row')).toContain('border-top: 1px solid');

    const button = rule('.app-shell .rating-board-row-button');
    expect(button).toMatch(/min-height:\s*31px/);
    expect(button).toContain('grid-template-columns:');
    expect(rule('.app-shell .rating-board-row-button:focus-visible')).toContain('outline');

    // A maximum-length name plus its badge may be wider than the player track
    // in the narrow two-column range; wrap the badge instead of clipping.
    const playerLabel = rule('.app-shell .rating-board-player-label');
    expect(playerLabel).toContain('max-width: 100%');
    expect(playerLabel).toContain('flex-wrap: wrap');
    expect(playerLabel).toContain('row-gap: 2px');

    const me = rule('.app-shell .rating-board-row.is-me');
    expect(me).toContain('background: var(--accent-soft)');
    expect(me).not.toMatch(/border|box-shadow|linear-gradient|inset/);
    const hover = rule('.app-shell .rating-board-row:hover');
    expect(hover).toContain('background: rgba(21, 23, 28, 0.035)');
    expect(hover).not.toMatch(/border|box-shadow/);
    expect(rule('.app-shell .rating-board-self')).toContain('border-top');
  });
});
