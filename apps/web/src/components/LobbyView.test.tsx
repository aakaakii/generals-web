import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatchHistoryItem, RoomSummary, UserProfile } from '@generals/protocol';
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
    profile: null as UserProfile | null,
    refreshRatingLeaderboard: vi.fn(async () => undefined),
  },
}));

vi.mock('../store.js', () => ({
  useAppStore: (selector: (state: typeof mockStore.state) => unknown) => selector(mockStore.state),
}));

const css = readFileSync(fileURLToPath(new URL('../styles/lobby-room.css', import.meta.url)), 'utf8');
const lobbyCss = readFileSync(fileURLToPath(new URL('../styles/lobby.css', import.meta.url)), 'utf8');
const source = readFileSync(fileURLToPath(new URL('./LobbyView.tsx', import.meta.url)), 'utf8');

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

beforeEach(() => {
  mockStore.state.profile = null;
});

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

  it('highlights only the current user rk badge with the green class, never rk1', () => {
    setEnded({ endedMatches: [ended], endedMatchesTotal: 1 });
    mockStore.state.profile = profile(2); // Beta finished 2nd
    const html = renderToStaticMarkup(<LobbyView />);
    expect(html).not.toContain('is-rk1');
    expect(html).not.toContain('lobby-ended-player is-self');
    expect((html.match(/lobby-ended-rank is-self/g) ?? []).length).toBe(1);
    expect(html).toMatch(/<span class="lobby-ended-rank">rk1<\/span>/);
    expect(html).toMatch(
      /<span class="lobby-ended-rank is-self" title="你" aria-label="rk2，你">rk2/,
    );
    expect(html).toContain('lobby-ended-rank-you');
    expect(html).toContain('>你<');
  });

  it('leaves every ended rk badge neutral when the signed-in user is not in the match', () => {
    setEnded({ endedMatches: [ended], endedMatchesTotal: 1 });
    mockStore.state.profile = profile(99);
    const absent = renderToStaticMarkup(<LobbyView />);
    expect(absent).not.toContain('is-self');
    expect(absent).not.toContain('lobby-ended-rank-you');
    expect(absent).not.toContain('title="你"');
    expect(absent).toMatch(/<span class="lobby-ended-rank">rk1<\/span>/);
    expect(absent).toMatch(/<span class="lobby-ended-rank">rk2<\/span>/);

    mockStore.state.profile = null;
    expect(renderToStaticMarkup(<LobbyView />)).not.toContain('is-self');
  });

  it('wraps only the player label in a profile button and leaves rk and deltas outside', () => {
    setEnded({ endedMatches: [ended], endedMatchesTotal: 1 });
    mockStore.state.profile = profile(2);
    const html = renderToStaticMarkup(<LobbyView onOpenProfile={vi.fn()} />);
    const buttons = [
      ...html.matchAll(
        /<button type="button" class="lobby-ended-player-button"[^>]*>(.*?)<\/button>/g,
      ),
    ].map((match) => match[1] ?? '');
    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toContain('player-label');
    expect(buttons[0]).toContain('Alpha');
    expect(buttons[0]).not.toContain('lobby-ended-rank');
    expect(buttons[0]).not.toContain('lobby-ended-delta');
    expect(buttons[0]).not.toContain('rk1');
    expect(html).toContain('aria-label="查看 Alpha 的主页"');
    expect(html).toContain('aria-label="查看 Beta 的主页"');
    expect(html.indexOf('rk1')).toBeLessThan(html.indexOf('lobby-ended-player-button'));
    expect(source).toContain('onClick={() => onOpenProfile(participant.userId)}');
  });

  it('renders plain player content for ended participants when no profile callback is given', () => {
    setEnded({ endedMatches: [ended], endedMatchesTotal: 1 });
    const html = renderToStaticMarkup(<LobbyView />);
    expect(html).not.toContain('lobby-ended-player-button');
    expect(html).toContain('player-label');
    expect(html).toContain('rk1');
    expect(html).toContain('rk2');
  });

  it('lays ended participants out in one column with a focusable hover button style', () => {
    const players = rule('.app-shell .lobby-ended-players');
    expect(players).toContain('display: grid');
    expect(players).toContain('grid-template-columns: minmax(0, 1fr)');
    expect(players).not.toContain('flex-wrap');
    expect(rule('.app-shell .lobby-ended-player')).toContain('display: flex');
    expect(rule('.app-shell .lobby-ended-rank.is-self')).toContain('var(--accent-strong)');
    expect(css).not.toContain('is-rk1');
    const button = rule('.app-shell .lobby-ended-player-button');
    expect(button).toContain('cursor: pointer');
    expect(button).toContain('border: 0');
    expect(rule('.app-shell .lobby-ended-player-button:hover')).toContain('background');
    expect(rule('.app-shell .lobby-ended-player-button:focus-visible')).toContain('outline');
  });
});

describe('LobbyView two-column layout', () => {
  it('puts rooms on the left and the wordmark + leaderboard in one right-hand stack', () => {
    setEnded({ endedMatches: [ended], endedMatchesTotal: 1 });
    const html = renderToStaticMarkup(<LobbyView />);
    expect(html).toContain('class="dashboard-grid lobby-dashboard"');
    const roomsIndex = html.indexOf('class="glass-card rooms-card"');
    const sideIndex = html.indexOf('class="lobby-side"');
    const heroIndex = html.indexOf('class="glass-card hero-card"');
    const boardIndex = html.indexOf('class="glass-card rating-board-card"');
    expect(roomsIndex).toBeGreaterThan(-1);
    expect(sideIndex).toBeGreaterThan(roomsIndex);
    expect(heroIndex).toBeGreaterThan(sideIndex);
    expect(boardIndex).toBeGreaterThan(heroIndex);
    expect(html.indexOf('hero-card')).toBeGreaterThan(sideIndex);
    expect(html).toContain('hero-wordmark-stage');
    expect((html.match(/class="hero-wordmark-letter"/g) ?? []).length).toBe(8);
  });

  it('uses two columns, lets content grow naturally, and keeps wordmark animation CSS intact', () => {
    const grid = rule('.app-shell .dashboard-grid.lobby-dashboard');
    expect(grid.match(/minmax\(/g)?.length).toBe(2);
    expect(grid).toContain('align-items: start');
    expect(css).not.toMatch(/\.app-shell \.lobby-dashboard\s*\{/);
    expect(css).not.toContain('minmax(0, 1.02fr)');

    const side = rule('.app-shell .lobby-dashboard > .lobby-side');
    expect(side).toContain('display: flex');
    expect(side).toContain('flex-direction: column');

    const rooms = rule('.app-shell .dashboard-grid.lobby-dashboard > .rooms-card');
    expect(rooms).toContain('height: auto');
    expect(rooms).toContain('min-height: 0');
    expect(rooms).toContain('max-height: none');

    const hero = rule('.app-shell .lobby-dashboard .lobby-side > .hero-card');
    expect(hero).toContain('height: auto');
    expect(hero).toContain('min-height: 0');
    expect(hero).toContain('max-height: none');

    const groups = rule('.app-shell .lobby-room-groups');
    expect(groups).toContain('overflow: visible');
    expect(groups).not.toMatch(/overflow-y:\s*auto/);
    expect(groups).not.toContain('max-height');

    const board = rule('.app-shell .rating-board-body');
    expect(board).toContain('overflow: visible');
    expect(board).not.toMatch(/overflow-y:\s*auto/);
    expect(css).not.toContain('max-height: 570px');
    expect(css).not.toContain('min-width: 1241px');
    expect(css).not.toContain('height: clamp(470px');

    // 右栏只调整 hero-card 尺寸；Wordmark 的 DOM、动画与 reduced-motion 规则不动。
    expect(css).not.toContain('.hero-wordmark');
    expect(lobbyCss).toContain('@keyframes wordmark-band-sweep');
    expect(lobbyCss).toContain('@keyframes wordmark-rail-glide');
    expect(lobbyCss).toMatch(
      /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\.hero-wordmark-letter[\s\S]*?animation: none !important;/,
    );
  });
});
