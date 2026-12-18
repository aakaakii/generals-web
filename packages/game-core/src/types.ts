export const TileType = {
  Unknown: 0,
  Empty: 1,
  Mountain: 2,
  Base: 3,
  City: 4,
  /**
   * Custom map-editor sea tile (not part of the official Generals tile set).
   * Impassable and never ownable, like a Mountain that also yields no income.
   */
  Ocean: 5,
} as const;

export type TileType = (typeof TileType)[keyof typeof TileType];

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
  tickMs: 200,
  maxPlayers: 8,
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
  /** Static terrain: Empty | Mountain | City | Base | Ocean; Base is an editor-placed throne candidate. */
  terrain: Uint8Array;
  /**
   * Neutral city starting armies, same length as terrain. 0/undefined lets the
   * generator pick the default for that city.
   */
  cityArmies?: Int32Array;
}

/** Static knowledge every player starts with on a preset map. */
export interface PresetIntel {
  /** Explored terrain: every planned Base candidate reads as Empty. */
  terrain: Uint8Array;
  /** Initial neutral city armies (0 outside cities). Never reveals owners. */
  cityArmy: Int32Array;
}

export interface GamePlayer {
  id: number;
  nickname: string;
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
}
