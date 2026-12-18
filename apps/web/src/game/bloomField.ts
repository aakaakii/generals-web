import { isBloomOuterEdgeAt, isVisibleTerritory } from './bloomRules.js';
import { TILE_SIZE, clamp, type Palette } from './boardTheme.js';
import type { TileBounds, WorldRect } from './viewportCulling.js';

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
export const BLOOM_SAMPLE_MIN = 3.5;
export const BLOOM_SAMPLE_MAX = 16;
export const BLOOM_SAMPLE_REACH_DIVISOR = 5;
export const BLOOM_EMIT_AXIS = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;
export const BLOOM_CULL_WORLD_MARGIN = BLOOM_MAX_REACH + TILE_SIZE;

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
}

export function createBloomField(): BloomField {
  return {
    intensity: new Float32Array(0),
    intensityTarget: new Float32Array(0),
    rgb: new Float32Array(0),
    rgbTarget: new Float32Array(0),
    dirty: true,
    renderedZoom: -1,
  };
}

/** Resize buffers to a board; returns true only when a fresh allocation happened. */
export function syncBloomFieldSize(field: BloomField, size: number): boolean {
  if (field.intensity.length === size) return false;
  field.intensity = new Float32Array(size);
  field.intensityTarget = new Float32Array(size);
  field.rgb = new Float32Array(size * 3);
  field.rgbTarget = new Float32Array(size * 3);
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

function isTerritoryIndex(state: BloomBoardState, idx: number): boolean {
  const x = idx % state.width;
  const y = (idx - x) / state.width;
  return isVisibleTerritory(state, x, y);
}

function isSameVisibleTerritory(
  state: BloomBoardState,
  x: number,
  y: number,
  ownerId: number,
): boolean {
  if (x < 0 || y < 0 || x >= state.width || y >= state.height) return false;
  const idx = y * state.width + x;
  return isTerritoryIndex(state, idx) && state.owner[idx] === ownerId;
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
  const size = state.width * state.height;
  const fresh = syncBloomFieldSize(field, size);
  const localStrength = new Float32Array(size);
  field.intensityTarget.fill(0);

  for (let idx = 0; idx < size; idx += 1) {
    const canGlow = isTerritoryIndex(state, idx);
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
      localStrength[idx] = bloomStrengthForArmy(state.army[idx]);
    } else {
      // Keep the current tint while fading, so a captured cell cools down
      // in its previous colour instead of snapping to the new palette.
      field.rgbTarget[rgbIndex] = field.rgb[rgbIndex];
      field.rgbTarget[rgbIndex + 1] = field.rgb[rgbIndex + 1];
      field.rgbTarget[rgbIndex + 2] = field.rgb[rgbIndex + 2];
    }
  }

  // Aggregate only inside each visible same-owner connected component. The
  // component maximum carries 70% of the target, so one genuinely strong
  // inland army gives the whole visible kingdom outline a readable halo;
  // the 30% mean makes the result respond continuously as more cells grow.
  // Hidden / other-owner cells are never traversed, so blocks cannot leak.
  const visited = new Uint8Array(size);
  for (let start = 0; start < size; start += 1) {
    if (visited[start] !== 0 || !isTerritoryIndex(state, start)) continue;
    const ownerId = state.owner[start];
    const queue: number[] = [start];
    visited[start] = 1;
    let head = 0;
    let total = 0;
    let peak = 0;
    while (head < queue.length) {
      const idx = queue[head];
      head += 1;
      const strength = localStrength[idx];
      total += strength;
      if (strength > peak) peak = strength;
      const x = idx % state.width;
      const y = (idx - x) / state.width;
      if (x > 0) {
        const left = idx - 1;
        if (visited[left] === 0 && isSameVisibleTerritory(state, x - 1, y, ownerId)) {
          visited[left] = 1;
          queue.push(left);
        }
      }
      if (x + 1 < state.width) {
        const right = idx + 1;
        if (visited[right] === 0 && isSameVisibleTerritory(state, x + 1, y, ownerId)) {
          visited[right] = 1;
          queue.push(right);
        }
      }
      if (y > 0) {
        const up = idx - state.width;
        if (visited[up] === 0 && isSameVisibleTerritory(state, x, y - 1, ownerId)) {
          visited[up] = 1;
          queue.push(up);
        }
      }
      if (y + 1 < state.height) {
        const down = idx + state.width;
        if (visited[down] === 0 && isSameVisibleTerritory(state, x, y + 1, ownerId)) {
          visited[down] = 1;
          queue.push(down);
        }
      }
    }
    if (peak <= 0) continue;
    const aggregate = peak * BLOOM_COMPONENT_MAX_WEIGHT
      + (total / queue.length) * (1 - BLOOM_COMPONENT_MAX_WEIGHT);
    for (const idx of queue) {
      field.intensityTarget[idx] = Math.max(localStrength[idx], aggregate);
    }
  }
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

  for (let idx = 0; idx < field.intensity.length; idx += 1) {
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
  }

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
  const activeOwners = new Set<number>();
  for (let y = bounds.minY; y <= bounds.maxY; y += 1) {
    for (let x = bounds.minX; x <= bounds.maxX; x += 1) {
      const idx = y * state.width + x;
      if (
        state.visible[idx] === 1
        && isTerritoryIndex(state, idx)
        && intensity[idx] >= minDraw
      ) activeOwners.add(state.owner[idx]);
    }
  }

  const sources = new Map<number, BloomSource[]>();
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const ownerId of activeOwners) {
    const ownerSources: BloomSource[] = [];
    for (let y = bounds.minY; y <= bounds.maxY; y += 1) {
      for (let x = bounds.minX; x <= bounds.maxX; x += 1) {
        const idx = y * state.width + x;
        if (
          state.visible[idx] !== 1
          || state.owner[idx] !== ownerId
          || !isTerritoryIndex(state, idx)
          || intensity[idx] < minDraw
        ) continue;
        for (let side = 0; side < BLOOM_EMIT_AXIS.length; side += 1) {
          const [dx, dy] = BLOOM_EMIT_AXIS[side];
          if (!isBloomOuterEdgeAt(state, ownerId, x, y, dx, dy)) continue;
          ownerSources.push({ idx, x, y, side });
          minX = Math.min(minX, x * TILE_SIZE);
          minY = Math.min(minY, y * TILE_SIZE);
          maxX = Math.max(maxX, (x + 1) * TILE_SIZE);
          maxY = Math.max(maxY, (y + 1) * TILE_SIZE);
        }
      }
    }
    if (ownerSources.length > 0) sources.set(ownerId, ownerSources);
  }

  if (sources.size === 0 || !Number.isFinite(minX) || !Number.isFinite(minY)) return null;
  return { sources, minX, minY, maxX, maxY };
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
