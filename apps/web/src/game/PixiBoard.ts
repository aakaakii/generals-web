import { Application, Container, Graphics, LINE_CAP, LINE_JOIN, Sprite, Text, Texture, TextStyle } from 'pixi.js';
import { TileType, type GameEvent, type GamePlayer, type Position } from '@generals/game-core';
import { isBloomOuterEdgeAt, isVisibleTerritory, shouldOutlineOwnedSide } from './bloomRules.js';
import { fitMapZoom, MAX_BOARD_ZOOM, MIN_BOARD_ZOOM } from './boardFit.js';
import { advanceCameraFollow, CAMERA_MAX_STEP_FRAMES } from './cameraMotion.js';
import {
  canApplySelectionClamp,
  clampCameraToWorld,
  clampVirtualTargetToSelection,
  dragVirtualTargetPosition,
  isClickRelease,
  isDragGesture,
  nextFocusTier,
  shouldShowSelectionFrame,
  type FocusTier,
} from './cameraFraming.js';
import { ARMY_NUMBER_MAX_WIDTH, armyNumberScale, formatArmyNumber } from './armyNumbers.js';
import { onGameEvents } from './effectBus.js';
import { EffectScheduler } from './effects.js';
import { FAILURE_RECOIL_AMPLITUDE, failureRecoilOffset } from './failureRecoil.js';
import type { MoveStep } from './movement.js';
import { displayArmyNumber, tileNumberKindAt } from './rememberedIntel.js';
import {
  clusterOverviewLabelCells,
  isOverviewCardCollidable,
  OVERVIEW_CLUSTER_TILE_RADIUS,
  OVERVIEW_LABEL_TIERS,
  overviewLabelMetricsFor,
  trailingOverviewOffset,
  type OverviewLabelMetrics,
} from './overviewLabels.js';

export interface BoardGameState {
  width: number;
  height: number;
  terrain: Uint8Array;
  owner: Uint32Array;
  army: Int32Array;
  visible: Uint8Array;
  players: GamePlayer[];
}

export interface PixiBoardOptions {
  localPlayerId: number;
  onTileClick?: (x: number, y: number) => void;
  /**
   * Preset-map opening framing: the first state snaps the camera to the map's
   * centre with the whole map fitted inside the viewport (see boardFit.ts).
   */
  fitMapOnStart?: boolean;
  /**
   * Spectating (eliminated / match ended) keeps an internal focus for C and
   * keyboard navigation but never draws the selection frame and never
   * edge-follows the selection. The board stays draggable and zoomable.
   */
  spectating?: boolean;
}

interface Palette {
  base: number;
  light: number;
  glow: number;
}

interface LabelEntry {
  label: Text;
  army: number;
  tier: number;
  /** True while the pooled numeral uses the dim remembered-intel style. */
  intel: boolean;
  /** Horizontal fit scale last applied (≤ 1 for signed / 初-prefixed captions). */
  scale: number;
}

interface TopFiveCandidate {
  idx: number;
  x: number;
  y: number;
  army: number;
}

interface TopFiveEntry extends TopFiveCandidate {
  /** Stable for this DisplayObject's whole lifetime, independent of its tile. */
  id: number;
  container: Container;
  graphics: Graphics;
  leaderGraphics: Graphics;
  text: Text;
  metrics: OverviewLabelMetrics;
  /** Last observed one-step movement of the represented stack. */
  travelDirX: number;
  travelDirY: number;
  /** Whether this object is its proximity cluster's one visible card. */
  shown: boolean;
  /** Extra tracked stacks folded into this card's "+N" suffix. */
  mergeCount: number;
  /** Desired offset from the live screen anchor to the smooth label centre. */
  offsetX: number;
  offsetY: number;
  /** Damped screen-space position/velocity; never scaled with the world. */
  labelX: number;
  labelY: number;
  velocityX: number;
  velocityY: number;
  anchorX: number;
  anchorY: number;
  positionInitialized: boolean;
  target: boolean;
  alpha: number;
}

interface TopFiveSlotEvaluation {
  offsetX: number;
  offsetY: number;
  anchorX: number;
  anchorY: number;
  labelX: number;
  labelY: number;
  leaderEndX: number;
  leaderEndY: number;
  staticPenalty: number;
  labelWidth: number;
  labelHeight: number;
}

interface TopFiveFeatureRect {
  x: number;
  y: number;
  halfW: number;
  halfH: number;
  weight: number;
  important: boolean;
}

interface BlockedAnimation {
  from: Position;
  to: Position;
  reason: 'repelled' | 'blocked';
  startedAt: number;
  duration: number;
}

interface BoundaryRun {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  ownerId: number;
  side: 'top' | 'right' | 'bottom' | 'left';
}

interface ContourEdge {
  ax: number;
  ay: number;
  bx: number;
  by: number;
}

interface ContourPath {
  ownerId: number;
  closed: boolean;
  raw: Array<{ x: number; y: number }>;
  inset: Array<{ x: number; y: number }>;
}

type CameraMode = 'follow' | 'snap';

export const TILE_SIZE = 48;
const MIN_ZOOM = MIN_BOARD_ZOOM;
const MAX_ZOOM = MAX_BOARD_ZOOM;

// The board deliberately settles into a single neutral navy field. The DOM
// HUD keeps its own accents; the canvas no longer adds coloured fog washes or
// glowing frames behind the map.
// Beyond the chart is a deeper, contentless abyss. The rim layer uses a
// screen-constant hairline and ruler ticks to say "the known world ends here",
// never to imply another playable region or a loading failure.
const CANVAS_BACKGROUND = 0x010409;
const WORLD_EDGE_COLOR = 0x7897b5;
const WORLD_OUTER_EDGE_COLOR = 0x3d5875;
const WORLD_TICK_COLOR = 0x35506b;
// Three legible knowledge levels without inventing any hidden information:
// unseen fog is an almost-black empty chart, remembered terrain outside
// current sight is a subdued slate memory, and currently lit neutral ground is
// clearly lifted slate with a fine lattice. The gaps are intentionally much
// larger than the old background/plate pair, so an empty KNOWN cell can never
// be mistaken for unexplored fog at a glance.
const MAP_BACKGROUND = 0x030a16;
const MAP_MINOR_GRID = 0x11243a;
const MAP_MAJOR_GRID = 0x264561;
const NEUTRAL_PLATE = 0x192e47;
const NEUTRAL_LANDMARK_PLATE = 0x1c334e;
const MOUNTAIN_PLATE = 0x12253c;
const REMEMBERED_PLATE = 0x0f2034;
const REMEMBERED_LANDMARK_PLATE = 0x12243c;
const REMEMBERED_MOUNTAIN_PLATE = 0x0d1c30;
const REMEMBERED_GLYPH_ALPHA = 0.36;
// Ocean = custom-map sea. It is passable and can be occupied by troops, but it
// is never territory: no fill, contour, income or bloom. Both water states are
// a saturated teal-blue slab that sits lighter than same-tier land. Remembered
// sea stays clearly darker than live water. Unoccupied water carries no owner
// tint or numeral; an occupied tile keeps this plate + waves and adds only a
// quiet owner wash, inner keyline and live troop number.
const OCEAN_PLATE = 0x103858;
const REMEMBERED_OCEAN_PLATE = 0x0a2b47;
const OCEAN_WAVE_COLOR = 0x4a97b8;
const OCEAN_REMEMBERED_WAVE_COLOR = 0x3d86a4;
const OCEAN_WAVE_ALPHA = 0.46;
const OCEAN_REMEMBERED_WAVE_ALPHA = 0.34;
const OCEAN_WAVE_WIDTH = 1.5;

// Neutral = custom-map stationary garrison on ordinary land (never a city, no
// income, no owner, no bloom). It gets its own cool indigo plate and a steel
// shield emblem so it cannot be confused with a warm City skyline, a mountain
// or teal Ocean. The shield is drawn in the lower band when a numeral sits on
// top, mirroring the compact City layout.
const NEUTRAL_GUARD_PLATE = 0x1e2140;
const REMEMBERED_GUARD_PLATE = 0x13162c;
const GUARD_SHIELD_DARK = 0x394878;
const GUARD_SHIELD_FILL = 0x5969a4;
const GUARD_SHIELD_LIGHT = 0xd7def8;
const GUARD_SHIELD_OUTLINE = 0xaebbea;
const BORDER_GUTTER_COLOR = 0x040b15;
const BORDER_GUTTER_WIDTH = 5.2;
const BORDER_WIDTH = 2;
const BORDER_INSET = 2;

// Full tile numerals stay readable until the view becomes a strategic
// overview. The two smoothsteps overlap: as the numeral field fades out, the
// fixed-size local top-five annotations fade in.
const NUMBER_LOD_HIDDEN_ZOOM = 0.44;
const NUMBER_LOD_FULL_ZOOM = 0.6;
const TOP5_LOD_FULL_ZOOM = 0.44;
const TOP5_LOD_HIDDEN_ZOOM = 0.52;
const OVERVIEW_GLYPH_START_ZOOM = 0.47;
const OVERVIEW_GLYPH_END_ZOOM = 0.4;

const NUMBER_TIERS: ReadonlyArray<{ maxExclusive: number; fontSize: number; stroke: number }> = [
  { maxExclusive: 100, fontSize: 14, stroke: 1.15 },
  { maxExclusive: 1000, fontSize: 16, stroke: 1.25 },
  { maxExclusive: 10000, fontSize: 18, stroke: 1.35 },
  { maxExclusive: Number.POSITIVE_INFINITY, fontSize: 20.5, stroke: 1.5 },
];
const NUMBER_STROKE_COLOR = 0x061322;
const NUMBER_LABEL_Y_OFFSET = 0.4;
const NUMBER_ON_ICON_Y = 15.5;
// Preset-map intel: a remembered City's or Neutral garrison's static starting
// army is a memory fact, not a live army. Its pooled numeral reads `初777`
// (live armies stay bare `777`) in a cool slate fill at alpha 0.56 (live white
// numerals are opaque), clearly weaker than any currently visible army. The
// 初 prefix and a possible minus sign widen the caption, so intel uses
// slightly smaller per-tier font sizes and syncTileNumber further scales any
// long caption (e.g. `初-9999`, the signed contract range is -9999..9999) to
// stay centred inside the 48px tile and above the compact icon. Zoom LOD on
// numbersLayer is unchanged.
const INTEL_NUMBER_FILL = 0xb9cee4;
const INTEL_NUMBER_STROKE = 0x081522;
const INTEL_NUMBER_ALPHA = 0.56;
const INTEL_NUMBER_FONT_SIZES = [14, 15, 14, 14] as const;

const TOP5_COUNT = 5;
const TOP5_HYSTERESIS = 0.03;
const TOP5_FADE_MS = 180;
const TOP5_ANCHOR_SIZE = 6.4;
const TOP5_ANCHOR_STROKE = 2;
const TOP5_PILL_FILL = 0x071423;
const TOP5_LABEL_CLEARANCE = 4;
const TOP5_SCREEN_MARGIN = 10;
const TOP5_SPRING_OMEGA = 22;
const TOP5_SPRING_ZETA = 0.92;
const TOP5_MAX_STEP_SECONDS = 0.05;
const TOP5_ANCHOR_SAFE_PAD = 4;
const TOP5_CONFLICT_CHECK_MS = 85;
const TOP5_CONFLICT_PERSIST_MS = 150;
const TOP5_REPLAN_COOLDOWN_MS = 300;
const TOP5_REPLAN_ZOOM_RATIO = 0.13;
// Sixteen screen-space callouts: a 60 px primary ring and a 68 px outer ring,
// both with four cardinal and four diagonal directions. The radii move cards
// off the tiny territory cluster into the quiet surrounding field; collision
// scoring still decides the final direction. These are candidates, not ranks.
const TOP5_LABEL_OFFSETS: ReadonlyArray<{
  x: number;
  y: number;
}> = [
  { x: 60, y: 0 },
  { x: -60, y: 0 },
  { x: 0, y: 60 },
  { x: 0, y: -60 },
  { x: 42.4, y: -42.4 },
  { x: 42.4, y: 42.4 },
  { x: -42.4, y: -42.4 },
  { x: -42.4, y: 42.4 },
  { x: 68, y: 0 },
  { x: -68, y: 0 },
  { x: 0, y: 68 },
  { x: 0, y: -68 },
  { x: 48.1, y: -48.1 },
  { x: 48.1, y: 48.1 },
  { x: -48.1, y: -48.1 },
  { x: -48.1, y: 48.1 },
];
// These are escape-only candidates. They cost extra radial preference points,
// so ordinary screen-centre use stays on the 60/68 px rings. When panning
// pins the whole cluster into a screen corner, longer inward slots let cards
// leave the anchor field without covering a marker or being clipped by HUD
// safety margins. They are still real spring targets, never teleports.
const TOP5_ESCAPE_RADII: ReadonlyArray<number> = [96, 124, 152];
const TOP5_ESCAPE_DIRECTIONS: ReadonlyArray<{ x: number; y: number }> = Array.from(
  { length: 16 },
  (_, index) => {
    const angle = (index * Math.PI * 2) / 16;
    return { x: Math.cos(angle), y: Math.sin(angle) };
  },
);
const TOP5_ESCAPE_OFFSETS: ReadonlyArray<{ x: number; y: number }> = TOP5_ESCAPE_RADII
  .flatMap((radius) => TOP5_ESCAPE_DIRECTIONS.map((direction) => ({
    x: direction.x * radius,
    y: direction.y * radius,
  })));
const BLOOM_MIN_ARMY = 8;
const BLOOM_MAX_ARMY = 3000;
const BLOOM_COMPONENT_MAX_WEIGHT = 0.7;
// Halo: lighter, reaches farther and changes more smoothly. The screen radius
// grows 26 → 66 px with strength; the world-space clamp 8..64 stops it from
// swallowing the map at overview zoom or collapsing at close zoom. The
// per-emitter peak was lowered (0.30 → 0.17) while the reach grew, and the
// radial profile uses 16 segments. With sample spacing R/5 the boundary line
// integral of emitter alpha is peak·(4R/3)/spacing = 0.17·20/3 ≈ 1.13 at any
// reach (old: 0.30·20/3 = 2.0), so edges read wider and softer, never brighter.
const BLOOM_SCREEN_REACH_BASE = 26;
const BLOOM_SCREEN_REACH_GAIN = 40;
const BLOOM_MIN_REACH = 8;
const BLOOM_MAX_REACH = 64;
const BLOOM_MIN_DRAW = 0.02;
const BLOOM_TAU_SECONDS = 0.14;
// The halo is a field of soft circular emitters along the OUTER silhouette,
// not stroked bands offset from every tile edge. Each emitter's alpha follows
// (1 - r/R)^2 in every direction, so corners spread round and there is no
// parallel bright stripe to read as an outline. Sampling density is chosen
// relative to R, which keeps the accumulated boundary brightness stable.
const BLOOM_TEXTURE_SIZE = 1024;
const BLOOM_RADIAL_PEAK = 0.17;
const BLOOM_RADIAL_STEPS = 16;
const BLOOM_SAMPLE_MIN = 3.5;
const BLOOM_SAMPLE_MAX = 16;
const BLOOM_SAMPLE_REACH_DIVISOR = 5;
const BLOOM_EMIT_AXIS = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;
const TERRITORY_INNER_SHADE_BANDS: ReadonlyArray<{ width: number; alpha: number }> = [
  { width: 24, alpha: 0.02 },
  { width: 16, alpha: 0.028 },
  { width: 8, alpha: 0.035 },
];
const TERRITORY_INNER_SHADE_COLOR = 0x020813;

const PATH_OUTLINE_WIDTH = 5.4;
const PATH_WIDTH = 3;
const PATH_OUTLINE_COLOR = 0x030a14;
const PATH_GRADIENT_COLOR = 0xffffff;
const PATH_GRADIENT_PIXEL_STEP = 6;
const PATH_END_RING_RADIUS = 12.5;

const NEUTRAL_PALETTE: Palette = {
  base: 0x1a2d47,
  light: 0x8ca9c9,
  glow: 0x6f8dab,
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function smoothstep(value: number): number {
  const t = clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
}

function parseHexColor(value: string | undefined, fallback = 0x22d3ee): number {
  if (!value) return fallback;
  const normalized = value.trim().replace(/^#/, '');
  if (!/^[0-9a-f]{6}$/i.test(normalized)) return fallback;
  return Number.parseInt(normalized, 16);
}

function mixColor(a: number, b: number, amount: number): number {
  const ar = (a >> 16) & 0xff;
  const ag = (a >> 8) & 0xff;
  const ab = a & 0xff;
  const br = (b >> 16) & 0xff;
  const bg = (b >> 8) & 0xff;
  const bb = b & 0xff;
  const r = Math.round(ar + (br - ar) * amount);
  const g = Math.round(ag + (bg - ag) * amount);
  const bl = Math.round(ab + (bb - ab) * amount);
  return (r << 16) | (g << 8) | bl;
}

function scaleColor(color: number, factor: number): number {
  const r = (color >> 16) & 0xff;
  const g = (color >> 8) & 0xff;
  const b = color & 0xff;
  const sr = clamp(Math.round(r * factor), 0, 255);
  const sg = clamp(Math.round(g * factor), 0, 255);
  const sb = clamp(Math.round(b * factor), 0, 255);
  return (sr << 16) | (sg << 8) | sb;
}

function makePalette(rawBase: number): Palette {
  // Territory is one continuous block of the team colour darkened 11% by
  // scaling all channels, which preserves the hue far better than washing it
  // toward navy. Bloom stays saturated and in the same colour family too.
  const base = scaleColor(rawBase, 0.89);
  const light = mixColor(rawBase, 0xf6fbff, 0.46);
  const glow = mixColor(rawBase, 0xffffff, 0.12);
  return { base, light, glow };
}

function topFiveLeaderAttach(
  offset: { x: number; y: number },
  width: number,
  height: number,
  radius: number,
): { x: number; y: number } {
  const left = offset.x - width / 2;
  const right = offset.x + width / 2;
  const top = offset.y - height / 2;
  const bottom = offset.y + height / 2;
  const nearestX = clamp(0, left, right);
  const nearestY = clamp(0, top, bottom);
  const onSide = nearestX === left || nearestX === right;
  const onTopBottom = nearestY === top || nearestY === bottom;
  if (!onSide || !onTopBottom) return { x: nearestX, y: nearestY };
  const cornerX = nearestX === left ? left + radius : right - radius;
  const cornerY = nearestY === top ? top + radius : bottom - radius;
  const length = Math.hypot(cornerX, cornerY);
  if (length <= 0) return { x: nearestX, y: nearestY };
  return {
    x: cornerX - (cornerX / length) * radius,
    y: cornerY - (cornerY / length) * radius,
  };
}

function rectOverlapArea(
  ax: number,
  ay: number,
  ahw: number,
  ahh: number,
  bx: number,
  by: number,
  bhw: number,
  bhh: number,
): number {
  const overlapX = Math.min(ax + ahw, bx + bhw) - Math.max(ax - ahw, bx - bhw);
  if (overlapX <= 0) return 0;
  const overlapY = Math.min(ay + ahh, by + bhh) - Math.max(ay - ahh, by - bhh);
  return overlapY > 0 ? overlapX * overlapY : 0;
}

function segmentsCross(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): boolean {
  const cross = (px: number, py: number, qx: number, qy: number, rx: number, ry: number): number =>
    (qx - px) * (ry - py) - (qy - py) * (rx - px);
  const abC = cross(ax, ay, bx, by, cx, cy);
  const abD = cross(ax, ay, bx, by, dx, dy);
  const cdA = cross(cx, cy, dx, dy, ax, ay);
  const cdB = cross(cx, cy, dx, dy, bx, by);
  return ((abC > 0.001 && abD < -0.001) || (abC < -0.001 && abD > 0.001))
    && ((cdA > 0.001 && cdB < -0.001) || (cdA < -0.001 && cdB > 0.001));
}

function distanceToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared <= 0.0001) return Math.hypot(px - ax, py - ay);
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / lengthSquared, 0, 1);
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

function segmentIntersectsRect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  halfW: number,
  halfH: number,
): boolean {
  const left = cx - halfW;
  const right = cx + halfW;
  const top = cy - halfH;
  const bottom = cy + halfH;
  if (
    (ax >= left && ax <= right && ay >= top && ay <= bottom)
    || (bx >= left && bx <= right && by >= top && by <= bottom)
  ) return true;
  return segmentsCross(ax, ay, bx, by, left, top, right, top)
    || segmentsCross(ax, ay, bx, by, right, top, right, bottom)
    || segmentsCross(ax, ay, bx, by, right, bottom, left, bottom)
    || segmentsCross(ax, ay, bx, by, left, bottom, left, top);
}

function numberTierFor(army: number): number {
  const magnitude = Math.abs(army);
  for (let index = 0; index < NUMBER_TIERS.length; index += 1) {
    if (magnitude < NUMBER_TIERS[index].maxExclusive) return index;
  }
  return NUMBER_TIERS.length - 1;
}

export class PixiBoard {
  private readonly app: Application;
  private readonly world = new Container();
  private readonly backdropLayer = new Graphics();
  private readonly worldRimLayer = new Graphics();
  private readonly terrainLayer = new Graphics();
  private readonly memoryGlyphLayer = new Graphics();
  private readonly glyphLayer = new Graphics();
  private readonly territoryLayer = new Graphics();
  private readonly bloomLayer = new Container();
  private readonly bloomMask = new Graphics();
  private readonly bloomCanvas: HTMLCanvasElement;
  private readonly bloomOwnerCanvas: HTMLCanvasElement;
  private readonly bloomTexture: Texture;
  private readonly bloomSprite: Sprite;
  private readonly pathLayer = new Graphics();
  private readonly selectionLayer = new Graphics();
  private readonly ambientLayer = new Graphics();
  private readonly numbersLayer = new Container();
  private readonly effectsLayer = new Graphics();
  // Added to the stage rather than to `world`, so the labels keep a constant
  // screen size and never inherit the camera zoom.
  private readonly topFiveLayer = new Container();
  private readonly topFiveLeaderLayer = new Container();
  private readonly topFiveCardLayer = new Container();

  private readonly numberPool = new Map<number, LabelEntry>();
  /** Keyed by a persistent label id, never by a tile index. */
  private readonly topFiveEntries = new Map<number, TopFiveEntry>();
  /** Authoritative one/multi-step destination per tracked card, from move events. */
  private readonly pendingTopFiveMoves = new Map<number, Position>();
  private readonly paletteCache = new Map<number, Palette>();
  private readonly scheduler = new EffectScheduler();
  private readonly resizeObserver: ResizeObserver;
  private readonly unsubscribeEffects: () => void;
  private readonly numberStyles: TextStyle[];
  private readonly intelNumberStyles: TextStyle[];
  private readonly topFiveTextStyles: TextStyle[];
  private nextTopFiveId = 1;

  private state: BoardGameState | null = null;
  private localPlayerId: number;
  private onTileClick?: (x: number, y: number) => void;
  private readonly fitMapOnStart: boolean;
  /** True while the preset opening fit framing is still in charge of resize. */
  private fitMapActive = false;
  /** Spectating: keep the internal focus, draw no frame, never apply the selection clamp. */
  private spectating: boolean;
  /** User navigation/view interaction has armed the 50%×50% selection clamp. */
  private selectionClampArmed = false;
  private selection: Position | null = null;
  private plannedPath: MoveStep[] = [];
  private blockedAnimation: BlockedAnimation | null = null;
  private backdropKey = '';
  private initialized = false;

  private bloomIntensity = new Float32Array(0);
  private bloomIntensityTarget = new Float32Array(0);
  private bloomRgb = new Float32Array(0);
  private bloomRgbTarget = new Float32Array(0);
  private bloomDirty = true;
  private bloomRenderedZoom = -1;

  private topFiveLayoutDirty = true;
  private topFiveWasVisible = false;
  private topFivePlanZoom = 1;
  private topFiveLastPlanAt = -10000;
  private topFiveLastConflictCheck = -10000;
  private topFiveConflictMs = 0;

  /**
   * VIRTUAL camera target (world px). While a pointer is held it follows the
   * pointer's relative delta only; otherwise it is clamped so the selection
   * box fits the centred 50%×50% virtual window. That clamp jumps this value,
   * never the real camera.
   */
  private virtualTarget = { x: 0, y: 0 };
  /**
   * REAL rendered camera. x/y are the "real target": each frame they mix 4%
   * toward virtualTarget (see advanceCamera). zoom is the rendered zoom.
   */
  private camera = { x: 0, y: 0, zoom: 1 };
  /** Independent zoom goal (C two-stop tiers / wheel / ±). */
  private zoomTarget = 1;
  private pointerId: number | null = null;
  private pointerStart = { x: 0, y: 0 };
  /** Every pointer currently pressed on the canvas (disables the selection clamp). */
  private readonly heldPointers = new Set<number>();
  private pointerDragging = false;
  /** Virtual target captured at pointerdown; drag applies the relative diff. */
  private dragVirtualStart = { x: 0, y: 0 };
  private dragZoom = 1;
  private shakeStartedAt = -10000;
  private shakeAmplitude = 0;
  private shakeDirectionX = 0;
  private shakeDirectionY = 0;
  private rimRenderedZoom = -1;

  constructor(
    private readonly container: HTMLElement,
    options: PixiBoardOptions,
  ) {
    this.localPlayerId = options.localPlayerId;
    this.onTileClick = options.onTileClick;
    this.fitMapOnStart = options.fitMapOnStart === true;
    this.spectating = options.spectating === true;
    this.bloomCanvas = document.createElement('canvas');
    this.bloomCanvas.width = BLOOM_TEXTURE_SIZE;
    this.bloomCanvas.height = BLOOM_TEXTURE_SIZE;
    this.bloomOwnerCanvas = document.createElement('canvas');
    this.bloomOwnerCanvas.width = BLOOM_TEXTURE_SIZE;
    this.bloomOwnerCanvas.height = BLOOM_TEXTURE_SIZE;
    this.bloomTexture = Texture.from(this.bloomCanvas);
    this.bloomSprite = new Sprite(this.bloomTexture);
    this.bloomSprite.visible = false;
    this.bloomLayer.addChild(this.bloomSprite);
    this.memoryGlyphLayer.alpha = REMEMBERED_GLYPH_ALPHA;

    this.app = new Application({
      resizeTo: container,
      background: CANVAS_BACKGROUND,
      backgroundAlpha: 1,
      antialias: true,
      autoDensity: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
    });
    const view = this.app.view as HTMLCanvasElement;
    view.style.display = 'block';
    view.style.width = '100%';
    view.style.height = '100%';
    view.style.touchAction = 'none';
    view.style.cursor = 'grab';
    view.setAttribute('aria-label', '战场地图');
    view.setAttribute('role', 'application');
    container.appendChild(view);

    this.numberStyles = NUMBER_TIERS.map((tier) => new TextStyle({
      fontFamily: 'Bahnschrift, "Segoe UI", "Microsoft YaHei", sans-serif',
      fontSize: tier.fontSize,
      fontWeight: '700',
      fill: 0xf7fbff,
      stroke: NUMBER_STROKE_COLOR,
      strokeThickness: tier.stroke,
      align: 'center',
      lineJoin: 'round',
    }));
    // Muted fill + slightly smaller tier sizes so `初9999` fits the 48px tile;
    // stroke tiers and zoom LOD match live numerals.
    this.intelNumberStyles = NUMBER_TIERS.map((tier, index) => new TextStyle({
      fontFamily: 'Bahnschrift, "Segoe UI", "Microsoft YaHei", sans-serif',
      fontSize: INTEL_NUMBER_FONT_SIZES[index] ?? tier.fontSize,
      fontWeight: '700',
      fill: INTEL_NUMBER_FILL,
      stroke: INTEL_NUMBER_STROKE,
      strokeThickness: tier.stroke,
      align: 'center',
      lineJoin: 'round',
    }));
    this.topFiveTextStyles = OVERVIEW_LABEL_TIERS.map((tier) => new TextStyle({
      fontFamily: 'Bahnschrift, "Segoe UI", "Microsoft YaHei", sans-serif',
      fontSize: tier.fontSize,
      fontWeight: '700',
      fill: 0xf5f9ff,
      stroke: NUMBER_STROKE_COLOR,
      strokeThickness: 1.15,
      align: 'center',
      lineJoin: 'round',
    }));

    // Readability order: land -> glyphs -> outline -> radial external bloom ->
    // order/selection -> transient focus feedback -> numerals -> effects.
    // The crisp geometry mask below removes any filtered bleed into fog or
    // back into a territory interior, so a halo can never imply a hidden tile.
    this.world.addChild(
      this.backdropLayer,
      this.terrainLayer,
      this.memoryGlyphLayer,
      this.glyphLayer,
      this.territoryLayer,
      this.bloomLayer,
      this.pathLayer,
      this.selectionLayer,
      this.ambientLayer,
      this.numbersLayer,
      this.effectsLayer,
      // Above fill/bloom so the rim remains a crisp edge even where a bright
      // territory halo spills past the last tile. Its outer half never covers
      // playable cells; ticks and outer hairline live entirely in the abyss.
      this.worldRimLayer,
      this.bloomMask,
    );
    this.bloomLayer.mask = this.bloomMask;
    this.bloomMask.renderable = false;
    this.topFiveLayer.addChild(this.topFiveLeaderLayer, this.topFiveCardLayer);
    this.app.stage.addChild(this.world, this.topFiveLayer);
    // It becomes visible only through updateDetailLevel at overview zoom.
    this.topFiveLayer.visible = false;
    this.topFiveLayer.alpha = 0;

    this.app.ticker.add(this.onFrame);
    this.unsubscribeEffects = onGameEvents((events) => {
      this.rememberTopFiveMoves(events);
      this.scheduler.enqueue(events, {
        colorForPlayer: (playerId) => this.getPlayerColorNumber(playerId),
      });
    });

    view.addEventListener('pointerdown', this.handlePointerDown);
    view.addEventListener('pointermove', this.handlePointerMove);
    view.addEventListener('pointerup', this.handlePointerUp);
    view.addEventListener('pointercancel', this.handlePointerCancel);
    view.addEventListener('lostpointercapture', this.handleLostPointerCapture);
    view.addEventListener('wheel', this.handleWheel, { passive: false });
    view.addEventListener('contextmenu', this.handleContextMenu);
    // Pointer capture normally delivers up/cancel to the canvas. These window
    // fallbacks end a gesture that somehow lost capture so a stuck "held"
    // state can never disable edge-follow forever.
    window.addEventListener('pointerup', this.handleWindowPointerEnd);
    window.addEventListener('pointercancel', this.handleWindowPointerEnd);
    window.addEventListener('blur', this.handleWindowBlur);

    this.resizeObserver = new ResizeObserver(() => {
      this.handleResize();
    });
    this.resizeObserver.observe(container);
  }

  /**
   * Resolved local move events arrive before the matching React snapshot is
   * painted. Remember where an existing tracked stack went, so reconciliation
   * can carry the same DisplayObject instead of guessing from falling army
   * numbers (income can already have refilled the vacated tile).
   */
  private rememberTopFiveMoves(events: GameEvent[]): void {
    for (const event of events) {
      if (
        event.type !== 'moveResolved'
        || event.playerId !== this.localPlayerId
        || (event.result !== 'moved' && event.result !== 'captured')
      ) continue;
      const entry = [...this.topFiveEntries.values()].find((tracked) => {
        if (!tracked.target) return false;
        const pending = this.pendingTopFiveMoves.get(tracked.id);
        const x = pending?.x ?? tracked.x;
        const y = pending?.y ?? tracked.y;
        return x === event.from.x && y === event.from.y;
      });
      if (entry) this.pendingTopFiveMoves.set(entry.id, { ...event.to });
    }
  }

  updateState(state: BoardGameState): void {
    this.state = state;
    this.updateBloomTargets(state);
    this.redraw();
    this.reconcileTopFive(state);

    if (!this.initialized) {
      this.initialized = true;
      if (this.fitMapOnStart) {
        // Preset maps open on the whole remembered world: snap to its centre
        // at the fit zoom. GameView seeds the selection without following, so
        // this framing survives until the player deliberately zooms, drags,
        // presses C or navigates the selection box beyond the centred 50%
        // virtual window.
        this.fitMapActive = true;
        this.snapFitMap(state);
      } else {
        const base = this.findOwnBase(state, this.localPlayerId)
          ?? this.findOwnBase(state, state.players[0]?.id ?? this.localPlayerId)
          ?? { x: Math.floor(state.width / 2), y: Math.floor(state.height / 2) };
        const zoom = this.defaultZoom();
        this.camera.zoom = zoom;
        this.zoomTarget = zoom;
        this.focusOn(base.x, base.y, 'snap');
      }
      this.redrawSelection();
    }
  }

  setLocalPlayerId(playerId: number): void {
    this.localPlayerId = playerId;
    this.clearTopFive();
    this.redraw();
    if (this.state) this.reconcileTopFive(this.state);
  }

  /**
   * Update the selected tile. `armSelectionClamp` marks direct user navigation
   * (click / arrow / planned step): it arms the 50%×50% window constraint but
   * never moves the camera while the selection box is inside that window.
   * `snap` is reserved for the initial non-preset framing. Receipts and silent
   * plan changes pass neither; an already-armed constraint still applies on
   * subsequent frames.
   */
  setSelected(
    x: number,
    y: number,
    options?: { armSelectionClamp?: boolean; snap?: boolean },
  ): void {
    this.selection = { x, y };
    if (options?.armSelectionClamp) this.selectionClampArmed = true;
    if (options?.snap) {
      this.fitMapActive = false;
      this.focusOn(x, y, 'snap');
    }
    // Inside the window this is a no-op; outside it jumps virtualTarget only.
    this.applySelectionClamp();
    this.redrawSelection();
  }

  setPath(steps: MoveStep[]): void {
    this.plannedPath = steps.map((step) => ({
      seq: step.seq,
      from: { ...step.from },
      to: { ...step.to },
    }));
    this.redrawPath();
    this.redrawSelection();
  }

  /** Bring the camera back to a focus tile without changing its selection. */
  recenter(x: number, y: number, resetZoom = false): void {
    this.fitMapActive = false;
    this.selectionClampArmed = true;
    // virtualTarget jumps to the focus; the real camera mixes toward it.
    this.focusOn(x, y, 'follow');
    if (resetZoom) this.zoomTarget = this.defaultZoom();
    this.applySelectionClamp();
  }

  /**
   * C: set virtualTarget to the focus tile and toggle zoom between the 20%
   * and 80% stops of MIN_ZOOM..MAX_ZOOM. The real camera then mixes 4%/frame
   * toward virtualTarget; zoom keeps the existing exponential zoom easing.
   */
  toggleFocusZoom(x: number, y: number): FocusTier {
    const choice = nextFocusTier(this.camera.zoom, MIN_ZOOM, MAX_ZOOM);
    this.fitMapActive = false;
    this.selectionClampArmed = true;
    this.focusOn(x, y, 'follow');
    this.zoomTarget = choice.zoom;
    this.applySelectionClamp();
    return choice.tier;
  }

  zoomBy(factor: number): void {
    this.fitMapActive = false;
    this.selectionClampArmed = true;
    this.zoomTarget = clamp(this.zoomTarget * factor, MIN_ZOOM, MAX_ZOOM);
  }

  /**
   * Spectating hides the selection frame immediately (including a mid-match
   * elimination) and disables the selection-window clamp. The internal focus
   * stays for C and keyboard navigation; dragging, wheel zoom and C keep
   * working.
   */
  setSpectating(spectating: boolean): void {
    this.spectating = spectating;
    if (!spectating) this.applySelectionClamp();
    this.redrawSelection();
  }

  /**
   * A rejected step must not leave the camera drifting along the speculative
   * route. Aim the smooth follow mix back at the blocked step's source and
   * add one short outward recoil pulse, never a hard cut or a multi-cycle shake.
   */
  focusBlocked(from: Position, to: Position, reason: 'repelled' | 'blocked'): void {
    const now = performance.now();
    const previous = this.blockedAnimation;
    if (
      previous &&
      now - previous.startedAt < 110 &&
      previous.from.x === from.x &&
      previous.from.y === from.y &&
      previous.to.x === to.x &&
      previous.to.y === to.y
    ) {
      return;
    }
    this.blockedAnimation = {
      from: { ...from },
      to: { ...to },
      reason,
      startedAt: now,
      duration: 780,
    };
    this.fitMapActive = false;
    this.selectionClampArmed = true;
    this.selection = { ...from };
    this.focusOn(from.x, from.y, 'follow');
    this.shakeStartedAt = now;
    const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
    this.shakeDirectionX = (to.x - from.x) / length;
    this.shakeDirectionY = (to.y - from.y) / length;
    this.shakeAmplitude = FAILURE_RECOIL_AMPLITUDE[reason];
    this.redrawSelection();
  }

  private getPlayerColorNumber(playerId: number): number {
    if (playerId <= 0) return NEUTRAL_PALETTE.base;
    const player = this.state?.players.find((item) => item.id === playerId);
    return parseHexColor(player?.color);
  }

  private paletteFor(playerId: number): Palette {
    if (playerId <= 0) return NEUTRAL_PALETTE;
    const cached = this.paletteCache.get(playerId);
    if (cached) return cached;
    const player = this.state?.players.find((item) => item.id === playerId);
    const palette = makePalette(parseHexColor(player?.color));
    this.paletteCache.set(playerId, palette);
    return palette;
  }

  private findOwnBase(state: BoardGameState, playerId: number): Position | null {
    for (let y = 0; y < state.height; y += 1) {
      for (let x = 0; x < state.width; x += 1) {
        const idx = y * state.width + x;
        if (state.terrain[idx] === TileType.Base && state.owner[idx] === playerId) {
          return { x, y };
        }
      }
    }
    return null;
  }

  private defaultZoom(): number {
    const width = this.screenWidth();
    const height = this.screenHeight();
    const fit = Math.min(width / (21 * TILE_SIZE), height / (13 * TILE_SIZE));
    const clamped = clamp(fit, 0.68, 1.66);
    return Math.round(clamped * TILE_SIZE) / TILE_SIZE;
  }

  /**
   * Snap to the map's geometric centre at the largest zoom that still shows
   * the whole world (with 6% margin), bounded by the shared MIN_ZOOM floor
   * and the regular default zoom. Used for the preset-map opening framing.
   */
  private snapFitMap(state: BoardGameState): void {
    const zoom = fitMapZoom({
      screenWidth: this.screenWidth(),
      screenHeight: this.screenHeight(),
      mapWidth: state.width,
      mapHeight: state.height,
      tileSize: TILE_SIZE,
      minZoom: MIN_ZOOM,
      maxZoom: this.defaultZoom(),
    });
    this.zoomTarget = zoom;
    this.virtualTarget.x = (state.width / 2) * TILE_SIZE;
    this.virtualTarget.y = (state.height / 2) * TILE_SIZE;
    this.camera.x = this.virtualTarget.x;
    this.camera.y = this.virtualTarget.y;
    this.camera.zoom = zoom;
    this.applyCameraTransform(performance.now());
    this.clampCameraToWorldBounds();
  }

  private screenWidth(): number {
    return Math.max(1, this.app.screen.width || this.container.clientWidth || 1);
  }

  private screenHeight(): number {
    return Math.max(1, this.app.screen.height || this.container.clientHeight || 1);
  }

  // ---------------------------------------------------------------------------
  // Territory and icons
  // ---------------------------------------------------------------------------

  private isTerritoryIndex(state: BoardGameState, idx: number): boolean {
    if (state.visible[idx] !== 1 || state.owner[idx] <= 0) return false;
    const terrain = state.terrain[idx];
    return terrain !== TileType.Unknown
      && terrain !== TileType.Mountain
      && terrain !== TileType.Ocean
      && terrain !== TileType.Neutral;
  }

  private isSameTerritory(state: BoardGameState, x: number, y: number, ownerId: number): boolean {
    if (x < 0 || y < 0 || x >= state.width || y >= state.height) return false;
    const idx = y * state.width + x;
    if (!this.isTerritoryIndex(state, idx)) return false;
    return state.owner[idx] === ownerId;
  }

  /**
   * A hidden or still-unknown cell is fog. Coordinates outside the map are NOT
   * fog: the map edge and the known backdrop are safe to outline.
   */
  private isFogAt(state: BoardGameState, x: number, y: number): boolean {
    if (x < 0 || y < 0 || x >= state.width || y >= state.height) return false;
    const idx = y * state.width + x;
    return state.visible[idx] !== 1 || state.terrain[idx] === TileType.Unknown;
  }

  /**
   * Outline rule: keep the side unless the neighbour is still the same
   * owner's drawn territory. Rival land, neutral ground, cities, mountains,
   * ocean, fog (unseen or merely remembered) and the map edge all receive the
   * smooth continuous contour. Bloom keeps its own stricter fog/rival silence
   * rule (isBloomOuterEdgeAt); contour and light are deliberately independent.
   */
  private shouldOutlineBoundarySide(
    state: BoardGameState,
    x: number,
    y: number,
    ownerId: number,
    dx: number,
    dy: number,
  ): boolean {
    return shouldOutlineOwnedSide(state, ownerId, x, y, dx, dy);
  }

  private redraw(): void {
    if (!this.state) return;
    const state = this.state;
    const { width, height, terrain, owner, army, visible } = state;
    const now = performance.now();

    this.drawBackdrop();
    this.terrainLayer.clear();
    this.memoryGlyphLayer.clear();
    this.glyphLayer.clear();
    this.territoryLayer.clear();

    this.drawTerritoryFills(state);
    const boundaryRuns = this.collectBoundaryRuns(state);
    this.drawTerritoryInnerShade(boundaryRuns);
    const activeNumbers = new Set<number>();

    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const idx = y * width + x;
        const tileType = terrain[idx];
        if (tileType === TileType.Unknown) continue;

        const px = x * TILE_SIZE;
        const py = y * TILE_SIZE;
        if (visible[idx] !== 1) {
          // Explored terrain stays geographically remembered after it leaves
          // sight and is dimmer than live neutral ground: never an owner or
          // bloom. The one stored memory value is preset intel – a City's or
          // Neutral garrison's signed initial army (owner 0) – drawn with the
          // compact icon and a low-brightness `初N` numeral above it.
          this.drawNeutralPlate(px, py, tileType, true);
          if (tileType === TileType.Mountain) {
            this.drawMountainIcon(px, py, this.memoryGlyphLayer);
          } else if (tileType === TileType.City) {
            if (tileNumberKindAt(state, idx) === 'intel') {
              this.drawCompactCityIcon(px, py, NEUTRAL_PALETTE, this.memoryGlyphLayer);
              activeNumbers.add(idx);
              this.syncTileNumber(idx, px, py, tileType, army[idx], true);
            } else {
              this.drawCityIcon(px, py, NEUTRAL_PALETTE, this.memoryGlyphLayer);
            }
          } else if (tileType === TileType.Neutral) {
            if (tileNumberKindAt(state, idx) === 'intel') {
              this.drawCompactNeutralGuardIcon(px, py, this.memoryGlyphLayer);
              activeNumbers.add(idx);
              this.syncTileNumber(idx, px, py, tileType, army[idx], true);
            } else {
              this.drawNeutralGuardIcon(px, py, this.memoryGlyphLayer);
            }
          } else if (tileType === TileType.Base) {
            this.drawBaseIcon(px, py, NEUTRAL_PALETTE, this.memoryGlyphLayer);
          } else if (tileType === TileType.Ocean) {
            this.drawOceanGlyph(px, py, this.memoryGlyphLayer, true);
          }
          continue;
        }
        const tileOwner = owner[idx];
        const tileArmy = army[idx];

        if (!this.isTerritoryIndex(state, idx)) {
          // Mountains are ordinary unowned gaps for every territory visual.
          // Their own darker plate + mountain glyph remain readable, but there
          // is no enclosure recolour or hole-specific light suppression.
          this.drawNeutralPlate(px, py, tileType);
        }

        if (tileType === TileType.Mountain) {
          this.drawMountainIcon(px, py);
        } else if (tileType === TileType.Ocean) {
          // Occupied water stays water: a quiet owner wash + inner keyline sits
          // under the unchanged wave mark, and the live number is drawn by the
          // shared numerals layer below. Never a territory fill, contour or
          // bloom, and never a city/income emblem.
          if (tileOwner > 0 && tileArmy > 0) this.drawOccupiedOceanOverlay(px, py, tileOwner);
          this.drawOceanGlyph(px, py, this.glyphLayer, false);
        } else if (tileType === TileType.City) {
          const palette = tileOwner > 0 ? this.paletteFor(tileOwner) : NEUTRAL_PALETTE;
          // A signed garrison (negative or positive) moves the numeral to the
          // top band and uses the compact skyline so the number never covers it.
          if (tileArmy !== 0) this.drawCompactCityIcon(px, py, palette);
          else this.drawCityIcon(px, py, palette);
        } else if (tileType === TileType.Base) {
          const palette = tileOwner > 0 ? this.paletteFor(tileOwner) : NEUTRAL_PALETTE;
          if (tileArmy !== 0) this.drawCompactBaseIcon(px, py, palette);
          else this.drawBaseIcon(px, py, palette);
        } else if (tileType === TileType.Neutral) {
          // A visible Neutral always carries its current garrison numeral
          // (0 / negative included), so it always uses the compact shield.
          if (tileNumberKindAt(state, idx) === 'live') this.drawCompactNeutralGuardIcon(px, py);
          else this.drawNeutralGuardIcon(px, py);
        }

        if (tileNumberKindAt(state, idx) === 'live') {
          activeNumbers.add(idx);
          this.syncTileNumber(idx, px, py, tileType, tileArmy, false);
        }
      }
    }

    this.drawNeutralHairlines(state);
    for (const [idx, entry] of this.numberPool) {
      if (!activeNumbers.has(idx)) entry.label.visible = false;
    }

    this.drawTerritoryLinework(state);
    this.redrawPath();
    this.redrawSelection();
    this.scheduler.render(this.effectsLayer, now, TILE_SIZE);
  }

  /**
   * One pooled Text per tile, updated by whichever state the tile is in now.
   * A tile crossing between live sight and remembered intel reuses the same
   * label: style and alpha switch between live and dim-intel, the text and
   * anchor position are refreshed, and the zoom LOD on numbersLayer continues
   * to apply unchanged. Inactive labels are hidden by the caller's sweep.
   */
  private syncTileNumber(
    idx: number,
    px: number,
    py: number,
    tileType: number,
    tileArmy: number,
    intel: boolean,
  ): void {
    let entry = this.numberPool.get(idx);
    if (!entry) {
      const label = new Text('', intel ? this.intelNumberStyles[0] : this.numberStyles[0]);
      label.anchor.set(0.5);
      label.resolution = 2;
      this.numbersLayer.addChild(label);
      entry = { label, army: -1, tier: -1, intel, scale: 1 };
      this.numberPool.set(idx, entry);
    }
    const tier = numberTierFor(tileArmy);
    let needsFit = false;
    if (entry.tier !== tier || entry.intel !== intel) {
      entry.label.style = (intel ? this.intelNumberStyles : this.numberStyles)[tier];
      entry.tier = tier;
      entry.intel = intel;
      needsFit = true;
    }
    const text = displayArmyNumber(formatArmyNumber(tileArmy), intel ? 'intel' : 'live');
    if (entry.army !== tileArmy || entry.label.text !== text) {
      entry.label.text = text;
      entry.army = tileArmy;
      needsFit = true;
    }
    // Fit signed / 初-prefixed captions inside the 48 px tile. The pure
    // estimate covers font metrics; the measured width (when Pixi has it)
    // catches any remaining overflow. Short labels stay at scale 1.
    if (needsFit) {
      const fontSize = intel
        ? INTEL_NUMBER_FONT_SIZES[tier] ?? NUMBER_TIERS[tier].fontSize
        : NUMBER_TIERS[tier].fontSize;
      let scale = armyNumberScale(text, fontSize);
      entry.label.scale.set(1);
      const measuredWidth = entry.label.width;
      if (Number.isFinite(measuredWidth) && measuredWidth > 0) {
        scale = Math.min(scale, ARMY_NUMBER_MAX_WIDTH / measuredWidth);
      }
      scale = clamp(scale, 0.5, 1);
      entry.label.scale.set(scale);
      entry.scale = scale;
    }
    const hasCompactLandmark = tileType === TileType.Neutral
      || (
        tileArmy !== 0
        && (tileType === TileType.City || tileType === TileType.Base)
      );
    entry.label.position.set(
      px + TILE_SIZE / 2,
      py + (hasCompactLandmark ? NUMBER_ON_ICON_Y : TILE_SIZE / 2 + NUMBER_LABEL_Y_OFFSET),
    );
    entry.label.alpha = intel ? INTEL_NUMBER_ALPHA : 1;
    entry.label.visible = true;
  }

  /** Fill each same-owner horizontal run once. One flat block, never per-tile keycaps. */
  private drawTerritoryFills(state: BoardGameState): void {
    const g = this.terrainLayer;
    for (let y = 0; y < state.height; y += 1) {
      let x = 0;
      while (x < state.width) {
        const idx = y * state.width + x;
        if (!this.isTerritoryIndex(state, idx)) {
          x += 1;
          continue;
        }
        const ownerId = state.owner[idx];
        const startX = x;
        while (x + 1 < state.width) {
          const nextIdx = y * state.width + x + 1;
          if (!this.isTerritoryIndex(state, nextIdx) || state.owner[nextIdx] !== ownerId) break;
          x += 1;
        }
        g.beginFill(this.paletteFor(ownerId).base, 1);
        g.drawRect(
          startX * TILE_SIZE,
          y * TILE_SIZE,
          (x - startX + 1) * TILE_SIZE,
          TILE_SIZE,
        );
        g.endFill();
        x += 1;
      }
    }
  }

  private drawNeutralPlate(px: number, py: number, tileType: number, remembered = false): void {
    const g = this.terrainLayer;
    const landmark = tileType === TileType.City || tileType === TileType.Base;
    const ocean = tileType === TileType.Ocean;
    const guard = tileType === TileType.Neutral;
    const fill = remembered
      ? tileType === TileType.Mountain
        ? REMEMBERED_MOUNTAIN_PLATE
        : ocean
          ? REMEMBERED_OCEAN_PLATE
          : guard
            ? REMEMBERED_GUARD_PLATE
            : landmark ? REMEMBERED_LANDMARK_PLATE : REMEMBERED_PLATE
      : tileType === TileType.Mountain
        ? MOUNTAIN_PLATE
        : ocean
          ? OCEAN_PLATE
          : guard
            ? NEUTRAL_GUARD_PLATE
            : landmark ? NEUTRAL_LANDMARK_PLATE : NEUTRAL_PLATE;
    // Full-cell flat neutral ground: the old inset rounded plates read as
    // leftover keycaps. A very quiet shared hairline is added separately.
    g.beginFill(fill, 1);
    g.drawRect(px, py, TILE_SIZE, TILE_SIZE);
    g.endFill();
  }

  /**
   * A quiet water mark: two rolling crests, a shorter echo and a dying ripple
   * in the lower half of the tile. It is a static terrain cue like the
   * mountain/city glyphs, drawn in water blue only – never an owner colour.
   * Remembered sea uses the same shape with lower alpha over the darker plate.
   */
  private drawOceanGlyph(px: number, py: number, g: Graphics, remembered: boolean): void {
    const color = remembered ? OCEAN_REMEMBERED_WAVE_COLOR : OCEAN_WAVE_COLOR;
    const baseAlpha = remembered ? OCEAN_REMEMBERED_WAVE_ALPHA : OCEAN_WAVE_ALPHA;
    const rows: ReadonlyArray<{
      y: number;
      x0: number;
      x1: number;
      amp: number;
      lobes: number;
      fade: number;
    }> = [
      { y: 17.5, x0: 10, x1: 38, amp: 2.3, lobes: 2, fade: 1 },
      { y: 26.5, x0: 14, x1: 34, amp: 1.9, lobes: 2, fade: 0.76 },
      { y: 34.5, x0: 19, x1: 29, amp: 1.5, lobes: 1, fade: 0.46 },
    ];
    for (const row of rows) {
      const halfLobe = (row.x1 - row.x0) / (row.lobes * 2);
      g.lineStyle({
        width: OCEAN_WAVE_WIDTH,
        color,
        alpha: baseAlpha * row.fade,
        cap: LINE_CAP.ROUND,
        join: LINE_JOIN.ROUND,
      });
      g.moveTo(px + row.x0, py + row.y);
      for (let lobe = 0; lobe < row.lobes; lobe += 1) {
        const sx = px + row.x0 + lobe * halfLobe * 2;
        g.quadraticCurveTo(
          sx + halfLobe * 0.5,
          py + row.y - row.amp * 2,
          sx + halfLobe,
          py + row.y,
        );
        g.quadraticCurveTo(
          sx + halfLobe * 1.5,
          py + row.y + row.amp * 2,
          sx + halfLobe * 2,
          py + row.y,
        );
      }
    }
    g.lineStyle(0);
  }

  /**
   * Quiet ownership cue for an occupied Ocean tile. It is drawn under the
   * waves: a low-alpha owner-colour wash plus a thin inner keyline. The water
   * plate and wave glyph stay untouched, and nothing here joins territory
   * fills, contours, bloom or the Top5 income/stack tracking.
   */
  private drawOccupiedOceanOverlay(px: number, py: number, ownerId: number): void {
    const g = this.glyphLayer;
    const palette = this.paletteFor(ownerId);
    g.beginFill(palette.base, 0.24);
    g.drawRoundedRect(px + 1.5, py + 1.5, TILE_SIZE - 3, TILE_SIZE - 3, 3);
    g.endFill();
    g.lineStyle({
      width: 1.45,
      color: mixColor(palette.light, OCEAN_WAVE_COLOR, 0.3),
      alpha: 0.86,
      join: LINE_JOIN.ROUND,
    });
    g.drawRoundedRect(px + 2.3, py + 2.3, TILE_SIZE - 4.6, TILE_SIZE - 4.6, 3);
    g.lineStyle(0);
  }

  /**
   * Neutral garrison emblem (no numeral): a steel-indigo heater shield with a
   * soldier chevron/spear mark. It is deliberately cool and angular so it can
   * never be mistaken for the warm City skyline, a Mountain or teal Ocean.
   */
  private drawNeutralGuardIcon(
    px: number,
    py: number,
    target: Graphics = this.glyphLayer,
  ): void {
    const g = target;
    const cx = px + TILE_SIZE / 2;
    const top = py + 14;
    const left = cx - 11;
    const right = cx + 11;
    const shoulder = py + 25;
    const bottom = py + 39;
    const outline = [
      left, top, right, top, right, shoulder,
      cx + 7, py + 33, cx, bottom, cx - 7, py + 33, left, shoulder,
    ];
    g.beginFill(GUARD_SHIELD_DARK, 0.96);
    g.drawPolygon(outline);
    g.endFill();
    g.beginFill(GUARD_SHIELD_FILL, 0.95);
    g.drawPolygon([
      left + 2.6, top + 2.6, right - 2.6, top + 2.6, right - 2.6, shoulder - 0.5,
      cx + 5.2, py + 31.2, cx, py + 35.6, cx - 5.2, py + 31.2, left + 2.6, shoulder - 0.5,
    ]);
    g.endFill();
    g.lineStyle({ width: 1.1, color: GUARD_SHIELD_OUTLINE, alpha: 0.62, join: LINE_JOIN.ROUND });
    g.drawPolygon(outline);
    g.lineStyle({
      width: 1.8,
      color: GUARD_SHIELD_LIGHT,
      alpha: 0.92,
      cap: LINE_CAP.ROUND,
      join: LINE_JOIN.ROUND,
    });
    g.moveTo(cx - 5, py + 23.5);
    g.lineTo(cx, py + 19.5);
    g.lineTo(cx + 5, py + 23.5);
    g.moveTo(cx, py + 19.5);
    g.lineTo(cx, py + 30.5);
    g.lineStyle(0);
  }

  /**
   * Compact Neutral shield for the numbered layout: the numeral occupies the
   * upper band (same as numbered City/Base tiles) and this shield sits below
   * it, so a signed `-9999` / `初-9999` label can never cover the emblem.
   */
  private drawCompactNeutralGuardIcon(
    px: number,
    py: number,
    target: Graphics = this.glyphLayer,
  ): void {
    const g = target;
    const cx = px + TILE_SIZE / 2;
    const top = py + 27.5;
    const left = cx - 8.5;
    const right = cx + 8.5;
    g.beginFill(GUARD_SHIELD_DARK, 0.96);
    g.drawPolygon([
      left, top, right, top, right, py + 34,
      cx + 5, py + 40, cx, py + 44, cx - 5, py + 40, left, py + 34,
    ]);
    g.endFill();
    g.beginFill(GUARD_SHIELD_FILL, 0.95);
    g.drawPolygon([
      left + 2, top + 2, right - 2, top + 2, right - 2, py + 33.4,
      cx + 3.7, py + 38.5, cx, py + 41.3, cx - 3.7, py + 38.5, left + 2, py + 33.4,
    ]);
    g.endFill();
    g.lineStyle({
      width: 1.05,
      color: GUARD_SHIELD_LIGHT,
      alpha: 0.85,
      cap: LINE_CAP.ROUND,
      join: LINE_JOIN.ROUND,
    });
    g.moveTo(cx - 3.6, py + 34.2);
    g.lineTo(cx, py + 30.6);
    g.lineTo(cx + 3.6, py + 34.2);
    g.moveTo(cx, py + 30.6);
    g.lineTo(cx, py + 38.2);
    g.lineStyle(0);
  }

  private drawNeutralHairlines(state: BoardGameState): void {
    const g = this.terrainLayer;
    g.lineStyle({ width: 0.65, color: 0x263b54, alpha: 0.26, cap: LINE_CAP.BUTT });
    for (let y = 0; y < state.height; y += 1) {
      for (let x = 0; x < state.width; x += 1) {
        const idx = y * state.width + x;
        if (state.visible[idx] !== 1 || this.isTerritoryIndex(state, idx)) continue;
        if (state.terrain[idx] === TileType.Unknown) continue;
        // Water stays one continuous field: no land lattice is drawn on or
        // against sea tiles; the wave glyph carries the tile rhythm instead.
        if (state.terrain[idx] === TileType.Ocean) continue;
        const px = x * TILE_SIZE;
        const py = y * TILE_SIZE;
        if (x + 1 < state.width) {
          const right = idx + 1;
          if (
            state.visible[right] === 1
            && !this.isTerritoryIndex(state, right)
            && state.terrain[right] !== TileType.Unknown
            && state.terrain[right] !== TileType.Ocean
          ) {
            g.moveTo(px + TILE_SIZE, py);
            g.lineTo(px + TILE_SIZE, py + TILE_SIZE);
          }
        }
        if (y + 1 < state.height) {
          const down = idx + state.width;
          if (
            state.visible[down] === 1
            && !this.isTerritoryIndex(state, down)
            && state.terrain[down] !== TileType.Unknown
            && state.terrain[down] !== TileType.Ocean
          ) {
            g.moveTo(px, py + TILE_SIZE);
            g.lineTo(px + TILE_SIZE, py + TILE_SIZE);
          }
        }
      }
    }
    g.lineStyle(0);
  }

  /**
   * Contract the inner edge of each union block for thickness: three nested
   * butt-ended strips live entirely INSIDE territory, deepest at the contour.
   * Their cumulative alpha is ~8% and they never touch the glyph or number
   * layers. This is per-block shading, not a per-tile keycap gradient.
   */
  private drawTerritoryInnerShade(runs: BoundaryRun[]): void {
    if (runs.length === 0) return;
    const g = this.terrainLayer;
    for (const band of TERRITORY_INNER_SHADE_BANDS) {
      g.lineStyle({
        width: band.width,
        color: TERRITORY_INNER_SHADE_COLOR,
        alpha: band.alpha,
        cap: LINE_CAP.BUTT,
        join: LINE_JOIN.MITER,
      });
      const half = band.width / 2;
      for (const run of runs) {
        if (run.side === 'top') {
          g.moveTo(run.x1, run.y1 + half);
          g.lineTo(run.x2, run.y1 + half);
        } else if (run.side === 'bottom') {
          g.moveTo(run.x1, run.y1 - half);
          g.lineTo(run.x2, run.y1 - half);
        } else if (run.side === 'left') {
          g.moveTo(run.x1 + half, run.y1);
          g.lineTo(run.x1 + half, run.y2);
        } else {
          g.moveTo(run.x1 - half, run.y1);
          g.lineTo(run.x1 - half, run.y2);
        }
      }
    }
    g.lineStyle(0);
  }

  private drawTerritoryLinework(state: BoardGameState): void {
    const g = this.territoryLayer;

    // Hairline tile rhythm inside a block, deliberately much quieter than the
    // contour. It is one dark stroke and never doubles as a bevel or shadow.
    g.lineStyle({ width: 0.65, color: 0x030a14, alpha: 0.18, cap: LINE_CAP.BUTT });
    for (let y = 0; y < state.height; y += 1) {
      for (let x = 0; x < state.width; x += 1) {
        const idx = y * state.width + x;
        if (!this.isTerritoryIndex(state, idx)) continue;
        const ownerId = state.owner[idx];
        const px = x * TILE_SIZE;
        const py = y * TILE_SIZE;
        if (this.isSameTerritory(state, x + 1, y, ownerId)) {
          g.moveTo(px + TILE_SIZE, py);
          g.lineTo(px + TILE_SIZE, py + TILE_SIZE);
        }
        if (this.isSameTerritory(state, x, y + 1, ownerId)) {
          g.moveTo(px, py + TILE_SIZE);
          g.lineTo(px + TILE_SIZE, py + TILE_SIZE);
        }
      }
    }

    const paths = this.collectBoundaryContours(state);
    if (paths.length === 0) {
      g.lineStyle(0);
      return;
    }

    // Trace each owner's union once instead of stroking independent straight
    // runs. A real joined path closes convex/concave corners cleanly, so no
    // dark gutter cap can show through as a black pin. Shared visible borders
    // simply overdraw the same opaque gutter tone.
    for (const path of paths) {
      g.lineStyle({
        width: BORDER_GUTTER_WIDTH,
        color: BORDER_GUTTER_COLOR,
        alpha: 1,
        cap: path.closed ? LINE_CAP.ROUND : LINE_CAP.BUTT,
        join: LINE_JOIN.ROUND,
      });
      this.strokeContourPath(g, path.raw, path.closed);
    }

    // The bright stroke uses the inset union contour: closed loops keep their
    // junctions, while a chain cut by fog is butt-ended exactly at the cut.
    for (const path of paths) {
      g.lineStyle({
        width: BORDER_WIDTH,
        color: this.paletteFor(path.ownerId).light,
        alpha: 0.94,
        cap: path.closed ? LINE_CAP.ROUND : LINE_CAP.BUTT,
        join: LINE_JOIN.ROUND,
      });
      this.strokeContourPath(g, path.inset, path.closed);
    }
    g.lineStyle(0);
  }

  private strokeContourPath(
    g: Graphics,
    points: Array<{ x: number; y: number }>,
    closed: boolean,
  ): void {
    if (points.length === 0) return;
    if (closed) {
      const flat: number[] = [];
      for (const point of points) flat.push(point.x, point.y);
      g.drawPolygon(flat);
      return;
    }
    g.moveTo(points[0].x, points[0].y);
    for (let index = 1; index < points.length; index += 1) {
      g.lineTo(points[index].x, points[index].y);
    }
  }

  /**
   * Build ordered boundary chains per owner from directed lattice edges.
   * Territory is on the right of every edge (clockwise around outer rings),
   * so a rightmost-turn pairing keeps clean rings even where two cells only
   * touch diagonally. Edges continue along fog, memory, non-owned terrain and
   * map borders, so every visible silhouette closes into complete rings.
   */
  private collectBoundaryContours(state: BoardGameState): ContourPath[] {
    const byOwner = new Map<number, ContourEdge[]>();
    const addEdge = (
      ownerId: number,
      ax: number,
      ay: number,
      bx: number,
      by: number,
    ): void => {
      let edges = byOwner.get(ownerId);
      if (!edges) {
        edges = [];
        byOwner.set(ownerId, edges);
      }
      edges.push({ ax, ay, bx, by });
    };

    for (let y = 0; y < state.height; y += 1) {
      for (let x = 0; x < state.width; x += 1) {
        const idx = y * state.width + x;
        if (!this.isTerritoryIndex(state, idx)) continue;
        const ownerId = state.owner[idx];
        if (
          !this.isSameTerritory(state, x, y - 1, ownerId)
          && this.shouldOutlineBoundarySide(state, x, y, ownerId, 0, -1)
        ) addEdge(ownerId, x, y, x + 1, y);
        if (
          !this.isSameTerritory(state, x + 1, y, ownerId)
          && this.shouldOutlineBoundarySide(state, x, y, ownerId, 1, 0)
        ) addEdge(ownerId, x + 1, y, x + 1, y + 1);
        if (
          !this.isSameTerritory(state, x, y + 1, ownerId)
          && this.shouldOutlineBoundarySide(state, x, y, ownerId, 0, 1)
        ) addEdge(ownerId, x + 1, y + 1, x, y + 1);
        if (
          !this.isSameTerritory(state, x - 1, y, ownerId)
          && this.shouldOutlineBoundarySide(state, x, y, ownerId, -1, 0)
        ) addEdge(ownerId, x, y + 1, x, y);
      }
    }

    const paths: ContourPath[] = [];
    for (const [ownerId, edges] of byOwner) {
      paths.push(...this.traceBoundaryContours(ownerId, edges, state.width, state.height));
    }
    return paths;
  }

  private traceBoundaryContours(
    ownerId: number,
    edges: ContourEdge[],
    width: number,
    height: number,
  ): ContourPath[] {
    const stride = width + 1;
    const keyOf = (x: number, y: number): number => y * stride + x;
    const outgoing = new Map<number, ContourEdge[]>();
    const incoming = new Int32Array((width + 1) * (height + 1));
    for (const edge of edges) {
      const start = keyOf(edge.ax, edge.ay);
      let list = outgoing.get(start);
      if (!list) {
        list = [];
        outgoing.set(start, list);
      }
      list.push(edge);
      incoming[keyOf(edge.bx, edge.by)] += 1;
    }

    const used = new Set<ContourEdge>();
    const follow = (first: ContourEdge): ContourEdge[] => {
      const chain: ContourEdge[] = [];
      let current: ContourEdge | null = first;
      while (current && !used.has(current)) {
        used.add(current);
        chain.push(current);
        const candidates = outgoing.get(keyOf(current.bx, current.by));
        if (!candidates) break;
        const inX = current.bx - current.ax;
        const inY = current.by - current.ay;
        let best: ContourEdge | null = null;
        let bestScore = Number.NEGATIVE_INFINITY;
        for (const next of candidates) {
          if (used.has(next)) continue;
          const outX = next.bx - next.ax;
          const outY = next.by - next.ay;
          const cross = inX * outY - inY * outX;
          const dot = inX * outX + inY * outY;
          // At a diagonal pinch prefer keeping to the same cell (right turn).
          const score = cross * 2 + dot;
          if (score > bestScore) {
            bestScore = score;
            best = next;
          }
        }
        current = best;
      }
      return chain;
    };

    const chains: ContourEdge[][] = [];
    for (const edge of edges) {
      if (!used.has(edge) && incoming[keyOf(edge.ax, edge.ay)] === 0) {
        chains.push(follow(edge));
      }
    }
    for (const edge of edges) {
      if (!used.has(edge)) chains.push(follow(edge));
    }

    const result: ContourPath[] = [];
    for (const chain of chains) {
      if (chain.length === 0) continue;
      let ordered = chain;
      let closed = keyOf(chain[chain.length - 1].bx, chain[chain.length - 1].by)
        === keyOf(chain[0].ax, chain[0].ay);
      if (closed) {
        let seam = -1;
        for (let index = 0; index < ordered.length; index += 1) {
          const previous = ordered[(index - 1 + ordered.length) % ordered.length];
          const current = ordered[index];
          if (
            previous.bx - previous.ax !== current.bx - current.ax
            || previous.by - previous.ay !== current.by - current.ay
          ) {
            seam = index;
            break;
          }
        }
        if (seam < 0) closed = false;
        else if (seam > 0) ordered = [...ordered.slice(seam), ...ordered.slice(0, seam)];
      }

      const m = ordered.length;
      const dirs = ordered.map((edge) => ({
        x: edge.bx - edge.ax,
        y: edge.by - edge.ay,
      }));
      const vertices: Array<{ x: number; y: number }> = [{
        x: ordered[0].ax * TILE_SIZE,
        y: ordered[0].ay * TILE_SIZE,
      }];
      for (const edge of ordered) {
        vertices.push({ x: edge.bx * TILE_SIZE, y: edge.by * TILE_SIZE });
      }

      const corners: number[] = [0];
      for (let index = 1; index < m; index += 1) {
        if (
          dirs[index].x !== dirs[index - 1].x
          || dirs[index].y !== dirs[index - 1].y
        ) corners.push(index);
      }
      if (!closed) corners.push(m);

      const raw = corners.map((index) => vertices[index]);
      const inset = corners.map((index) => {
        const point = vertices[index];
        if (closed) {
          const before = dirs[(index - 1 + m) % m];
          const after = dirs[index];
          // For a clockwise ring the interior-right normal is (-dy, dx).
          return {
            x: point.x + (-before.y + -after.y) * BORDER_INSET,
            y: point.y + (before.x + after.x) * BORDER_INSET,
          };
        }
        if (index === 0) {
          const direction = dirs[0];
          return {
            x: point.x - direction.y * BORDER_INSET,
            y: point.y + direction.x * BORDER_INSET,
          };
        }
        if (index === m) {
          const direction = dirs[m - 1];
          return {
            x: point.x - direction.y * BORDER_INSET,
            y: point.y + direction.x * BORDER_INSET,
          };
        }
        const before = dirs[index - 1];
        const after = dirs[index];
        return {
          x: point.x + (-before.y + -after.y) * BORDER_INSET,
          y: point.y + (before.x + after.x) * BORDER_INSET,
        };
      });
      result.push({ ownerId, closed, raw, inset });
    }
    return result;
  }

  private collectBoundaryRuns(state: BoardGameState): BoundaryRun[] {
    const runs: BoundaryRun[] = [];
    const pushRun = (
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      ownerId: number,
      side: BoundaryRun['side'],
    ): void => {
      runs.push({ x1, y1, x2, y2, ownerId, side });
    };

    for (let y = 0; y < state.height; y += 1) {
      let x = 0;
      while (x < state.width) {
        const idx = y * state.width + x;
        const ownerId = state.owner[idx];
        if (
          !this.isTerritoryIndex(state, idx)
          || this.isSameTerritory(state, x, y - 1, ownerId)
          || !this.shouldOutlineBoundarySide(state, x, y, ownerId, 0, -1)
        ) {
          x += 1;
          continue;
        }
        const startX = x;
        while (x + 1 < state.width) {
          const nextIdx = y * state.width + x + 1;
          if (
            !this.isTerritoryIndex(state, nextIdx) ||
            state.owner[nextIdx] !== ownerId ||
            this.isSameTerritory(state, x + 1, y - 1, ownerId) ||
            !this.shouldOutlineBoundarySide(state, x + 1, y, ownerId, 0, -1)
          ) break;
          x += 1;
        }
        pushRun(startX * TILE_SIZE, y * TILE_SIZE, (x + 1) * TILE_SIZE, y * TILE_SIZE, ownerId, 'top');
        x += 1;
      }
    }

    for (let y = 0; y < state.height; y += 1) {
      let x = 0;
      while (x < state.width) {
        const idx = y * state.width + x;
        const ownerId = state.owner[idx];
        if (
          !this.isTerritoryIndex(state, idx)
          || this.isSameTerritory(state, x, y + 1, ownerId)
          || !this.shouldOutlineBoundarySide(state, x, y, ownerId, 0, 1)
        ) {
          x += 1;
          continue;
        }
        const startX = x;
        while (x + 1 < state.width) {
          const nextIdx = y * state.width + x + 1;
          if (
            !this.isTerritoryIndex(state, nextIdx) ||
            state.owner[nextIdx] !== ownerId ||
            this.isSameTerritory(state, x + 1, y + 1, ownerId) ||
            !this.shouldOutlineBoundarySide(state, x + 1, y, ownerId, 0, 1)
          ) break;
          x += 1;
        }
        pushRun(
          startX * TILE_SIZE,
          (y + 1) * TILE_SIZE,
          (x + 1) * TILE_SIZE,
          (y + 1) * TILE_SIZE,
          ownerId,
          'bottom',
        );
        x += 1;
      }
    }

    for (let x = 0; x < state.width; x += 1) {
      let y = 0;
      while (y < state.height) {
        const idx = y * state.width + x;
        const ownerId = state.owner[idx];
        if (
          !this.isTerritoryIndex(state, idx)
          || this.isSameTerritory(state, x - 1, y, ownerId)
          || !this.shouldOutlineBoundarySide(state, x, y, ownerId, -1, 0)
        ) {
          y += 1;
          continue;
        }
        const startY = y;
        while (y + 1 < state.height) {
          const nextIdx = (y + 1) * state.width + x;
          if (
            !this.isTerritoryIndex(state, nextIdx) ||
            state.owner[nextIdx] !== ownerId ||
            this.isSameTerritory(state, x - 1, y + 1, ownerId) ||
            !this.shouldOutlineBoundarySide(state, x, y + 1, ownerId, -1, 0)
          ) break;
          y += 1;
        }
        pushRun(x * TILE_SIZE, startY * TILE_SIZE, x * TILE_SIZE, (y + 1) * TILE_SIZE, ownerId, 'left');
        y += 1;
      }
    }

    for (let x = 0; x < state.width; x += 1) {
      let y = 0;
      while (y < state.height) {
        const idx = y * state.width + x;
        const ownerId = state.owner[idx];
        if (
          !this.isTerritoryIndex(state, idx)
          || this.isSameTerritory(state, x + 1, y, ownerId)
          || !this.shouldOutlineBoundarySide(state, x, y, ownerId, 1, 0)
        ) {
          y += 1;
          continue;
        }
        const startY = y;
        while (y + 1 < state.height) {
          const nextIdx = (y + 1) * state.width + x;
          if (
            !this.isTerritoryIndex(state, nextIdx) ||
            state.owner[nextIdx] !== ownerId ||
            this.isSameTerritory(state, x + 1, y + 1, ownerId) ||
            !this.shouldOutlineBoundarySide(state, x, y + 1, ownerId, 1, 0)
          ) break;
          y += 1;
        }
        pushRun(
          (x + 1) * TILE_SIZE,
          startY * TILE_SIZE,
          (x + 1) * TILE_SIZE,
          (y + 1) * TILE_SIZE,
          ownerId,
          'right',
        );
        y += 1;
      }
    }

    return runs;
  }

  private drawBackdrop(): void {
    const state = this.state;
    if (!state) return;
    const key = `${state.width}x${state.height}`;
    if (this.backdropKey === key) return;
    this.backdropKey = key;

    const mapW = state.width * TILE_SIZE;
    const mapH = state.height * TILE_SIZE;
    const g = this.backdropLayer;
    g.clear();

    g.beginFill(MAP_BACKGROUND, 1);
    g.drawRect(0, 0, mapW, mapH);
    g.endFill();

    g.lineStyle({ width: 1, color: MAP_MINOR_GRID, alpha: 0.3, cap: LINE_CAP.BUTT });
    for (let x = 1; x < state.width; x += 1) {
      g.moveTo(x * TILE_SIZE, 0);
      g.lineTo(x * TILE_SIZE, mapH);
    }
    for (let y = 1; y < state.height; y += 1) {
      g.moveTo(0, y * TILE_SIZE);
      g.lineTo(mapW, y * TILE_SIZE);
    }

    g.lineStyle({ width: 1, color: MAP_MAJOR_GRID, alpha: 0.22, cap: LINE_CAP.BUTT });
    for (let x = 5; x < state.width; x += 5) {
      g.moveTo(x * TILE_SIZE, 0);
      g.lineTo(x * TILE_SIZE, mapH);
    }
    for (let y = 5; y < state.height; y += 5) {
      g.moveTo(0, y * TILE_SIZE);
      g.lineTo(mapW, y * TILE_SIZE);
    }

    g.lineStyle(0);
  }

  /**
   * A finite chart plate floating in the deeper void. The main lip, the
   * separated outer hairline and the sparse ruler ticks keep a constant screen
   * weight and readable ruler lengths at every zoom (so they remain legible in
   * the Top5 overview), while every tick stays anchored to its world tile.
   * The abyss itself stays completely plain: no fog gradient, stars or fake
   * playable grid beyond the last row.
   */
  private ensureWorldRim(): void {
    const state = this.state;
    if (!state) return;
    const zoom = clamp(this.camera.zoom, MIN_ZOOM, MAX_ZOOM);
    if (Math.abs(zoom - this.rimRenderedZoom) < 0.0012) return;
    this.rimRenderedZoom = zoom;
    const mapW = state.width * TILE_SIZE;
    const mapH = state.height * TILE_SIZE;
    const px = 1 / zoom;
    const g = this.worldRimLayer;
    g.clear();

    // Screen-constant lines drawn just outside the playable rectangle. The map
    // fill lives on the layer above, so the inner half can never veil a tile.
    g.lineStyle({ width: 1.4 * px, color: WORLD_EDGE_COLOR, alpha: 0.76, cap: LINE_CAP.BUTT });
    g.drawRect(0, 0, mapW, mapH);
    g.lineStyle({ width: 1.05 * px, color: WORLD_OUTER_EDGE_COLOR, alpha: 0.58, cap: LINE_CAP.BUTT });
    const outerOffset = 7 * px;
    g.drawRect(-outerOffset, -outerOffset, mapW + outerOffset * 2, mapH + outerOffset * 2);

    // Sparse survey ticks: every tile centre gets a short mark, every fifth a
    // longer one. They sit entirely outside the world, never under a tile.
    const tickStart = 11 * px;
    const minor = 5 * px;
    const major = 9 * px;
    for (let x = 0; x < state.width; x += 1) {
      const cx = (x + 0.5) * TILE_SIZE;
      const length = x % 5 === 0 ? major : minor;
      g.lineStyle({
        width: px,
        color: WORLD_TICK_COLOR,
        alpha: x % 5 === 0 ? 0.82 : 0.6,
        cap: LINE_CAP.BUTT,
      });
      g.moveTo(cx, -tickStart);
      g.lineTo(cx, -tickStart - length);
      g.moveTo(cx, mapH + tickStart);
      g.lineTo(cx, mapH + tickStart + length);
    }
    for (let y = 0; y < state.height; y += 1) {
      const cy = (y + 0.5) * TILE_SIZE;
      const length = y % 5 === 0 ? major : minor;
      g.lineStyle({
        width: px,
        color: WORLD_TICK_COLOR,
        alpha: y % 5 === 0 ? 0.82 : 0.6,
        cap: LINE_CAP.BUTT,
      });
      g.moveTo(-tickStart, cy);
      g.lineTo(-tickStart - length, cy);
      g.moveTo(mapW + tickStart, cy);
      g.lineTo(mapW + tickStart + length, cy);
    }
    g.lineStyle(0);
  }

  private drawMountainIcon(px: number, py: number, target: Graphics = this.glyphLayer): void {
    const g = target;
    const cx = px + TILE_SIZE / 2;

    g.beginFill(0x304a71, 0.94);
    g.drawPolygon([cx + 1, py + 11, cx + 17, py + 38, cx + 5, py + 38]);
    g.endFill();
    g.beginFill(0x7493bd, 0.98);
    g.drawPolygon([cx - 18, py + 38, cx + 1, py + 7, cx + 4, py + 38]);
    g.endFill();
    g.beginFill(0x45618b, 0.98);
    g.drawPolygon([cx + 1, py + 7, cx + 17, py + 38, cx + 4, py + 38]);
    g.endFill();
    g.beginFill(0xd9e7f8, 0.96);
    g.drawPolygon([cx + 1, py + 7, cx - 5, py + 19, cx + 0.5, py + 16, cx + 4.5, py + 19]);
    g.endFill();
    g.beginFill(0xabc3e2, 0.94);
    g.drawPolygon([cx + 1, py + 7, cx + 8, py + 19, cx + 4.5, py + 19, cx + 0.5, py + 16]);
    g.endFill();
    g.lineStyle({ width: 0.9, color: 0xdcebff, alpha: 0.2, cap: LINE_CAP.ROUND });
    g.moveTo(cx + 1, py + 8.5);
    g.lineTo(cx + 4, py + 37);
    g.lineStyle(0);
  }

  private drawCityIcon(
    px: number,
    py: number,
    palette: Palette,
    target: Graphics = this.glyphLayer,
  ): void {
    const g = target;
    const cx = px + TILE_SIZE / 2;
    const accent = mixColor(palette.light, 0xf0cd88, 0.55);

    g.beginFill(accent, 0.42);
    g.drawRect(cx - 13, py + 28, 26, 9);
    g.drawRect(cx - 15, py + 22, 6, 12);
    g.drawRect(cx + 9, py + 22, 6, 12);
    g.drawRect(cx - 5, py + 17, 10, 16);
    g.drawRect(cx - 16, py + 20, 8, 2.5);
    g.drawRect(cx + 8, py + 20, 8, 2.5);
    g.drawRect(cx - 7, py + 15, 14, 2.5);
    g.endFill();

    g.lineStyle({ width: 1.1, color: accent, alpha: 0.8, cap: LINE_CAP.BUTT, join: LINE_JOIN.ROUND });
    g.moveTo(cx - 13, py + 36.5);
    g.lineTo(cx - 13, py + 28);
    g.lineTo(cx + 13, py + 28);
    g.lineTo(cx + 13, py + 36.5);
    g.moveTo(cx - 10, py + 28);
    g.lineTo(cx - 10, py + 20);
    g.moveTo(cx + 10, py + 28);
    g.lineTo(cx + 10, py + 20);
    g.lineStyle(0);

    g.beginFill(0xfff0cb, 0.82);
    g.drawRect(cx - 2, py + 25, 4, 8);
    g.drawRect(cx - 12, py + 25, 2.5, 6.5);
    g.drawRect(cx + 9.5, py + 25, 2.5, 6.5);
    g.endFill();
  }

  /**
   * Numbered City/Base tiles move their numerals to the upper half and use a
   * compact skyline / crown in the free lower band, so the icon can no longer
   * disappear behind a 4-6 character army label. `target` lets remembered
   * intel cities draw the same compact skyline on the dim memory glyph layer.
   */
  private drawCompactCityIcon(
    px: number,
    py: number,
    palette: Palette,
    target: Graphics = this.glyphLayer,
  ): void {
    const g = target;
    const cx = px + TILE_SIZE / 2;
    const accent = mixColor(palette.light, 0xffe2a6, 0.64);
    const accentBright = mixColor(accent, 0xffffff, 0.12);
    // M4 asked for a slightly larger, brighter civic mark: ×1.22 about the
    // old baseline, anchored low enough to keep the numeral above it clear.
    const baseY = py + 42.5;

    g.beginFill(accent, 0.93);
    g.drawRect(cx - 15.25, baseY - 6.1, 6.71, 6.1);
    g.drawRect(cx - 7.32, baseY - 13.42, 7.32, 13.42);
    g.drawRect(cx + 1.22, baseY - 9.76, 5.49, 9.76);
    g.drawRect(cx + 7.93, baseY - 4.88, 7.32, 4.88);
    g.drawRect(cx - 8.54, baseY - 15.25, 9.76, 1.83);
    g.endFill();

    // Tiny dark window slits preserve the civic/skyline read of the old icon.
    g.beginFill(0x061322, 0.58);
    g.drawRect(cx - 5.61, baseY - 10.61, 1.34, 2.68);
    g.drawRect(cx - 5.61, baseY - 6.83, 1.34, 2.68);
    g.drawRect(cx - 1.95, baseY - 10.61, 1.34, 2.68);
    g.drawRect(cx - 1.95, baseY - 6.83, 1.34, 2.68);
    g.endFill();

    g.lineStyle({ width: 1.15, color: accentBright, alpha: 0.98, cap: LINE_CAP.BUTT });
    g.moveTo(cx - 15.25, baseY + 0.6);
    g.lineTo(cx + 15.25, baseY + 0.6);
    g.moveTo(cx + 2.93, baseY - 7.93);
    g.lineTo(cx + 2.93, baseY - 2.44);
    g.lineStyle(0);
  }

  private drawCompactBaseIcon(px: number, py: number, palette: Palette): void {
    const g = this.glyphLayer;
    const cx = px + TILE_SIZE / 2;
    const gold = mixColor(
      mixColor(0xffdf9e, palette.light, 0.14),
      0xffffff,
      0.1,
    );
    const bottom = py + 42.5;
    const crown = [
      cx - 13.42, bottom,
      cx - 16.47, py + 30.3,
      cx - 6.1, py + 35.18,
      cx, py + 27.25,
      cx + 6.1, py + 35.18,
      cx + 16.47, py + 30.3,
      cx + 13.42, bottom,
    ];
    g.beginFill(gold, 0.96);
    g.drawPolygon(crown);
    g.drawRect(cx - 13.42, bottom - 1.83, 26.84, 2.44);
    g.endFill();
    g.lineStyle({ width: 0.95, color: 0x06101f, alpha: 0.48, join: LINE_JOIN.ROUND });
    g.drawPolygon(crown);
    g.lineStyle(0);
  }

  private drawBaseIcon(
    px: number,
    py: number,
    palette: Palette,
    target: Graphics = this.glyphLayer,
  ): void {
    const g = target;
    const cx = px + TILE_SIZE / 2;
    const gold = mixColor(0xffdf9e, palette.light, 0.14);
    const crown = [
      cx - 11, py + 34,
      cx - 14, py + 21,
      cx - 5, py + 26,
      cx, py + 17,
      cx + 5, py + 26,
      cx + 14, py + 21,
      cx + 11, py + 34,
    ];

    // One quiet inner keyline identifies a seat of command without turning the
    // whole tile back into a beveled keycap. The crown stays on the glyph layer
    // and is never replaced by the territory contour.
    g.lineStyle({ width: 1, color: gold, alpha: 0.35, join: LINE_JOIN.ROUND });
    g.drawRoundedRect(px + 5.5, py + 5.5, TILE_SIZE - 11, TILE_SIZE - 11, 2.5);
    g.lineStyle(0);
    g.beginFill(gold, 0.8);
    g.drawPolygon(crown);
    g.endFill();
    g.lineStyle({ width: 1, color: 0x06101f, alpha: 0.52, join: LINE_JOIN.ROUND });
    g.drawPolygon(crown);
    g.lineStyle(0);
  }

  // ---------------------------------------------------------------------------
  // Selection and planned route
  // ---------------------------------------------------------------------------

  private redrawSelection(): void {
    const g = this.selectionLayer;
    g.clear();
    // Spectators keep an internal focus (C / keyboard navigation) but never
    // see a candidate frame. Checked here as the single drawing gate so every
    // caller (setSelected, updateState, frame loop, setSpectating) agrees.
    if (!shouldShowSelectionFrame(this.spectating, this.selection !== null)) return;
    const selection = this.selection;
    if (!selection) return;
    const px = selection.x * TILE_SIZE;
    const py = selection.y * TILE_SIZE;

    // The focus is a constant-screen-size lens, not a world-width 1.65px
    // corner that vanishes when zoomed out. In the Top5 overview:
    //   • four near-white brackets sit just OUTSIDE the tile with a dark keel,
    //   • a thin owner-colour keyline sits just inside it.
    // That survives dark fog, bright territory and bloom alike, and stays
    // present even when the route begins on the selected tile.
    const zoom = clamp(this.camera.zoom, MIN_ZOOM, MAX_ZOOM);
    const pxPerWorld = 1 / zoom;
    const tileScreen = TILE_SIZE * zoom;
    const overview = zoom <= TOP5_LOD_HIDDEN_ZOOM + 0.04;
    const outerInsetScreen = overview ? -3.2 : -2.2;
    const frameScreen = tileScreen - outerInsetScreen * 2;
    const armScreen = clamp(frameScreen * 0.36, 8.5, 14);
    const palette = this.paletteFor(this.localPlayerId);
    const accent = palette.light;
    const keyline = mixColor(accent, 0xffffff, overview ? 0.42 : 0.3);
    const bright = mixColor(accent, 0xffffff, overview ? 0.68 : 0.48);
    const outerInset = outerInsetScreen * pxPerWorld;
    const arm = armScreen * pxPerWorld;

    // Quiet owner-colour inner keyline with its own dark separation. This is
    // a thin line, never a fill or a heavy all-round white frame.
    const innerInset = (overview ? 1.55 : 2.25) * pxPerWorld;
    const innerRadius = (overview ? 2.2 : 3) * pxPerWorld;
    g.lineStyle({
      width: (overview ? 2.7 : 2.1) * pxPerWorld,
      color: 0x020811,
      alpha: overview ? 0.72 : 0.55,
      join: LINE_JOIN.ROUND,
    });
    g.drawRoundedRect(
      px + innerInset,
      py + innerInset,
      TILE_SIZE - innerInset * 2,
      TILE_SIZE - innerInset * 2,
      innerRadius,
    );
    g.lineStyle({
      width: (overview ? 1.35 : 1.1) * pxPerWorld,
      color: keyline,
      alpha: overview ? 0.98 : 0.86,
      join: LINE_JOIN.ROUND,
    });
    g.drawRoundedRect(
      px + innerInset,
      py + innerInset,
      TILE_SIZE - innerInset * 2,
      TILE_SIZE - innerInset * 2,
      innerRadius,
    );

    // Dark keel first, bright brackets on top. Rounded caps echo the contour
    // language; the wider overview brackets are the unmistakable selection cue.
    this.drawCornerBrackets(
      g, px, py,
      (overview ? 4.6 : 3.8) * pxPerWorld,
      0x020811,
      overview ? 0.9 : 0.72,
      outerInset,
      arm,
    );
    this.drawCornerBrackets(
      g, px, py,
      (overview ? 2.25 : 1.8) * pxPerWorld,
      bright,
      1,
      outerInset,
      arm,
    );
    g.lineStyle(0);
  }

  private drawCornerBrackets(
    g: Graphics,
    tileX: number,
    tileY: number,
    width: number,
    color: number,
    alpha: number,
    inset: number,
    arm: number,
  ): void {
    g.lineStyle({
      width,
      color,
      alpha,
      cap: LINE_CAP.ROUND,
      join: LINE_JOIN.ROUND,
    });
    const left = tileX + inset;
    const top = tileY + inset;
    const right = tileX + TILE_SIZE - inset;
    const bottom = tileY + TILE_SIZE - inset;
    g.moveTo(left, top + arm);
    g.lineTo(left, top);
    g.lineTo(left + arm, top);
    g.moveTo(right - arm, top);
    g.lineTo(right, top);
    g.lineTo(right, top + arm);
    g.moveTo(right, bottom - arm);
    g.lineTo(right, bottom);
    g.lineTo(right - arm, bottom);
    g.moveTo(left + arm, bottom);
    g.lineTo(left, bottom);
    g.lineTo(left, bottom - arm);
  }

  private pathSegments(): Array<{ x1: number; y1: number; x2: number; y2: number }> {
    return this.plannedPath.map((step) => ({
      x1: (step.from.x + 0.5) * TILE_SIZE,
      y1: (step.from.y + 0.5) * TILE_SIZE,
      x2: (step.to.x + 0.5) * TILE_SIZE,
      y2: (step.to.y + 0.5) * TILE_SIZE,
    }));
  }

  private redrawPath(): void {
    const g = this.pathLayer;
    g.clear();
    if (this.plannedPath.length === 0) return;

    const segments = this.pathSegments();
    let totalLength = 0;
    for (const segment of segments) {
      totalLength += Math.hypot(segment.x2 - segment.x1, segment.y2 - segment.y1);
    }
    if (totalLength <= 0) return;

    const palette = this.paletteFor(this.localPlayerId);
    const startColor = palette.light;

    // Thin dark bedding keeps the line legible on cyan or pink territory. No
    // wide glow, diamonds or moving points: just a quiet order line.
    g.lineStyle({
      width: PATH_OUTLINE_WIDTH,
      color: PATH_OUTLINE_COLOR,
      alpha: 0.92,
      cap: LINE_CAP.ROUND,
      join: LINE_JOIN.ROUND,
    });
    for (const segment of segments) {
      g.moveTo(segment.x1, segment.y1);
      g.lineTo(segment.x2, segment.y2);
    }

    // Gradient the main stroke itself from the player's light colour to white
    // along the full route. Short butt-capped pieces interpolate smoothly;
    // discs at the original bends keep the 3 px join round.
    let travelled = 0;
    for (let segmentIndex = 0; segmentIndex < segments.length; segmentIndex += 1) {
      const segment = segments[segmentIndex];
      const length = Math.hypot(segment.x2 - segment.x1, segment.y2 - segment.y1);
      if (length <= 0) continue;
      const pieces = Math.max(1, Math.round(length / PATH_GRADIENT_PIXEL_STEP));
      for (let piece = 0; piece < pieces; piece += 1) {
        const fromT = piece / pieces;
        const toT = (piece + 1) / pieces;
        const t = clamp((travelled + length * ((fromT + toT) / 2)) / totalLength, 0, 1);
        const color = mixColor(startColor, PATH_GRADIENT_COLOR, t);
        g.lineStyle({ width: PATH_WIDTH, color, alpha: 1, cap: LINE_CAP.BUTT });
        g.moveTo(
          segment.x1 + (segment.x2 - segment.x1) * fromT,
          segment.y1 + (segment.y2 - segment.y1) * fromT,
        );
        g.lineTo(
          segment.x1 + (segment.x2 - segment.x1) * toT,
          segment.y1 + (segment.y2 - segment.y1) * toT,
        );
      }
      travelled += length;
      if (segmentIndex < segments.length - 1) {
        const color = mixColor(startColor, PATH_GRADIENT_COLOR, clamp(travelled / totalLength, 0, 1));
        g.lineStyle(0);
        g.beginFill(color, 1);
        g.drawCircle(segment.x2, segment.y2, PATH_WIDTH / 2);
        g.endFill();
      }
    }

    const tail = this.plannedPath[this.plannedPath.length - 1].to;
    const tailX = (tail.x + 0.5) * TILE_SIZE;
    const tailY = (tail.y + 0.5) * TILE_SIZE;
    g.lineStyle({ width: 4.4, color: PATH_OUTLINE_COLOR, alpha: 0.9 });
    g.drawCircle(tailX, tailY, PATH_END_RING_RADIUS);
    g.lineStyle({ width: 1.7, color: PATH_GRADIENT_COLOR, alpha: 1 });
    g.drawCircle(tailX, tailY, PATH_END_RING_RADIUS);
    g.lineStyle(0);
  }

  // ---------------------------------------------------------------------------
  // Bloom: outside-only, normal blend, logarithmic army response
  // ---------------------------------------------------------------------------

  private updateBloomTargets(state: BoardGameState): void {
    const size = state.width * state.height;
    let fresh = false;
    if (this.bloomIntensity.length !== size) {
      this.bloomIntensity = new Float32Array(size);
      this.bloomIntensityTarget = new Float32Array(size);
      this.bloomRgb = new Float32Array(size * 3);
      this.bloomRgbTarget = new Float32Array(size * 3);
      this.bloomDirty = true;
      fresh = true;
    }

    const localStrength = new Float32Array(size);
    this.bloomIntensityTarget.fill(0);
    const logRange = Math.log(BLOOM_MAX_ARMY / BLOOM_MIN_ARMY);
    for (let idx = 0; idx < size; idx += 1) {
      const ownerId = state.owner[idx];
      const canGlow = this.isTerritoryIndex(state, idx);
      const rgbIndex = idx * 3;
      if (canGlow) {
        const glow = this.paletteFor(ownerId).glow;
        const r = (glow >> 16) & 0xff;
        const g = (glow >> 8) & 0xff;
        const b = glow & 0xff;
        this.bloomRgbTarget[rgbIndex] = r;
        this.bloomRgbTarget[rgbIndex + 1] = g;
        this.bloomRgbTarget[rgbIndex + 2] = b;
        if (fresh || this.bloomRgb[rgbIndex] + this.bloomRgb[rgbIndex + 1] + this.bloomRgb[rgbIndex + 2] === 0) {
          // A newly seen cell enters already tinted correctly; its strength
          // still rises from zero through the EMA below.
          this.bloomRgb[rgbIndex] = r;
          this.bloomRgb[rgbIndex + 1] = g;
          this.bloomRgb[rgbIndex + 2] = b;
        }

        const army = state.army[idx];
        if (army > BLOOM_MIN_ARMY) {
          const logT = clamp(Math.log(army / BLOOM_MIN_ARMY) / logRange, 0, 1);
          // sqrt lifts ordinary 23-troop tiles to ~.38 immediately; strong
          // armies saturate toward 1 instead of requiring tens of thousands.
          localStrength[idx] = Math.sqrt(logT);
        }
      } else {
        // Keep the current tint while fading, so a captured cell cools down
        // in its previous colour instead of snapping to the new palette.
        this.bloomRgbTarget[rgbIndex] = this.bloomRgb[rgbIndex];
        this.bloomRgbTarget[rgbIndex + 1] = this.bloomRgb[rgbIndex + 1];
        this.bloomRgbTarget[rgbIndex + 2] = this.bloomRgb[rgbIndex + 2];
      }
    }

    // Aggregate only inside each visible same-owner connected component. The
    // component maximum carries 70% of the target, so one genuinely strong
    // inland army gives the whole visible kingdom outline a readable halo;
    // the 30% mean makes the result respond continuously as more cells grow.
    // Hidden / other-owner cells are never traversed, so blocks cannot leak.
    const visited = new Uint8Array(size);
    for (let start = 0; start < size; start += 1) {
      if (visited[start] !== 0 || !this.isTerritoryIndex(state, start)) continue;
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
          if (visited[left] === 0 && this.isSameTerritory(state, x - 1, y, ownerId)) {
            visited[left] = 1;
            queue.push(left);
          }
        }
        if (x + 1 < state.width) {
          const right = idx + 1;
          if (visited[right] === 0 && this.isSameTerritory(state, x + 1, y, ownerId)) {
            visited[right] = 1;
            queue.push(right);
          }
        }
        if (y > 0) {
          const up = idx - state.width;
          if (visited[up] === 0 && this.isSameTerritory(state, x, y - 1, ownerId)) {
            visited[up] = 1;
            queue.push(up);
          }
        }
        if (y + 1 < state.height) {
          const down = idx + state.width;
          if (visited[down] === 0 && this.isSameTerritory(state, x, y + 1, ownerId)) {
            visited[down] = 1;
            queue.push(down);
          }
        }
      }
      if (peak <= 0) continue;
      const aggregate = peak * BLOOM_COMPONENT_MAX_WEIGHT
        + (total / queue.length) * (1 - BLOOM_COMPONENT_MAX_WEIGHT);
      for (const idx of queue) {
        this.bloomIntensityTarget[idx] = Math.max(localStrength[idx], aggregate);
      }
    }
  }

  private updateBloom(delta: number): void {
    if (!this.state || this.bloomIntensity.length === 0) return;
    const dtSeconds = clamp(delta, 0.1, 3) / 60;
    const factor = 1 - Math.exp(-dtSeconds / BLOOM_TAU_SECONDS);
    let changed = this.bloomDirty
      || Math.abs(this.camera.zoom - this.bloomRenderedZoom) > 0.0002;

    for (let idx = 0; idx < this.bloomIntensity.length; idx += 1) {
      const current = this.bloomIntensity[idx];
      const target = this.bloomIntensityTarget[idx];
      if (current !== target) {
        let next = current + (target - current) * factor;
        if (Math.abs(target - next) < 0.0015) next = target;
        if (next !== current) {
          this.bloomIntensity[idx] = next;
          changed = true;
        }
      }
      const rgbIndex = idx * 3;
      for (let channel = 0; channel < 3; channel += 1) {
        const c = rgbIndex + channel;
        const before = this.bloomRgb[c];
        const after = this.bloomRgbTarget[c];
        if (before !== after) {
          let next = before + (after - before) * factor;
          if (Math.abs(after - next) < 0.4) next = after;
          if (next !== before) {
            this.bloomRgb[c] = next;
            changed = true;
          }
        }
      }
    }

    this.bloomDirty = false;
    if (changed) {
      this.drawBloom();
      this.bloomRenderedZoom = this.camera.zoom;
    }
  }

  /**
   * Build radial emitters on each glowing territory's real land boundary,
   * including boundaries that face an enclosed non-land hole. Each emitter is
   * a circular distance falloff; nothing is drawn over any owner's filled land,
   * so numerals and the path are never veiled. Geometry is rebuilt only while
   * the EMA or camera zoom moves.
   */
  private drawBloom(): void {
    const state = this.state;
    const ctx = this.bloomCanvas.getContext('2d');
    const ownerCtx = this.bloomOwnerCanvas.getContext('2d');
    if (!state || !ctx || !ownerCtx) {
      this.bloomSprite.visible = false;
      return;
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, BLOOM_TEXTURE_SIZE, BLOOM_TEXTURE_SIZE);
    this.paintBloomMask(state);

    const size = state.width * state.height;
    const activeOwners = new Set<number>();
    for (let idx = 0; idx < size; idx += 1) {
      if (
        state.visible[idx] === 1
        && this.isTerritoryIndex(state, idx)
        && this.bloomIntensity[idx] >= BLOOM_MIN_DRAW
      ) activeOwners.add(state.owner[idx]);
    }

    // Only genuine owned land is subtracted from the light. Enclosed neutral
    // city/empty/mountain pockets are ordinary holes: their bordering land
    // still emits, so light rounds the whole land shape again. There is no
    // special mountain enclosure or hole-suppression pass.
    const sources = new Map<number, Array<{ idx: number; x: number; y: number; side: number }>>();
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const ownerId of activeOwners) {
      const ownerSources: Array<{ idx: number; x: number; y: number; side: number }> = [];
      for (let y = 0; y < state.height; y += 1) {
        for (let x = 0; x < state.width; x += 1) {
          const idx = y * state.width + x;
          if (
            state.visible[idx] !== 1
            || state.owner[idx] !== ownerId
            || !this.isTerritoryIndex(state, idx)
            || this.bloomIntensity[idx] < BLOOM_MIN_DRAW
          ) continue;
          for (let side = 0; side < BLOOM_EMIT_AXIS.length; side += 1) {
            const [dx, dy] = BLOOM_EMIT_AXIS[side];
            if (!this.isBloomOuterEdge(state, x, y, dx, dy)) continue;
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

    if (sources.size === 0 || !Number.isFinite(minX) || !Number.isFinite(minY)) {
      this.bloomSprite.visible = false;
      this.bloomTexture.baseTexture.update();
      return;
    }

    // Render only the emitting silhouette plus its maximum reach. One texel
    // should cover at most one logical screen pixel at normal zoom, so a soft
    // radial gradient stays genuinely round instead of being a magnified
    // low-res blob. The remaining canvas area stays transparent.
    const margin = BLOOM_MAX_REACH;
    const roiX = minX - margin;
    const roiY = minY - margin;
    const roiWidth = Math.min(margin * 2 + state.width * TILE_SIZE, maxX - minX + margin * 2);
    const roiHeight = Math.min(margin * 2 + state.height * TILE_SIZE, maxY - minY + margin * 2);
    const pixelsPerWorld = Math.min(
      4,
      BLOOM_TEXTURE_SIZE / roiWidth,
      BLOOM_TEXTURE_SIZE / roiHeight,
    );
    const zoom = Math.max(0.01, this.camera.zoom);

    for (const [ownerId, ownerSources] of sources) {
      ownerCtx.setTransform(1, 0, 0, 1, 0, 0);
      ownerCtx.globalCompositeOperation = 'source-over';
      ownerCtx.globalAlpha = 1;
      ownerCtx.clearRect(0, 0, BLOOM_TEXTURE_SIZE, BLOOM_TEXTURE_SIZE);

      for (const source of ownerSources) {
        const strength = this.bloomIntensity[source.idx];
        if (strength < BLOOM_MIN_DRAW) continue;
        const rgbIndex = source.idx * 3;
        const red = Math.round(this.bloomRgb[rgbIndex]);
        const green = Math.round(this.bloomRgb[rgbIndex + 1]);
        const blue = Math.round(this.bloomRgb[rgbIndex + 2]);
        const reach = clamp(
          (BLOOM_SCREEN_REACH_BASE + BLOOM_SCREEN_REACH_GAIN * strength) / zoom,
          BLOOM_MIN_REACH,
          BLOOM_MAX_REACH,
        );
        // Dense radial emitters along a real boundary side. Their individual
        // alpha is low; overlaps on the outside build a continuous field,
        // while the circular profile makes both convex and concave corners
        // fade by distance instead of drawing parallel offset contours.
        const spacing = clamp(
          reach / BLOOM_SAMPLE_REACH_DIVISOR,
          BLOOM_SAMPLE_MIN,
          BLOOM_SAMPLE_MAX,
        );
        const count = Math.max(1, Math.round(TILE_SIZE / spacing));
        const radius = reach * pixelsPerWorld;
        if (radius <= 0) continue;
        const peak = Math.min(1, BLOOM_RADIAL_PEAK * strength);
        const px = source.x * TILE_SIZE;
        const py = source.y * TILE_SIZE;
        for (let sample = 0; sample < count; sample += 1) {
          const along = ((sample + 0.5) / count) * TILE_SIZE;
          let wx = px;
          let wy = py;
          if (source.side === 0) {
            wx = px + along;
            wy = py;
          } else if (source.side === 1) {
            wx = px + TILE_SIZE;
            wy = py + along;
          } else if (source.side === 2) {
            wx = px + along;
            wy = py + TILE_SIZE;
          } else {
            wx = px;
            wy = py + along;
          }
          const cx = (wx - roiX) * pixelsPerWorld;
          const cy = (wy - roiY) * pixelsPerWorld;
          const gradient = ownerCtx.createRadialGradient(cx, cy, 0, cx, cy, radius);
          for (let step = 0; step <= BLOOM_RADIAL_STEPS; step += 1) {
            const q = step / BLOOM_RADIAL_STEPS;
            const alpha = peak * (1 - q) * (1 - q);
            gradient.addColorStop(q, `rgba(${red}, ${green}, ${blue}, ${alpha.toFixed(4)})`);
          }
          ownerCtx.fillStyle = gradient;
          ownerCtx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
        }
      }

      // Subtract every visible owner's filled land, every visible ocean tile
      // and every Neutral garrison. A radial tail therefore cannot wash over
      // the emitter's own fill, spill across a shared border onto a rival
      // colour, tint the sea or light a neutral guard; empty neutral gaps and
      // the abyss outside the map remain valid surfaces for the soft light.
      ownerCtx.globalCompositeOperation = 'destination-out';
      ownerCtx.fillStyle = 'rgba(0, 0, 0, 1)';
      for (let y = 0; y < state.height; y += 1) {
        for (let x = 0; x < state.width; x += 1) {
          const idx = y * state.width + x;
          const terrain = state.terrain[idx];
          const blocksLight = state.visible[idx] === 1
            && (terrain === TileType.Ocean || terrain === TileType.Neutral);
          if (!isVisibleTerritory(state, x, y) && !blocksLight) continue;
          ownerCtx.fillRect(
            (x * TILE_SIZE - roiX) * pixelsPerWorld,
            (y * TILE_SIZE - roiY) * pixelsPerWorld,
            TILE_SIZE * pixelsPerWorld,
            TILE_SIZE * pixelsPerWorld,
          );
        }
      }
      ctx.drawImage(this.bloomOwnerCanvas, 0, 0);
    }

    this.bloomSprite.position.set(roiX, roiY);
    this.bloomSprite.scale.set(1 / pixelsPerWorld);
    this.bloomSprite.visible = true;
    this.bloomTexture.baseTexture.update();
  }

  private isBloomOuterEdge(
    state: BoardGameState,
    x: number,
    y: number,
    dx: number,
    dy: number,
  ): boolean {
    const ownerId = state.owner[y * state.width + x];
    return isBloomOuterEdgeAt(state, ownerId, x, y, dx, dy);
  }

  private paintBloomMask(state: BoardGameState): void {
    const mask = this.bloomMask;
    mask.clear();
    mask.beginFill(0xffffff, 1);
    for (let y = 0; y < state.height; y += 1) {
      for (let x = 0; x < state.width; x += 1) {
        // Fog (hidden or remembered) never receives light, visible ocean is a
        // dark water surface with no owner tint, and a Neutral garrison never
        // receives an owner's glow (it emits none of its own either).
        if (this.isFogAt(state, x, y)) continue;
        const terrain = state.terrain[y * state.width + x];
        if (terrain === TileType.Ocean || terrain === TileType.Neutral) continue;
        mask.drawRect(x * TILE_SIZE, y * TILE_SIZE, TILE_SIZE, TILE_SIZE);
      }
    }
    // Out-of-map is known backdrop, not fog: let capped glow round the map
    // edge without ever passing through a hidden tile inside the map.
    const mapWidth = state.width * TILE_SIZE;
    const mapHeight = state.height * TILE_SIZE;
    const pad = BLOOM_MAX_REACH;
    mask.drawRect(-pad, -pad, mapWidth + pad * 2, pad);
    mask.drawRect(-pad, mapHeight, mapWidth + pad * 2, pad);
    mask.drawRect(-pad, 0, pad, mapHeight);
    mask.drawRect(mapWidth, 0, pad, mapHeight);
    mask.endFill();
  }

  // ---------------------------------------------------------------------------
  // Fixed-screen-size top five local armies in the overview
  // ---------------------------------------------------------------------------

  private reconcileTopFive(state: BoardGameState): void {
    const candidates: TopFiveCandidate[] = [];
    for (let y = 0; y < state.height; y += 1) {
      for (let x = 0; x < state.width; x += 1) {
        const idx = y * state.width + x;
        if (
          state.visible[idx] !== 1
          || state.owner[idx] !== this.localPlayerId
          || !this.isTerritoryIndex(state, idx)
          || state.army[idx] <= 0
        ) continue;
        candidates.push({ idx, x, y, army: state.army[idx] });
      }
    }
    candidates.sort((a, b) => b.army - a.army || a.idx - b.idx);
    const byIndex = new Map<number, TopFiveCandidate>();
    for (const candidate of candidates) byIndex.set(candidate.idx, candidate);
    const previous = [...this.topFiveEntries.values()];
    const wasTarget = new Map<number, boolean>();
    for (const entry of previous) wasTarget.set(entry.id, entry.target);

    // A card belongs to a tracked stack, not to a tile index. Resolved local
    // move events identify the destination authoritatively; the same object,
    // id, spring position/velocity and leader survive that move. Guessing from
    // a depleted source tile is unreliable because income may already have
    // refilled it by the time the React snapshot paints.
    const carriedByIndex = new Map<number, TopFiveEntry>();
    const matchedCandidate = new Map<number, TopFiveCandidate>();
    const targetFirst = [...previous].sort((a, b) =>
      Number(wasTarget.get(b.id)) - Number(wasTarget.get(a.id)) || b.army - a.army || a.id - b.id);

    // Stationary incumbents claim their exact tile first. A moving card may
    // then either claim a free destination or merge into the object already
    // parked there.
    for (const entry of targetFirst) {
      if (!wasTarget.get(entry.id) || this.pendingTopFiveMoves.has(entry.id)) continue;
      const candidate = byIndex.get(entry.idx);
      if (!candidate || carriedByIndex.has(candidate.idx)) continue;
      carriedByIndex.set(candidate.idx, entry);
      matchedCandidate.set(entry.id, candidate);
    }

    for (const entry of targetFirst) {
      if (!wasTarget.get(entry.id)) continue;
      const destination = this.pendingTopFiveMoves.get(entry.id);
      if (!destination) continue;
      const candidate = byIndex.get(destination.y * state.width + destination.x);
      if (!candidate) continue;
      this.pendingTopFiveMoves.delete(entry.id);
      const host = carriedByIndex.get(candidate.idx);
      if (host) {
        // Both cards stand for the merged stack now. Keep the stronger (or
        // already-visible primary) DisplayObject as its surviving label and
        // discard the other, so the leading tag visibly follows the move
        // instead of being replaced by the destination's minor tag.
        const keepMoving = entry.army > host.army || (entry.shown && !host.shown);
        if (keepMoving) {
          this.destroyTopFiveEntry(host);
          carriedByIndex.set(candidate.idx, entry);
          matchedCandidate.set(entry.id, candidate);
          this.moveTopFiveEntryTo(entry, candidate);
        } else {
          host.travelDirX = Math.sign(candidate.x - entry.x);
          host.travelDirY = Math.sign(candidate.y - entry.y);
          this.topFiveLayoutDirty = true;
          this.destroyTopFiveEntry(entry);
        }
        continue;
      }
      carriedByIndex.set(candidate.idx, entry);
      matchedCandidate.set(entry.id, candidate);
      this.moveTopFiveEntryTo(entry, candidate);
    }
    // Revive a still-present fading card at its exact same tile if useful.
    for (const entry of targetFirst) {
      if (matchedCandidate.has(entry.id) || wasTarget.get(entry.id)) continue;
      const candidate = byIndex.get(entry.idx);
      if (!candidate || carriedByIndex.has(candidate.idx)) continue;
      carriedByIndex.set(candidate.idx, entry);
      matchedCandidate.set(entry.id, candidate);
    }

    // Incumbents keep their tracked stack; a challenger only enters when it is
    // at least 3% stronger than the weakest incumbent. Initial selection and
    // ties use the true descending army order with the lower cell index first.
    const active = new Set<number>();
    for (const [idx, entry] of carriedByIndex) {
      if (wasTarget.get(entry.id)) active.add(idx);
    }
    if (active.size > TOP5_COUNT) {
      const ordered = [...active].sort((a, b) => byIndex.get(b)!.army - byIndex.get(a)!.army);
      active.clear();
      for (const idx of ordered.slice(0, TOP5_COUNT)) active.add(idx);
    }
    for (const candidate of candidates) {
      if (active.size >= TOP5_COUNT) break;
      if (!active.has(candidate.idx)) active.add(candidate.idx);
    }
    while (active.size >= TOP5_COUNT) {
      let weakest: TopFiveCandidate | null = null;
      for (const idx of active) {
        const candidate = byIndex.get(idx);
        if (!candidate) continue;
        if (
          weakest === null
          || candidate.army < weakest.army
          || (candidate.army === weakest.army && candidate.idx > weakest.idx)
        ) weakest = candidate;
      }
      if (!weakest) break;
      let promoted: TopFiveCandidate | null = null;
      for (const candidate of candidates) {
        if (active.has(candidate.idx)) continue;
        if (candidate.army > weakest.army * (1 + TOP5_HYSTERESIS)) promoted = candidate;
        break;
      }
      if (!promoted) break;
      active.delete(weakest.idx);
      active.add(promoted.idx);
    }

    for (const entry of [...this.topFiveEntries.values()]) {
      const candidate = matchedCandidate.get(entry.id);
      const shouldStay = Boolean(candidate && active.has(candidate.idx));
      if (entry.target !== shouldStay) {
        entry.target = shouldStay;
        this.topFiveLayoutDirty = true;
      }
    }
    for (const idx of active) {
      const existing = carriedByIndex.get(idx);
      if (existing) {
        const candidate = byIndex.get(idx);
        if (candidate && existing.army !== candidate.army) this.updateTopFiveEntryValue(existing, candidate);
      } else {
        const candidate = byIndex.get(idx);
        if (candidate) {
          this.topFiveLayoutDirty = true;
          this.createTopFiveEntry(candidate);
        }
      }
    }
    this.updateTopFiveClusters();
  }

  private moveTopFiveEntryTo(entry: TopFiveEntry, candidate: TopFiveCandidate): void {
    entry.travelDirX = Math.sign(candidate.x - entry.x);
    entry.travelDirY = Math.sign(candidate.y - entry.y);
    entry.idx = candidate.idx;
    entry.x = candidate.x;
    entry.y = candidate.y;
    this.updateTopFiveEntryValue(entry, candidate);
    this.topFiveLayoutDirty = true;
  }

  private updateTopFiveEntryValue(entry: TopFiveEntry, candidate: TopFiveCandidate): void {
    entry.army = candidate.army;
    this.refreshTopFiveEntryMetrics(entry);
    this.refreshTopFiveEntryLabel(entry);
  }

  private refreshTopFiveEntryMetrics(entry: TopFiveEntry): void {
    const metrics = overviewLabelMetricsFor(entry.army, entry.mergeCount);
    const tierChanged = metrics.tier !== entry.metrics.tier;
    if (tierChanged || metrics.width !== entry.metrics.width) {
      entry.metrics = metrics;
      if (tierChanged) entry.text.style = this.topFiveTextStyles[metrics.tier];
      this.topFiveLayoutDirty = true;
    }
  }

  private refreshTopFiveEntryLabel(entry: TopFiveEntry): void {
    const suffix = entry.mergeCount > 0 ? ` +${entry.mergeCount}支` : '';
    const text = `${formatArmyNumber(entry.army)}${suffix}`;
    if (entry.text.text !== text) entry.text.text = text;
  }

  /**
   * Collapse nearby tracked stacks into one visible callout: strongest (or
   * incumbent) card stays, shows the maximum army and a compact "+N支" for the
   * other member stacks. Hidden members remain persistent objects with live
   * springs; when the group separates they fade back in, never pop/recreate.
   */
  private updateTopFiveClusters(): void {
    const entries = [...this.topFiveEntries.values()];
    const wasShown = new Map(entries.map((entry) => [entry.id, entry.shown]));
    const previousCount = new Map(entries.map((entry) => [entry.id, entry.mergeCount]));
    let changed = false;
    for (const entry of entries) entry.shown = false;
    const active = entries.filter((entry) => entry.target);
    const clusters = clusterOverviewLabelCells(active, OVERVIEW_CLUSTER_TILE_RADIUS);
    for (const component of clusters) {
      const incumbents = component.filter((entry) => wasShown.get(entry.id));
      const pool = incumbents.length > 0 ? incumbents : component;
      const representative = [...pool].sort((a, b) => b.army - a.army || a.id - b.id)[0];
      for (const entry of component) {
        const nextShown = entry.id === representative.id;
        const nextCount = nextShown ? component.length - 1 : 0;
        if (entry.shown !== nextShown) entry.shown = nextShown;
        if (wasShown.get(entry.id) !== nextShown) changed = true;
        if (entry.mergeCount !== nextCount) {
          entry.mergeCount = nextCount;
          this.refreshTopFiveEntryMetrics(entry);
          changed = true;
        }
        if (previousCount.get(entry.id) !== entry.mergeCount || !nextShown) {
          this.refreshTopFiveEntryLabel(entry);
        }
      }
    }
    for (const entry of entries) {
      if (entry.target) continue;
      if (entry.shown || entry.mergeCount !== 0) {
        entry.shown = false;
        entry.mergeCount = 0;
        this.refreshTopFiveEntryMetrics(entry);
        this.refreshTopFiveEntryLabel(entry);
        changed = true;
      }
    }
    if (changed) this.topFiveLayoutDirty = true;
  }

  private tileScreenAnchor(x: number, y: number): { x: number; y: number } {
    const zoom = this.world.scale.x;
    return {
      x: this.world.position.x + (x + 0.5) * TILE_SIZE * zoom,
      y: this.world.position.y + (y + 0.5) * TILE_SIZE * zoom,
    };
  }

  /** Allowed centre coordinates for this card size plus screen margin. */
  private topFiveLabelBounds(
    width: number,
    height: number,
  ): { minX: number; maxX: number; minY: number; maxY: number } {
    const halfW = width / 2 + TOP5_SCREEN_MARGIN;
    const halfH = height / 2 + TOP5_SCREEN_MARGIN;
    const screenW = this.screenWidth();
    const screenH = this.screenHeight();
    return {
      minX: Math.min(screenW / 2, halfW),
      maxX: Math.max(screenW / 2, screenW - halfW),
      minY: Math.min(screenH / 2, halfH),
      maxY: Math.max(screenH / 2, screenH - halfH),
    };
  }

  private clampTopFiveLabel(
    x: number,
    y: number,
    metrics: Pick<OverviewLabelMetrics, 'width' | 'height'>,
  ): { x: number; y: number } {
    const bounds = this.topFiveLabelBounds(metrics.width, metrics.height);
    return {
      x: clamp(x, bounds.minX, bounds.maxX),
      y: clamp(y, bounds.minY, bounds.maxY),
    };
  }

  /**
   * Screen-space obstacles for callout placement. High-weight items are unit
   * numerals and landmark icons; territory tiles carry a small weight so a
   * free dark slot outside the colour block is always preferred over a tile.
   */
  private collectTopFiveFeatureRects(anchors: Array<{ x: number; y: number }>): TopFiveFeatureRect[] {
    const state = this.state;
    if (!state || anchors.length === 0) return [];
    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const anchor of anchors) {
      minX = Math.min(minX, anchor.x);
      maxX = Math.max(maxX, anchor.x);
      minY = Math.min(minY, anchor.y);
      maxY = Math.max(maxY, anchor.y);
    }
    const cullMinX = minX - 150;
    const cullMaxX = maxX + 150;
    const cullMinY = minY - 110;
    const cullMaxY = maxY + 110;
    const zoom = Math.max(0.01, this.world.scale.x);
    const screenLeft = this.world.position.x;
    const screenTop = this.world.position.y;
    const features: TopFiveFeatureRect[] = [];
    const numbersVisible = this.numbersLayer.visible;
    const numbersAlpha = this.numbersLayer.alpha;

    for (let y = 0; y < state.height; y += 1) {
      for (let x = 0; x < state.width; x += 1) {
        const idx = y * state.width + x;
        if (state.visible[idx] !== 1) continue;
        const terrain = state.terrain[idx];
        if (terrain === TileType.Unknown) continue;
        const tileCenterX = screenLeft + (x + 0.5) * TILE_SIZE * zoom;
        const tileCenterY = screenTop + (y + 0.5) * TILE_SIZE * zoom;
        if (
          tileCenterX < cullMinX || tileCenterX > cullMaxX
          || tileCenterY < cullMinY || tileCenterY > cullMaxY
        ) continue;
        const ownerId = state.owner[idx];
        const army = state.army[idx];
        if (
          ownerId > 0
          && terrain !== TileType.Mountain
          && terrain !== TileType.Ocean
          && terrain !== TileType.Neutral
        ) {
          features.push({
            x: tileCenterX,
            y: tileCenterY,
            halfW: TILE_SIZE * 0.5 * zoom,
            halfH: TILE_SIZE * 0.5 * zoom,
            weight: ownerId === this.localPlayerId ? 20 : 9,
            important: false,
          });
        }

        let iconX = tileCenterX;
        let iconY = tileCenterY;
        let iconHalfW = 0;
        let iconHalfH = 0;
        let iconWeight = 0;
        if (terrain === TileType.Mountain) {
          iconY = screenTop + (y * TILE_SIZE + 22.5) * zoom;
          iconHalfW = 18 * zoom;
          iconHalfH = 15.5 * zoom;
          iconWeight = 520;
        } else if (terrain === TileType.City || terrain === TileType.Base) {
          if (army !== 0) {
            iconY = screenTop + (y * TILE_SIZE + 35.5) * zoom;
            iconHalfW = 13 * zoom;
            iconHalfH = 6.5 * zoom;
            iconWeight = 820;
          } else {
            iconY = screenTop + (y * TILE_SIZE + 24.5) * zoom;
            iconHalfW = 17 * zoom;
            iconHalfH = 17.5 * zoom;
            iconWeight = 560;
          }
        } else if (terrain === TileType.Neutral) {
          // A visible Neutral is always numbered, so its compact shield sits
          // in the lower band under the numeral.
          iconY = screenTop + (y * TILE_SIZE + 35.5) * zoom;
          iconHalfW = 9.5 * zoom;
          iconHalfH = 9 * zoom;
          iconWeight = 780;
        }
        if (iconWeight > 0) {
          features.push({
            x: iconX,
            y: iconY,
            halfW: iconHalfW,
            halfH: iconHalfH,
            weight: iconWeight,
            important: true,
          });
        }

        const hasLiveNumber = terrain === TileType.Neutral
          ? true
          : terrain === TileType.Ocean
            ? ownerId > 0 && army > 0
            : army !== 0;
        if (numbersVisible && hasLiveNumber) {
          const tier = numberTierFor(army);
          const fontSize = NUMBER_TIERS[tier].fontSize;
          const text = formatArmyNumber(army);
          const hasCompactLandmark = terrain === TileType.Neutral
            || (
              army !== 0
              && (terrain === TileType.City || terrain === TileType.Base)
            );
          const labelWorldY = y * TILE_SIZE
            + (hasCompactLandmark ? NUMBER_ON_ICON_Y : TILE_SIZE / 2 + NUMBER_LABEL_Y_OFFSET);
          features.push({
            x: tileCenterX,
            y: screenTop + labelWorldY * zoom,
            halfW: (text.length * fontSize * 0.32 + 1.5) * zoom + 1,
            halfH: (fontSize * 0.52 + 1) * zoom + 1,
            weight: 1900 * Math.max(0.25, numbersAlpha),
            important: true,
          });
        }
      }
    }
    return features;
  }

  private topFivePairPenalty(
    first: TopFiveSlotEvaluation,
    second: TopFiveSlotEvaluation,
  ): number {
    let penalty = 0;
    const area = rectOverlapArea(
      first.labelX,
      first.labelY,
      first.labelWidth / 2,
      first.labelHeight / 2,
      second.labelX,
      second.labelY,
      second.labelWidth / 2,
      second.labelHeight / 2,
    );
    if (area > 0) penalty += 900_000 + area * 1600;
    if (segmentIntersectsRect(
      first.anchorX,
      first.anchorY,
      first.leaderEndX,
      first.leaderEndY,
      second.labelX,
      second.labelY,
      second.labelWidth / 2 + 2,
      second.labelHeight / 2 + 2,
    )) penalty += 110_000;
    if (segmentIntersectsRect(
      second.anchorX,
      second.anchorY,
      second.leaderEndX,
      second.leaderEndY,
      first.labelX,
      first.labelY,
      first.labelWidth / 2 + 2,
      first.labelHeight / 2 + 2,
    )) penalty += 110_000;
    if (segmentsCross(
      first.anchorX,
      first.anchorY,
      first.leaderEndX,
      first.leaderEndY,
      second.anchorX,
      second.anchorY,
      second.leaderEndX,
      second.leaderEndY,
    )) penalty += 520_000;
    if (distanceToSegment(
      second.anchorX,
      second.anchorY,
      first.anchorX,
      first.anchorY,
      first.leaderEndX,
      first.leaderEndY,
    ) < 6.5) penalty += 520_000;
    if (distanceToSegment(
      first.anchorX,
      first.anchorY,
      second.anchorX,
      second.anchorY,
      second.leaderEndX,
      second.leaderEndY,
    ) < 6.5) penalty += 520_000;
    return penalty;
  }

  /**
   * Discrete, event-driven slot plan for the live tethers. Both rings are
   * scored in screen pixels against anchors, real army numerals, landmark
   * icons, territory occupancy, other cards, and leader crossings. The chosen
   * offset is only a spring target: changing it never teleports the card.
   */
  private planTopFiveOffsets(): void {
    const all = [...this.topFiveEntries.values()]
      .filter((entry) => (entry.target && entry.shown)
        || (!entry.target && entry.alpha > 0.001));
    const active = [...this.topFiveEntries.values()]
      .filter((entry) => entry.target && entry.shown)
      .sort((a, b) => b.army - a.army || a.idx - b.idx);
    if (active.length === 0) {
      this.topFiveLayoutDirty = false;
      return;
    }

    const anchorMap = new Map<number, { x: number; y: number }>();
    for (const entry of all) anchorMap.set(entry.id, this.tileScreenAnchor(entry.x, entry.y));
    const anchors = [...anchorMap.values()];
    const features = this.collectTopFiveFeatureRects(anchors);
    const fading: TopFiveSlotEvaluation[] = [];
    for (const entry of all) {
      if (entry.target && entry.shown) continue;
      const anchor = anchorMap.get(entry.id);
      if (!anchor) continue;
      const attach = topFiveLeaderAttach({
        x: entry.labelX - anchor.x,
        y: entry.labelY - anchor.y,
      }, entry.metrics.width, entry.metrics.height, entry.metrics.radius);
      fading.push({
        offsetX: 0,
        offsetY: 0,
        anchorX: anchor.x,
        anchorY: anchor.y,
        labelX: entry.labelX,
        labelY: entry.labelY,
        leaderEndX: anchor.x + attach.x,
        leaderEndY: anchor.y + attach.y,
        staticPenalty: 0,
        labelWidth: entry.metrics.width,
        labelHeight: entry.metrics.height,
      });
    }

    const evaluations = new Map<number, TopFiveSlotEvaluation[]>();
    for (const entry of active) {
      const anchor = anchorMap.get(entry.id);
      if (!anchor) continue;
      const list: TopFiveSlotEvaluation[] = [];
      // Once this DisplayObject has observed a movement, its slot is no
      // longer a popularity contest: only the exact opposite side is legal.
      // Before the first move, the existing collision-scored ring chooses a
      // clean initial side. Changing direction only retargets the spring.
      const trailing = trailingOverviewOffset(
        entry.travelDirX,
        entry.travelDirY,
        this.camera.zoom,
        entry.metrics,
        TILE_SIZE,
      );
      const candidateOffsets = trailing ? [trailing] : [...TOP5_LABEL_OFFSETS, ...TOP5_ESCAPE_OFFSETS];
      for (const offset of candidateOffsets) {
        const rawX = anchor.x + offset.x;
        const rawY = anchor.y + offset.y;
        const target = this.clampTopFiveLabel(rawX, rawY, entry.metrics);
        const dx = target.x - anchor.x;
        const dy = target.y - anchor.y;
        const attach = topFiveLeaderAttach({
          x: dx,
          y: dy,
        }, entry.metrics.width, entry.metrics.height, entry.metrics.radius);
        const evaluation: TopFiveSlotEvaluation = {
          offsetX: offset.x,
          offsetY: offset.y,
          anchorX: anchor.x,
          anchorY: anchor.y,
          labelX: target.x,
          labelY: target.y,
          leaderEndX: anchor.x + attach.x,
          leaderEndY: anchor.y + attach.y,
          staticPenalty: 0,
          labelWidth: entry.metrics.width,
          labelHeight: entry.metrics.height,
        };
        let penalty = (Math.abs(target.x - rawX) + Math.abs(target.y - rawY)) * 1600;
        // Strongly prefer the normal 60/68 px rings. Escape rings only win
        // when they remove a genuinely large occlusion/collision cost.
        if (!trailing) penalty += Math.max(0, Math.hypot(offset.x, offset.y) - 60) * 800;

        // All live anchors (including own and fading entries) stay uncovered.
        for (const other of anchors) {
          if (
            other.x > target.x - entry.metrics.width / 2 - TOP5_ANCHOR_SAFE_PAD
            && other.x < target.x + entry.metrics.width / 2 + TOP5_ANCHOR_SAFE_PAD
            && other.y > target.y - entry.metrics.height / 2 - TOP5_ANCHOR_SAFE_PAD
            && other.y < target.y + entry.metrics.height / 2 + TOP5_ANCHOR_SAFE_PAD
          ) penalty += 1_200_000;
        }

        for (const feature of features) {
          const area = rectOverlapArea(
            target.x,
            target.y,
            entry.metrics.width / 2,
            entry.metrics.height / 2,
            feature.x,
            feature.y,
            feature.halfW,
            feature.halfH,
          );
          if (area > 0) penalty += feature.weight * area;
        }

        // Own tether must not skewer another top-five marker on its way out.
        for (const [otherId, other] of anchorMap) {
          if (otherId === entry.id) continue;
          if (distanceToSegment(
            other.x,
            other.y,
            anchor.x,
            anchor.y,
            evaluation.leaderEndX,
            evaluation.leaderEndY,
          ) < 6.5) penalty += 520_000;
        }

        // Incumbents keep their direction unless a different slot genuinely
        // removes a collision; the bias also prevents panning churn.
        if (!trailing && (entry.offsetX !== 0 || entry.offsetY !== 0)) {
          penalty += Math.hypot(offset.x - entry.offsetX, offset.y - entry.offsetY) * 450;
        }
        evaluation.staticPenalty = penalty;
        list.push(evaluation);
      }
      evaluations.set(entry.id, list);
    }

    const assigned = new Map<number, TopFiveSlotEvaluation>();
    const costOf = (
      entry: TopFiveEntry,
      evaluation: TopFiveSlotEvaluation,
    ): number => {
      let cost = evaluation.staticPenalty;
      for (const [id, other] of assigned) {
        if (id === entry.id) continue;
        cost += this.topFivePairPenalty(evaluation, other);
      }
      for (const other of fading) cost += this.topFivePairPenalty(evaluation, other);
      return cost;
    };

    // Greedy seed: the strongest incumbent gets the first choice, then every
    // subsequent card sees already placed target rectangles and leaders.
    for (const entry of active) {
      const list = evaluations.get(entry.id);
      if (!list) continue;
      let best: TopFiveSlotEvaluation | null = null;
      let bestCost = Number.POSITIVE_INFINITY;
      for (const evaluation of list) {
        const cost = costOf(entry, evaluation);
        if (cost < bestCost) {
          best = evaluation;
          bestCost = cost;
        }
      }
      if (best) assigned.set(entry.id, best);
    }

    // A few coordinate-descent passes remove greedy traps (crossing leaders
    // or a chain of three overlapping cards) while staying deterministic.
    for (let pass = 0; pass < 4; pass += 1) {
      let changed = false;
      for (const entry of active) {
        const list = evaluations.get(entry.id);
        const current = assigned.get(entry.id);
        if (!list || !current) continue;
        let best = current;
        let bestCost = costOf(entry, current);
        for (const evaluation of list) {
          if (evaluation === current) continue;
          const cost = costOf(entry, evaluation);
          if (cost < bestCost - 0.01) {
            best = evaluation;
            bestCost = cost;
          }
        }
        if (best !== current) {
          assigned.set(entry.id, best);
          changed = true;
        }
      }
      if (!changed) break;
    }

    for (const entry of active) {
      const chosen = assigned.get(entry.id);
      if (!chosen) continue;
      entry.offsetX = chosen.offsetX;
      entry.offsetY = chosen.offsetY;
    }
    this.topFiveLayoutDirty = false;
    this.topFivePlanZoom = this.camera.zoom;
    this.topFiveLastPlanAt = performance.now();
    this.topFiveConflictMs = 0;
  }

  private paintTopFiveGraphics(entry: TopFiveEntry): void {
    const g = entry.graphics;
    const leader = entry.leaderGraphics;
    g.clear();
    leader.clear();
    const accent = this.paletteFor(this.localPlayerId).light;
    if (!entry.positionInitialized) return;

    // The container is the smooth card centre L. A is the exact tile centre
    // this frame, so the anchor stays live while the card trails behind it.
    const { width, height, radius } = entry.metrics;
    const anchorX = entry.anchorX - entry.labelX;
    const anchorY = entry.anchorY - entry.labelY;
    const attachFromAnchor = topFiveLeaderAttach({ x: -anchorX, y: -anchorY }, width, height, radius);
    const attachX = anchorX + attachFromAnchor.x;
    const attachY = anchorY + attachFromAnchor.y;
    const left = -width / 2;
    const top = -height / 2;
    entry.text.position.set(3, 0.15);

    // Leaders live in a shared layer *behind every card and all text*. During
    // a fast drag two trailing lines may pass close; they can never obscure a
    // numeral or paint over another card. Their far endpoint uses the actual
    // smoothed L plus the current rounded-edge attachment, so they never lag
    // as a separate independent effect.
    const screenAttachX = entry.labelX + attachX;
    const screenAttachY = entry.labelY + attachY;
    leader.lineStyle({ width: 4.2, color: 0x020811, alpha: 0.86, cap: LINE_CAP.ROUND });
    leader.moveTo(entry.anchorX, entry.anchorY);
    leader.lineTo(screenAttachX, screenAttachY);
    leader.lineStyle({ width: 1.5, color: accent, alpha: 0.96, cap: LINE_CAP.ROUND });
    leader.moveTo(entry.anchorX, entry.anchorY);
    leader.lineTo(screenAttachX, screenAttachY);
    leader.lineStyle(0);

    // Semi-transparent navy card, deliberately no bright all-around border.
    g.beginFill(0x020811, 0.4);
    g.drawRoundedRect(
      left - 1.5,
      top - 1.5,
      width + 3,
      height + 3,
      radius + 1.5,
    );
    g.endFill();
    g.beginFill(TOP5_PILL_FILL, 0.86);
    g.drawRoundedRect(left, top, width, height, radius);
    g.endFill();
    g.lineStyle({ width: 0.8, color: accent, alpha: 0.2, join: LINE_JOIN.ROUND });
    g.drawRoundedRect(
      left + 0.5,
      top + 0.5,
      width - 1,
      height - 1,
      Math.max(1, radius - 0.4),
    );
    g.lineStyle(0);

    g.beginFill(accent, 0.96);
    g.drawRoundedRect(left + 4.5, top + 4.5, 2.6, height - 9, 1.3);
    g.endFill();

    const halfAnchor = TOP5_ANCHOR_SIZE / 2;
    g.lineStyle({
      width: TOP5_ANCHOR_STROKE + 2.4,
      color: 0x020811,
      alpha: 0.86,
      join: LINE_JOIN.ROUND,
    });
    g.drawRoundedRect(
      anchorX - halfAnchor,
      anchorY - halfAnchor,
      TOP5_ANCHOR_SIZE,
      TOP5_ANCHOR_SIZE,
      1.1,
    );
    g.lineStyle({
      width: TOP5_ANCHOR_STROKE,
      color: accent,
      alpha: 0.98,
      join: LINE_JOIN.ROUND,
    });
    g.drawRoundedRect(
      anchorX - halfAnchor,
      anchorY - halfAnchor,
      TOP5_ANCHOR_SIZE,
      TOP5_ANCHOR_SIZE,
      1.1,
    );
    g.lineStyle(0);
  }

  /**
   * Hard positional constraint on the ACTUAL smoothed centres, so cards never
   * overlap while springing or while a screen-edge clamp compresses them.
   * A fading card yields more than a live target. Bounds are re-applied after
   * every projection; this is purely a constraint, not the main motion.
   */
  private settleTopFiveLabels(entries: TopFiveEntry[]): void {
    const clampEntry = (entry: TopFiveEntry): void => {
      const bounds = this.topFiveLabelBounds(entry.metrics.width, entry.metrics.height);
      const x = clamp(entry.labelX, bounds.minX, bounds.maxX);
      const y = clamp(entry.labelY, bounds.minY, bounds.maxY);
      if (x !== entry.labelX) entry.velocityX = 0;
      if (y !== entry.labelY) entry.velocityY = 0;
      entry.labelX = x;
      entry.labelY = y;
    };
    for (const entry of entries) clampEntry(entry);

    for (let pass = 0; pass < 12; pass += 1) {
      let moved = false;
      for (let first = 0; first < entries.length; first += 1) {
        for (let second = first + 1; second < entries.length; second += 1) {
          const a = entries[first];
          const b = entries[second];
          const dx = b.labelX - a.labelX;
          const dy = b.labelY - a.labelY;
          const overlapX = (a.metrics.width + b.metrics.width) / 2
            + TOP5_LABEL_CLEARANCE - Math.abs(dx);
          const overlapY = (a.metrics.height + b.metrics.height) / 2
            + TOP5_LABEL_CLEARANCE - Math.abs(dy);
          if (overlapX <= 0 || overlapY <= 0) continue;
          let shareA = 0.5;
          if (a.target && !b.target) shareA = 0.25;
          else if (!a.target && b.target) shareA = 0.75;
          if (overlapX <= overlapY) {
            const direction = dx === 0 ? 1 : Math.sign(dx);
            a.labelX -= direction * overlapX * shareA;
            b.labelX += direction * overlapX * (1 - shareA);
            a.velocityX = 0;
            b.velocityX = 0;
          } else {
            const direction = dy === 0 ? 1 : Math.sign(dy);
            a.labelY -= direction * overlapY * shareA;
            b.labelY += direction * overlapY * (1 - shareA);
            a.velocityY = 0;
            b.velocityY = 0;
          }
          moved = true;
        }
      }
      for (const entry of entries) clampEntry(entry);
      if (!moved) break;
    }
  }

  /**
   * Only a persistent conflict at the settled actual positions asks for a new
   * offset target; normal pans and tiny camera motion do not. The plan is a
   * target change, so the spring (never a teleport) performs any movement.
   */
  private topFiveActualLayoutHasConflict(): boolean {
    // Hidden cluster members still have live springs and persistent objects,
    // but they are not painted cards and must never push their own leader.
    const entries = [...this.topFiveEntries.values()]
      .filter(isOverviewCardCollidable);
    const active = entries.filter((entry) => entry.target && entry.shown);
    if (active.length === 0) return false;
    const anchors = entries.map((entry) => ({ x: entry.anchorX, y: entry.anchorY }));
    const features = this.collectTopFiveFeatureRects(anchors);
    for (const entry of active) {
      // A moved label's trailing side is a hard semantic constraint, not an
      // optimisation hint. Re-planning cannot improve its slot, so do not let
      // it churn the conflict cooldown forever when a tile sits behind it.
      if (entry.travelDirX !== 0 || entry.travelDirY !== 0) continue;
      const halfW = entry.metrics.width / 2;
      const halfH = entry.metrics.height / 2;
      for (const other of entries) {
        if (other.id === entry.id) continue;
        if (rectOverlapArea(
          entry.labelX,
          entry.labelY,
          halfW,
          halfH,
          other.labelX,
          other.labelY,
          other.metrics.width / 2,
          other.metrics.height / 2,
        ) > 0.5) return true;
      }
      for (const anchor of anchors) {
        if (
          anchor.x > entry.labelX - halfW - 2
          && anchor.x < entry.labelX + halfW + 2
          && anchor.y > entry.labelY - halfH - 2
          && anchor.y < entry.labelY + halfH + 2
        ) return true;
      }
      for (const feature of features) {
        if (!feature.important) continue;
        if (rectOverlapArea(
          entry.labelX,
          entry.labelY,
          halfW,
          halfH,
          feature.x,
          feature.y,
          feature.halfW,
          feature.halfH,
        ) > 1.5) return true;
      }
    }
    return false;
  }

  private createTopFiveEntry(candidate: TopFiveCandidate): void {
    const container = new Container();
    const graphics = new Graphics();
    const leaderGraphics = new Graphics();
    leaderGraphics.visible = false;
    this.topFiveLeaderLayer.addChild(leaderGraphics);
    const metrics = overviewLabelMetricsFor(candidate.army);
    const text = new Text(formatArmyNumber(candidate.army), this.topFiveTextStyles[metrics.tier]);
    text.anchor.set(0.5);
    text.resolution = 2;
    text.position.set(3, 0.15);
    container.addChild(graphics, text);
    container.alpha = 0;
    container.visible = false;
    this.topFiveCardLayer.addChild(container);
    const id = this.nextTopFiveId;
    this.nextTopFiveId += 1;
    const entry: TopFiveEntry = {
      ...candidate,
      id,
      container,
      graphics,
      leaderGraphics,
      text,
      metrics,
      travelDirX: 0,
      travelDirY: 0,
      shown: true,
      mergeCount: 0,
      offsetX: 0,
      offsetY: 0,
      labelX: 0,
      labelY: 0,
      velocityX: 0,
      velocityY: 0,
      anchorX: 0,
      anchorY: 0,
      positionInitialized: false,
      target: true,
      alpha: 0,
    };
    this.topFiveEntries.set(id, entry);
  }

  private destroyTopFiveEntry(entry: TopFiveEntry): void {
    entry.container.parent?.removeChild(entry.container);
    entry.container.destroy({ children: true, texture: true, baseTexture: true });
    entry.leaderGraphics.parent?.removeChild(entry.leaderGraphics);
    entry.leaderGraphics.destroy();
    this.topFiveEntries.delete(entry.id);
    this.pendingTopFiveMoves.delete(entry.id);
  }

  private updateTopFive(delta: number): void {
    const dtMs = clamp(delta, 0.1, 3) * (1000 / 60);
    const dtSeconds = Math.min(dtMs / 1000, TOP5_MAX_STEP_SECONDS);
    const step = dtMs / TOP5_FADE_MS;
    const now = performance.now();
    const overviewVisible = this.topFiveLayer.visible;
    const becameVisible = overviewVisible && !this.topFiveWasVisible;
    let plannedThisFrame = false;
    if (overviewVisible) {
      const zoomShift = Math.abs(
        Math.log(Math.max(0.01, this.camera.zoom) / Math.max(0.01, this.topFivePlanZoom)),
      );
      if (
        this.topFiveLayoutDirty
        || becameVisible
        || (
          zoomShift > TOP5_REPLAN_ZOOM_RATIO
          && now - this.topFiveLastPlanAt >= TOP5_REPLAN_COOLDOWN_MS
        )
      ) {
        this.planTopFiveOffsets();
        plannedThisFrame = true;
      }
    }
    this.topFiveWasVisible = overviewVisible;

    for (const [idx, entry] of [...this.topFiveEntries]) {
      const wantsToShow = entry.target && entry.shown;
      const targetAlpha = wantsToShow ? 1 : 0;
      if (entry.alpha < targetAlpha) {
        entry.alpha = Math.min(targetAlpha, entry.alpha + step);
      } else if (entry.alpha > targetAlpha) {
        entry.alpha = Math.max(targetAlpha, entry.alpha - step);
      }

      if (entry.alpha <= 0 && !entry.target) {
        entry.container.parent?.removeChild(entry.container);
        entry.container.destroy({ children: true, texture: true, baseTexture: true });
        entry.leaderGraphics.parent?.removeChild(entry.leaderGraphics);
        entry.leaderGraphics.destroy();
        this.topFiveEntries.delete(idx);
      }
    }
    if (this.topFiveEntries.size === 0) return;

    const entries = [...this.topFiveEntries.values()];
    for (const entry of entries) {
      const anchor = this.tileScreenAnchor(entry.x, entry.y);
      entry.anchorX = anchor.x;
      entry.anchorY = anchor.y;
      if (!entry.positionInitialized) {
        const initial = this.clampTopFiveLabel(anchor.x, anchor.y, entry.metrics);
        entry.labelX = initial.x;
        entry.labelY = initial.y;
        entry.velocityX = 0;
        entry.velocityY = 0;
        entry.positionInitialized = true;
      }
    }

    // Unit-mass semi-implicit damped spring: ω≈22 rad/s, ζ≈.92. Integration
    // uses real clamped seconds and substeps, so lag is frame-rate independent.
    // Anchor A moves instantly; card L chases A+offset and visibly trails on
    // the same tether. Reel a retiring card back toward A while it fades.
    const substeps = Math.max(1, Math.ceil(dtSeconds / (1 / 120)));
    const substep = dtSeconds / substeps;
    for (const entry of entries) {
      let rawTarget = { x: entry.anchorX, y: entry.anchorY };
      if (entry.target && entry.shown) {
        const trailing = trailingOverviewOffset(
          entry.travelDirX,
          entry.travelDirY,
          this.camera.zoom,
          entry.metrics,
          TILE_SIZE,
        );
        const offset = trailing ?? { x: entry.offsetX, y: entry.offsetY };
        rawTarget = { x: entry.anchorX + offset.x, y: entry.anchorY + offset.y };
      }
      const target = this.clampTopFiveLabel(rawTarget.x, rawTarget.y, entry.metrics);
      let x = entry.labelX;
      let y = entry.labelY;
      let vx = entry.velocityX;
      let vy = entry.velocityY;
      for (let index = 0; index < substeps; index += 1) {
        const ax = (target.x - x) * TOP5_SPRING_OMEGA * TOP5_SPRING_OMEGA
          - 2 * TOP5_SPRING_ZETA * TOP5_SPRING_OMEGA * vx;
        const ay = (target.y - y) * TOP5_SPRING_OMEGA * TOP5_SPRING_OMEGA
          - 2 * TOP5_SPRING_ZETA * TOP5_SPRING_OMEGA * vy;
        vx += ax * substep;
        vy += ay * substep;
        x += vx * substep;
        y += vy * substep;
      }
      entry.labelX = x;
      entry.labelY = y;
      entry.velocityX = vx;
      entry.velocityY = vy;
    }
    // Only painted cards may collide. A hidden cluster member is intentionally
    // parked behind its representative; letting its unpainted rectangle
    // displace the card would push the visible label back over the anchor.
    this.settleTopFiveLabels(entries.filter(isOverviewCardCollidable));

    for (const entry of entries) {
      entry.container.alpha = entry.alpha;
      entry.container.visible = entry.alpha > 0.001;
      entry.leaderGraphics.alpha = entry.alpha;
      entry.leaderGraphics.visible = entry.alpha > 0.001;
      entry.container.position.set(entry.labelX, entry.labelY);
      if (overviewVisible && entry.container.visible) this.paintTopFiveGraphics(entry);
    }

    if (overviewVisible && !plannedThisFrame) {
      if (now - this.topFiveLastConflictCheck >= TOP5_CONFLICT_CHECK_MS) {
        const elapsed = Math.min(500, Math.max(0, now - this.topFiveLastConflictCheck));
        this.topFiveLastConflictCheck = now;
        const settled = entries.every((entry) =>
          ((entry.target && entry.shown) && entry.alpha >= 0.9)
          || (!(entry.target && entry.shown) && entry.alpha <= 0.25));
        // Do not re-aim targets while a pan is still in flight: the trailing
        // cards keep their relative directions and no web of changing leaders
        // appears. Once the camera rests at the edge, a persistent occlusion
        // re-plans through the same spring.
        const cameraSettled = Math.abs(this.camera.x - this.virtualTarget.x) < 1.25
          && Math.abs(this.camera.y - this.virtualTarget.y) < 1.25
          && Math.abs(this.camera.zoom - this.zoomTarget) < 0.0008;
        const conflict = settled
          && cameraSettled
          && this.camera.zoom <= TOP5_LOD_FULL_ZOOM + 0.03
          && this.topFiveActualLayoutHasConflict();
        if (conflict) this.topFiveConflictMs += elapsed;
        else this.topFiveConflictMs = 0;
        if (
          conflict
          && this.topFiveConflictMs >= TOP5_CONFLICT_PERSIST_MS
          && now - this.topFiveLastPlanAt >= TOP5_REPLAN_COOLDOWN_MS
        ) {
          this.topFiveLayoutDirty = true;
          this.topFiveConflictMs = 0;
        }
      }
    } else if (plannedThisFrame) {
      this.topFiveLastConflictCheck = now;
      this.topFiveConflictMs = 0;
    }
  }

  private clearTopFive(): void {
    for (const entry of this.topFiveEntries.values()) {
      entry.container.parent?.removeChild(entry.container);
      entry.container.destroy({ children: true, texture: true, baseTexture: true });
      entry.leaderGraphics.parent?.removeChild(entry.leaderGraphics);
      entry.leaderGraphics.destroy();
    }
    this.topFiveEntries.clear();
    this.pendingTopFiveMoves.clear();
    this.nextTopFiveId = 1;
    this.topFiveLayoutDirty = true;
    this.topFiveWasVisible = false;
    this.topFivePlanZoom = 1;
    this.topFiveLastPlanAt = -10000;
    this.topFiveLastConflictCheck = -10000;
    this.topFiveConflictMs = 0;
  }

  // ---------------------------------------------------------------------------
  // Frame loop, focus feedback and LOD
  // ---------------------------------------------------------------------------

  private readonly onFrame = (delta = 1): void => {
    const now = performance.now();
    if (!this.state) return;
    this.applySelectionClamp();
    this.advanceCamera(delta);
    this.ensureWorldRim();
    this.applyCameraTransform(now);
    this.updateDetailLevel();
    // The focus lens is screen-constant, so its world-space stroke weights
    // follow the smoothed zoom every frame (cheap: two rings and four brackets).
    this.redrawSelection();
    this.updateBloom(delta);
    this.renderBlockedFeedback(now);
    this.updateTopFive(delta);
    this.scheduler.render(this.effectsLayer, now, TILE_SIZE);

    if (this.blockedAnimation && now - this.blockedAnimation.startedAt >= this.blockedAnimation.duration) {
      this.blockedAnimation = null;
    }
  };

  /**
   * Enforce the centred 50%×50% virtual window on the VIRTUAL target only.
   * This is a jump of virtualTarget (no easing, and the real camera is never
   * touched here); the camera's 4%/frame mix produces the visible glide.
   *
   * Disabled while any pointer is held (even before the 4 px drag threshold),
   * during a drag, for spectators, and until user navigation/view interaction
   * arms it. That keeps the initial preset fit seed untouched and guarantees a
   * held pointer only ever moves virtualTarget by its relative diff.
   */
  private applySelectionClamp(): void {
    if (!this.state) return;
    this.clampVirtualTargetToWorld();
    const allowed = canApplySelectionClamp({
      armed: this.selectionClampArmed,
      spectating: this.spectating,
      dragging: this.pointerDragging,
      heldPointers: this.heldPointers.size,
    });
    if (!allowed || !this.selection) return;
    const result = clampVirtualTargetToSelection({
      virtualTarget: this.virtualTarget,
      selection: this.selection,
      zoom: this.camera.zoom,
      screenWidth: this.screenWidth(),
      screenHeight: this.screenHeight(),
      tileSize: TILE_SIZE,
    });
    if (!result.moved) return;
    this.virtualTarget.x = result.x;
    this.virtualTarget.y = result.y;
    // A real clamp changes the view, so the opening preset fit no longer owns
    // resize. A box already inside the window leaves fitMapActive alone.
    this.fitMapActive = false;
  }

  private clampVirtualTargetToWorld(): void {
    if (!this.state) return;
    const clamped = clampCameraToWorld(
      this.virtualTarget.x,
      this.virtualTarget.y,
      this.state.width,
      this.state.height,
      TILE_SIZE,
    );
    this.virtualTarget.x = clamped.x;
    this.virtualTarget.y = clamped.y;
  }

  /**
   * Two overlapping LOD ramps: world-scaled numerals fade away in the far view,
   * then the fixed-screen top five fade in. Glyphs recede a little further so
   * the overview stays a territory silhouette instead of a field of specks.
   */
  private updateDetailLevel(): void {
    const zoom = this.camera.zoom;
    const labels = smoothstep(
      (zoom - NUMBER_LOD_HIDDEN_ZOOM) / (NUMBER_LOD_FULL_ZOOM - NUMBER_LOD_HIDDEN_ZOOM),
    );
    this.numbersLayer.alpha = labels;
    this.numbersLayer.visible = labels > 0.01;

    const topFiveReveal = 1 - smoothstep(
      (zoom - TOP5_LOD_FULL_ZOOM) / (TOP5_LOD_HIDDEN_ZOOM - TOP5_LOD_FULL_ZOOM),
    );
    this.topFiveLayer.alpha = topFiveReveal;
    this.topFiveLayer.visible = topFiveReveal > 0.01;

    const glyphsRecede = clamp(
      (OVERVIEW_GLYPH_START_ZOOM - zoom) / (OVERVIEW_GLYPH_START_ZOOM - OVERVIEW_GLYPH_END_ZOOM),
      0,
      1,
    );
    this.glyphLayer.alpha = 1 - glyphsRecede * 0.58;
  }

  private advanceCamera(delta: number): void {
    // Ticker delta is in 60 Hz frames. The pure mix converts it to the
    // equivalent first-order alpha, so 120 Hz is not twice as fast.
    const frames = clamp(Number.isFinite(delta) ? delta : 0, 0, CAMERA_MAX_STEP_FRAMES);
    const next = advanceCameraFollow(
      { x: this.camera.x, y: this.camera.y },
      this.virtualTarget.x,
      this.virtualTarget.y,
      frames,
    );
    this.camera.x = next.x;
    this.camera.y = next.y;
    // Zoom keeps the previous smooth exponential feel (seconds-based).
    const zoomFollow = 1 - Math.exp(-(frames / 60) * 10);
    this.camera.zoom += (this.zoomTarget - this.camera.zoom) * zoomFollow;
    this.clampCameraToWorldBounds();
  }

  private applyCameraTransform(now: number): void {
    // One outward nudge along the failed step, then one smooth release. No
    // oscillation, no cross-axis wobble: the impact reads as a restrained
    // physical tap while ring/cross feedback carries most of the signal.
    const shake = failureRecoilOffset(
      now - this.shakeStartedAt,
      this.shakeAmplitude,
      this.shakeDirectionX,
      this.shakeDirectionY,
    );
    const shakeX = shake.x;
    const shakeY = shake.y;
    this.world.scale.set(this.camera.zoom);
    this.world.position.set(
      this.screenWidth() / 2 - this.camera.x * this.camera.zoom + shakeX,
      this.screenHeight() / 2 - this.camera.y * this.camera.zoom + shakeY,
    );
  }

  /**
   * Keep virtualTarget and the real camera centre inside the map's world
   * rectangle. virtualTarget is world-clamped before the selection clamp; the
   * feasible interval for a selection inside the world always intersects that
   * rectangle, so the selection clamp can never push it back out or oscillate.
   */
  private clampCameraToWorldBounds(): void {
    if (this.state) {
      const { width, height } = this.state;
      this.clampVirtualTargetToWorld();
      const camera = clampCameraToWorld(this.camera.x, this.camera.y, width, height, TILE_SIZE);
      this.camera.x = camera.x;
      this.camera.y = camera.y;
    }
    this.zoomTarget = clamp(this.zoomTarget, MIN_ZOOM, MAX_ZOOM);
    this.camera.zoom = clamp(this.camera.zoom, MIN_ZOOM, MAX_ZOOM);
  }

  private focusOn(x: number, y: number, mode: CameraMode): void {
    this.virtualTarget.x = (x + 0.5) * TILE_SIZE;
    this.virtualTarget.y = (y + 0.5) * TILE_SIZE;
    this.clampVirtualTargetToWorld();
    if (mode === 'snap') {
      this.camera.x = this.virtualTarget.x;
      this.camera.y = this.virtualTarget.y;
      this.camera.zoom = this.zoomTarget;
      this.applyCameraTransform(performance.now());
    }
  }

  private renderBlockedFeedback(now: number): void {
    const g = this.ambientLayer;
    g.clear();
    if (this.blockedAnimation) this.drawBlockedAnimation(g, this.blockedAnimation, now);
  }

  private drawBlockedAnimation(g: Graphics, animation: BlockedAnimation, now: number): void {
    const t = clamp((now - animation.startedAt) / animation.duration, 0, 1);
    if (t >= 1) return;
    const fade = (1 - t) ** 1.6;
    const color = animation.reason === 'repelled' ? 0xff6b87 : 0xffb95c;
    const fx = (animation.from.x + 0.5) * TILE_SIZE;
    const fy = (animation.from.y + 0.5) * TILE_SIZE;
    const tx = (animation.to.x + 0.5) * TILE_SIZE;
    const ty = (animation.to.y + 0.5) * TILE_SIZE;

    // Transient focus feedback only: a quiet warning wash and one clear cross
    // at the blocked cell, plus a fixed ring around the true unit location.
    // There is no looping beacon and no path sparkle to compete with it.
    g.beginFill(color, fade * 0.12);
    g.drawRoundedRect(tx - TILE_SIZE / 2 + 2, ty - TILE_SIZE / 2 + 2, TILE_SIZE - 4, TILE_SIZE - 4, 4);
    g.endFill();
    g.lineStyle({ width: 4, color: 0x160812, alpha: fade * 0.5, cap: LINE_CAP.ROUND });
    g.moveTo(tx - 7, ty - 7);
    g.lineTo(tx + 7, ty + 7);
    g.moveTo(tx + 7, ty - 7);
    g.lineTo(tx - 7, ty + 7);
    g.lineStyle({ width: 2.1, color, alpha: fade * 0.95, cap: LINE_CAP.ROUND });
    g.moveTo(tx - 7, ty - 7);
    g.lineTo(tx + 7, ty + 7);
    g.moveTo(tx + 7, ty - 7);
    g.lineTo(tx - 7, ty + 7);
    g.lineStyle({ width: 1.4, color, alpha: fade * 0.36, cap: LINE_CAP.BUTT });
    g.moveTo(fx, fy);
    g.lineTo(tx + (fx - tx) * 0.5, ty + (fy - ty) * 0.5);
    g.lineStyle({ width: 1.9, color, alpha: fade * 0.78, join: LINE_JOIN.ROUND });
    const radius = TILE_SIZE * 0.36;
    g.drawRoundedRect(fx - radius, fy - radius, radius * 2, radius * 2, 5);
    g.lineStyle(0);
  }

  private handleResize(): void {
    if (!this.state) return;
    if (this.fitMapActive) {
      // Keep the opening preset framing in charge until the player actually
      // changes view: the initial ResizeObserver notification (and any window
      // resize before then) must re-fit instead of snapping back to the base
      // at the regular default zoom.
      this.snapFitMap(this.state);
      // An unarmed seed is untouched; an armed selection outside the new
      // window is contained immediately after the re-fit.
      this.applySelectionClamp();
      return;
    }
    // Never teleport or reset the user's zoom on a layout change. The real
    // camera stays; the new viewport re-evaluates the selection window.
    this.applySelectionClamp();
    this.clampCameraToWorldBounds();
    this.applyCameraTransform(performance.now());
  }

  // ---------------------------------------------------------------------------
  // Pointer / wheel input: click selects, drag pans, wheel zooms
  // ---------------------------------------------------------------------------

  private readonly handlePointerDown = (event: PointerEvent): void => {
    this.heldPointers.add(event.pointerId);
    // A held pointer disables the selection clamp (canApplySelectionClamp):
    // virtualTarget now only follows the pointer's relative diff.
    if (event.button !== 0 || this.pointerId !== null) return;
    this.pointerId = event.pointerId;
    this.pointerStart = { x: event.clientX, y: event.clientY };
    this.pointerDragging = false;
    // Grab the VIRTUAL target, not the lagging real camera. The real camera
    // keeps mixing 4%/frame toward it, producing the slight trailing pan.
    this.dragVirtualStart = { x: this.virtualTarget.x, y: this.virtualTarget.y };
    this.dragZoom = this.camera.zoom;
    try {
      (event.currentTarget as HTMLCanvasElement).setPointerCapture(event.pointerId);
    } catch {
      // Synthetic events in tests may not have an active pointer to capture.
    }
  };

  private readonly handlePointerMove = (event: PointerEvent): void => {
    if (event.pointerId !== this.pointerId) return;
    event.preventDefault();
    // Relative diff from pointerdown moves virtualTarget ONLY. Even before
    // the 4 px threshold the diff is applied (tiny); it can still become a click.
    const next = dragVirtualTargetPosition(
      this.dragVirtualStart,
      this.pointerStart,
      { x: event.clientX, y: event.clientY },
      this.dragZoom,
    );
    if (this.state) {
      const clamped = clampCameraToWorld(next.x, next.y, this.state.width, this.state.height, TILE_SIZE);
      this.virtualTarget.x = clamped.x;
      this.virtualTarget.y = clamped.y;
    } else {
      this.virtualTarget.x = next.x;
      this.virtualTarget.y = next.y;
    }
    if (
      !this.pointerDragging
      && isDragGesture(this.pointerStart.x, this.pointerStart.y, event.clientX, event.clientY)
    ) {
      // The threshold is crossed: from here on this gesture can never become
      // a tile click. User owns the view; the selection clamp stays off until
      // every pointer is released.
      this.pointerDragging = true;
      this.fitMapActive = false;
      this.selectionClampArmed = true;
      // Freeze any in-flight zoom transition now that the drag truly begins,
      // and rebase the relative diff to the current pointer / virtual target
      // so the grabbed world point stays exactly under the pointer.
      this.zoomTarget = this.camera.zoom;
      this.dragVirtualStart = { x: this.virtualTarget.x, y: this.virtualTarget.y };
      this.pointerStart = { x: event.clientX, y: event.clientY };
      this.dragZoom = this.camera.zoom;
      (this.app.view as HTMLCanvasElement).style.cursor = 'grabbing';
    }
    // No direct camera assignment here: onFrame's 4% mix is the visible pan.
  };

  private readonly handlePointerUp = (event: PointerEvent): void => {
    this.heldPointers.delete(event.pointerId);
    if (event.pointerId !== this.pointerId) return;
    const wasDragging = this.pointerDragging;
    this.endPointerGesture(event.pointerId, event.currentTarget as HTMLCanvasElement);
    if (!this.state) return;
    // A drag never selects, never cancels and never sends a move. A plain
    // press under the 4 px threshold is still the ordinary tile click.
    if (isClickRelease(this.pointerStart, { x: event.clientX, y: event.clientY }, wasDragging)) {
      const view = this.app.view as HTMLCanvasElement;
      const rect = view.getBoundingClientRect();
      const localX = event.clientX - rect.left;
      const localY = event.clientY - rect.top;
      const worldX = this.camera.x + (localX - this.screenWidth() / 2) / this.camera.zoom;
      const worldY = this.camera.y + (localY - this.screenHeight() / 2) / this.camera.zoom;
      const tileX = Math.floor(worldX / TILE_SIZE);
      const tileY = Math.floor(worldY / TILE_SIZE);
      if (tileX >= 0 && tileY >= 0 && tileX < this.state.width && tileY < this.state.height) {
        this.onTileClick?.(tileX, tileY);
      }
    }
    // Released: if the selection box is outside the virtual window, jump
    // virtualTarget to just contain it; the real camera mixes over next frames.
    // For a click, onTileClick has already synchronously set the new selection.
    this.applySelectionClamp();
  };

  private readonly handlePointerCancel = (event: PointerEvent): void => {
    this.endPointerGesture(event.pointerId, event.currentTarget as HTMLCanvasElement | null);
    this.applySelectionClamp();
  };

  /** End a press/drag: drop the held state, release capture, restore the cursor. */
  private endPointerGesture(pointerId: number, view?: HTMLCanvasElement | null): void {
    this.heldPointers.delete(pointerId);
    if (this.pointerId === pointerId) this.pointerId = null;
    this.pointerDragging = false;
    const target = view ?? (this.app.view as HTMLCanvasElement);
    try {
      target.releasePointerCapture(pointerId);
    } catch {
      // Capture may already be gone (cancel / lostpointercapture).
    }
    (this.app.view as HTMLCanvasElement).style.cursor = 'grab';
  }

  private readonly handleLostPointerCapture = (event: PointerEvent): void => {
    if (event.pointerId !== this.pointerId) return;
    // Capture is already gone; just clear the gesture state. No click.
    this.heldPointers.delete(event.pointerId);
    this.pointerId = null;
    this.pointerDragging = false;
    (this.app.view as HTMLCanvasElement).style.cursor = 'grab';
    this.applySelectionClamp();
  };

  /** Window fallback for an up/cancel delivered outside the canvas. */
  private readonly handleWindowPointerEnd = (event: PointerEvent): void => {
    if (!this.heldPointers.has(event.pointerId)) return;
    if (event.pointerId !== this.pointerId) {
      this.heldPointers.delete(event.pointerId);
      this.applySelectionClamp();
      return;
    }
    this.endPointerGesture(event.pointerId);
    this.applySelectionClamp();
  };

  private readonly handleWindowBlur = (): void => {
    this.heldPointers.clear();
    this.pointerId = null;
    this.pointerDragging = false;
    (this.app.view as HTMLCanvasElement).style.cursor = 'grab';
    this.applySelectionClamp();
  };

  private readonly handleWheel = (event: WheelEvent): void => {
    event.preventDefault();
    const factor = Math.exp(-event.deltaY * 0.0013);
    const newZoom = clamp(this.zoomTarget * factor, MIN_ZOOM, MAX_ZOOM);
    this.fitMapActive = false;
    this.selectionClampArmed = true;
    this.zoomTarget = newZoom;
    // Zoom stays centred on the current point. If the selection box then falls
    // outside the 50% virtual window, the next frame's clamp applies.
  };

  private readonly handleContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
  };

  destroy(): void {
    this.unsubscribeEffects();
    this.resizeObserver.disconnect();
    const view = this.app.view as HTMLCanvasElement;
    view.removeEventListener('pointerdown', this.handlePointerDown);
    view.removeEventListener('pointermove', this.handlePointerMove);
    view.removeEventListener('pointerup', this.handlePointerUp);
    view.removeEventListener('pointercancel', this.handlePointerCancel);
    view.removeEventListener('lostpointercapture', this.handleLostPointerCapture);
    view.removeEventListener('wheel', this.handleWheel);
    view.removeEventListener('contextmenu', this.handleContextMenu);
    window.removeEventListener('pointerup', this.handleWindowPointerEnd);
    window.removeEventListener('pointercancel', this.handleWindowPointerEnd);
    window.removeEventListener('blur', this.handleWindowBlur);
    this.heldPointers.clear();
    this.clearTopFive();
    this.scheduler.clear();
    this.app.destroy(true, { children: true, texture: true, baseTexture: true });
  }
}
