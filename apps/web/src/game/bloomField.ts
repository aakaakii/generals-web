import { TileType } from '@generals/game-core';
import {
  canReceiveBloomAt,
  isVisibleTerritoryIndex,
  shouldSubtractBloomAt,
} from './bloomRules.js';
import { TILE_SIZE, clamp, type Palette } from './boardTheme.js';
import { rectContainsRect, type TileBounds, type WorldRect } from './viewportCulling.js';

export interface BloomBoardState {
  width: number;
  height: number;
  terrain: ArrayLike<number>;
  owner: ArrayLike<number>;
  army: ArrayLike<number>;
  visible: ArrayLike<number>;
}

export const BLOOM_MIN_ARMY = 8;
export const BLOOM_MAX_ARMY = 3000;
export const BLOOM_COMPONENT_MAX_WEIGHT = 0.7;
// Halo: lighter, reaches farther and changes more smoothly. The screen radius
// grows 26 → 66 px with strength; the world-space clamp 8..64 stops it from
// swallowing the map at overview zoom or collapsing at close zoom.
export const BLOOM_SCREEN_REACH_BASE = 26;
export const BLOOM_SCREEN_REACH_GAIN = 40;
export const BLOOM_MIN_REACH = 8;
export const BLOOM_MAX_REACH = 64;
export const BLOOM_MIN_DRAW = 0.02;
export const BLOOM_TAU_SECONDS = 0.14;
export const BLOOM_TEXTURE_SIZE = 1024;
export const BLOOM_RADIAL_PEAK = 0.17;
export const BLOOM_RADIAL_STEPS = 16;
/** Resolution of the reusable tinted radial stamp used by the canvas pass. */
export const BLOOM_STAMP_SIZE = 128;
export const BLOOM_SAMPLE_MIN = 3.5;
export const BLOOM_SAMPLE_MAX = 16;
export const BLOOM_SAMPLE_REACH_DIVISOR = 5;
export const BLOOM_EMIT_AXIS = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;
export const BLOOM_CULL_WORLD_MARGIN = BLOOM_MAX_REACH + TILE_SIZE;

/** A stable-zoom pan still needs a new canvas once the viewport leaves the last pass. */
export function bloomCoverageNeedsRedraw(
  renderedCoverage: WorldRect | null,
  viewport: WorldRect,
): boolean {
  return renderedCoverage === null || !rectContainsRect(renderedCoverage, viewport);
}

const BLOOM_LOG_RANGE = Math.log(BLOOM_MAX_ARMY / BLOOM_MIN_ARMY);

export interface BloomField {
  /** Smoothed displayed strength per tile. */
  intensity: Float32Array;
  /** Target strength from army + connected-component aggregation. */
  intensityTarget: Float32Array;
  /** Smoothed RGB tint per tile (three floats per tile). */
  rgb: Float32Array;
  /** Target RGB tint per tile (three floats per tile). */
  rgbTarget: Float32Array;
  /** Forces one repaint after a resize or quality restore. */
  dirty: boolean;
  /** Zoom used for the last rendered canvas field. */
  renderedZoom: number;
  /** Compact list of cells whose smooth values still differ from their targets. */
  active: Uint32Array;
  activeCount: number;
  /** True only for a fresh buffer: step scans once to build `active`. */
  scanPending: boolean;
  /** Reusable per-tile scratch; no per-update allocation on a stable board. */
  localStrength: Float32Array;
  armyCache: Int32Array;
  visited: Uint8Array;
  queue: Uint32Array;
}

const UNKNOWN_ARMY = 0x80000000;

export function createBloomField(): BloomField {
  return {
    intensity: new Float32Array(0),
    intensityTarget: new Float32Array(0),
    rgb: new Float32Array(0),
    rgbTarget: new Float32Array(0),
    dirty: true,
    renderedZoom: -1,
    active: new Uint32Array(0),
    activeCount: 0,
    scanPending: true,
    localStrength: new Float32Array(0),
    armyCache: new Int32Array(0),
    visited: new Uint8Array(0),
    queue: new Uint32Array(0),
  };
}

/** Resize buffers to a board; returns true only when a fresh allocation happened. */
export function syncBloomFieldSize(field: BloomField, size: number): boolean {
  if (field.intensity.length === size) return false;
  field.intensity = new Float32Array(size);
  field.intensityTarget = new Float32Array(size);
  field.rgb = new Float32Array(size * 3);
  field.rgbTarget = new Float32Array(size * 3);
  field.active = new Uint32Array(size);
  field.activeCount = 0;
  field.scanPending = true;
  field.localStrength = new Float32Array(size);
  field.armyCache = new Int32Array(size);
  field.armyCache.fill(UNKNOWN_ARMY);
  field.visited = new Uint8Array(size);
  field.queue = new Uint32Array(size);
  field.dirty = true;
  field.renderedZoom = -1;
  return true;
}

/** Logarithmic army response, square-rooted so ordinary stacks respond immediately. */
export function bloomStrengthForArmy(army: number): number {
  if (!(army > BLOOM_MIN_ARMY)) return 0;
  const logT = clamp(Math.log(army / BLOOM_MIN_ARMY) / BLOOM_LOG_RANGE, 0, 1);
  return Math.sqrt(logT);
}

/**
 * Piecewise-linear radial alpha at normalised distance q, matching the
 * original BLOOM_RADIAL_STEPS+1 canvas gradient stops. The renderer bakes this
 * curve into a small reusable tinted stamp instead of rebuilding thousands of
 * CanvasGradient objects every repaint.
 */
export function bloomRadialAlphaAt(q: number): number {
  if (!(q >= 0) || q >= 1) return 0;
  const scaled = q * BLOOM_RADIAL_STEPS;
  const index = Math.floor(scaled);
  const t = scaled - index;
  const from = 1 - index / BLOOM_RADIAL_STEPS;
  const to = 1 - (index + 1) / BLOOM_RADIAL_STEPS;
  return from * from * (1 - t) + to * to * t;
}

/**
 * Compute per-tile bloom targets. Only currently visible same-owner land
 * enters a connected component; fog, remembered terrain, Ocean, Mountain,
 * Neutral garrisons and rival cells never join or leak.
 */
export function updateBloomTargets(
  state: BloomBoardState,
  paletteFor: (ownerId: number) => Palette,
  field: BloomField,
): void {
  const width = state.width;
  const height = state.height;
  const size = width * height;
  const fresh = syncBloomFieldSize(field, size);
  field.intensityTarget.fill(0);
  field.activeCount = 0;
  field.scanPending = false;

  // Nested coordinates avoid a modulo + div per tile, and the persistent
  // army cache removes Math.log for stacks whose army did not change.
  let idx = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1, idx += 1) {
      const canGlow = isVisibleTerritoryIndex(state, idx);
      const rgbIndex = idx * 3;
      if (canGlow) {
        const glow = paletteFor(state.owner[idx]).glow;
        const r = (glow >> 16) & 0xff;
        const g = (glow >> 8) & 0xff;
        const b = glow & 0xff;
        field.rgbTarget[rgbIndex] = r;
        field.rgbTarget[rgbIndex + 1] = g;
        field.rgbTarget[rgbIndex + 2] = b;
        if (
          fresh
          || field.rgb[rgbIndex] + field.rgb[rgbIndex + 1] + field.rgb[rgbIndex + 2] === 0
        ) {
          // A newly seen cell enters already tinted correctly; its strength
          // still rises from zero through the EMA below.
          field.rgb[rgbIndex] = r;
          field.rgb[rgbIndex + 1] = g;
          field.rgb[rgbIndex + 2] = b;
        }
        const army = state.army[idx];
        if (fresh || field.armyCache[idx] !== army) {
          field.armyCache[idx] = army;
          field.localStrength[idx] = bloomStrengthForArmy(army);
        }
      } else {
        // Keep the current tint while fading, so a captured cell cools down
        // in its previous colour instead of snapping to the new palette.
        field.rgbTarget[rgbIndex] = field.rgb[rgbIndex];
        field.rgbTarget[rgbIndex + 1] = field.rgb[rgbIndex + 1];
        field.rgbTarget[rgbIndex + 2] = field.rgb[rgbIndex + 2];
        field.armyCache[idx] = UNKNOWN_ARMY;
        field.localStrength[idx] = 0;
      }
    }
  }

  // Aggregate only inside each visible same-owner connected component. The
  // component maximum carries 70% of the target, so one genuinely strong
  // inland army gives the whole visible kingdom outline a readable halo; the
  // 30% mean makes the result respond continuously as more cells grow.
  // Hidden / other-owner cells are never traversed, so blocks cannot leak.
  const visited = field.visited;
  const queue = field.queue;
  visited.fill(0);
  for (let start = 0; start < size; start += 1) {
    if (visited[start] !== 0 || !isVisibleTerritoryIndex(state, start)) continue;
    const ownerId = state.owner[start];
    let head = 0;
    let tail = 0;
    visited[start] = 1;
    queue[tail] = start;
    tail += 1;
    let total = 0;
    let peak = 0;
    while (head < tail) {
      const current = queue[head];
      head += 1;
      const strength = field.localStrength[current];
      total += strength;
      if (strength > peak) peak = strength;
      const x = current % width;
      const y = (current - x) / width;
      if (x > 0) {
        const left = current - 1;
        if (
          visited[left] === 0
          && isVisibleTerritoryIndex(state, left)
          && state.owner[left] === ownerId
        ) {
          visited[left] = 1;
          queue[tail] = left;
          tail += 1;
        }
      }
      if (x + 1 < width) {
        const right = current + 1;
        if (
          visited[right] === 0
          && isVisibleTerritoryIndex(state, right)
          && state.owner[right] === ownerId
        ) {
          visited[right] = 1;
          queue[tail] = right;
          tail += 1;
        }
      }
      if (y > 0) {
        const up = current - width;
        if (
          visited[up] === 0
          && isVisibleTerritoryIndex(state, up)
          && state.owner[up] === ownerId
        ) {
          visited[up] = 1;
          queue[tail] = up;
          tail += 1;
        }
      }
      if (y + 1 < height) {
        const down = current + width;
        if (
          visited[down] === 0
          && isVisibleTerritoryIndex(state, down)
          && state.owner[down] === ownerId
        ) {
          visited[down] = 1;
          queue[tail] = down;
          tail += 1;
        }
      }
    }
    if (peak <= 0) continue;
    const aggregate = peak * BLOOM_COMPONENT_MAX_WEIGHT
      + (total / tail) * (1 - BLOOM_COMPONENT_MAX_WEIGHT);
    for (let i = 0; i < tail; i += 1) {
      const cell = queue[i];
      const local = field.localStrength[cell];
      field.intensityTarget[cell] = local > aggregate ? local : aggregate;
    }
  }

  // Track only cells that differ from the current render values. A settled
  // frame then costs O(1) in stepBloomField instead of scanning every tile.
  let activeCount = 0;
  for (let cell = 0; cell < size; cell += 1) {
    const rgbIndex = cell * 3;
    if (
      field.intensity[cell] !== field.intensityTarget[cell]
      || field.rgb[rgbIndex] !== field.rgbTarget[rgbIndex]
      || field.rgb[rgbIndex + 1] !== field.rgbTarget[rgbIndex + 1]
      || field.rgb[rgbIndex + 2] !== field.rgbTarget[rgbIndex + 2]
    ) {
      field.active[activeCount] = cell;
      activeCount += 1;
    }
  }
  field.activeCount = activeCount;
}
/**
 * Step the exponential smoothing toward the current targets. Returns whether
 * the canvas field needs to be repainted this frame.
 */
export function stepBloomField(
  field: BloomField,
  delta: number,
  zoom: number,
): boolean {
  const dtSeconds = clamp(delta, 0.1, 3) / 60;
  const factor = 1 - Math.exp(-dtSeconds / BLOOM_TAU_SECONDS);
  let changed = field.dirty || Math.abs(zoom - field.renderedZoom) > 0.0002;
  const size = field.intensity.length;

  if (field.scanPending) {
    if (field.active.length < size) field.active = new Uint32Array(size);
    let count = 0;
    for (let idx = 0; idx < size; idx += 1) {
      const rgbIndex = idx * 3;
      if (
        field.intensity[idx] !== field.intensityTarget[idx]
        || field.rgb[rgbIndex] !== field.rgbTarget[rgbIndex]
        || field.rgb[rgbIndex + 1] !== field.rgbTarget[rgbIndex + 1]
        || field.rgb[rgbIndex + 2] !== field.rgbTarget[rgbIndex + 2]
      ) {
        field.active[count] = idx;
        count += 1;
      }
    }
    field.activeCount = count;
    field.scanPending = false;
  }

  const active = field.active;
  let write = 0;
  for (let position = 0; position < field.activeCount; position += 1) {
    const idx = active[position];
    const current = field.intensity[idx];
    const target = field.intensityTarget[idx];
    if (current !== target) {
      let next = current + (target - current) * factor;
      if (Math.abs(target - next) < 0.0015) next = target;
      if (next !== current) {
        field.intensity[idx] = next;
        changed = true;
      }
    }
    const rgbIndex = idx * 3;
    for (let channel = 0; channel < 3; channel += 1) {
      const c = rgbIndex + channel;
      const before = field.rgb[c];
      const after = field.rgbTarget[c];
      if (before !== after) {
        let next = before + (after - before) * factor;
        if (Math.abs(after - next) < 0.4) next = after;
        if (next !== before) {
          field.rgb[c] = next;
          changed = true;
        }
      }
    }
    if (
      field.intensity[idx] !== field.intensityTarget[idx]
      || field.rgb[rgbIndex] !== field.rgbTarget[rgbIndex]
      || field.rgb[rgbIndex + 1] !== field.rgbTarget[rgbIndex + 1]
      || field.rgb[rgbIndex + 2] !== field.rgbTarget[rgbIndex + 2]
    ) {
      active[write] = idx;
      write += 1;
    }
  }
  field.activeCount = write;

  field.dirty = false;
  return changed;
}
export interface BloomSource {
  idx: number;
  x: number;
  y: number;
  side: number;
}

export interface BloomSourceField {
  sources: Map<number, BloomSource[]>;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/**
 * Collect visible outer-boundary emitters inside the culled viewport. Visible
 * Ocean may receive bloom but never emits; fog, remembered terrain and Neutral
 * garrisons are excluded by the bloom edge rule.
 */
export function collectBloomSources(
  state: BloomBoardState,
  bounds: TileBounds,
  intensity: Float32Array,
  minDraw = BLOOM_MIN_DRAW,
): BloomSourceField | null {
  const sources = new Map<number, BloomSource[]>();
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  // One row-major pass groups emitters by owner. The old owner-by-owner
  // rescan visited the whole cull rectangle once per active player.
  for (let y = bounds.minY; y <= bounds.maxY; y += 1) {
    for (let x = bounds.minX; x <= bounds.maxX; x += 1) {
      const idx = y * state.width + x;
      if (!isVisibleTerritoryIndex(state, idx) || intensity[idx] < minDraw) continue;
      const ownerId = state.owner[idx];
      // Insert on the first active tile (not merely the first emitter) so
      // Map iteration keeps the old row-major owner compositing order.
      let ownerSources = sources.get(ownerId);
      if (!ownerSources) {
        ownerSources = [];
        sources.set(ownerId, ownerSources);
      }
      let emitted = false;
      for (let side = 0; side < BLOOM_EMIT_AXIS.length; side += 1) {
        // Inline isBloomOuterEdgeAt for a known emitting territory tile:
        // map edge emits; fog/remembered neighbour does not; any visible
        // territory neighbour does not; visible non-territory is open.
        let neighbor = -1;
        if (side === 0) {
          if (y > 0) neighbor = idx - state.width;
        } else if (side === 1) {
          if (x + 1 < state.width) neighbor = idx + 1;
        } else if (side === 2) {
          if (y + 1 < state.height) neighbor = idx + state.width;
        } else if (x > 0) {
          neighbor = idx - 1;
        }
        if (neighbor >= 0) {
          const neighborTerrain = state.terrain[neighbor];
          if (
            state.visible[neighbor] !== 1
            || neighborTerrain === TileType.Unknown
            || (
              state.owner[neighbor] > 0
              && neighborTerrain !== TileType.Mountain
              && neighborTerrain !== TileType.Ocean
              && neighborTerrain !== TileType.Neutral
            )
          ) continue;
        }
        ownerSources.push({ idx, x, y, side });
        emitted = true;
      }
      if (emitted) {
        const left = x * TILE_SIZE;
        const top = y * TILE_SIZE;
        const right = left + TILE_SIZE;
        const bottom = top + TILE_SIZE;
        if (left < minX) minX = left;
        if (top < minY) minY = top;
        if (right > maxX) maxX = right;
        if (bottom > maxY) maxY = bottom;
      }
    }
  }

  for (const [ownerId, ownerSources] of sources) {
    if (ownerSources.length === 0) sources.delete(ownerId);
  }
  if (sources.size === 0 || !Number.isFinite(minX) || !Number.isFinite(minY)) return null;
  return { sources, minX, minY, maxX, maxY };
}

export interface BloomTileRunBuffer {
  /** Triples of tile-space x, y and horizontal width. */
  data: Int32Array;
  count: number;
}

export function createBloomTileRunBuffer(): BloomTileRunBuffer {
  return { data: new Int32Array(0), count: 0 };
}

function collectBloomRuns(
  state: BloomBoardState,
  bounds: TileBounds,
  subtract: boolean,
  out: BloomTileRunBuffer,
): BloomTileRunBuffer {
  const rows = Math.max(0, bounds.maxY - bounds.minY + 1);
  const cols = Math.max(0, bounds.maxX - bounds.minX + 1);
  const capacity = rows * Math.ceil(cols / 2);
  if (out.data.length < capacity * 3) out.data = new Int32Array(capacity * 3);
  out.count = 0;
  if (rows === 0 || cols === 0) return out;

  for (let y = bounds.minY; y <= bounds.maxY; y += 1) {
    let x = bounds.minX;
    while (x <= bounds.maxX) {
      const accepted = subtract
        ? shouldSubtractBloomAt(state, x, y)
        : canReceiveBloomAt(state, x, y);
      if (!accepted) {
        x += 1;
        continue;
      }
      const startX = x;
      while (x + 1 <= bounds.maxX) {
        const nextX = x + 1;
        const nextAccepted = subtract
          ? shouldSubtractBloomAt(state, nextX, y)
          : canReceiveBloomAt(state, nextX, y);
        if (!nextAccepted) break;
        x += 1;
      }
      const offset = out.count * 3;
      out.data[offset] = startX;
      out.data[offset + 1] = y;
      out.data[offset + 2] = x - startX + 1;
      out.count += 1;
      x += 1;
    }
  }
  return out;
}

/** Merge adjacent cells that may receive bloom into horizontal draw runs. */
export function collectBloomMaskRuns(
  state: BloomBoardState,
  bounds: TileBounds,
  out: BloomTileRunBuffer = createBloomTileRunBuffer(),
): BloomTileRunBuffer {
  return collectBloomRuns(state, bounds, false, out);
}

/** Merge adjacent cells that must subtract bloom into horizontal draw runs. */
export function collectBloomSubtractRuns(
  state: BloomBoardState,
  bounds: TileBounds,
  out: BloomTileRunBuffer = createBloomTileRunBuffer(),
): BloomTileRunBuffer {
  return collectBloomRuns(state, bounds, true, out);
}
export interface BloomRoi {
  x: number;
  y: number;
  width: number;
  height: number;
  pixelsPerWorld: number;
}

/**
 * Render only the visible source bounds plus maximum halo reach. The canvas
 * stays transparent outside this ROI, so panning rebuilds a small local field
 * instead of gradients for the whole 128×128 map.
 */
export function computeBloomRoi(
  sourceField: BloomSourceField,
  cullWorld: WorldRect,
  textureSize = BLOOM_TEXTURE_SIZE,
  maxPixelsPerWorld = 4,
): BloomRoi | null {
  if (!Number.isFinite(sourceField.minX) || !Number.isFinite(sourceField.minY)) return null;
  const margin = BLOOM_MAX_REACH;
  const left = Math.max(sourceField.minX - margin, cullWorld.left);
  const top = Math.max(sourceField.minY - margin, cullWorld.top);
  const right = Math.min(sourceField.maxX + margin, cullWorld.right);
  const bottom = Math.min(sourceField.maxY + margin, cullWorld.bottom);
  const width = Math.max(1, right - left);
  const height = Math.max(1, bottom - top);
  const pixelsPerWorld = Math.min(
    maxPixelsPerWorld,
    textureSize / width,
    textureSize / height,
  );
  return { x: left, y: top, width, height, pixelsPerWorld };
}

/** World-space halo reach for a given strength and camera zoom. */
export function bloomReachForStrength(strength: number, zoom: number): number {
  return clamp(
    (BLOOM_SCREEN_REACH_BASE + BLOOM_SCREEN_REACH_GAIN * strength) / Math.max(0.01, zoom),
    BLOOM_MIN_REACH,
    BLOOM_MAX_REACH,
  );
}

/** Number of radial samples along one tile boundary side. */
export function bloomSampleCount(reach: number): number {
  const spacing = clamp(
    reach / BLOOM_SAMPLE_REACH_DIVISOR,
    BLOOM_SAMPLE_MIN,
    BLOOM_SAMPLE_MAX,
  );
  return Math.max(1, Math.round(TILE_SIZE / spacing));
}
