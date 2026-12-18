import { ROOM_SPEED_OPTIONS, type RoomSettings } from '@generals/protocol';

/**
 * Official v31.4.6 lobby exposes eight speed tiers. This server keeps its own
 * 200 ms base turn, so the UI always calls these "relative to the server base"
 * and never claims 1x is the official default.
 */
export const SPEED_OPTIONS = ROOM_SPEED_OPTIONS;

export const ROOM_SETTING_LIMITS = {
  minPlayers: 2,
  maxPlayers: 16,
  minDim: 4,
  maxDim: 128,
  maxRatio: 0.4,
  maxRatioSum: 0.6,
  minTickMs: 20,
} as const;

export type SpeedOption = (typeof SPEED_OPTIONS)[number];

export interface SpeedChoice {
  value: SpeedOption;
  /** Short multiplier label, e.g. `1.5×`. */
  label: string;
  /** Effective turn duration at this server, e.g. `133 ms/回合`. */
  tickLabel: string;
}

export function isSpeedOption(value: number): value is SpeedOption {
  return (SPEED_OPTIONS as readonly number[]).includes(value);
}

/** `0.5` -> `0.5×`, `1` -> `1×`, `1.5` -> `1.5×`. */
export function formatSpeed(speed: number): string {
  return `${Number.isInteger(speed) ? speed : String(speed).replace(/0+$/, '').replace(/\.$/, '')}×`;
}

/** The server rule: tickMs = max(20, round(baseTickMs / speed)). */
export function tickMsForSpeed(baseTickMs: number, speed: number): number {
  if (!Number.isFinite(baseTickMs) || !Number.isFinite(speed) || speed <= 0) return baseTickMs;
  return Math.max(ROOM_SETTING_LIMITS.minTickMs, Math.round(baseTickMs / speed));
}

/**
 * Speed tier captions are always derived from the server-provided
 * `RoomState.baseTickMs` (the unrounded room base), never by multiplying the
 * already-rounded effective `tickMs` back up: at 3× that would claim a 201 ms
 * base instead of 200 ms and shift every label.
 */
export function speedChoices(baseTickMs: number): SpeedChoice[] {
  return SPEED_OPTIONS.map((speed) => ({
    value: speed,
    label: formatSpeed(speed),
    tickLabel: `${tickMsForSpeed(baseTickMs, speed)} ms/回合`,
  }));
}

export function formatTickMs(tickMs: number): string {
  return `${tickMs} ms/回合`;
}

/** Ratios are stored as 0..0.4; the UI shows integer percentages. */
export function ratioToPercent(ratio: number): number {
  if (!Number.isFinite(ratio)) return 0;
  return Math.round(Math.min(ROOM_SETTING_LIMITS.maxRatio, Math.max(0, ratio)) * 100);
}

export function percentToRatio(percent: number): number {
  if (!Number.isFinite(percent)) return 0;
  const clamped = Math.min(ROOM_SETTING_LIMITS.maxRatio * 100, Math.max(0, Math.round(percent)));
  return clamped / 100;
}

export function formatPercent(ratio: number): string {
  return `${ratioToPercent(ratio)}%`;
}

/** Discrete density steps offered by the room controls (0–40%, 5% steps). */
export const RATIO_PERCENTS = [0, 5, 10, 15, 20, 25, 30, 35, 40] as const;

/**
 * Density options that keep mountain + city ≤ 60%. A valid off-grid current
 * value is kept in the list so a server-provided odd value still displays.
 */
export function allowedRatioPercents(otherRatio: number, currentRatio: number): number[] {
  const other = ratioToPercent(otherRatio);
  const current = ratioToPercent(currentRatio);
  const allowed: number[] = RATIO_PERCENTS.filter((percent) => other + percent <= 60);
  if (!allowed.includes(current) && other + current <= 60) allowed.push(current);
  return Array.from(new Set(allowed)).sort((a, b) => a - b);
}

/** Strict parser for the room's random-map width/height inputs (4..128). */
export function parseRoomDimensionInput(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  if (!Number.isInteger(value) || value < ROOM_SETTING_LIMITS.minDim || value > ROOM_SETTING_LIMITS.maxDim) {
    return null;
  }
  return value;
}

export function clampInteger(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function clampMaxPlayers(value: number, currentPlayers: number, fallback = 2): number {
  const floor = Math.max(
    ROOM_SETTING_LIMITS.minPlayers,
    Math.min(ROOM_SETTING_LIMITS.maxPlayers, Math.ceil(currentPlayers)),
  );
  return clampInteger(value, floor, ROOM_SETTING_LIMITS.maxPlayers, fallback);
}

export function clampRoomDimension(value: number, fallback: number): number {
  return clampInteger(value, ROOM_SETTING_LIMITS.minDim, ROOM_SETTING_LIMITS.maxDim, fallback);
}

export function clampRatio(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(ROOM_SETTING_LIMITS.maxRatio, Math.max(0, Math.round(value * 100) / 100));
}

/**
 * Client-side mirror of the server whitelist. Returns the first blocking
 * message (for hints/tests), or null when the settings are valid.
 */
export function validateRoomSettings(settings: RoomSettings, currentPlayers = 2): string | null {
  if (!isSpeedOption(settings.speed)) return '不支持的倍速';
  if (
    !Number.isInteger(settings.maxPlayers) ||
    settings.maxPlayers < Math.max(ROOM_SETTING_LIMITS.minPlayers, currentPlayers) ||
    settings.maxPlayers > ROOM_SETTING_LIMITS.maxPlayers
  ) {
    return `最大玩家数需为 ${Math.max(ROOM_SETTING_LIMITS.minPlayers, currentPlayers)}–${ROOM_SETTING_LIMITS.maxPlayers}`;
  }
  for (const dim of [settings.width, settings.height]) {
    if (!Number.isInteger(dim) || dim < ROOM_SETTING_LIMITS.minDim || dim > ROOM_SETTING_LIMITS.maxDim) {
      return `地图宽高需为 ${ROOM_SETTING_LIMITS.minDim}–${ROOM_SETTING_LIMITS.maxDim} 的整数`;
    }
  }
  for (const ratio of [settings.mountainRatio, settings.cityRatio]) {
    if (!Number.isFinite(ratio) || ratio < 0 || ratio > ROOM_SETTING_LIMITS.maxRatio) {
      return '山密度与城密度需在 0–40% 之间';
    }
  }
  if (settings.mountainRatio + settings.cityRatio > ROOM_SETTING_LIMITS.maxRatioSum + 1e-9) {
    return '山密度与城密度合计不能超过 60%';
  }
  return null;
}

export interface MapSelectionInfo {
  /** `random` uses the room's random-map size settings; `preset` uses the map detail size. */
  source: 'random' | 'preset';
  name: string;
  width: number | null;
  height: number | null;
}

export interface MapLookupEntry {
  id: string;
  name: string;
  width: number;
  height: number;
}

/**
 * Describe the map currently selected in the room. A preset that is not in the
 * loaded map list still shows its name from roomState, with unknown size.
 */
export function describeMapSelection(
  mapId: string | null,
  mapName: string | null,
  maps: readonly MapLookupEntry[],
  settings: Pick<RoomSettings, 'width' | 'height'>,
): MapSelectionInfo {
  if (!mapId) {
    return { source: 'random', name: '随机生成', width: settings.width, height: settings.height };
  }
  const found = maps.find((map) => map.id === mapId);
  if (found) return { source: 'preset', name: found.name, width: found.width, height: found.height };
  return { source: 'preset', name: mapName?.trim() || '已发布地图', width: null, height: null };
}

/** Stable select value: `''` means random generation. */
export function mapSelectValue(mapId: string | null): string {
  return mapId ?? '';
}

export function mapIdFromSelect(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/** Shown to both host and guests whenever a published preset map is selected. */
export const PRESET_RANDOM_NOTE = '已选预定地图：宽高与密度由地图决定，随机参数在切回随机生成后生效。';

export interface RoomConfigSnapshot {
  roomId: string;
  mapId: string | null;
  speed: number;
  maxPlayers: number;
  width: number;
  height: number;
  mountainRatio: number;
  cityRatio: number;
}

/**
 * True when a roomState update changed the map or any room setting compared
 * to the previous snapshot of the same room. The server resets every vote on
 * any such change, so the client uses this to explain the sudden reset.
 * A room switch / first snapshot is never a "change" (returns false).
 */
export function roomConfigurationChanged(
  previous: RoomConfigSnapshot | null,
  next: RoomConfigSnapshot,
): boolean {
  if (!previous || previous.roomId !== next.roomId) return false;
  return (
    previous.mapId !== next.mapId ||
    previous.speed !== next.speed ||
    previous.maxPlayers !== next.maxPlayers ||
    previous.width !== next.width ||
    previous.height !== next.height ||
    previous.mountainRatio !== next.mountainRatio ||
    previous.cityRatio !== next.cityRatio
  );
}

export interface VoteHintInput {
  /** All seats in the room, including players in the reconnect grace period. */
  totalPlayers: number;
  /** Players currently connected (this is server `votes.total`). */
  connectedPlayers: number;
  voted: number;
  voteTotal: number;
}

/**
 * Waiting-room hint. A disconnected player inside the grace period must read
 * as "waiting for reconnect", never as "invite a friend" — the latter is only
 * true when the room genuinely has fewer than two seats.
 */
export function voteHintText(input: VoteHintInput): string {
  const waiting = Math.max(0, input.totalPlayers - input.connectedPlayers);
  if (waiting > 0) return `等待 ${waiting} 名玩家重新连接…`;
  if (input.totalPlayers < 2) return '至少邀请一名好友，才能开始对局。';
  if (input.voteTotal > 0 && input.voted === input.voteTotal) return '所有指挥官已准备，正在启动对局...';
  return '所有在线玩家都投票后，对局才会开始。';
}
