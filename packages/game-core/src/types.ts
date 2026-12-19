export const TileType = {
  Unknown: 0,
  Empty: 1,
  Mountain: 2,
  Base: 3,
  City: 4,
  /**
   * Custom map-editor sea tile (not part of the official Generals tile set).
   * Troops may enter and occupy it like ordinary land, but an occupied sea
   * loses 1 army every tick (advanceTick) and reverts to unowned Ocean
   * (owner 0, army 0) when it reaches zero. It never pays terrain or global
   * income.
   */
  Ocean: 5,
  /**
   * Custom map-editor neutral garrison on ordinary land (not a city, not a
   * part of the official Generals tile set). Its owner is always 0 until
   * captured; it pays no income, never grows, and when a player captures it
   * the tile becomes ordinary Empty land. Initial garrisons may be zero or
   * negative.
   */
  Neutral: 6,
} as const;

export type TileType = (typeof TileType)[keyof typeof TileType];

/** Number of distinct spawn-point color groups above the ungrouped default (0). */
export const BASE_COLOR_COUNT = 8;

export interface GameConfig {
  width: number;
  height: number;
  tickMs: number;
  maxPlayers: number;
  mountainRatio: number;
  cityRatio: number;
  startingArmy: number;
  baseIncome: number;
  cityIncome: number;
  globalIncomeEveryTicks: number;
  /** Optional terrain share for random maps. Defaults to 0; official maps have no ocean. */
  oceanRatio?: number;
}

export const DEFAULT_GAME_CONFIG: GameConfig = {
  width: 50,
  height: 50,
  tickMs: 500,
  maxPlayers: 16,
  mountainRatio: 0.1,
  cityRatio: 0.1,
  startingArmy: 1,
  baseIncome: 1,
  cityIncome: 1,
  globalIncomeEveryTicks: 24,
  oceanRatio: 0,
};

/** Editor-defined static map handed to createGame/createMapState. */
export interface MapBlueprint {
  width: number;
  height: number;
  /**
   * Static terrain: Empty | Mountain | City | Base | Ocean | Neutral; Base is
   * an editor-placed throne candidate.
   */
  terrain: Uint8Array;
  /**
   * Static initial armies for City and Neutral tiles, same length as terrain
   * (the historical field name is kept for compatibility). Values range from
   * -9999 to 9999.
   *
   * - City: 0/undefined lets the generator pick the default random 20–39; a
   *   positive or negative value is used verbatim (negative city guards are
   *   allowed).
   * - Neutral: the value is the initial garrison, defaulting to 0. Zero,
   *   positive and negative values are all meaningful; the city default never
   *   applies here.
   */
  cityArmies?: Int32Array;
  /**
   * Spawn-point color groups for Base candidates, same length as terrain.
   * 0 = ungrouped (legacy yellow); 1..BASE_COLOR_COUNT = groups where at most
   * one candidate can be selected in a match.
   */
  baseColors?: Uint8Array;
}

/** Static knowledge every player starts with on a preset map. */
export interface PresetIntel {
  /** Explored terrain: every planned Base candidate reads as Empty. */
  terrain: Uint8Array;
  /**
   * Static initial garrisons for City and Neutral tiles, including negative
   * values (0 outside them). Never reveals owners or current armies.
   */
  cityArmy: Int32Array;
}

export interface GamePlayer {
  id: number;
  userId?: number;
  nickname: string;
  rating?: number;
  color: string;
}

export interface Position {
  x: number;
  y: number;
}

export interface GameState {
  config: GameConfig;
  width: number;
  height: number;
  tick: number;
  seed: number;
  terrain: Uint8Array;
  owner: Uint32Array;
  army: Int32Array;
  players: GamePlayer[];
  winnerId: number | null;
  ended: boolean;
  /** Present only for preset maps: the explored-at-start static intel source. */
  presetIntel: PresetIntel | null;
}

export interface TileDiff {
  x: number;
  y: number;
  terrain: number;
  owner: number;
  army: number;
  visible: number;
}

export type MoveResult = 'moved' | 'repelled' | 'captured';

export type GameEvent =
  | {
      type: 'moveResolved';
      tick: number;
      playerId: number;
      from: Position;
      to: Position;
      result: MoveResult;
      troopsMoved: number;
      targetArmy: number;
    }
  | {
      type: 'tileCaptured';
      tick: number;
      playerId: number;
      x: number;
      y: number;
      terrain: number;
      fromOwner: number;
      army: number;
    }
  | {
      type: 'cityCaptured';
      tick: number;
      playerId: number;
      x: number;
      y: number;
      army: number;
    }
  | {
      type: 'baseCaptured';
      tick: number;
      playerId: number;
      x: number;
      y: number;
      army: number;
    }
  | {
      type: 'playerEliminated';
      tick: number;
      playerId: number;
    }
  | {
      /**
       * First time `observerId`'s territory sees `ownerId`'s living capital.
       * Delivered only to those two seats. When `triggerTile` is present it
       * is an observer-owned tile whose army was pinned to 1.
      */
      type: 'kingDiscovered';
      tick: number;
      /** Null in the owner's redacted copy; only the observer learns who saw. */
      observerId: number | null;
      ownerId: number;
      king: Position;
      triggerTile: Position | null;
      armyBefore: number;
      armyAfter: number;
    }
  | {
      type: 'gameEnded';
      tick: number;
      winnerId: number | null;
      reason: 'lastPlayerStanding' | 'noPlayers';
    };

export interface ViewState {
  width: number;
  height: number;
  terrain: Uint8Array;
  owner: Uint32Array;
  army: Int32Array;
  visible: Uint8Array;
}

export interface SerializedView {
  width: number;
  height: number;
  terrain: number[];
  owner: number[];
  army: number[];
  visible: number[];
}

export interface MoveCommand {
  playerId: number;
  from: Position;
  to: Position;
  /** Move floor(sourceArmy / 2) and keep the rest on the source tile. */
  split?: boolean;
}
