import { describe, expect, it } from 'vitest';
import type { RoomSettings } from '@generals/protocol';
import {
  INITIAL_INTEL_NOTE,
  ROOM_SETTING_LIMITS,
  PRESET_RANDOM_NOTE,
  SPEED_OPTIONS,
  allowedRatioPercents,
  clampRatio,
  clampRoomDimension,
  describeMapSelection,
  formatPercent,
  formatSpeed,
  formatTickMs,
  hideMountainsCitiesPatch,
  initialIntelVisibilityLabel,
  isSpeedOption,
  mapIdFromSelect,
  mapSelectValue,
  parseRoomDimensionInput,
  percentToRatio,
  ratioToPercent,
  roomConfigurationChanged,
  speedChoices,
  tickMsForSpeed,
  validateRoomSettings,
  voteHintText,
  type RoomConfigSnapshot,
} from './roomSettings.js';

const MAPS = [
  { id: 'MABC123', name: '海峡', width: 60, height: 40 },
  { id: 'MDEF456', name: '群岛', width: 96, height: 96 },
];

function settings(patch: Partial<RoomSettings> = {}): RoomSettings {
  return {
    speed: 1,
    width: 50,
    height: 50,
    mountainRatio: 0.1,
    cityRatio: 0.1,
    hideMountainsCities: false,
    ...patch,
  };
}

describe('room speed and tick conversion', () => {
  it('exposes the eight official speed tiers relative to the server base of 500 ms', () => {
    expect(SPEED_OPTIONS).toEqual([0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4]);
    expect(SPEED_OPTIONS.every((speed) => isSpeedOption(speed))).toBe(true);
    expect(isSpeedOption(2.5)).toBe(false);
    const choices = speedChoices(500);
    expect(choices.map((choice) => choice.label)).toEqual(['0.25×', '0.5×', '0.75×', '1×', '1.5×', '2×', '3×', '4×']);
    expect(choices.map((choice) => choice.tickLabel)).toEqual([
      '2000 ms/回合',
      '1000 ms/回合',
      '667 ms/回合',
      '500 ms/回合',
      '333 ms/回合',
      '250 ms/回合',
      '167 ms/回合',
      '125 ms/回合',
    ]);
  });

  it('matches the server tickMs formula and clamps at the 20 ms floor', () => {
    expect(tickMsForSpeed(500, 0.25)).toBe(2000);
    expect(tickMsForSpeed(500, 0.75)).toBe(667);
    expect(tickMsForSpeed(500, 1.5)).toBe(333);
    expect(tickMsForSpeed(500, 3)).toBe(167);
    expect(tickMsForSpeed(500, 4)).toBe(125);
    expect(tickMsForSpeed(20, 4)).toBe(20);
    expect(tickMsForSpeed(30, 4)).toBe(20);
    expect(tickMsForSpeed(500, 0)).toBe(500);
    expect(tickMsForSpeed(Number.NaN, 2)).toBeNaN();
  });

  it('derives every caption from the explicit server baseTickMs, not from the rounded tickMs', () => {
    // 500 / 3 rounds to 167 ms. Multiplying 167 × 3 back would wrongly yield 501
    // and shift the whole tier row; the room now supplies baseTickMs directly.
    expect(tickMsForSpeed(500, 3)).toBe(167);
    const atThreeX = speedChoices(500);
    expect(atThreeX.find((choice) => choice.value === 3)?.tickLabel).toBe('167 ms/回合');
    expect(atThreeX.find((choice) => choice.value === 0.25)?.tickLabel).toBe('2000 ms/回合');
    expect(atThreeX.find((choice) => choice.value === 0.5)?.tickLabel).toBe('1000 ms/回合');
    expect(atThreeX.find((choice) => choice.value === 1)?.tickLabel).toBe('500 ms/回合');
    expect(atThreeX.find((choice) => choice.value === 4)?.tickLabel).toBe('125 ms/回合');
    // Whatever base the room reports is used verbatim (no hidden default assumption).
    const otherBase = speedChoices(250);
    expect(otherBase.find((choice) => choice.value === 1.5)?.tickLabel).toBe('167 ms/回合');
    expect(otherBase.find((choice) => choice.value === 4)?.tickLabel).toBe('63 ms/回合');
  });

  it('formats speed and tick labels compactly', () => {
    expect(formatSpeed(0.25)).toBe('0.25×');
    expect(formatSpeed(0.5)).toBe('0.5×');
    expect(formatSpeed(0.75)).toBe('0.75×');
    expect(formatSpeed(1)).toBe('1×');
    expect(formatSpeed(1.5)).toBe('1.5×');
    expect(formatSpeed(2)).toBe('2×');
    expect(formatSpeed(3)).toBe('3×');
    expect(formatSpeed(4)).toBe('4×');
    expect(formatTickMs(667)).toBe('667 ms/回合');
  });
});

describe('room ratio and integer helpers', () => {
  it('converts ratios to integer percentages and clamps to 0..40%', () => {
    expect(ratioToPercent(0.1)).toBe(10);
    expect(ratioToPercent(0.25)).toBe(25);
    expect(ratioToPercent(0.4)).toBe(40);
    expect(ratioToPercent(0.9)).toBe(40);
    expect(ratioToPercent(-0.2)).toBe(0);
    expect(ratioToPercent(Number.NaN)).toBe(0);
    expect(percentToRatio(15)).toBe(0.15);
    expect(percentToRatio(400)).toBe(0.4);
    expect(percentToRatio(-5)).toBe(0);
    expect(percentToRatio(12.6)).toBe(0.13);
    expect(percentToRatio(Number.NaN)).toBe(0);
    expect(formatPercent(0.1)).toBe('10%');
    expect(clampRatio(0.7)).toBe(0.4);
    expect(clampRatio(Number.NaN)).toBe(0);
    expect(clampRatio(0.123)).toBe(0.12);
  });

  it('offers density steps that keep the combined ratio at or below 60%', () => {
    expect(allowedRatioPercents(0.1, 0.1)).toEqual([0, 5, 10, 15, 20, 25, 30, 35, 40]);
    expect(allowedRatioPercents(0.3, 0.1)).toEqual([0, 5, 10, 15, 20, 25, 30]);
    expect(allowedRatioPercents(0.4, 0.4)).toEqual([0, 5, 10, 15, 20]);
    // A server-provided value that is not on the 5% grid stays selectable.
    expect(allowedRatioPercents(0.2, 0.12)).toEqual([0, 5, 10, 12, 15, 20, 25, 30, 35, 40]);
    expect(allowedRatioPercents(0.35, 0.25)).toEqual([0, 5, 10, 15, 20, 25]);
  });

  it('parses room dimension input strictly', () => {
    expect(parseRoomDimensionInput('4')).toBe(4);
    expect(parseRoomDimensionInput(' 128 ')).toBe(128);
    expect(parseRoomDimensionInput('50')).toBe(50);
    expect(parseRoomDimensionInput('3')).toBeNull();
    expect(parseRoomDimensionInput('129')).toBeNull();
    expect(parseRoomDimensionInput('50.5')).toBeNull();
    expect(parseRoomDimensionInput('')).toBeNull();
    expect(parseRoomDimensionInput('50x')).toBeNull();
  });

  it('clamps dimensions to the supported 4..128 range', () => {
    expect(clampRoomDimension(2, 50)).toBe(4);
    expect(clampRoomDimension(200, 50)).toBe(128);
    expect(clampRoomDimension(Number.NaN, 50)).toBe(50);
    expect(clampRoomDimension(32.4, 50)).toBe(32);
  });
});

describe('room settings validation mirrors the server whitelist', () => {
  it('accepts the defaults and boundary values', () => {
    expect(validateRoomSettings(settings())).toBeNull();
    expect(
      validateRoomSettings(
        settings({ speed: 0.25, width: 128, height: 4, mountainRatio: 0.4, cityRatio: 0.2 }),
      ),
    ).toBeNull();
    expect(validateRoomSettings(settings({ speed: 4, width: 4, height: 128, mountainRatio: 0, cityRatio: 0 }))).toBeNull();
    expect(validateRoomSettings(settings({ mountainRatio: 0.3, cityRatio: 0.3 }))).toBeNull();
  });

  it('rejects unsupported speeds and out-of-range dimensions', () => {
    expect(validateRoomSettings(settings({ speed: 2.5 }))).toBe('不支持的倍速');
    expect(validateRoomSettings(settings({ speed: 0 }))).toBe('不支持的倍速');
    expect(validateRoomSettings(settings({ width: 3 }))).toContain('4–128');
    expect(validateRoomSettings(settings({ height: 129 }))).toContain('4–128');
    expect(validateRoomSettings(settings({ height: 20.5 }))).toContain('4–128');
  });

  it('rejects ratios outside 0..40% and sums above 60%', () => {
    expect(validateRoomSettings(settings({ mountainRatio: -0.05 }))).toContain('0–40%');
    expect(validateRoomSettings(settings({ cityRatio: 0.45 }))).toContain('0–40%');
    expect(validateRoomSettings(settings({ mountainRatio: 0.4, cityRatio: 0.3 }))).toContain('合计');
    expect(validateRoomSettings(settings({ mountainRatio: 0.3, cityRatio: 0.3 }))).toBeNull();
  });

  it('validates the hide-mountains-cities flag and exposes its summary copy', () => {
    expect(validateRoomSettings(settings({ hideMountainsCities: true }))).toBeNull();
    expect(validateRoomSettings(settings({ hideMountainsCities: false }))).toBeNull();
    expect(
      validateRoomSettings({
        ...settings(),
        hideMountainsCities: 'yes' as unknown as boolean,
      }),
    ).toBe('初始隐藏地形/守军设置无效');
    expect(initialIntelVisibilityLabel(true)).toBe('隐藏');
    expect(initialIntelVisibilityLabel(false)).toBe('显示');
    expect(hideMountainsCitiesPatch(true)).toEqual({ hideMountainsCities: true });
    expect(hideMountainsCitiesPatch(false)).toEqual({ hideMountainsCities: false });
    expect(INITIAL_INTEL_NOTE).toBe('开启后，山脉、城、海洋、中立兵力与守军均需探索；当前可见与已探索后记忆仍正常显示。');
  });
});

describe('current map selection display', () => {
  it('uses random-map size settings when no preset is selected', () => {
    expect(describeMapSelection(null, null, MAPS, settings({ width: 80, height: 64 }))).toEqual({
      source: 'random',
      name: '随机生成',
      width: 80,
      height: 64,
    });
  });

  it('ignores random-map size settings and uses the published map size for presets', () => {
    expect(describeMapSelection('MABC123', '海峡', MAPS, settings({ width: 80, height: 64 }))).toEqual({
      source: 'preset',
      name: '海峡',
      width: 60,
      height: 40,
    });
    // Missing map summary still shows the server-provided name without inventing a size.
    expect(describeMapSelection('MZZZ999', '孤本', MAPS, settings())).toEqual({
      source: 'preset',
      name: '孤本',
      width: null,
      height: null,
    });
    expect(describeMapSelection('MZZZ999', null, MAPS, settings())).toEqual({
      source: 'preset',
      name: '已发布地图',
      width: null,
      height: null,
    });
  });

  it('round-trips select values where empty string means random generation', () => {
    expect(mapSelectValue(null)).toBe('');
    expect(mapSelectValue('MABC123')).toBe('MABC123');
    expect(mapIdFromSelect('')).toBeNull();
    expect(mapIdFromSelect('   ')).toBeNull();
    expect(mapIdFromSelect(' MABC123 ')).toBe('MABC123');
  });
});

describe('room change notice and waiting-room hint (aggressive review)', () => {
  const base: RoomConfigSnapshot = {
    roomId: 'R1',
    mapId: null,
    speed: 1,
    width: 50,
    height: 50,
    mountainRatio: 0.1,
    cityRatio: 0.1,
    hideMountainsCities: false,
  };

  it('detects settings/map-only changes in the same room, ignoring first snapshots and room switches', () => {
    expect(roomConfigurationChanged(null, base)).toBe(false);
    expect(roomConfigurationChanged(base, { ...base })).toBe(false);
    expect(roomConfigurationChanged(base, { ...base, roomId: 'R2', mapId: 'M1', speed: 2 })).toBe(false);
    for (const patch of [
      { speed: 2 },
      { width: 60 },
      { height: 60 },
      { mountainRatio: 0.2 },
      { cityRatio: 0.2 },
      { hideMountainsCities: true },
      { mapId: 'M1' },
    ]) {
      expect(roomConfigurationChanged(base, { ...base, ...patch })).toBe(true);
    }
  });

  it('explains that a preset map locks the random-map settings', () => {
    expect(PRESET_RANDOM_NOTE).toBe('已选预定地图：宽高与密度由地图决定，随机参数在切回随机生成后生效。');
  });

  it('prioritises reconnecting players over the invite-friend hint', () => {
    expect(voteHintText({ totalPlayers: 2, connectedPlayers: 1, voted: 0, voteTotal: 1 })).toBe('等待 1 名玩家重新连接…');
    expect(voteHintText({ totalPlayers: 3, connectedPlayers: 1, voted: 0, voteTotal: 1 })).toBe('等待 2 名玩家重新连接…');
    expect(voteHintText({ totalPlayers: 1, connectedPlayers: 1, voted: 0, voteTotal: 1 })).toBe(
      '至少邀请一名好友，才能开始对局。',
    );
    expect(voteHintText({ totalPlayers: 0, connectedPlayers: 0, voted: 0, voteTotal: 0 })).toBe(
      '至少邀请一名好友，才能开始对局。',
    );
    expect(voteHintText({ totalPlayers: 2, connectedPlayers: 2, voted: 0, voteTotal: 2 })).toBe(
      '所有在线玩家都投票后，对局才会开始。',
    );
    expect(voteHintText({ totalPlayers: 2, connectedPlayers: 2, voted: 1, voteTotal: 2 })).toBe(
      '所有在线玩家都投票后，对局才会开始。',
    );
    expect(voteHintText({ totalPlayers: 2, connectedPlayers: 2, voted: 2, voteTotal: 2 })).toBe(
      '所有指挥官已准备，正在启动对局...',
    );
  });
});
