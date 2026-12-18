import { TileType } from '@generals/game-core';

/**
 * Diff the mutable board arrays against a private shadow. The client store
 * mutates terrain/owner/army/visible in place before calling updateState, so
 * reference equality cannot tell whether the heavy Graphics layers changed.
 */
export interface BoardVisualPlayer {
  id: number;
  color?: string;
}

export interface BoardVisualState {
  width: number;
  height: number;
  terrain: ArrayLike<number>;
  owner: ArrayLike<number>;
  army: ArrayLike<number>;
  visible: ArrayLike<number>;
  players: ReadonlyArray<BoardVisualPlayer>;
}

export interface BoardStateShadow {
  initialized: boolean;
  width: number;
  height: number;
  terrain: Uint8Array;
  owner: Uint32Array;
  army: Int32Array;
  visible: Uint8Array;
  /** Per-tile icon variant that depends on army zero/non-zero state. */
  glyph: Uint8Array;
  playerIds: number[];
  playerColors: string[];
}

export interface BoardStateDelta {
  /** Terrain, ownership, sight, icon variant or player colours changed. */
  mapDirty: boolean;
  playersChanged: boolean;
  /** True when updateBloomTargets, numbers or Map layers need a pass. */
  anyChange: boolean;
  /** Army or palette input to connected-component bloom actually changed. */
  bloomDirty: boolean;
  changedArmyCount: number;
  changedArmy: Uint32Array;
}

export function createBoardStateShadow(): BoardStateShadow {
  return {
    initialized: false,
    width: 0,
    height: 0,
    terrain: new Uint8Array(0),
    owner: new Uint32Array(0),
    army: new Int32Array(0),
    visible: new Uint8Array(0),
    glyph: new Uint8Array(0),
    playerIds: [],
    playerColors: [],
  };
}

export function createBoardStateDelta(): BoardStateDelta {
  return {
    mapDirty: false,
    playersChanged: false,
    anyChange: false,
    bloomDirty: false,
    changedArmyCount: 0,
    changedArmy: new Uint32Array(0),
  };
}

/**
 * The only army-driven icon switches in PixiBoard.redraw are:
 * - visible City/Base compact icon iff army !== 0;
 * - visible Ocean ownership overlay iff owner > 0 && army > 0;
 * - remembered City intel compact icon iff owner === 0 && army !== 0.
 * Everything else about the static layers is owned by terrain/owner/visible.
 */
function bloomsAsTerritory(
  tileType: number,
  ownerId: number,
  visible: number,
): boolean {
  return visible === 1
    && ownerId > 0
    && tileType !== TileType.Unknown
    && tileType !== TileType.Mountain
    && tileType !== TileType.Ocean
    && tileType !== TileType.Neutral;
}

function glyphVariant(
  tileType: number,
  ownerId: number,
  army: number,
  visible: number,
): number {
  if (visible === 1) {
    if (tileType === TileType.City || tileType === TileType.Base) return army !== 0 ? 1 : 0;
    if (tileType === TileType.Ocean) return ownerId > 0 && army > 0 ? 1 : 0;
    return 0;
  }
  if (tileType === TileType.City && ownerId === 0) return army !== 0 ? 1 : 0;
  return 0;
}

export function diffBoardState(
  shadow: BoardStateShadow,
  state: BoardVisualState,
  delta: BoardStateDelta,
): void {
  delta.mapDirty = false;
  delta.playersChanged = false;
  delta.anyChange = false;
  delta.bloomDirty = false;
  delta.changedArmyCount = 0;

  const playerCount = state.players.length;
  let playersChanged = !shadow.initialized || shadow.playerIds.length !== playerCount;
  if (!playersChanged) {
    for (let i = 0; i < playerCount; i += 1) {
      const player = state.players[i];
      if (shadow.playerIds[i] !== player.id || shadow.playerColors[i] !== (player.color ?? '')) {
        playersChanged = true;
        break;
      }
    }
  }
  delta.playersChanged = playersChanged;

  const size = state.width * state.height;
  if (
    !shadow.initialized
    || shadow.width !== state.width
    || shadow.height !== state.height
  ) {
    shadow.initialized = true;
    shadow.width = state.width;
    shadow.height = state.height;
    shadow.terrain = new Uint8Array(size);
    shadow.owner = new Uint32Array(size);
    shadow.army = new Int32Array(size);
    shadow.visible = new Uint8Array(size);
    shadow.glyph = new Uint8Array(size);
    if (delta.changedArmy.length < size) delta.changedArmy = new Uint32Array(size);
    shadow.playerIds = new Array<number>(playerCount);
    shadow.playerColors = new Array<string>(playerCount);
    for (let i = 0; i < playerCount; i += 1) {
      shadow.playerIds[i] = state.players[i].id;
      shadow.playerColors[i] = state.players[i].color ?? '';
    }
    for (let idx = 0; idx < size; idx += 1) {
      const terrain = state.terrain[idx];
      const owner = state.owner[idx];
      const army = state.army[idx];
      const visible = state.visible[idx];
      shadow.terrain[idx] = terrain;
      shadow.owner[idx] = owner;
      shadow.army[idx] = army;
      shadow.visible[idx] = visible;
      shadow.glyph[idx] = glyphVariant(terrain, owner, army, visible);
    }
    delta.mapDirty = true;
    delta.anyChange = true;
    delta.bloomDirty = true;
    return;
  }

  if (playersChanged) {
    shadow.playerIds.length = playerCount;
    shadow.playerColors.length = playerCount;
    for (let i = 0; i < playerCount; i += 1) {
      shadow.playerIds[i] = state.players[i].id;
      shadow.playerColors[i] = state.players[i].color ?? '';
    }
  }

  if (delta.changedArmy.length < size) delta.changedArmy = new Uint32Array(size);
  let mapDirty = playersChanged;
  let bloomDirty = playersChanged;
  let changedArmyCount = 0;

  for (let idx = 0; idx < size; idx += 1) {
    const terrain = state.terrain[idx];
    const owner = state.owner[idx];
    const army = state.army[idx];
    const visible = state.visible[idx];
    const oldTerrain = shadow.terrain[idx];
    const oldOwner = shadow.owner[idx];
    const oldArmy = shadow.army[idx];
    const oldVisible = shadow.visible[idx];
    const nextGlyph = glyphVariant(terrain, owner, army, visible);

    if (
      terrain !== oldTerrain
      || owner !== oldOwner
      || visible !== oldVisible
      || nextGlyph !== shadow.glyph[idx]
    ) {
      mapDirty = true;
      shadow.terrain[idx] = terrain;
      shadow.owner[idx] = owner;
      shadow.visible[idx] = visible;
      shadow.glyph[idx] = nextGlyph;
      shadow.army[idx] = army;
      continue;
    }
    if (army !== oldArmy) {
      if (bloomsAsTerritory(terrain, owner, visible)) bloomDirty = true;
      if (!mapDirty) {
        delta.changedArmy[changedArmyCount] = idx;
        changedArmyCount += 1;
      }
      shadow.army[idx] = army;
    }
  }

  if (mapDirty) {
    changedArmyCount = 0;
    bloomDirty = true;
  }
  delta.mapDirty = mapDirty;
  delta.bloomDirty = bloomDirty;
  delta.changedArmyCount = changedArmyCount;
  delta.anyChange = mapDirty || changedArmyCount > 0 || playersChanged;
}