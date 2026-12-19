import { Application, Container, Graphics, LINE_CAP, LINE_JOIN, Sprite, Text, Texture, TextStyle } from 'pixi.js';
import { TileType, type GameEvent, type GamePlayer, type Position } from '@generals/game-core';
import { shouldOutlineOwnedSide } from './bloomRules.js';
import { fitMapZoom, MAX_BOARD_ZOOM, MIN_BOARD_ZOOM } from './boardFit.js';
import { cameraFollowAlpha, CAMERA_MAX_STEP_FRAMES } from './cameraMotion.js';
import {
  clampCameraToWorld,
  clampVirtualTargetToSelection,
  dragVirtualTargetPosition,
  isClickRelease,
  isDragGesture,
  nextFocusTier,
  shouldClampAfterSelectionMove,
  type FocusTier,
} from './cameraFraming.js';
import { ARMY_NUMBER_MAX_WIDTH, armyNumberScale, formatArmyNumber } from './armyNumbers.js';
import { onGameEvents } from './effectBus.js';
import { EffectScheduler } from './effects.js';
import {
  FAILURE_RECOIL_AMPLITUDE,
  FAILURE_RECOIL_TOTAL_MS,
  failureRecoilOffset,
} from './failureRecoil.js';
import type { MoveStep } from './movement.js';
import { displayArmyNumber, tileNumberKindAt } from './rememberedIntel.js';
import {
  clusterOverviewLabelCells,
  isOverviewCardCollidable,
  OVERVIEW_CLUSTER_TILE_RADIUS,
  OVERVIEW_LABEL_TIERS,
  overviewLabelMetricsFor,
  overviewSpringAtRest,
  trailingOverviewOffset,
  type OverviewLabelMetrics,
} from './overviewLabels.js';
import {
  BASE_IVORY,
  BASE_SHADOW,
  CANVAS_BACKGROUND,
  INTEL_NUMBER_ALPHA,
  INTEL_NUMBER_FILL,
  INTEL_NUMBER_FONT_SIZES,
  INTEL_NUMBER_STROKE,
  NEUTRAL_PALETTE,
  NUMBER_LABEL_Y_OFFSET,
  NUMBER_LOD_FULL_ZOOM,
  NUMBER_LOD_HIDDEN_ZOOM,
  NUMBER_ON_ICON_Y,
  NUMBER_STROKE_COLOR,
  NUMBER_TIERS,
  OVERVIEW_GLYPH_END_ZOOM,
  OVERVIEW_GLYPH_START_ZOOM,
  REMEMBERED_GLYPH_ALPHA,
  TILE_SIZE,
  TOP5_LOD_FULL_ZOOM,
  TOP5_LOD_HIDDEN_ZOOM,
  clamp,
  makePalette,
  mixColor,
  parseHexColor,
  qualityPixelRatio,
  qualityTextResolution,
  smoothstep,
  type Palette,
} from './boardTheme.js';
import {
  distanceToSegment,
  numberTierFor,
  rectOverlapArea,
  segmentIntersectsRect,
  segmentsCross,
  topFiveLeaderAttach,
} from './boardGeometry.js';
import {
  cameraWorldViewport,
  intersectWorldRects,
  padWorldRect,
  pointInRect,
  rectsIntersect,
  tileBoundsForViewport,
  viewportCoveredByDrawnMap,
  worldRectForTileBounds,
  type TileBounds,
  type WorldRect,
} from './viewportCulling.js';
import { drawMapBackdrop, drawWorldRim } from './boardBackdrop.js';
import {
  collectBoundaryRuns,
  type BoundaryRules,
} from './boardContours.js';
import {
  drawBaseIcon,
  drawCityIcon,
  drawCompactBaseIcon,
  drawCompactCityIcon,
  drawCompactNeutralGuardIcon,
  drawMountainIcon,
  drawNeutralGuardIcon,
  drawNeutralPlate,
  drawOccupiedOceanOverlay,
  drawOceanGlyph,
} from './boardGlyphs.js';
import {
  drawSelectionFrame,
  selectionFrameCacheFor,
  selectionFrameNeedsRedrawFor,
  type SelectionFrameCache,
  type SelectionFrameInput,
} from './boardSelection.js';
import {
  drawNeutralHairlines,
  drawTerritoryFills,
  drawTerritoryInnerShade,
  drawTerritoryLinework,
} from './boardTerritory.js';
import {
  BLOOM_CULL_WORLD_MARGIN,
  BLOOM_MAX_REACH,
  BLOOM_MIN_DRAW,
  BLOOM_RADIAL_PEAK,
  BLOOM_STAMP_SIZE,
  BLOOM_TEXTURE_SIZE,
  bloomRadialAlphaAt,
  bloomReachForStrength,
  bloomSampleCount,
  collectBloomMaskRuns,
  collectBloomSources,
  collectBloomSubtractRuns,
  computeBloomRoi,
  createBloomField,
  createBloomTileRunBuffer,
  stepBloomField,
  updateBloomTargets,
  type BloomTileRunBuffer,
} from './bloomField.js';
import {
  createBoardStateDelta,
  createBoardStateShadow,
  diffBoardState,
} from './boardStateDiff.js';
import type { QualityLevel } from '../quality.js';

export { TILE_SIZE } from './boardTheme.js';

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
  /** Global two-stop quality preference; can also change live via setQuality. */
  quality?: QualityLevel;
}

interface LabelEntry {
  label: Text;
  army: number;
  tier: number;
  /** True while the pooled numeral uses the dim remembered-intel style. */
  intel: boolean;
  /** Horizontal fit scale last applied (≤ 1 for signed captions such as -9999). */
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
  /** Last geometry painted into graphics/leaderGraphics. */
  paintedPositionInitialized: boolean;
  paintedAnchorX: number;
  paintedAnchorY: number;
  paintedLabelX: number;
  paintedLabelY: number;
  paintedWidth: number;
  paintedHeight: number;
  paintedRadius: number;
  paintedAccent: number;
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

type CameraMode = 'follow' | 'snap';

const MIN_ZOOM = MIN_BOARD_ZOOM;
const MAX_ZOOM = MAX_BOARD_ZOOM;
/** Extra tile ring drawn beyond the visible viewport to prevent pan gaps. */
const VIEWPORT_SAFETY_TILES = 3;
/** Extra world margin for transient effects and blocked-feedback culling. */
const EFFECT_CULL_MARGIN = 96;
/** Screen-space margin used to keep near-edge top-five cards warm. */
const TOP5_SCREEN_CULL_MARGIN = 96;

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

const PATH_OUTLINE_WIDTH = 5.4;
const PATH_WIDTH = 3;
const PATH_OUTLINE_COLOR = 0x030a14;
const PATH_GRADIENT_COLOR = 0xffffff;
const PATH_GRADIENT_PIXEL_STEP = 6;
const PATH_END_RING_RADIUS = 12.5;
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
  private readonly bloomTexture: Texture;
  private readonly bloomSprite: Sprite;
  /** Warm royal emblems sit above bloom so they stay crisp at every zoom. */
  private readonly baseLayer = new Graphics();
  private readonly pathLayer = new Graphics();
  private readonly selectionLayer = new Graphics();
  private readonly splitBadge: Text;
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
  private readonly boundaryRules: BoundaryRules<BoardGameState> = {
    isTerritoryIndex: (state, idx) => this.isTerritoryIndex(state, idx),
    isSameTerritory: (state, x, y, ownerId) => this.isSameTerritory(state, x, y, ownerId),
    shouldOutlineSide: (state, x, y, ownerId, dx, dy) => (
      this.shouldOutlineBoundarySide(state, x, y, ownerId, dx, dy)
    ),
  };
  private readonly scheduler = new EffectScheduler();
  private readonly resizeObserver: ResizeObserver;
  private readonly unsubscribeEffects: () => void;
  private readonly numberStyles: TextStyle[];
  private readonly intelNumberStyles: TextStyle[];
  private readonly topFiveTextStyles: TextStyle[];
  private nextTopFiveId = 1;

  private state: BoardGameState | null = null;
  private readonly stateShadow = createBoardStateShadow();
  private readonly stateDelta = createBoardStateDelta();
  private readonly viewportScratch: WorldRect = { left: 0, top: 0, right: 0, bottom: 0 };
  private selectionFrameCache: SelectionFrameCache | null = null;
  private blockedFeedbackVisible = false;
  private localPlayerId: number;
  private onTileClick?: (x: number, y: number) => void;
  private readonly fitMapOnStart: boolean;
  /** True while the preset opening fit framing is still in charge of resize. */
  private fitMapActive = false;
  /** Spectating: keep the internal focus, draw no frame, never apply the selection clamp. */
  private spectating: boolean;
  private quality: QualityLevel;
  private splitMode = false;
  private selection: Position | null = null;
  private plannedPath: MoveStep[] = [];
  private blockedAnimation: BlockedAnimation | null = null;
  private backdropKey = '';
  private initialized = false;
  /** World rectangle covered by the last culling redraw. */
  private renderedCoverage: WorldRect | null = null;
  private renderedTileBounds: TileBounds = { minX: 0, minY: 0, maxX: -1, maxY: -1 };

  private readonly bloom = createBloomField();
  private readonly bloomMaskRuns = createBloomTileRunBuffer();
  private readonly bloomSubtractRuns = createBloomTileRunBuffer();
  private readonly bloomStamps = new Map<number, HTMLCanvasElement>();
  private bloomStampMask: HTMLCanvasElement | null = null;

  private topFiveLayoutDirty = true;
  private topFiveWasVisible = false;
  private topFiveNeedsReconcile = true;
  private detailZoom = Number.NaN;
  private detailQuality: QualityLevel | null = null;
  private topFivePlanZoom = 1;
  private topFiveLastPlanAt = -10000;
  private topFiveLastConflictCheck = -10000;
  private topFiveConflictMs = 0;

  /**
   * VIRTUAL camera target (world px). While a pointer is held it follows the
   * pointer's relative delta only. A direct selection move may clamp it once to
   * the centred 50%×50% virtual window; dragging, release, resize, wheel and
   * subsequent frames never pull it back to the candidate frame.
   */
  private virtualTarget = { x: 0, y: 0 };
  /**
   * REAL rendered camera. x/y are the "real target": each frame they mix 10%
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
  private rimRenderedKey = '';
  private lastWorldScale = Number.NaN;
  private lastWorldX = Number.NaN;
  private lastWorldY = Number.NaN;

  constructor(
    private readonly container: HTMLElement,
    options: PixiBoardOptions,
  ) {
    this.localPlayerId = options.localPlayerId;
    this.onTileClick = options.onTileClick;
    this.fitMapOnStart = options.fitMapOnStart === true;
    this.spectating = options.spectating === true;
    this.quality = options.quality ?? 'standard';
    this.bloomCanvas = document.createElement('canvas');
    this.bloomCanvas.width = BLOOM_TEXTURE_SIZE;
    this.bloomCanvas.height = BLOOM_TEXTURE_SIZE;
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
      resolution: qualityPixelRatio(window.devicePixelRatio || 1, this.quality),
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
    // Muted fill + slightly smaller tier sizes so `9999` / `-9999` fit the 48px tile;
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
    this.splitBadge = new Text('½', new TextStyle({
      fontFamily: 'Bahnschrift, "Segoe UI", "Microsoft YaHei", sans-serif',
      fontSize: 10.5,
      fontWeight: '800',
      fill: BASE_IVORY,
      stroke: BASE_SHADOW,
      strokeThickness: 2.2,
      align: 'center',
      lineJoin: 'round',
    }));
    this.splitBadge.anchor.set(0.5);
    this.splitBadge.resolution = qualityTextResolution(this.quality);
    this.splitBadge.visible = false;

    // Readability order: land -> glyphs -> outline -> radial external bloom ->
    // royal bases -> order/selection -> transient focus feedback -> numerals -> effects.
    // The crisp geometry mask below removes any filtered bleed into fog or
    // back into a territory interior, so a halo can never imply a hidden tile.
    this.world.addChild(
      this.backdropLayer,
      this.terrainLayer,
      this.memoryGlyphLayer,
      this.glyphLayer,
      this.territoryLayer,
      this.bloomLayer,
      this.baseLayer,
      this.pathLayer,
      this.selectionLayer,
      this.splitBadge,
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
    this.bloomLayer.visible = this.quality !== 'low';
    this.topFiveLayer.addChild(this.topFiveLeaderLayer, this.topFiveCardLayer);
    this.app.stage.addChild(this.world, this.topFiveLayer);
    // It becomes visible only through updateDetailLevel at overview zoom.
    this.topFiveLayer.visible = false;
    this.topFiveLayer.alpha = 0;

    this.app.ticker.add(this.onFrame);
    this.unsubscribeEffects = onGameEvents((events) => {
      this.rememberTopFiveMoves(events);
      if (this.quality !== 'low') {
        this.scheduler.enqueue(events, {
          colorForPlayer: (playerId) => this.getPlayerColorNumber(playerId),
        });
      }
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
      for (const tracked of this.topFiveEntries.values()) {
        if (!tracked.target) continue;
        const pending = this.pendingTopFiveMoves.get(tracked.id);
        const x = pending?.x ?? tracked.x;
        const y = pending?.y ?? tracked.y;
        if (x === event.from.x && y === event.from.y) {
          this.pendingTopFiveMoves.set(tracked.id, { ...event.to });
          break;
        }
      }
    }
  }

  updateState(state: BoardGameState): void {
    this.state = state;
    // applyClientDiffs mutates the typed arrays in place; the shadow keeps the
    // previous values so a numeric-only tick can skip rebuilding map Graphics.
    diffBoardState(this.stateShadow, state, this.stateDelta);
    const delta = this.stateDelta;
    if (delta.playersChanged) this.paletteCache.clear();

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
      if (this.quality !== 'low') {
        updateBloomTargets(state, (ownerId) => this.paletteFor(ownerId), this.bloom);
      }
      // One initial full redraw at the final framing (the old path drew the
      // default centre first, then immediately redrew after fitting).
      this.redraw();
      this.topFiveNeedsReconcile = true;
      return;
    }

    if (!delta.anyChange) return;
    if (this.quality !== 'low' && delta.bloomDirty) {
      updateBloomTargets(state, (ownerId) => this.paletteFor(ownerId), this.bloom);
      // Terrain/visibility can change the emitter mask and source geometry while
      // smoothed target values stay equal; force the canvas pass to refresh.
      this.bloom.dirty = true;
    }
    if (delta.mapDirty) {
      this.redraw();
    } else {
      this.syncChangedNumbers();
    }
    this.topFiveNeedsReconcile = true;
    if (this.quality !== 'low') this.reconcileTopFiveIfVisible();
  }

  setLocalPlayerId(playerId: number): void {
    this.localPlayerId = playerId;
    this.clearTopFive();
    this.redrawPath();
    this.redrawSelection();
    this.topFiveNeedsReconcile = true;
    if (this.quality !== 'low') this.reconcileTopFiveIfVisible();
  }

  /**
   * Update the selected tile. `armSelectionClamp` marks a direct user
   * selection move (click / arrow / planned step): it performs exactly ONE
   * virtual-target clamp to the 50%×50% window after the selection changes.
   * `snap` is reserved for the initial non-preset framing. Receipts, drags,
   * resize, wheel and silent plan changes pass neither and never pull the
   * camera back later.
   */
  setSelected(
    x: number,
    y: number,
    options?: { armSelectionClamp?: boolean; snap?: boolean },
  ): void {
    this.selection = { x, y };
    if (options?.snap) {
      this.fitMapActive = false;
      this.focusOn(x, y, 'snap');
    }
    if (options?.armSelectionClamp) this.clampToSelectionOnce();
    this.redrawSelection();
  }

  /** Toggle the restrained double-ring + ½ badge for 50% troop orders. */
  setSplitMode(enabled: boolean): void {
    if (this.splitMode === enabled) return;
    this.splitMode = enabled;
    this.redrawSelection();
  }

  /**
   * Live quality switch. Never rebuilds the board or resets camera, selection
   * or the planned route: only renderer resolution, pooled text crispness and
   * expensive optional passes change.
   */
  setQuality(quality: QualityLevel): void {
    if (this.quality === quality) return;
    this.quality = quality;
    const textResolution = qualityTextResolution(quality);
    this.splitBadge.resolution = textResolution;
    for (const entry of this.numberPool.values()) entry.label.resolution = textResolution;
    for (const entry of this.topFiveEntries.values()) entry.text.resolution = textResolution;

    const renderer = this.app.renderer;
    const nextResolution = qualityPixelRatio(window.devicePixelRatio || 1, quality);
    if (Math.abs(renderer.resolution - nextResolution) > 0.001) {
      const width = this.screenWidth();
      const height = this.screenHeight();
      renderer.resolution = nextResolution;
      renderer.resize(width, height);
    }

    if (quality === 'low') {
      this.bloomSprite.visible = false;
      this.bloomLayer.visible = false;
      this.topFiveLayer.visible = false;
      this.topFiveLayer.alpha = 0;
      this.topFiveWasVisible = false;
      this.scheduler.clear();
      this.effectsLayer.clear();
      this.clearTopFive();
      this.updateDetailLevel();
      this.applyCameraTransform(performance.now());
      this.redrawSelection();
      return;
    }

    this.bloomLayer.visible = true;
    this.bloom.dirty = true;
    this.bloom.renderedZoom = -1;
    this.topFiveWasVisible = false;
    this.topFiveLayoutDirty = true;
    this.topFiveNeedsReconcile = true;
    if (this.state) {
      updateBloomTargets(this.state, (ownerId) => this.paletteFor(ownerId), this.bloom);
      this.redraw();
      this.drawBloom();
      this.bloom.renderedZoom = this.camera.zoom;
    }
    this.updateDetailLevel();
    this.applyCameraTransform(performance.now());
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
    // virtualTarget jumps to the focus; the real camera mixes toward it.
    this.focusOn(x, y, 'follow');
    if (resetZoom) this.zoomTarget = this.defaultZoom();
  }

  /**
   * C: set virtualTarget to the focus tile and toggle zoom between the 20%
   * and 80% stops of MIN_ZOOM..MAX_ZOOM. The real camera then mixes 10%/frame
   * toward virtualTarget; zoom keeps the existing exponential zoom easing.
   */
  toggleFocusZoom(x: number, y: number): FocusTier {
    const choice = nextFocusTier(this.camera.zoom, MIN_ZOOM, MAX_ZOOM);
    this.fitMapActive = false;
    this.focusOn(x, y, 'follow');
    this.zoomTarget = choice.zoom;
    return choice.tier;
  }

  zoomBy(factor: number): void {
    this.fitMapActive = false;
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

  private currentWorldViewport(): WorldRect {
    return cameraWorldViewport(
      this.camera,
      this.screenWidth(),
      this.screenHeight(),
      this.viewportScratch,
    );
  }

  private effectViewport(): WorldRect {
    return padWorldRect(this.currentWorldViewport(), EFFECT_CULL_MARGIN);
  }

  /** Redraw only when the visible viewport leaves the previously drawn ring. */
  private ensureViewportCoverage(): void {
    if (!this.state) return;
    const viewport = this.currentWorldViewport();
    if (viewportCoveredByDrawnMap(
      viewport,
      this.renderedCoverage,
      this.state.width,
      this.state.height,
      TILE_SIZE,
    )) return;
    this.redraw();
    this.topFiveNeedsReconcile = true;
    if (this.quality !== 'low') {
      this.reconcileTopFiveIfVisible();
      this.drawBloom();
      this.bloom.renderedZoom = this.camera.zoom;
    }
  }

  private reconcileTopFiveIfVisible(): void {
    if (
      !this.state
      || this.quality === 'low'
      || !this.topFiveLayer.visible
    ) return;
    this.reconcileTopFive(this.state);
  }

  /** Fast path for ticks that only change army numerals (income/moves). */
  private syncChangedNumbers(): void {
    const state = this.state;
    if (!state || state.width <= 0 || this.stateDelta.changedArmyCount === 0) return;
    const bounds = this.renderedTileBounds;
    for (let i = 0; i < this.stateDelta.changedArmyCount; i += 1) {
      const idx = this.stateDelta.changedArmy[i];
      const x = idx % state.width;
      const y = (idx - x) / state.width;
      const inBounds = x >= bounds.minX && x <= bounds.maxX
        && y >= bounds.minY && y <= bounds.maxY;
      const kind = tileNumberKindAt(state, idx);
      if (!inBounds || kind === 'none') {
        const entry = this.numberPool.get(idx);
        if (entry) entry.label.visible = false;
        continue;
      }
      this.syncTileNumber(
        idx,
        x * TILE_SIZE,
        y * TILE_SIZE,
        state.terrain[idx],
        state.army[idx],
        kind === 'intel',
      );
    }
  }

  private renderEffects(now: number): void {
    if (this.quality === 'low') return;
    this.scheduler.render(this.effectsLayer, now, TILE_SIZE, this.effectViewport());
  }

  private redraw(): void {
    if (!this.state) return;
    const state = this.state;
    const { width, height, terrain, owner, army, visible } = state;
    const now = performance.now();
    const viewport = this.currentWorldViewport();
    const bounds = tileBoundsForViewport(
      viewport,
      TILE_SIZE,
      width,
      height,
      VIEWPORT_SAFETY_TILES,
    );
    this.renderedTileBounds = bounds;
    this.renderedCoverage = worldRectForTileBounds(bounds, TILE_SIZE);

    this.drawBackdrop();
    this.terrainLayer.clear();
    this.memoryGlyphLayer.clear();
    this.glyphLayer.clear();
    this.baseLayer.clear();
    this.territoryLayer.clear();

    drawTerritoryFills(
      this.terrainLayer,
      state,
      bounds,
      this.boundaryRules,
      (ownerId) => this.paletteFor(ownerId),
    );
    const boundaryRuns = collectBoundaryRuns(state, bounds, this.boundaryRules);
    drawTerritoryInnerShade(this.terrainLayer, boundaryRuns);
    const activeNumbers = new Set<number>();

    for (let y = bounds.minY; y <= bounds.maxY; y += 1) {
      for (let x = bounds.minX; x <= bounds.maxX; x += 1) {
        const idx = y * width + x;
        const tileType = terrain[idx];
        if (tileType === TileType.Unknown) continue;
        const numberKind = tileNumberKindAt(state, idx);

        const px = x * TILE_SIZE;
        const py = y * TILE_SIZE;
        if (visible[idx] !== 1) {
          // Explored terrain stays geographically remembered after it leaves
          // sight and is dimmer than live neutral ground: never an owner or
          // bloom. The one stored memory value is preset intel – a City's or
          // Neutral garrison's signed initial army (owner 0) – drawn with the
          // compact icon and a low-brightness numeral above it.
          drawNeutralPlate(this.terrainLayer, px, py, tileType, true);
          if (tileType === TileType.Mountain) {
            drawMountainIcon(this.memoryGlyphLayer, px, py);
          } else if (tileType === TileType.City) {
            if (numberKind === 'intel') {
              drawCompactCityIcon(this.memoryGlyphLayer, px, py, NEUTRAL_PALETTE);
              activeNumbers.add(idx);
              this.syncTileNumber(idx, px, py, tileType, army[idx], true);
            } else {
              drawCityIcon(this.memoryGlyphLayer, px, py, NEUTRAL_PALETTE);
            }
          } else if (tileType === TileType.Neutral) {
            if (numberKind === 'intel') {
              drawCompactNeutralGuardIcon(this.memoryGlyphLayer, px, py);
              activeNumbers.add(idx);
              this.syncTileNumber(idx, px, py, tileType, army[idx], true);
            } else {
              drawNeutralGuardIcon(this.memoryGlyphLayer, px, py);
            }
          } else if (tileType === TileType.Base) {
            drawBaseIcon(this.memoryGlyphLayer, px, py);
          } else if (tileType === TileType.Ocean) {
            drawOceanGlyph(this.memoryGlyphLayer, px, py, true);
          }
          continue;
        }
        const tileOwner = owner[idx];
        const tileArmy = army[idx];

        if (!this.isTerritoryIndex(state, idx)) {
          // Mountains are ordinary unowned gaps for every territory visual.
          // Their own darker plate + mountain glyph remain readable, but there
          // is no enclosure recolour or hole-specific light suppression.
          drawNeutralPlate(this.terrainLayer, px, py, tileType);
        }

        if (tileType === TileType.Mountain) {
          drawMountainIcon(this.glyphLayer, px, py);
        } else if (tileType === TileType.Ocean) {
          // Occupied water stays water: a quiet owner wash + inner keyline sits
          // under the unchanged wave mark, and the live number is drawn by the
          // shared numerals layer below. Never a territory fill, contour or
          // bloom, and never a city/income emblem.
          if (tileOwner > 0 && tileArmy > 0) {
            drawOccupiedOceanOverlay(this.glyphLayer, px, py, this.paletteFor(tileOwner));
          }
          drawOceanGlyph(this.glyphLayer, px, py, false);
        } else if (tileType === TileType.City) {
          const palette = tileOwner > 0 ? this.paletteFor(tileOwner) : NEUTRAL_PALETTE;
          // A signed garrison (negative or positive) moves the numeral to the
          // top band and uses the compact skyline so the number never covers it.
          if (tileArmy !== 0) drawCompactCityIcon(this.glyphLayer, px, py, palette);
          else drawCityIcon(this.glyphLayer, px, py, palette);
        } else if (tileType === TileType.Base) {
          if (tileArmy !== 0) drawCompactBaseIcon(this.baseLayer, px, py);
          else drawBaseIcon(this.baseLayer, px, py);
        } else if (tileType === TileType.Neutral) {
          // A visible Neutral always carries its current garrison numeral
          // (0 / negative included), so it always uses the compact shield.
          if (numberKind === 'live') {
            drawCompactNeutralGuardIcon(this.glyphLayer, px, py);
          } else {
            drawNeutralGuardIcon(this.glyphLayer, px, py);
          }
        }

        if (numberKind === 'live') {
          activeNumbers.add(idx);
          this.syncTileNumber(idx, px, py, tileType, tileArmy, false);
        }
      }
    }

    drawNeutralHairlines(this.terrainLayer, state, bounds, this.boundaryRules);
    for (const [idx, entry] of this.numberPool) {
      if (!activeNumbers.has(idx)) entry.label.visible = false;
    }

    drawTerritoryLinework(
      this.territoryLayer,
      state,
      bounds,
      this.boundaryRules,
      (ownerId) => this.paletteFor(ownerId),
    );
    this.redrawPath();
    this.redrawSelection();
    this.renderEffects(now);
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
      label.resolution = qualityTextResolution(this.quality);
      this.numbersLayer.addChild(label);
      entry = { label, army: -1, tier: -1, intel, scale: 1 };
      this.numberPool.set(idx, entry);
    }
    const tier = numberTierFor(tileArmy);
    const intelChanged = entry.intel !== intel;
    let needsFit = false;
    if (entry.tier !== tier || intelChanged) {
      entry.label.style = (intel ? this.intelNumberStyles : this.numberStyles)[tier];
      entry.tier = tier;
      entry.intel = intel;
      needsFit = true;
    }
    let text = entry.label.text;
    if (entry.army !== tileArmy || intelChanged) {
      text = displayArmyNumber(formatArmyNumber(tileArmy), intel ? 'intel' : 'live');
      if (entry.label.text !== text) {
        entry.label.text = text;
        needsFit = true;
      }
      entry.army = tileArmy;
    }
    // Fit signed captions (e.g. -9999) inside the 48 px tile. The pure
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

  private drawBackdrop(): void {
    const state = this.state;
    if (!state) return;
    const key = `${state.width}x${state.height}`;
    if (this.backdropKey === key) return;
    this.backdropKey = key;
    drawMapBackdrop(this.backdropLayer, state);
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
    const key = `${state.width}x${state.height}`;
    if (this.rimRenderedKey === key && Math.abs(zoom - this.rimRenderedZoom) < 0.0012) return;
    this.rimRenderedKey = key;
    this.rimRenderedZoom = zoom;
    drawWorldRim(this.worldRimLayer, state, zoom);
  }

  // ---------------------------------------------------------------------------
  // Selection and planned route
  // ---------------------------------------------------------------------------

  private redrawSelection(): void {
    const showFrame = !this.spectating && this.selection !== null;
    const palette = showFrame ? this.paletteFor(this.localPlayerId) : NEUTRAL_PALETTE;
    if (!selectionFrameNeedsRedrawFor(
      this.selectionFrameCache,
      this.selection,
      this.splitMode,
      this.spectating,
      this.camera.zoom,
      palette.light,
    )) return;
    const input: SelectionFrameInput = {
      selection: this.selection,
      splitMode: this.splitMode,
      spectating: this.spectating,
      zoom: this.camera.zoom,
      palette,
    };
    drawSelectionFrame(this.selectionLayer, this.splitBadge, input);
    this.selectionFrameCache = selectionFrameCacheFor(input);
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

  private updateBloom(delta: number): void {
    if (this.quality === 'low' || !this.state || this.bloom.intensity.length === 0) return;
    if (stepBloomField(this.bloom, delta, this.camera.zoom)) {
      this.drawBloom();
      this.bloom.renderedZoom = this.camera.zoom;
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
    if (this.quality === 'low') {
      this.bloomSprite.visible = false;
      return;
    }
    const state = this.state;
    const ctx = this.bloomCanvas.getContext('2d');
    if (!state || !ctx) {
      this.bloomSprite.visible = false;
      return;
    }

    const textureSize = BLOOM_TEXTURE_SIZE;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, textureSize, textureSize);
    const viewport = this.currentWorldViewport();
    const cullWorld = padWorldRect(viewport, BLOOM_CULL_WORLD_MARGIN);
    const cullBounds = tileBoundsForViewport(
      cullWorld,
      TILE_SIZE,
      state.width,
      state.height,
      0,
    );
    this.paintBloomMask(state, cullBounds, cullWorld);

    const sourceField = collectBloomSources(state, cullBounds, this.bloom.intensity);
    const roi = sourceField ? computeBloomRoi(sourceField, cullWorld) : null;
    if (!sourceField || !roi) {
      this.bloomSprite.visible = false;
      this.bloomTexture.baseTexture.update();
      return;
    }

    const zoom = Math.max(0.01, this.camera.zoom);
    const pixelsPerWorld = roi.pixelsPerWorld;
    let drewAny = false;
    // Draw every owner into one transparent pass (the per-owner subtractions
    // below are identical masks), then subtract visible land once. This keeps
    // exactly the same source-over ordering while removing K canvases/clears.
    for (const [, ownerSources] of sourceField.sources) {
      for (const source of ownerSources) {
        const strength = this.bloom.intensity[source.idx];
        if (strength < BLOOM_MIN_DRAW) continue;
        const rgbIndex = source.idx * 3;
        const red = Math.round(this.bloom.rgb[rgbIndex]);
        const green = Math.round(this.bloom.rgb[rgbIndex + 1]);
        const blue = Math.round(this.bloom.rgb[rgbIndex + 2]);
        const stamp = this.bloomStampFor(red, green, blue);
        if (!stamp) continue;
        const reach = bloomReachForStrength(strength, zoom);
        const count = bloomSampleCount(reach);
        const radius = reach * pixelsPerWorld;
        if (radius <= 0) continue;
        const peak = Math.min(1, BLOOM_RADIAL_PEAK * strength);
        const px = source.x * TILE_SIZE;
        const py = source.y * TILE_SIZE;
        ctx.globalAlpha = peak;
        for (let sample = 0; sample < count; sample += 1) {
          const along = ((sample + 0.5) / count) * TILE_SIZE;
          let wx = px;
          let wy = py;
          if (source.side === 0) {
            wx = px + along;
          } else if (source.side === 1) {
            wx = px + TILE_SIZE;
            wy = py + along;
          } else if (source.side === 2) {
            wy = py + TILE_SIZE;
            wx = px + along;
          } else {
            wy = py + along;
          }
          const cx = (wx - roi.x) * pixelsPerWorld;
          const cy = (wy - roi.y) * pixelsPerWorld;
          ctx.drawImage(stamp, cx - radius, cy - radius, radius * 2, radius * 2);
          drewAny = true;
        }
      }
    }

    if (drewAny) {
      // Subtract visible owned land and Neutral garrisons only. Visible ocean
      // is deliberately left in place so adjacent territory bloom may fall
      // softly onto the water; ocean still never emits because it is not
      // territory or part of the component pass.
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = 'rgba(0, 0, 0, 1)';
      const runs = collectBloomSubtractRuns(state, cullBounds, this.bloomSubtractRuns);
      const data = runs.data;
      for (let i = 0; i < runs.count; i += 1) {
        const offset = i * 3;
        const tileX = data[offset];
        const tileY = data[offset + 1];
        const width = data[offset + 2];
        ctx.fillRect(
          (tileX * TILE_SIZE - roi.x) * pixelsPerWorld,
          (tileY * TILE_SIZE - roi.y) * pixelsPerWorld,
          width * TILE_SIZE * pixelsPerWorld,
          TILE_SIZE * pixelsPerWorld,
        );
      }
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
    }

    this.bloomSprite.position.set(roi.x, roi.y);
    this.bloomSprite.scale.set(1 / pixelsPerWorld);
    this.bloomSprite.visible = drewAny;
    this.bloomTexture.baseTexture.update();
  }

  /** One reusable white-alpha radial stamp; colours are cached as tinted copies. */
  private ensureBloomStampMask(): HTMLCanvasElement | null {
    if (this.bloomStampMask) return this.bloomStampMask;
    const size = BLOOM_STAMP_SIZE;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const image = ctx.createImageData(size, size);
    const data = image.data;
    let offset = 0;
    for (let y = 0; y < size; y += 1) {
      const ny = ((y + 0.5) / size) * 2 - 1;
      for (let x = 0; x < size; x += 1, offset += 4) {
        const nx = ((x + 0.5) / size) * 2 - 1;
        const q = Math.hypot(nx, ny);
        data[offset] = 255;
        data[offset + 1] = 255;
        data[offset + 2] = 255;
        data[offset + 3] = Math.round(bloomRadialAlphaAt(q) * 255);
      }
    }
    ctx.putImageData(image, 0, 0);
    this.bloomStampMask = canvas;
    return canvas;
  }

  private bloomStampFor(red: number, green: number, blue: number): HTMLCanvasElement | null {
    const r = red & 0xff;
    const g = green & 0xff;
    const b = blue & 0xff;
    const key = (r << 16) | (g << 8) | b;
    const cached = this.bloomStamps.get(key);
    if (cached) return cached;
    const mask = this.ensureBloomStampMask();
    if (!mask) return null;
    const stamp = document.createElement('canvas');
    stamp.width = BLOOM_STAMP_SIZE;
    stamp.height = BLOOM_STAMP_SIZE;
    const stampCtx = stamp.getContext('2d');
    if (!stampCtx) return null;
    stampCtx.drawImage(mask, 0, 0);
    stampCtx.globalCompositeOperation = 'source-in';
    stampCtx.fillStyle = `rgb(${r}, ${g}, ${b})`;
    stampCtx.fillRect(0, 0, BLOOM_STAMP_SIZE, BLOOM_STAMP_SIZE);
    // Steady states need at most one tint per player; the small LRU bound
    // covers owner-transition frames without unbounded canvas growth.
    if (this.bloomStamps.size >= 32) {
      const oldest = this.bloomStamps.keys().next().value;
      if (oldest !== undefined) this.bloomStamps.delete(oldest);
    }
    this.bloomStamps.set(key, stamp);
    return stamp;
  }

  private paintBloomMask(
    state: BoardGameState,
    bounds: TileBounds,
    cullWorld: WorldRect,
  ): void {
    const mask = this.bloomMask;
    mask.clear();
    mask.beginFill(0xffffff, 1);
    const runs = collectBloomMaskRuns(state, bounds, this.bloomMaskRuns);
    const data = runs.data;
    for (let i = 0; i < runs.count; i += 1) {
      // Fog (hidden or remembered), unknown cells and Neutral garrisons never
      // receive light. Visible ocean is allowed so adjacent land bloom can
      // soften onto the water without making the sea itself glow.
      const offset = i * 3;
      mask.drawRect(
        data[offset] * TILE_SIZE,
        data[offset + 1] * TILE_SIZE,
        data[offset + 2] * TILE_SIZE,
        TILE_SIZE,
      );
    }
    // Out-of-map is known backdrop, not fog: let capped glow round the map
    // edge. Clip each strip to the culling viewport so the mask stays local.
    const mapWidth = state.width * TILE_SIZE;
    const mapHeight = state.height * TILE_SIZE;
    const pad = BLOOM_MAX_REACH;
    const strips: WorldRect[] = [
      { left: -pad, top: -pad, right: mapWidth + pad, bottom: 0 },
      { left: -pad, top: mapHeight, right: mapWidth + pad, bottom: mapHeight + pad },
      { left: -pad, top: 0, right: 0, bottom: mapHeight },
      { left: mapWidth, top: 0, right: mapWidth + pad, bottom: mapHeight },
    ];
    for (const strip of strips) {
      const clipped = intersectWorldRects(strip, cullWorld);
      if (!clipped) continue;
      mask.drawRect(
        clipped.left,
        clipped.top,
        clipped.right - clipped.left,
        clipped.bottom - clipped.top,
      );
    }
    mask.endFill();
  }
  // ---------------------------------------------------------------------------
  // Fixed-screen-size top five local armies in the overview
  // ---------------------------------------------------------------------------

  private reconcileTopFive(state: BoardGameState): void {
    if (this.quality === 'low') return;
    const candidates: TopFiveCandidate[] = [];
    const bounds = this.renderedTileBounds;
    for (let y = bounds.minY; y <= bounds.maxY; y += 1) {
      for (let x = bounds.minX; x <= bounds.maxX; x += 1) {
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
    this.topFiveNeedsReconcile = false;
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

    const bounds = this.renderedTileBounds;
    for (let y = bounds.minY; y <= bounds.maxY; y += 1) {
      for (let x = bounds.minX; x <= bounds.maxX; x += 1) {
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
  private isTopFiveAnchorWithin(x: number, y: number, padding: number): boolean {
    const anchor = this.tileScreenAnchor(x, y);
    return pointInRect(anchor.x, anchor.y, {
      left: 0,
      top: 0,
      right: this.screenWidth(),
      bottom: this.screenHeight(),
    }, padding);
  }

  private isTopFiveAnchorOnScreen(x: number, y: number): boolean {
    return this.isTopFiveAnchorWithin(x, y, 4);
  }

  private planTopFiveOffsets(): void {
    const all = [...this.topFiveEntries.values()]
      .filter((entry) => ((entry.target && entry.shown)
        || (!entry.target && entry.alpha > 0.001))
        && this.isTopFiveAnchorWithin(entry.x, entry.y, TOP5_SCREEN_CULL_MARGIN));
    const active = [...this.topFiveEntries.values()]
      .filter((entry) => entry.target
        && entry.shown
        && this.isTopFiveAnchorWithin(entry.x, entry.y, TOP5_SCREEN_CULL_MARGIN))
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
    const accent = this.paletteFor(this.localPlayerId).light;
    const { width, height, radius } = entry.metrics;
    if (
      entry.paintedPositionInitialized === entry.positionInitialized
      && entry.paintedAccent === accent
      && (
        !entry.positionInitialized
        || (
          entry.paintedAnchorX === entry.anchorX
          && entry.paintedAnchorY === entry.anchorY
          && entry.paintedLabelX === entry.labelX
          && entry.paintedLabelY === entry.labelY
          && entry.paintedWidth === width
          && entry.paintedHeight === height
          && entry.paintedRadius === radius
        )
      )
    ) return;

    const g = entry.graphics;
    const leader = entry.leaderGraphics;
    g.clear();
    leader.clear();
    entry.paintedPositionInitialized = entry.positionInitialized;
    entry.paintedAccent = accent;
    if (!entry.positionInitialized) return;

    // The container is the smooth card centre L. A is the exact tile centre
    // this frame, so the anchor stays live while the card trails behind it.
    const anchorX = entry.anchorX - entry.labelX;
    const anchorY = entry.anchorY - entry.labelY;
    const attachFromAnchor = topFiveLeaderAttach({ x: -anchorX, y: -anchorY }, width, height, radius);
    const attachX = anchorX + attachFromAnchor.x;
    const attachY = anchorY + attachFromAnchor.y;
    const left = -width / 2;
    const top = -height / 2;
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
    entry.paintedAnchorX = entry.anchorX;
    entry.paintedAnchorY = entry.anchorY;
    entry.paintedLabelX = entry.labelX;
    entry.paintedLabelY = entry.labelY;
    entry.paintedWidth = width;
    entry.paintedHeight = height;
    entry.paintedRadius = radius;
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
      .filter((entry) => isOverviewCardCollidable(entry) && this.isTopFiveAnchorOnScreen(entry.x, entry.y));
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
    text.resolution = qualityTextResolution(this.quality);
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
      paintedPositionInitialized: false,
      paintedAnchorX: Number.NaN,
      paintedAnchorY: Number.NaN,
      paintedLabelX: Number.NaN,
      paintedLabelY: Number.NaN,
      paintedWidth: Number.NaN,
      paintedHeight: Number.NaN,
      paintedRadius: Number.NaN,
      paintedAccent: Number.NaN,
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
    if (this.quality === 'low' || !this.topFiveLayer.visible) {
      if (this.quality === 'low') this.topFiveLayer.visible = false;
      this.topFiveWasVisible = false;
      return;
    }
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

    for (const [idx, entry] of this.topFiveEntries) {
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
    const onScreenIds = new Set<number>();
    for (const entry of entries) {
      const anchor = this.tileScreenAnchor(entry.x, entry.y);
      entry.anchorX = anchor.x;
      entry.anchorY = anchor.y;
      if (this.isTopFiveAnchorOnScreen(entry.x, entry.y)) onScreenIds.add(entry.id);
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
      if (!onScreenIds.has(entry.id)) continue;
      let rawTargetX = entry.anchorX;
      let rawTargetY = entry.anchorY;
      if (entry.target && entry.shown) {
        const trailing = trailingOverviewOffset(
          entry.travelDirX,
          entry.travelDirY,
          this.camera.zoom,
          entry.metrics,
          TILE_SIZE,
        );
        if (trailing) {
          rawTargetX += trailing.x;
          rawTargetY += trailing.y;
        } else {
          rawTargetX += entry.offsetX;
          rawTargetY += entry.offsetY;
        }
      }
      const targetBounds = this.topFiveLabelBounds(entry.metrics.width, entry.metrics.height);
      const targetX = clamp(rawTargetX, targetBounds.minX, targetBounds.maxX);
      const targetY = clamp(rawTargetY, targetBounds.minY, targetBounds.maxY);
      let x = entry.labelX;
      let y = entry.labelY;
      let vx = entry.velocityX;
      let vy = entry.velocityY;
      for (let index = 0; index < substeps; index += 1) {
        const ax = (targetX - x) * TOP5_SPRING_OMEGA * TOP5_SPRING_OMEGA
          - 2 * TOP5_SPRING_ZETA * TOP5_SPRING_OMEGA * vx;
        const ay = (targetY - y) * TOP5_SPRING_OMEGA * TOP5_SPRING_OMEGA
          - 2 * TOP5_SPRING_ZETA * TOP5_SPRING_OMEGA * vy;
        vx += ax * substep;
        vy += ay * substep;
        x += vx * substep;
        y += vy * substep;
      }
      if (overviewSpringAtRest(x, y, vx, vy, targetX, targetY)) {
        x = targetX;
        y = targetY;
        vx = 0;
        vy = 0;
      }
      entry.labelX = x;
      entry.labelY = y;
      entry.velocityX = vx;
      entry.velocityY = vy;
    }
    // Only painted cards may collide. A hidden cluster member is intentionally
    // parked behind its representative; letting its unpainted rectangle
    // displace the card would push the visible label back over the anchor.
    this.settleTopFiveLabels(entries.filter((entry) =>
      onScreenIds.has(entry.id) && isOverviewCardCollidable(entry)));

    for (const entry of entries) {
      const onScreen = onScreenIds.has(entry.id);
      entry.container.alpha = entry.alpha;
      entry.container.visible = onScreen && entry.alpha > 0.001;
      entry.leaderGraphics.alpha = entry.alpha;
      entry.leaderGraphics.visible = onScreen && entry.alpha > 0.001;
      entry.container.position.set(entry.labelX, entry.labelY);
      if (overviewVisible && entry.container.visible) this.paintTopFiveGraphics(entry);
    }

    if (overviewVisible && !plannedThisFrame) {
      if (now - this.topFiveLastConflictCheck >= TOP5_CONFLICT_CHECK_MS) {
        const elapsed = Math.min(500, Math.max(0, now - this.topFiveLastConflictCheck));
        this.topFiveLastConflictCheck = now;
        const onScreenEntries = entries.filter((entry) => onScreenIds.has(entry.id));
        const settled = onScreenEntries.length > 0 && onScreenEntries.every((entry) =>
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
    this.topFiveNeedsReconcile = true;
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
    this.advanceCamera(delta);
    this.ensureWorldRim();
    this.applyCameraTransform(now);
    this.ensureViewportCoverage();
    this.updateDetailLevel();
    // The focus lens is screen-constant, so its world-space stroke weights
    // follow the smoothed zoom every frame (cheap: two rings and four brackets).
    this.redrawSelection();
    this.renderBlockedFeedback(now);
    if (this.quality !== 'low') {
      this.updateBloom(delta);
      this.updateTopFive(delta);
      this.renderEffects(now);
    }

    if (this.blockedAnimation && now - this.blockedAnimation.startedAt >= this.blockedAnimation.duration) {
      this.blockedAnimation = null;
    }
  };

  /**
   * One-shot clamp invoked only by `setSelected` when a direct selection move
   * passes `armSelectionClamp`. It jumps virtualTarget to contain the selection
   * box in the centred 50%×50% window; the real camera still mixes 10%/frame.
   * It is never called by onFrame, pointer release, resize, wheel or blur.
   */
  private clampToSelectionOnce(): void {
    if (!this.state || !this.selection) return;
    const allowed = shouldClampAfterSelectionMove(true, {
      spectating: this.spectating,
      dragging: this.pointerDragging,
      heldPointers: this.heldPointers.size,
    });
    if (!allowed) return;
    this.clampVirtualTargetToWorld();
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
    const maxX = Math.max(0, this.state.width * TILE_SIZE);
    const maxY = Math.max(0, this.state.height * TILE_SIZE);
    if (this.virtualTarget.x < 0) this.virtualTarget.x = 0;
    else if (this.virtualTarget.x > maxX) this.virtualTarget.x = maxX;
    if (this.virtualTarget.y < 0) this.virtualTarget.y = 0;
    else if (this.virtualTarget.y > maxY) this.virtualTarget.y = maxY;
  }

  /**
   * Two overlapping LOD ramps: world-scaled numerals fade away in the far view,
   * then the fixed-screen top five fade in. Glyphs recede a little further so
   * the overview stays a territory silhouette instead of a field of specks.
   */
  private updateDetailLevel(): void {
    const zoom = this.camera.zoom;
    if (zoom === this.detailZoom && this.quality === this.detailQuality) return;
    this.detailZoom = zoom;
    this.detailQuality = this.quality;
    const wasTopFiveVisible = this.topFiveLayer.visible;
    const labels = smoothstep(
      (zoom - NUMBER_LOD_HIDDEN_ZOOM) / (NUMBER_LOD_FULL_ZOOM - NUMBER_LOD_HIDDEN_ZOOM),
    );
    this.numbersLayer.alpha = labels;
    this.numbersLayer.visible = labels > 0.01;

    const topFiveReveal = this.quality === 'low'
      ? 0
      : 1 - smoothstep(
        (zoom - TOP5_LOD_FULL_ZOOM) / (TOP5_LOD_HIDDEN_ZOOM - TOP5_LOD_FULL_ZOOM),
      );
    const nextTopFiveVisible = topFiveReveal > 0.01;
    this.topFiveLayer.alpha = topFiveReveal;
    this.topFiveLayer.visible = nextTopFiveVisible;
    if (!nextTopFiveVisible) {
      this.topFiveWasVisible = false;
    } else if (!wasTopFiveVisible) {
      // The callout layer was skipped while hidden. Refresh it once and snap
      // its cards onto the live anchors as the layer fades back in.
      this.topFiveWasVisible = false;
      if (this.topFiveNeedsReconcile && this.state) this.reconcileTopFive(this.state);
      for (const entry of this.topFiveEntries.values()) {
        entry.positionInitialized = false;
        entry.velocityX = 0;
        entry.velocityY = 0;
      }
    }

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
    const alpha = cameraFollowAlpha(frames);
    if (alpha > 0) {
      const dx = this.virtualTarget.x - this.camera.x;
      const dy = this.virtualTarget.y - this.camera.y;
      if (Math.abs(dx) <= 0.0005 && Math.abs(dy) <= 0.0005) {
        // Sub-thousandth-of-a-pixel residual: snap so idle frames are exact.
        this.camera.x = this.virtualTarget.x;
        this.camera.y = this.virtualTarget.y;
      } else {
        this.camera.x += dx * alpha;
        this.camera.y += dy * alpha;
      }
      // Zoom keeps the previous smooth exponential feel (seconds-based).
      const zoomFollow = 1 - Math.exp(-(frames / 60) * 10);
      const dz = this.zoomTarget - this.camera.zoom;
      if (Math.abs(dz) <= 0.00001) this.camera.zoom = this.zoomTarget;
      else this.camera.zoom += dz * zoomFollow;
    }
    this.clampCameraToWorldBounds();
  }

  private applyCameraTransform(now: number): void {
    // One outward nudge along the failed step, then one smooth release. No
    // oscillation, no cross-axis wobble: the impact reads as a restrained
    // physical tap while ring/cross feedback carries most of the signal.
    let shakeX = 0;
    let shakeY = 0;
    if (now - this.shakeStartedAt < FAILURE_RECOIL_TOTAL_MS) {
      const shake = failureRecoilOffset(
        now - this.shakeStartedAt,
        this.shakeAmplitude,
        this.shakeDirectionX,
        this.shakeDirectionY,
      );
      shakeX = shake.x;
      shakeY = shake.y;
    }
    const scale = this.camera.zoom;
    const worldX = this.screenWidth() / 2 - this.camera.x * scale + shakeX;
    const worldY = this.screenHeight() / 2 - this.camera.y * scale + shakeY;
    if (
      scale === this.lastWorldScale
      && worldX === this.lastWorldX
      && worldY === this.lastWorldY
    ) return;
    this.world.scale.set(scale);
    this.world.position.set(worldX, worldY);
    this.lastWorldScale = scale;
    this.lastWorldX = worldX;
    this.lastWorldY = worldY;
  }

  /**
   * Keep virtualTarget and the real camera centre inside the map's world
   * rectangle. virtualTarget is world-clamped before the selection clamp; the
   * feasible interval for a selection inside the world always intersects that
   * rectangle, so the selection clamp can never push it back out or oscillate.
   */
  private clampCameraToWorldBounds(): void {
    if (this.state) {
      this.clampVirtualTargetToWorld();
      const maxX = Math.max(0, this.state.width * TILE_SIZE);
      const maxY = Math.max(0, this.state.height * TILE_SIZE);
      if (this.camera.x < 0) this.camera.x = 0;
      else if (this.camera.x > maxX) this.camera.x = maxX;
      if (this.camera.y < 0) this.camera.y = 0;
      else if (this.camera.y > maxY) this.camera.y = maxY;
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
    if (!this.blockedAnimation) {
      if (this.blockedFeedbackVisible) {
        g.clear();
        this.blockedFeedbackVisible = false;
      }
      return;
    }
    g.clear();
    this.blockedFeedbackVisible = true;
    this.drawBlockedAnimation(g, this.blockedAnimation, now);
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
    const feedbackBounds = {
      left: Math.min(fx, tx) - TILE_SIZE,
      right: Math.max(fx, tx) + TILE_SIZE,
      top: Math.min(fy, ty) - TILE_SIZE,
      bottom: Math.max(fy, ty) + TILE_SIZE,
    };
    if (!rectsIntersect(feedbackBounds, this.effectViewport())) return;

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
      this.ensureViewportCoverage();
      return;
    }
    // Never teleport, reset zoom or clamp back to the selection on resize.
    // The real camera stays; only the culling coverage is refreshed if needed.
    this.clampCameraToWorldBounds();
    this.applyCameraTransform(performance.now());
    this.ensureViewportCoverage();
  }

  // ---------------------------------------------------------------------------
  // Pointer / wheel input: click selects, drag pans, wheel zooms
  // ---------------------------------------------------------------------------

  private readonly handlePointerDown = (event: PointerEvent): void => {
    this.heldPointers.add(event.pointerId);
    // A held pointer prevents the one-shot selection clamp: virtualTarget
    // follows only the pointer's relative diff.
    if (event.button !== 0 || this.pointerId !== null) return;
    this.pointerId = event.pointerId;
    this.pointerStart = { x: event.clientX, y: event.clientY };
    this.pointerDragging = false;
    // Grab the VIRTUAL target, not the lagging real camera. The real camera
    // keeps mixing 10%/frame toward it, producing the slight trailing pan.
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
      // a tile click. User owns the view; releasing the drag never pulls the
      // virtual target back to the candidate frame.
      this.pointerDragging = true;
      this.fitMapActive = false;
      // Freeze any in-flight zoom transition now that the drag truly begins,
      // and rebase the relative diff to the current pointer / virtual target
      // so the grabbed world point stays exactly under the pointer.
      this.zoomTarget = this.camera.zoom;
      this.dragVirtualStart = { x: this.virtualTarget.x, y: this.virtualTarget.y };
      this.pointerStart = { x: event.clientX, y: event.clientY };
      this.dragZoom = this.camera.zoom;
      (this.app.view as HTMLCanvasElement).style.cursor = 'grabbing';
    }
    // No direct camera assignment here: onFrame's 10% mix is the visible pan.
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
    // Release never clamps. A plain click has already synchronously called
    // onTileClick -> setSelected, whose one-shot clamp (when armed) is the only
    // selection reset; a drag simply leaves the camera where the user put it.
  };

  private readonly handlePointerCancel = (event: PointerEvent): void => {
    this.endPointerGesture(event.pointerId, event.currentTarget as HTMLCanvasElement | null);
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
  };

  /** Window fallback for an up/cancel delivered outside the canvas. */
  private readonly handleWindowPointerEnd = (event: PointerEvent): void => {
    if (!this.heldPointers.has(event.pointerId)) return;
    if (event.pointerId !== this.pointerId) {
      this.heldPointers.delete(event.pointerId);
      return;
    }
    this.endPointerGesture(event.pointerId);
  };

  private readonly handleWindowBlur = (): void => {
    this.heldPointers.clear();
    this.pointerId = null;
    this.pointerDragging = false;
    (this.app.view as HTMLCanvasElement).style.cursor = 'grab';
  };

  private readonly handleWheel = (event: WheelEvent): void => {
    event.preventDefault();
    const factor = Math.exp(-event.deltaY * 0.0013);
    const newZoom = clamp(this.zoomTarget * factor, MIN_ZOOM, MAX_ZOOM);
    this.fitMapActive = false;
    this.zoomTarget = newZoom;
    // Zoom stays centred on the current point and never pulls the virtual
    // target back to the selection; no clamp is scheduled for later frames.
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
