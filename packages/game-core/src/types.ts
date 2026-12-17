export const TileType = {
  Unknown: 0,
  Empty: 1,
  Mountain: 2,
  Base: 3,
  City: 4,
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
};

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
