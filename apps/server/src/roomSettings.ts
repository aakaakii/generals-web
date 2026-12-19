import { ROOM_SPEED_OPTIONS, type RoomSettings } from '@generals/protocol';

const ROOM_SPEED_SET = new Set<number>(ROOM_SPEED_OPTIONS);
const SETTING_KEYS = new Set([
  'speed',
  'width',
  'height',
  'mountainRatio',
  'cityRatio',
  'hideMountainsCities',
]);

export type RoomSettingsPatchResult =
  | { ok: true; settings: RoomSettings }
  | { ok: false; code: 'INVALID_SETTING'; message: string };

function invalid(message: string): RoomSettingsPatchResult {
  return { ok: false, code: 'INVALID_SETTING', message };
}

/** Validate a host settings patch without mutating the room. */
export function validateRoomSettingsPatch(
  current: RoomSettings,
  patch: unknown,
): RoomSettingsPatchResult {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    return invalid('房间设置格式无效');
  }
  const input = patch as Record<string, unknown>;
  for (const key of Object.keys(input)) {
    if (!SETTING_KEYS.has(key)) {
      return invalid(`未知的房间设置项：${key}`);
    }
  }
  const next: RoomSettings = { ...current };
  if ('speed' in input) {
    const value = input.speed;
    if (typeof value !== 'number' || !ROOM_SPEED_SET.has(value)) {
      return invalid('倍速只能是 0.25、0.5、0.75、1、1.5、2、3 或 4');
    }
    next.speed = value;
  }
  if ('width' in input) {
    const value = input.width;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 4 || value > 128) {
      return invalid('随机地图宽度必须是 4 到 128 之间的整数');
    }
    next.width = value;
  }
  if ('height' in input) {
    const value = input.height;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 4 || value > 128) {
      return invalid('随机地图高度必须是 4 到 128 之间的整数');
    }
    next.height = value;
  }
  for (const key of ['mountainRatio', 'cityRatio'] as const) {
    if (!(key in input)) continue;
    const value = input[key];
    if (
      typeof value !== 'number' ||
      !Number.isFinite(value) ||
      value < 0 ||
      value > 0.4
    ) {
      return invalid(`${key === 'mountainRatio' ? '山地' : '城市'}比例必须在 0 到 0.4 之间`);
    }
    next[key] = value;
  }
  if ('hideMountainsCities' in input) {
    const value = input.hideMountainsCities;
    if (typeof value !== 'boolean') {
      return invalid('隐藏山城设置必须是布尔值');
    }
    next.hideMountainsCities = value;
  }
  if (next.mountainRatio + next.cityRatio > 0.6 + 1e-9) {
    return invalid('山地比例与城市比例之和不能超过 0.6');
  }
  return { ok: true, settings: next };
}
