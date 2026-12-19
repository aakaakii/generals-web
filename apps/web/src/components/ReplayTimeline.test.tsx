import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { MatchRankingEntry, ReplayTimelineEntry } from '@generals/protocol';
import {
  groupReplayTimeline,
  ReplayTimeline,
  replayReasonLabel,
} from './ReplayTimeline.js';

const css = readFileSync(fileURLToPath(new URL('../game/boardExtras.css', import.meta.url)), 'utf8');
const profileCss = readFileSync(fileURLToPath(new URL('../styles/auth-profile.css', import.meta.url)), 'utf8');
const lobbyRoomCss = readFileSync(fileURLToPath(new URL('../styles/lobby-room.css', import.meta.url)), 'utf8');

function rule(selector: string, source = css): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = source.match(new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`));
  if (!match) throw new Error(`missing CSS rule: ${selector}`);
  return match[1];
}

const elimination = (
  snapshotId: string,
  playerId: number,
  tick = 12,
  overrides: Partial<ReplayTimelineEntry> = {},
): ReplayTimelineEntry => ({
  snapshotId,
  tick,
  kind: 'elimination',
  playerId,
  killerId: null,
  deathTick: tick,
  kills: 0,
  reason: 'territoryLost',
  ...overrides,
});

describe('replay timeline grouping', () => {
  it('groups simultaneous deaths sharing one pre-tick snapshot and keeps final last', () => {
    const entries: ReplayTimelineEntry[] = [
      elimination('snap-1', 2, 12, { killerId: 1, kills: 3, reason: 'throneCaptured' }),
      elimination('snap-1', 3, 12, { killerId: 4, kills: 1, reason: 'throneCaptured' }),
      {
        snapshotId: 'final',
        tick: 20,
        kind: 'final',
        playerId: 1,
        kills: 2,
        reason: 'lastPlayerStanding',
      },
    ];

    const groups = groupReplayTimeline(entries);
    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({
      snapshotId: 'snap-1',
      tick: 12,
      kind: 'elimination',
    });
    expect(groups[0].entries).toHaveLength(2);
    expect(groups[0].entries.map((entry) => entry.playerId)).toEqual([2, 3]);
    expect(groups[1]).toMatchObject({ snapshotId: 'final', kind: 'final' });
  });

  it('keeps distinct same-tick snapshots adjacent rather than merging their ids', () => {
    const entries = [
      elimination('snap-7', 2, 18),
      elimination('snap-8', 3, 18),
    ];
    const groups = groupReplayTimeline(entries);
    expect(groups.map((group) => group.snapshotId)).toEqual(['snap-7', 'snap-8']);
    expect(groups.map((group) => group.tick)).toEqual([18, 18]);
  });

  it('returns an empty list for an empty timeline without mutating input', () => {
    const entries: ReplayTimelineEntry[] = [];
    expect(groupReplayTimeline(entries)).toEqual([]);
    expect(entries).toEqual([]);
  });
});

describe('replay reason copy', () => {
  it('names throne captures, territory loss, disconnects, and end reasons', () => {
    expect(replayReasonLabel('throneCaptured', 'elimination')).toBe('王城被攻占');
    expect(replayReasonLabel('territoryLost', 'elimination')).toBe('失去最后领地');
    expect(replayReasonLabel('disconnected', 'elimination')).toBe('断线淘汰');
    expect(replayReasonLabel('lastPlayerStanding', 'final')).toBe('最后存活的指挥官');
    expect(replayReasonLabel(undefined, 'elimination')).toBe('淘汰');
  });
});

describe('replay chrome layout contract', () => {
  it('places the timeline below a static leaderboard inside a non-blocking right rail', () => {
    const rail = rule('.game-screen .game-right-rail');
    expect(rail).toMatch(/display:\s*flex;/);
    expect(rail).toMatch(/flex-direction:\s*column;/);
    expect(rail).toMatch(/pointer-events:\s*none;/);

    const panel = rule('.game-screen .game-right-rail .leaderboard-panel');
    expect(panel).toMatch(/position:\s*static;/);
    expect(panel).toMatch(/pointer-events:\s*auto;/);

    const timeline = rule('.game-screen .replay-timeline');
    expect(timeline).toMatch(/pointer-events:\s*auto;/);
    expect(timeline).toMatch(/overflow:\s*hidden;/);
    expect(timeline).not.toMatch(/backdrop-filter:\s*blur/);
  });

  it('distinguishes rated and unrated with colour plus filled/hollow markers', () => {
    const ratedLobby = rule('.app-shell .lobby-rated-tag.is-rated', lobbyRoomCss);
    const casualLobby = rule('.app-shell .lobby-rated-tag.is-casual', lobbyRoomCss);
    expect(ratedLobby).toMatch(/background:/);
    expect(casualLobby).toMatch(/background:/);
    expect(ratedLobby).not.toBe(casualLobby);

    const ratedReplay = rule('.replay-mode-chip.is-rated');
    const casualReplay = rule('.replay-mode-chip.is-casual');
    expect(ratedReplay).toMatch(/background:/);
    expect(casualReplay).toMatch(/background:/);
    expect(ratedReplay).not.toBe(casualReplay);

    const unratedDelta = rule('.replay-ranking-delta.is-unrated');
    expect(unratedDelta).toMatch(/border:/);
    expect(unratedDelta).toMatch(/border-radius:/);
  });

  it('keeps selected timeline rows clearly distinguishable without neon treatment', () => {
    const selected = rule('.replay-entry.is-selected');
    expect(selected).toMatch(/background:/);
    expect(selected).toMatch(/border-color:/);
  });

  it('centers and enlarges the shared rating badge on the name midline', () => {
    const label = rule('.player-label', profileCss);
    expect(label).toMatch(/align-items:\s*center/);

    const badge = rule('.player-label-badge', profileCss);
    expect(badge).toMatch(/align-items:\s*center/);
    expect(badge).toMatch(/justify-content:\s*center/);
    expect(badge).toMatch(/font-size:\s*0\.84em/);
    expect(badge).toMatch(/line-height:\s*1/);
  });

  it('keeps rating labels compact in the leaderboard and own dock', () => {
    const rowLabel = rule('.game-screen .leaderboard-table .leaderboard-player-label');
    expect(rowLabel).toMatch(/max-width:/);
    expect(rowLabel).toMatch(/font-size:\s*13\.25px/);
    expect(rowLabel).toMatch(/align-items:\s*center/);
    expect(rowLabel).toMatch(/line-height:\s*1\.1/);

    const dockLabel = rule('.game-screen .player-dock-head .player-dock-player-label');
    expect(dockLabel).toMatch(/min-width:\s*0/);
    expect(dockLabel).toMatch(/font-size:\s*13px/);
    expect(dockLabel).toMatch(/align-items:\s*center/);
  });
});

describe('ReplayTimeline component output', () => {
  const players = [
    { id: 1, nickname: '甲', rating: 3.7, color: '#22d3ee' },
    { id: 2, nickname: '乙', rating: 0, color: '#f59e0b' },
    { id: 3, nickname: '丙', rating: 12.5, color: '#a855f7' },
  ];

  it('renders a restrained empty state before any snapshot exists', () => {
    const html = renderToStaticMarkup(
      <ReplayTimeline
        entries={[]}
        players={players}
        selectedSnapshotId={null}
        onSelect={() => undefined}
      />,
    );
    expect(html).toContain('暂无复盘节点');
    expect(html).toContain('王城被攻占');
  });

  it('renders same-tick casualties in parallel and exposes the return action', () => {
    const entries: ReplayTimelineEntry[] = [
      elimination('snap-1', 2, 12, { killerId: 1, kills: 3, reason: 'throneCaptured' }),
      elimination('snap-1', 3, 12, { killerId: 1, kills: 1, reason: 'throneCaptured' }),
    ];
    const html = renderToStaticMarkup(
      <ReplayTimeline
        entries={entries}
        players={players}
        selectedSnapshotId="snap-1"
        onSelect={() => undefined}
        onClearSelection={() => undefined}
      />,
    );
    expect(html).toContain('2 人同回合');
    expect(html).toContain('王城被攻占');
    expect(html).toContain('击杀者 甲');
    expect(html).toContain('返回实时');
    expect(html).toContain('aria-pressed="true"');
  });

  it('shows final ranking deltas and an unrated marker without a modal', () => {
    const ranking: MatchRankingEntry[] = [
      {
        playerId: 1,
        userId: 11,
        username: '甲',
        ratingBefore: 3.7,
        ratingAfter: 5.05,
        ratingDelta: 1.35,
        rank: 1,
        kills: 2,
        deathTick: null,
      },
    ];
    const html = renderToStaticMarkup(
      <ReplayTimeline
        entries={[{
          snapshotId: 'final',
          tick: 30,
          kind: 'final',
          playerId: 1,
          kills: 2,
          reason: 'lastPlayerStanding',
        }]}
        players={players}
        selectedSnapshotId="final"
        onSelect={() => undefined}
        onClearSelection={() => undefined}
        ended
        ranking={ranking}
        rated
      />,
    );
    expect(html).toContain('终局排名');
    expect(html).toContain('+1.35');
    expect(html).toContain('返回终局');
    expect(html).toContain('replay-mode-chip is-rated');

    const unrated = renderToStaticMarkup(
      <ReplayTimeline
        entries={[{
          snapshotId: 'final',
          tick: 30,
          kind: 'final',
          playerId: 1,
          kills: 2,
          reason: 'lastPlayerStanding',
        }]}
        players={players}
        selectedSnapshotId="final"
        onSelect={() => undefined}
        ended
        ranking={ranking}
        rated={false}
      />,
    );
    expect(unrated).toContain('不计分');
    expect(unrated).toContain('replay-mode-chip is-casual');
    expect(unrated).toContain('replay-ranking-delta is-unrated');
  });
});
