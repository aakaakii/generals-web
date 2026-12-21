import { Application, Container, Graphics, LINE_CAP, LINE_JOIN, Text, TextStyle } from 'pixi.js';
import { TileType, type GamePlayer, type Position } from '@generals/game-core';
import { shouldOutlineOwnedSide } from './bloomRules.js';
import { BloomLayer } from './render/BloomLayer.js';
import {
  TopFiveLayer,
  type TopFiveFrameContext,
} from './render/TopFiveLayer.js';
import { ABSOLUTE_MIN_BOARD_ZOOM, boardMinZoom, fitMapZoom, MAX_BOARD_ZOOM } from './boardFit.js';
import {
  cameraFollowAlpha,
  CAMERA_MAX_STEP_FRAMES,
  shouldSuspendWideDragDetail,
} from './cameraMotion.js';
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
  nextSimplifiedZoomLatch,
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
import { numberTierFor } from './boardGeometry.js';
import {
  cameraWorldViewport,
  padWorldRect,
  rectsIntersect,
  tileBoundsForViewport,
  viewportCoveredByDrawnMap,
  viewportSafetyTilesForZoom,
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
  drawBoardHighlights,
  type BoardHighlightFocus,
} from './boardHighlights.js';
import {
  drawNeutralHairlines,
  drawTerritoryFills,
  drawTerritoryInnerShade,
  drawTerritoryLinework,
} from './boardTerritory.js';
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
  onTileRightClick?: (x: number, y: number) => void;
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

interface BlockedAnimation {
  from: Position;
  to: Position;
  reason: 'repelled' | 'blocked';
  startedAt: number;
  duration: number;
}

type CameraMode = 'follow' | 'snap';

const MAX_ZOOM = MAX_BOARD_ZOOM;
/** Extra world margin for transient effects and blocked-feedback culling. */
const EFFECT_CULL_MARGIN = 96;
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
  private readonly bloom: BloomLayer;
  /** Warm royal emblems sit above bloom so they stay crisp at every zoom. */
  private readonly baseLayer = new Graphics();
  private readonly pathLayer = new Graphics();
  private readonly selectionLayer = new Graphics();
  /** Thick focus rings and the local right-click tile marker; under numerals. */
  private readonly highlightLayer = new Graphics();
  private readonly splitBadge: Text;
  private readonly ambientLayer = new Graphics();
  private readonly numbersLayer = new Container();
  private readonly effectsLayer = new Graphics();
  // Added to the stage rather than to `world`, so the labels keep a constant
  // screen size and never inherit the camera zoom.
  private readonly topFive: TopFiveLayer;

  private readonly numberPool = new Map<number, LabelEntry>();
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

  private state: BoardGameState | null = null;
  private readonly stateShadow = createBoardStateShadow();
  private readonly stateDelta = createBoardStateDelta();
  private readonly viewportScratch: WorldRect = { left: 0, top: 0, right: 0, bottom: 0 };
  private selectionFrameCache: SelectionFrameCache | null = null;
  private highlightCache = '';
  private manualMarker: Position | null = null;
  private spectatorFocuses: readonly { playerId: number; position: Position }[] = [];
  private blockedFeedbackVisible = false;
  private localPlayerId: number;
  private onTileClick?: (x: number, y: number) => void;
  private onTileRightClick?: (x: number, y: number) => void;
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
  /** Last seen map size, used to re-clamp the camera when the dynamic floor moves. */
  private lastMapKey = '';
  private initialized = false;
  /** World rectangle covered by the last culling redraw. */
  private renderedCoverage: WorldRect | null = null;
  private renderedTileBounds: TileBounds = { minX: 0, minY: 0, maxX: -1, maxY: -1 };

  private detailZoom = Number.NaN;
  private detailQuality: QualityLevel | null = null;
  /** True during a wide-view rapid pan and its camera settle; restores exact visuals at rest. */
  private detailSuspended = false;
  private simplifiedZoomHeld = false;
  private detailGeometryStale = false;
  private lastDragMoveAt = -10000;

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
    this.onTileRightClick = options.onTileRightClick;
    this.fitMapOnStart = options.fitMapOnStart === true;
    this.spectating = options.spectating === true;
    this.quality = options.quality ?? 'standard';
    this.bloom = new BloomLayer(this.quality !== 'low');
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
    this.topFive = new TopFiveLayer(this.quality);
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
      this.bloom.view,
      this.baseLayer,
      this.pathLayer,
      this.selectionLayer,
      this.highlightLayer,
      this.splitBadge,
      this.ambientLayer,
      this.numbersLayer,
      this.effectsLayer,
      // Above fill/bloom so the rim remains a crisp edge even where a bright
      // territory halo spills past the last tile. Its outer half never covers
      // playable cells; ticks and outer hairline live entirely in the abyss.
      this.worldRimLayer,
      this.bloom.mask,
    );
    this.bloom.view.mask = this.bloom.mask;
    this.bloom.mask.renderable = false;
    this.app.stage.addChild(this.world, this.topFive.view);

    this.app.ticker.add(this.onFrame);
    this.unsubscribeEffects = onGameEvents((events) => {
      this.topFive.rememberMoves(events, this.localPlayerId);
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

  updateState(state: BoardGameState): void {
    this.state = state;
    // The dynamic zoom floor depends on the map size, so a new or resized map
    // must re-clamp an existing camera instead of keeping a now-illegal zoom.
    const mapKey = `${state.width}x${state.height}`;
    if (this.initialized && mapKey !== this.lastMapKey) {
      this.clampCameraToWorldBounds();
    }
    this.lastMapKey = mapKey;
    // applyClientDiffs mutates the typed arrays in place; the shadow keeps the
    // previous values so a numeric-only tick can skip rebuilding map Graphics.
    diffBoardState(this.stateShadow, state, this.stateDelta);
    const delta = this.stateDelta;
    if (delta.playersChanged) {
      this.paletteCache.clear();
      this.redrawPath();
    }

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
        this.bloom.updateTargets(state, (ownerId) => this.paletteFor(ownerId));
      }
      // One initial full redraw at the final framing (the old path drew the
      // default centre first, then immediately redrew after fitting).
      this.redraw();
      this.topFive.markNeedsReconcile();
      return;
    }

    if (!delta.anyChange) return;
    if (this.quality !== 'low' && delta.bloomDirty) {
      this.bloom.updateTargets(state, (ownerId) => this.paletteFor(ownerId));
      // Terrain/visibility can change the emitter mask and source geometry while
      // smoothed target values stay equal; force the canvas pass to refresh.
      this.bloom.markDirty();
    }
    if (delta.mapDirty) {
      this.redraw();
    } else {
      this.syncChangedNumbers();
    }
    this.topFive.markNeedsReconcile();
    if (this.quality !== 'low') this.reconcileTopFiveIfVisible();
  }

  setLocalPlayerId(playerId: number): void {
    this.localPlayerId = playerId;
    this.topFive.clear();
    this.redrawPath();
    this.redrawSelection();
    this.topFive.markNeedsReconcile();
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

  /** Local live-play right-click marker; `null` removes it. */
  setManualMarker(marker: Position | null): void {
    this.manualMarker = marker ? { x: marker.x, y: marker.y } : null;
    this.redrawHighlights();
  }

  /** All active players' shared focuses; drawn only while spectating. */
  setSpectatorFocuses(
    focuses: readonly { playerId: number; position: Position }[],
  ): void {
    this.spectatorFocuses = focuses.map((focus) => ({
      playerId: focus.playerId,
      position: { x: focus.position.x, y: focus.position.y },
    }));
    this.redrawHighlights();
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
    this.topFive.setQuality(quality);

    const renderer = this.app.renderer;
    const nextResolution = qualityPixelRatio(window.devicePixelRatio || 1, quality);
    if (Math.abs(renderer.resolution - nextResolution) > 0.001) {
      const width = this.screenWidth();
      const height = this.screenHeight();
      renderer.resolution = nextResolution;
      renderer.resize(width, height);
    }

    if (quality === 'low') {
      this.bloom.setEnabled(false);
      this.topFive.hide();
      this.scheduler.clear();
      this.effectsLayer.clear();
      this.topFive.clear();
      this.updateDetailLevel();
      this.applyCameraTransform(performance.now());
      this.redrawSelection();
      return;
    }

    this.bloom.setEnabled(true);
    this.bloom.invalidate();
    this.topFive.prepareForQualityRestore();
    if (this.state) {
      this.bloom.updateTargets(this.state, (ownerId) => this.paletteFor(ownerId));
      this.redraw();
      this.bloom.redraw(this.state, this.currentWorldViewport(), this.camera.zoom);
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
   * and 80% stops of the dynamic minZoom..MAX_ZOOM range. The real camera then mixes 10%/frame
   * toward virtualTarget; zoom keeps the existing exponential zoom easing.
   */
  toggleFocusZoom(x: number, y: number): FocusTier {
    const choice = nextFocusTier(this.camera.zoom, this.minZoom(), MAX_ZOOM);
    this.fitMapActive = false;
    this.focusOn(x, y, 'follow');
    this.zoomTarget = choice.zoom;
    return choice.tier;
  }

  zoomBy(factor: number): void {
    this.fitMapActive = false;
    this.zoomTarget = clamp(this.zoomTarget * factor, this.minZoom(), MAX_ZOOM);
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
    this.redrawHighlights();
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
   * Lowest zoom for the CURRENT map and viewport. Small maps keep the regular
   * 0.38 floor; a large map may zoom out until the viewport spans at least
   * 1.5x the whole map on both axes (see boardFit.ts). Every zoom path (wheel,
   * +/-, C tiers, fit, per-frame clamp) reads this instance value.
   */
  private minZoom(): number {
    const state = this.state;
    return boardMinZoom({
      screenWidth: this.screenWidth(),
      screenHeight: this.screenHeight(),
      mapWidth: state?.width ?? 0,
      mapHeight: state?.height ?? 0,
      tileSize: TILE_SIZE,
    });
  }

  /**
   * Snap to the map's geometric centre at the largest zoom that still shows
   * the whole world (with 6% margin), bounded by the dynamic minZoom floor
   * and the regular default zoom. Used for the preset-map opening framing.
   */
  private snapFitMap(state: BoardGameState): void {
    const zoom = fitMapZoom({
      screenWidth: this.screenWidth(),
      screenHeight: this.screenHeight(),
      mapWidth: state.width,
      mapHeight: state.height,
      tileSize: TILE_SIZE,
      minZoom: this.minZoom(),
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
    this.topFive.markNeedsReconcile();
    if (this.quality !== 'low') {
      // Bloom is a default global layer at every zoom, independent of the
      // overview/drag LOD that temporarily sheds glyphs, numbers and cards.
      this.bloom.redraw(this.state, this.currentWorldViewport(), this.camera.zoom);
    }
    if (!this.detailSuspended) {
      this.reconcileTopFiveIfVisible();
    }
  }

  private reconcileTopFiveIfVisible(): void {
    if (!this.state || this.quality === 'low') return;
    this.topFive.reconcileIfVisible(this.state, {
      localPlayerId: this.localPlayerId,
      renderedTileBounds: this.renderedTileBounds,
    });
  }

  private readonly topFiveFrame = (): TopFiveFrameContext => ({
    localPlayerId: this.localPlayerId,
    renderedTileBounds: this.renderedTileBounds,
    zoom: this.camera.zoom,
    cameraX: this.camera.x,
    cameraY: this.camera.y,
    virtualTargetX: this.virtualTarget.x,
    virtualTargetY: this.virtualTarget.y,
    zoomTarget: this.zoomTarget,
    worldX: this.world.position.x,
    worldY: this.world.position.y,
    worldScaleX: this.world.scale.x,
    screenWidth: this.screenWidth(),
    screenHeight: this.screenHeight(),
    numbersVisible: this.numbersLayer.visible,
    numbersAlpha: this.numbersLayer.alpha,
    accentForLocalPlayer: this.topFiveAccent,
  });

  private readonly topFiveAccent = (): number => this.paletteFor(this.localPlayerId).light;
  private readonly bloomViewport = (): WorldRect => this.currentWorldViewport();

  /** Return whether the current interaction is a wide-view rapid pan. */
  private shouldSuspendDetail(now: number): boolean {
    this.simplifiedZoomHeld = nextSimplifiedZoomLatch(this.simplifiedZoomHeld, this.camera.zoom);
    if (this.simplifiedZoomHeld) return true;
    const lagX = this.virtualTarget.x - this.camera.x;
    const lagY = this.virtualTarget.y - this.camera.y;
    const cameraLagPx = Math.hypot(lagX, lagY) * this.camera.zoom;
    return shouldSuspendWideDragDetail(
      this.pointerDragging,
      this.camera.zoom,
      now - this.lastDragMoveAt,
      this.detailSuspended,
      cameraLagPx,
    );
  }

  /**
   * Shed only the expensive detail layers during a wide fast pan. The terrain
   * plates, ownership fills/outlines, royal bases and global bloom remain, so
   * the map never turns blank; glyphs/numbers/cards return once motion rests.
   */
  private setDetailSuspended(suspended: boolean): void {
    if (this.detailSuspended === suspended) return;
    this.detailSuspended = suspended;
    this.memoryGlyphLayer.visible = !suspended;
    this.glyphLayer.visible = !suspended;
    this.effectsLayer.visible = !suspended;
    if (suspended) {
      this.numbersLayer.visible = false;
      this.topFive.setSuspended(true);
      return;
    }
    this.topFive.setSuspended(false);
    if (this.detailGeometryStale && this.state) {
      this.detailGeometryStale = false;
      this.redraw();
    }
    // Force the LOD setter to restore numbers/cards with the exact alpha for
    // the current zoom rather than waiting for a later zoom change.
    this.detailZoom = Number.NaN;
    this.updateDetailLevel();
    if (this.state && this.quality !== 'low') {
      this.bloom.redraw(this.state, this.currentWorldViewport(), this.camera.zoom);
    }
    this.topFive.markNeedsReconcile();
  }

  private handleDetailSuspension(now: number): void {
    const suspend = this.shouldSuspendDetail(now);
    if (suspend !== this.detailSuspended) this.setDetailSuspended(suspend);
  }

  private finishDetailSuspension(): void {
    // Let the next frame keep the cheap LOD while the eased camera finishes
    // gliding, then restore the exact detail once it comes to rest.
    this.lastDragMoveAt = -10000;
  }

  private pruneNumberPoolOutside(bounds: TileBounds, margin = 10): void {
    if (this.numberPool.size === 0 || !this.state) return;
    const width = this.state.width;
    for (const [idx, entry] of this.numberPool) {
      const x = idx % width;
      const y = (idx - x) / width;
      if (
        x >= bounds.minX - margin
        && x <= bounds.maxX + margin
        && y >= bounds.minY - margin
        && y <= bounds.maxY + margin
      ) continue;
      this.numbersLayer.removeChild(entry.label);
      entry.label.destroy({ texture: true, baseTexture: true });
      this.numberPool.delete(idx);
    }
  }

  /** Rebuild only the live/intel numerals inside the last culled map bounds. */
  private refreshNumbersInDrawnBounds(): void {
    const state = this.state;
    if (!state) return;
    const bounds = this.renderedTileBounds;
    const active = new Set<number>();
    if (bounds.maxX >= bounds.minX && bounds.maxY >= bounds.minY) {
      for (let y = bounds.minY; y <= bounds.maxY; y += 1) {
        for (let x = bounds.minX; x <= bounds.maxX; x += 1) {
          const idx = y * state.width + x;
          const kind = tileNumberKindAt(state, idx);
          if (kind === 'none') continue;
          active.add(idx);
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
    }
    for (const [idx, entry] of this.numberPool) {
      if (!active.has(idx)) entry.label.visible = false;
    }
    this.pruneNumberPoolOutside(bounds);
  }

  /** Fast path for ticks that only change army numerals (income/moves). */
  private syncChangedNumbers(): void {
    const state = this.state;
    if (
      !state
      || state.width <= 0
      || this.stateDelta.changedArmyCount === 0
      || this.detailSuspended
      || !this.numbersLayer.visible
    ) return;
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
    const suspended = this.detailSuspended;
    const viewport = this.currentWorldViewport();
    const bounds = tileBoundsForViewport(
      viewport,
      TILE_SIZE,
      width,
      height,
      viewportSafetyTilesForZoom(this.camera.zoom),
    );
    this.renderedTileBounds = bounds;
    this.renderedCoverage = worldRectForTileBounds(bounds, TILE_SIZE);
    this.detailGeometryStale = suspended;

    this.drawBackdrop();
    this.terrainLayer.clear();
    this.baseLayer.clear();
    this.territoryLayer.clear();
    if (!suspended) {
      this.memoryGlyphLayer.clear();
      this.glyphLayer.clear();
    }

    drawTerritoryFills(
      this.terrainLayer,
      state,
      bounds,
      this.boundaryRules,
      (ownerId) => this.paletteFor(ownerId),
    );
    if (!suspended) {
      const boundaryRuns = collectBoundaryRuns(state, bounds, this.boundaryRules);
      drawTerritoryInnerShade(this.terrainLayer, boundaryRuns);
    }
    const labelsAlpha = smoothstep(
      (this.camera.zoom - NUMBER_LOD_HIDDEN_ZOOM)
        / (NUMBER_LOD_FULL_ZOOM - NUMBER_LOD_HIDDEN_ZOOM),
    );
    const showNumbers = !suspended && labelsAlpha > 0.01;

    for (let y = bounds.minY; y <= bounds.maxY; y += 1) {
      for (let x = bounds.minX; x <= bounds.maxX; x += 1) {
        const idx = y * width + x;
        const tileType = terrain[idx];
        if (tileType === TileType.Unknown) continue;
        const numberKind = suspended ? 'none' : tileNumberKindAt(state, idx);

        const px = x * TILE_SIZE;
        const py = y * TILE_SIZE;
        if (visible[idx] !== 1) {
          // Explored terrain stays geographically remembered after it leaves
          // sight and is dimmer than live neutral ground: never an owner or
          // bloom. The one stored memory value is preset intel – a City's or
          // Neutral garrison's signed initial army (owner 0) – drawn with the
          // compact icon and a low-brightness numeral above it.
          drawNeutralPlate(this.terrainLayer, px, py, tileType, true);
          if (suspended) continue;
          if (tileType === TileType.Mountain) {
            drawMountainIcon(this.memoryGlyphLayer, px, py);
          } else if (tileType === TileType.City) {
            if (numberKind === 'intel') {
              drawCompactCityIcon(this.memoryGlyphLayer, px, py, NEUTRAL_PALETTE);
            } else {
              drawCityIcon(this.memoryGlyphLayer, px, py, NEUTRAL_PALETTE);
            }
          } else if (tileType === TileType.Neutral) {
            if (numberKind === 'intel') {
              drawCompactNeutralGuardIcon(this.memoryGlyphLayer, px, py);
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

        // Bases stay visible in the transient wide-drag LOD: they are the
        // strategic landmarks and there are only a handful per board.
        if (tileType === TileType.Base) {
          if (tileArmy !== 0) drawCompactBaseIcon(this.baseLayer, px, py);
          else drawBaseIcon(this.baseLayer, px, py);
        }

        if (suspended) continue;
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
        } else if (tileType === TileType.Neutral) {
          // A visible Neutral always carries its current garrison numeral
          // (0 / negative included), so it always uses the compact shield.
          if (numberKind === 'live') {
            drawCompactNeutralGuardIcon(this.glyphLayer, px, py);
          } else {
            drawNeutralGuardIcon(this.glyphLayer, px, py);
          }
        }
      }
    }

    if (!suspended) {
      drawNeutralHairlines(this.terrainLayer, state, bounds, this.boundaryRules);
      if (showNumbers) this.refreshNumbersInDrawnBounds();
      else this.pruneNumberPoolOutside(bounds);
    }

    drawTerritoryLinework(
      this.territoryLayer,
      state,
      bounds,
      this.boundaryRules,
      (ownerId) => this.paletteFor(ownerId),
    );
    this.redrawSelection();
    if (!suspended) this.renderEffects(now);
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
    const zoom = clamp(this.camera.zoom, this.minZoom(), MAX_ZOOM);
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

  private redrawHighlights(): void {
    const state = this.state;
    const zoom = Number.isFinite(this.camera.zoom)
      ? clamp(this.camera.zoom, ABSOLUTE_MIN_BOARD_ZOOM, MAX_BOARD_ZOOM)
      : 1;
    const focuses: BoardHighlightFocus[] = [];
    if (this.spectating && state) {
      for (const focus of this.spectatorFocuses) {
        const { x, y } = focus.position;
        if (x < 0 || y < 0 || x >= state.width || y >= state.height) continue;
        focuses.push({
          playerId: focus.playerId,
          x,
          y,
          color: this.paletteFor(focus.playerId).light,
        });
      }
    }
    const manual = !this.spectating && state && this.manualMarker
      && this.manualMarker.x >= 0 && this.manualMarker.y >= 0
      && this.manualMarker.x < state.width && this.manualMarker.y < state.height
      ? this.manualMarker
      : null;
    const key = [
      zoom.toFixed(5),
      this.spectating ? 'spectator' : 'player',
      `${state?.width ?? 0}x${state?.height ?? 0}`,
      manual ? `${manual.x},${manual.y}` : '-',
      focuses.map((focus) => `${focus.playerId}:${focus.x},${focus.y}:${focus.color}`).join('|'),
    ].join('/');
    if (key === this.highlightCache) return;
    this.highlightCache = key;
    drawBoardHighlights(this.highlightLayer, {
      manualMarker: manual,
      spectatorFocuses: focuses,
      spectating: this.spectating,
      zoom,
    });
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
  // Frame loop, focus feedback and LOD
  // ---------------------------------------------------------------------------

  private readonly onFrame = (delta = 1): void => {
    const now = performance.now();
    const state = this.state;
    if (!state) return;
    this.advanceCamera(delta);
    this.handleDetailSuspension(now);
    this.ensureWorldRim();
    this.applyCameraTransform(now);
    this.ensureViewportCoverage();
    this.updateDetailLevel();
    // The focus lens is screen-constant, so its world-space stroke weights
    // follow the smoothed zoom every frame (cheap: two rings and four brackets).
    this.redrawSelection();
    this.redrawHighlights();
    this.renderBlockedFeedback(now);
    if (this.quality !== 'low') {
      // Keep the bloom field live at overview zoom and during wide drags.
      // detailSuspended only owns glyphs/numbers/cards/effects, not bloom.
      this.bloom.update(delta, state, this.camera.zoom, this.bloomViewport);
    }
    if (!this.detailSuspended) {
      this.topFive.update(delta, state, this.topFiveFrame);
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
  private updateDetailLevel(force = false): void {
    const zoom = this.camera.zoom;
    if (!force && zoom === this.detailZoom && this.quality === this.detailQuality) return;
    this.detailZoom = zoom;
    this.detailQuality = this.quality;
    const wasNumbersVisible = this.numbersLayer.visible;
    const labels = smoothstep(
      (zoom - NUMBER_LOD_HIDDEN_ZOOM) / (NUMBER_LOD_FULL_ZOOM - NUMBER_LOD_HIDDEN_ZOOM),
    );
    this.numbersLayer.alpha = labels;
    const numbersVisible = !this.detailSuspended && labels > 0.01;
    this.numbersLayer.visible = numbersVisible;
    if (!wasNumbersVisible && numbersVisible) this.refreshNumbersInDrawnBounds();

    const topFiveReveal = this.quality === 'low'
      ? 0
      : 1 - smoothstep(
        (zoom - TOP5_LOD_FULL_ZOOM) / (TOP5_LOD_HIDDEN_ZOOM - TOP5_LOD_FULL_ZOOM),
      );
    this.topFive.setReveal(topFiveReveal, this.state, {
      localPlayerId: this.localPlayerId,
      renderedTileBounds: this.renderedTileBounds,
    });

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
    const minZoom = this.minZoom();
    this.zoomTarget = clamp(this.zoomTarget, minZoom, MAX_ZOOM);
    this.camera.zoom = clamp(this.camera.zoom, minZoom, MAX_ZOOM);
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

  private tileAtClient(clientX: number, clientY: number): Position | null {
    if (!this.state) return null;
    const view = this.app.view as HTMLCanvasElement;
    const rect = view.getBoundingClientRect();
    const worldX = this.camera.x
      + (clientX - rect.left - this.screenWidth() / 2) / this.camera.zoom;
    const worldY = this.camera.y
      + (clientY - rect.top - this.screenHeight() / 2) / this.camera.zoom;
    const x = Math.floor(worldX / TILE_SIZE);
    const y = Math.floor(worldY / TILE_SIZE);
    if (x < 0 || y < 0 || x >= this.state.width || y >= this.state.height) return null;
    return { x, y };
  }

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
    if (this.pointerDragging) this.lastDragMoveAt = performance.now();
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
      this.lastDragMoveAt = performance.now();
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
      const tile = this.tileAtClient(event.clientX, event.clientY);
      if (tile) this.onTileClick?.(tile.x, tile.y);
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
    this.finishDetailSuspension();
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
    this.finishDetailSuspension();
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
    this.finishDetailSuspension();
    (this.app.view as HTMLCanvasElement).style.cursor = 'grab';
  };

  private readonly handleWheel = (event: WheelEvent): void => {
    event.preventDefault();
    const factor = Math.exp(-event.deltaY * 0.0013);
    const newZoom = clamp(this.zoomTarget * factor, this.minZoom(), MAX_ZOOM);
    this.fitMapActive = false;
    this.zoomTarget = newZoom;
    // Zoom stays centred on the current point and never pulls the virtual
    // target back to the selection; no clamp is scheduled for later frames.
  };

  private readonly handleContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
    if (!this.state || this.spectating) return;
    const tile = this.tileAtClient(event.clientX, event.clientY);
    if (tile) this.onTileRightClick?.(tile.x, tile.y);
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
    this.topFive.clear();
    this.scheduler.clear();
    this.app.destroy(true, { children: true, texture: true, baseTexture: true });
  }
}
