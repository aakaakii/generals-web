import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatMessage, MapDetail, MapSummary, RoomState } from '@generals/protocol';
import { RoomView } from './RoomView.js';

const mockStore = vi.hoisted(() => {
  const noop = () => undefined;
  return {
    state: {
      room: null as RoomState | null,
      playerId: null as number | null,
      chat: [] as ChatMessage[],
      connection: 'open' as 'connecting' | 'open' | 'closed',
      maps: [] as MapSummary[],
      mapDetails: {} as Record<string, MapDetail>,
      setVote: noop,
      transferHost: noop,
      setRoomRated: noop,
      leaveRoom: noop,
      sendChat: noop,
      requestMaps: noop,
      requestMap: noop,
      setRoomMap: noop,
      updateRoomSettings: noop,
    },
  };
});

vi.mock('../store.js', () => ({
  useAppStore: (selector: (state: typeof mockStore.state) => unknown) => selector(mockStore.state),
}));

function makeRoom(options: {
  hideMountainsCities?: boolean;
  countdownRemainingMs?: number | null;
} = {}): RoomState {
  const hidden = options.hideMountainsCities ?? false;
  return {
    id: 'AB12',
    phase: 'waiting',
    rated: true,
    createdAt: 1,
    startedAt: null,
    hostId: 1,
    maxPlayers: 16,
    tickMs: 500,
    baseTickMs: 500,
    settings: {
      speed: 1,
      width: 50,
      height: 50,
      mountainRatio: 0.1,
      cityRatio: 0.1,
      hideMountainsCities: hidden,
    },
    mapId: null,
    mapName: null,
    players: [
      {
        id: 1,
        userId: 11,
        nickname: '房主甲',
        rating: 12.5,
        color: '#2fbfae',
        connected: true,
        voted: false,
        isHost: true,
        eliminated: false,
        spectating: false,
        kills: 0,
        deathTick: null,
      },
      {
        id: 2,
        userId: 12,
        nickname: '玩家乙',
        rating: 0,
        color: '#c3425a',
        connected: true,
        voted: false,
        isHost: false,
        eliminated: false,
        spectating: false,
        kills: 0,
        deathTick: null,
      },
    ],
    votes: { voted: 0, required: 2, total: 2 },
    countdownRemainingMs: options.countdownRemainingMs ?? null,
    canStart: false,
  };
}

function renderRoom(room: RoomState, playerId: number): string {
  mockStore.state.room = room;
  mockStore.state.playerId = playerId;
  mockStore.state.connection = 'open';
  mockStore.state.chat = [];
  mockStore.state.maps = [];
  mockStore.state.mapDetails = {};
  return renderToStaticMarkup(<RoomView />);
}

afterEach(() => {
  mockStore.state.room = null;
  mockStore.state.playerId = null;
  mockStore.state.connection = 'closed';
  mockStore.state.chat = [];
  mockStore.state.maps = [];
  mockStore.state.mapDetails = {};
});

describe('RoomView initial intel rule', () => {
  it('gives the host an accessible switch and explains that only initial intel is hidden', () => {
    const html = renderRoom(makeRoom({ hideMountainsCities: true }), 1);
    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain('aria-labelledby="room-hide-intel-label"');
    expect(html).toContain('aria-describedby="room-hide-intel-note"');
    expect(html).toContain('初始隐藏地形/守军');
    expect(html).toContain('开启后，山脉、城、海洋、中立兵力与守军均需探索；当前可见与已探索后记忆仍正常显示。');
    expect(html).toContain('data-hidden="true"');
  });

  it('renders the off state clearly when the host has not hidden mountains or cities', () => {
    const html = renderRoom(makeRoom({ hideMountainsCities: false }), 1);
    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-checked="false"');
    expect(html).toContain('data-hidden="false"');
  });

  it('keeps the initial intel switch visible when a preset map is selected', () => {
    const room = makeRoom({ hideMountainsCities: true });
    room.mapId = 'MABC123';
    room.mapName = '海峡';
    const html = renderRoom(room, 1);
    expect(html).toContain('role="switch"');
    expect(html).toContain('初始隐藏地形/守军');
  });

  it('shows a read-only hidden/visible summary for non-host players without a switch', () => {
    const hidden = renderRoom(makeRoom({ hideMountainsCities: true }), 2);
    expect(hidden).not.toContain('role="switch"');
    expect(hidden).toContain('class="summary-item intel-summary"');
    expect(hidden).toContain('data-hidden="true"');
    expect(hidden).toContain('开启后，山脉、城、海洋、中立兵力与守军均需探索；当前可见与已探索后记忆仍正常显示。');

    const visible = renderRoom(makeRoom({ hideMountainsCities: false }), 2);
    expect(visible).not.toContain('role="switch"');
    expect(visible).toContain('data-hidden="false"');
  });

  it('mounts the full-screen countdown while the server reports remaining time', () => {
    const html = renderRoom(makeRoom({ countdownRemainingMs: 5000 }), 1);
    expect(html).toContain('class="start-countdown"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('class="start-countdown-number"');
    expect(html).toContain('[AB12]');

    const idle = renderRoom(makeRoom({ countdownRemainingMs: null }), 1);
    expect(idle).not.toContain('class="start-countdown"');
  });
});
