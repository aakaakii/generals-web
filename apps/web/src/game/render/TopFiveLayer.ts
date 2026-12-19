import { Container, Graphics, LINE_CAP, LINE_JOIN, Text, TextStyle } from 'pixi.js';
import { TileType, type GameEvent, type Position } from '@generals/game-core';
import { formatArmyNumber } from '../armyNumbers.js';
import {
  NUMBER_LABEL_Y_OFFSET,
  NUMBER_ON_ICON_Y,
  NUMBER_STROKE_COLOR,
  NUMBER_TIERS,
  TILE_SIZE,
  TOP5_LOD_FULL_ZOOM,
  clamp,
  qualityTextResolution,
} from '../boardTheme.js';
import {
  distanceToSegment,
  numberTierFor,
  rectOverlapArea,
  segmentIntersectsRect,
  segmentsCross,
  topFiveLeaderAttach,
} from '../boardGeometry.js';
import {
  clusterOverviewLabelCells,
  isOverviewCardCollidable,
  OVERVIEW_CLUSTER_TILE_RADIUS,
  OVERVIEW_LABEL_TIERS,
  overviewLabelMetricsFor,
  overviewSpringAtRest,
  trailingOverviewOffset,
  type OverviewLabelMetrics,
} from '../overviewLabels.js';
import { pointInRect, type TileBounds } from '../viewportCulling.js';
import type { QualityLevel } from '../../quality.js';

export interface TopFiveBoardState {
  width: number;
  height: number;
  terrain: ArrayLike<number>;
  owner: ArrayLike<number>;
  army: ArrayLike<number>;
  visible: ArrayLike<number>;
}

export interface TopFiveReconcileContext {
  localPlayerId: number;
  renderedTileBounds: TileBounds;
}

export interface TopFiveFrameContext extends TopFiveReconcileContext {
  zoom: number;
  cameraX: number;
  cameraY: number;
  virtualTargetX: number;
  virtualTargetY: number;
  zoomTarget: number;
  worldX: number;
  worldY: number;
  worldScaleX: number;
  screenWidth: number;
  screenHeight: number;
  numbersVisible: boolean;
  numbersAlpha: number;
  accentForLocalPlayer: () => number;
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

/**
 * Fixed-screen-size top-five local-army labels in the overview: persistent
 * stack identity, proximity clustering, collision-scored slot planning, damped
 * screen-space springs and the cards/leaders themselves.
 */
export class TopFiveLayer {
  /** Added to the stage rather than to the world, so labels stay screen-sized. */
  readonly view = new Container();
  private readonly leaderLayer = new Container();
  private readonly cardLayer = new Container();
  /** Keyed by a persistent label id, never by a tile index. */
  private readonly entries = new Map<number, TopFiveEntry>();
  /** Authoritative one/multi-step destination per tracked card, from move events. */
  private readonly pendingMoves = new Map<number, Position>();
  private readonly textStyles: TextStyle[];
  private nextId = 1;
  private quality: QualityLevel;
  private layoutDirty = true;
  private wasVisible = false;
  private needsReconcile = true;
  /** Temporarily freezes/hides screen-space cards while the board is fast-panning. */
  private suspended = false;
  private planZoom = 1;
  private lastPlanAt = -10000;
  private lastConflictCheck = -10000;
  private conflictMs = 0;

  constructor(quality: QualityLevel) {
    this.quality = quality;
    this.textStyles = OVERVIEW_LABEL_TIERS.map((tier) => new TextStyle({
      fontFamily: 'Bahnschrift, "Segoe UI", "Microsoft YaHei", sans-serif',
      fontSize: tier.fontSize,
      fontWeight: '700',
      fill: 0xf5f9ff,
      stroke: NUMBER_STROKE_COLOR,
      strokeThickness: 1.15,
      align: 'center',
      lineJoin: 'round',
    }));
    this.view.addChild(this.leaderLayer, this.cardLayer);
    // It becomes visible only through setReveal at overview zoom.
    this.view.visible = false;
    this.view.alpha = 0;
  }

  setQuality(quality: QualityLevel): void {
    this.quality = quality;
    const textResolution = qualityTextResolution(quality);
    for (const entry of this.entries.values()) entry.text.resolution = textResolution;
  }

  hide(): void {
    this.view.visible = false;
    this.view.alpha = 0;
    this.wasVisible = false;
  }

  prepareForQualityRestore(): void {
    this.wasVisible = false;
    this.layoutDirty = true;
    this.needsReconcile = true;
  }

  markNeedsReconcile(): void {
    this.needsReconcile = true;
  }

  setSuspended(suspended: boolean): void {
    if (this.suspended === suspended) return;
    this.suspended = suspended;
    if (suspended) {
      this.view.visible = false;
      this.wasVisible = false;
      return;
    }
    this.layoutDirty = true;
    this.needsReconcile = true;
    this.wasVisible = false;
  }

  /**
   * Drive the overview fade visibility without owning the LOD curve. The first
   * reveal refreshes skipped work and snaps cards onto their live anchors.
   */
  setReveal(
    reveal: number,
    state: TopFiveBoardState | null,
    context: TopFiveReconcileContext,
  ): void {
    const wasVisible = this.view.visible;
    this.view.alpha = reveal;
    this.view.visible = !this.suspended && reveal > 0.01;
    if (!this.view.visible) {
      this.wasVisible = false;
    } else if (!wasVisible) {
      // The callout layer was skipped while hidden. Refresh it once and snap
      // its cards onto the live anchors as the layer fades back in.
      this.wasVisible = false;
      if (this.needsReconcile && state) this.reconcile(state, context);
      for (const entry of this.entries.values()) {
        entry.positionInitialized = false;
        entry.velocityX = 0;
        entry.velocityY = 0;
      }
    }
  }

  reconcileIfVisible(
    state: TopFiveBoardState | null,
    context: TopFiveReconcileContext,
  ): void {
    if (!state || this.quality === 'low' || !this.view.visible) return;
    this.reconcile(state, context);
  }

  /**
   * Resolved local move events arrive before the matching React snapshot is
   * painted. Remember where an existing tracked stack went, so reconciliation
   * can carry the same DisplayObject instead of guessing from falling army
   * numbers (income can already have refilled the vacated tile).
   */
  rememberMoves(events: GameEvent[], localPlayerId: number): void {
    for (const event of events) {
      if (
        event.type !== 'moveResolved'
        || event.playerId !== localPlayerId
        || (event.result !== 'moved' && event.result !== 'captured')
      ) continue;
      for (const tracked of this.entries.values()) {
        if (!tracked.target) continue;
        const pending = this.pendingMoves.get(tracked.id);
        const x = pending?.x ?? tracked.x;
        const y = pending?.y ?? tracked.y;
        if (x === event.from.x && y === event.from.y) {
          this.pendingMoves.set(tracked.id, { ...event.to });
          break;
        }
      }
    }
  }

  private isTerritoryIndex(state: TopFiveBoardState, idx: number): boolean {
    if (state.visible[idx] !== 1 || state.owner[idx] <= 0) return false;
    const terrain = state.terrain[idx];
    return terrain !== TileType.Unknown
      && terrain !== TileType.Mountain
      && terrain !== TileType.Ocean
      && terrain !== TileType.Neutral;
  }

  private reconcile(state: TopFiveBoardState, context: TopFiveReconcileContext): void {
    if (this.quality === 'low') return;
    const candidates: TopFiveCandidate[] = [];
    const bounds = context.renderedTileBounds;
    for (let y = bounds.minY; y <= bounds.maxY; y += 1) {
      for (let x = bounds.minX; x <= bounds.maxX; x += 1) {
        const idx = y * state.width + x;
        if (
          state.visible[idx] !== 1
          || state.owner[idx] !== context.localPlayerId
          || !this.isTerritoryIndex(state, idx)
          || state.army[idx] <= 0
        ) continue;
        candidates.push({ idx, x, y, army: state.army[idx] });
      }
    }
    candidates.sort((a, b) => b.army - a.army || a.idx - b.idx);
    const byIndex = new Map<number, TopFiveCandidate>();
    for (const candidate of candidates) byIndex.set(candidate.idx, candidate);
    const previous = [...this.entries.values()];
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
      if (!wasTarget.get(entry.id) || this.pendingMoves.has(entry.id)) continue;
      const candidate = byIndex.get(entry.idx);
      if (!candidate || carriedByIndex.has(candidate.idx)) continue;
      carriedByIndex.set(candidate.idx, entry);
      matchedCandidate.set(entry.id, candidate);
    }

    for (const entry of targetFirst) {
      if (!wasTarget.get(entry.id)) continue;
      const destination = this.pendingMoves.get(entry.id);
      if (!destination) continue;
      const candidate = byIndex.get(destination.y * state.width + destination.x);
      if (!candidate) continue;
      this.pendingMoves.delete(entry.id);
      const host = carriedByIndex.get(candidate.idx);
      if (host) {
        // Both cards stand for the merged stack now. Keep the stronger (or
        // already-visible primary) DisplayObject as its surviving label and
        // discard the other, so the leading tag visibly follows the move
        // instead of being replaced by the destination's minor tag.
        const keepMoving = entry.army > host.army || (entry.shown && !host.shown);
        if (keepMoving) {
          this.destroyEntry(host);
          carriedByIndex.set(candidate.idx, entry);
          matchedCandidate.set(entry.id, candidate);
          this.moveEntryTo(entry, candidate);
        } else {
          host.travelDirX = Math.sign(candidate.x - entry.x);
          host.travelDirY = Math.sign(candidate.y - entry.y);
          this.layoutDirty = true;
          this.destroyEntry(entry);
        }
        continue;
      }
      carriedByIndex.set(candidate.idx, entry);
      matchedCandidate.set(entry.id, candidate);
      this.moveEntryTo(entry, candidate);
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

    for (const entry of [...this.entries.values()]) {
      const candidate = matchedCandidate.get(entry.id);
      const shouldStay = Boolean(candidate && active.has(candidate.idx));
      if (entry.target !== shouldStay) {
        entry.target = shouldStay;
        this.layoutDirty = true;
      }
    }
    for (const idx of active) {
      const existing = carriedByIndex.get(idx);
      if (existing) {
        const candidate = byIndex.get(idx);
        if (candidate && existing.army !== candidate.army) this.updateEntryValue(existing, candidate);
      } else {
        const candidate = byIndex.get(idx);
        if (candidate) {
          this.layoutDirty = true;
          this.createEntry(candidate);
        }
      }
    }
    this.updateClusters();
    this.needsReconcile = false;
  }

  private moveEntryTo(entry: TopFiveEntry, candidate: TopFiveCandidate): void {
    entry.travelDirX = Math.sign(candidate.x - entry.x);
    entry.travelDirY = Math.sign(candidate.y - entry.y);
    entry.idx = candidate.idx;
    entry.x = candidate.x;
    entry.y = candidate.y;
    this.updateEntryValue(entry, candidate);
    this.layoutDirty = true;
  }

  private updateEntryValue(entry: TopFiveEntry, candidate: TopFiveCandidate): void {
    entry.army = candidate.army;
    this.refreshEntryMetrics(entry);
    this.refreshEntryLabel(entry);
  }

  private refreshEntryMetrics(entry: TopFiveEntry): void {
    const metrics = overviewLabelMetricsFor(entry.army, entry.mergeCount);
    const tierChanged = metrics.tier !== entry.metrics.tier;
    if (tierChanged || metrics.width !== entry.metrics.width) {
      entry.metrics = metrics;
      if (tierChanged) entry.text.style = this.textStyles[metrics.tier];
      this.layoutDirty = true;
    }
  }

  private refreshEntryLabel(entry: TopFiveEntry): void {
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
  private updateClusters(): void {
    const entries = [...this.entries.values()];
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
          this.refreshEntryMetrics(entry);
          changed = true;
        }
        if (previousCount.get(entry.id) !== entry.mergeCount || !nextShown) {
          this.refreshEntryLabel(entry);
        }
      }
    }
    for (const entry of entries) {
      if (entry.target) continue;
      if (entry.shown || entry.mergeCount !== 0) {
        entry.shown = false;
        entry.mergeCount = 0;
        this.refreshEntryMetrics(entry);
        this.refreshEntryLabel(entry);
        changed = true;
      }
    }
    if (changed) this.layoutDirty = true;
  }

  private tileScreenAnchor(
    x: number,
    y: number,
    frame: TopFiveFrameContext,
  ): { x: number; y: number } {
    const zoom = frame.worldScaleX;
    return {
      x: frame.worldX + (x + 0.5) * TILE_SIZE * zoom,
      y: frame.worldY + (y + 0.5) * TILE_SIZE * zoom,
    };
  }

  /** Allowed centre coordinates for this card size plus screen margin. */
  private labelBounds(
    width: number,
    height: number,
    frame: TopFiveFrameContext,
  ): { minX: number; maxX: number; minY: number; maxY: number } {
    const halfW = width / 2 + TOP5_SCREEN_MARGIN;
    const halfH = height / 2 + TOP5_SCREEN_MARGIN;
    const screenW = frame.screenWidth;
    const screenH = frame.screenHeight;
    return {
      minX: Math.min(screenW / 2, halfW),
      maxX: Math.max(screenW / 2, screenW - halfW),
      minY: Math.min(screenH / 2, halfH),
      maxY: Math.max(screenH / 2, screenH - halfH),
    };
  }

  private clampLabel(
    x: number,
    y: number,
    metrics: Pick<OverviewLabelMetrics, 'width' | 'height'>,
    frame: TopFiveFrameContext,
  ): { x: number; y: number } {
    const bounds = this.labelBounds(metrics.width, metrics.height, frame);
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
  private collectFeatureRects(
    anchors: Array<{ x: number; y: number }>,
    state: TopFiveBoardState,
    frame: TopFiveFrameContext,
  ): TopFiveFeatureRect[] {
    if (anchors.length === 0) return [];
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
    const zoom = Math.max(0.01, frame.worldScaleX);
    const screenLeft = frame.worldX;
    const screenTop = frame.worldY;
    const features: TopFiveFeatureRect[] = [];
    const numbersVisible = frame.numbersVisible;
    const numbersAlpha = frame.numbersAlpha;

    const bounds = frame.renderedTileBounds;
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
            weight: ownerId === frame.localPlayerId ? 20 : 9,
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

  private pairPenalty(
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
  private isAnchorWithin(
    x: number,
    y: number,
    padding: number,
    frame: TopFiveFrameContext,
  ): boolean {
    const anchor = this.tileScreenAnchor(x, y, frame);
    return pointInRect(anchor.x, anchor.y, {
      left: 0,
      top: 0,
      right: frame.screenWidth,
      bottom: frame.screenHeight,
    }, padding);
  }

  private isAnchorOnScreen(x: number, y: number, frame: TopFiveFrameContext): boolean {
    return this.isAnchorWithin(x, y, 4, frame);
  }

  private planOffsets(state: TopFiveBoardState, frame: TopFiveFrameContext): void {
    const all = [...this.entries.values()]
      .filter((entry) => ((entry.target && entry.shown)
        || (!entry.target && entry.alpha > 0.001))
        && this.isAnchorWithin(entry.x, entry.y, TOP5_SCREEN_CULL_MARGIN, frame));
    const active = [...this.entries.values()]
      .filter((entry) => entry.target
        && entry.shown
        && this.isAnchorWithin(entry.x, entry.y, TOP5_SCREEN_CULL_MARGIN, frame))
      .sort((a, b) => b.army - a.army || a.idx - b.idx);
    if (active.length === 0) {
      this.layoutDirty = false;
      return;
    }

    const anchorMap = new Map<number, { x: number; y: number }>();
    for (const entry of all) anchorMap.set(entry.id, this.tileScreenAnchor(entry.x, entry.y, frame));
    const anchors = [...anchorMap.values()];
    const features = this.collectFeatureRects(anchors, state, frame);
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
        frame.zoom,
        entry.metrics,
        TILE_SIZE,
      );
      const candidateOffsets = trailing ? [trailing] : [...TOP5_LABEL_OFFSETS, ...TOP5_ESCAPE_OFFSETS];
      for (const offset of candidateOffsets) {
        const rawX = anchor.x + offset.x;
        const rawY = anchor.y + offset.y;
        const target = this.clampLabel(rawX, rawY, entry.metrics, frame);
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
        cost += this.pairPenalty(evaluation, other);
      }
      for (const other of fading) cost += this.pairPenalty(evaluation, other);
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
    this.layoutDirty = false;
    this.planZoom = frame.zoom;
    this.lastPlanAt = performance.now();
    this.conflictMs = 0;
  }

  private paintGraphics(entry: TopFiveEntry, accent: number): void {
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
  private settleLabels(entries: TopFiveEntry[], frame: TopFiveFrameContext): void {
    const clampEntry = (entry: TopFiveEntry): void => {
      const bounds = this.labelBounds(entry.metrics.width, entry.metrics.height, frame);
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
  private actualLayoutHasConflict(state: TopFiveBoardState, frame: TopFiveFrameContext): boolean {
    // Hidden cluster members still have live springs and persistent objects,
    // but they are not painted cards and must never push their own leader.
    const entries = [...this.entries.values()]
      .filter((entry) => isOverviewCardCollidable(entry) && this.isAnchorOnScreen(entry.x, entry.y, frame));
    const active = entries.filter((entry) => entry.target && entry.shown);
    if (active.length === 0) return false;
    const anchors = entries.map((entry) => ({ x: entry.anchorX, y: entry.anchorY }));
    const features = this.collectFeatureRects(anchors, state, frame);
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

  private createEntry(candidate: TopFiveCandidate): void {
    const container = new Container();
    const graphics = new Graphics();
    const leaderGraphics = new Graphics();
    leaderGraphics.visible = false;
    this.leaderLayer.addChild(leaderGraphics);
    const metrics = overviewLabelMetricsFor(candidate.army);
    const text = new Text(formatArmyNumber(candidate.army), this.textStyles[metrics.tier]);
    text.anchor.set(0.5);
    text.resolution = qualityTextResolution(this.quality);
    text.position.set(3, 0.15);
    container.addChild(graphics, text);
    container.alpha = 0;
    container.visible = false;
    this.cardLayer.addChild(container);
    const id = this.nextId;
    this.nextId += 1;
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
    this.entries.set(id, entry);
  }

  private destroyEntry(entry: TopFiveEntry): void {
    entry.container.parent?.removeChild(entry.container);
    entry.container.destroy({ children: true, texture: true, baseTexture: true });
    entry.leaderGraphics.parent?.removeChild(entry.leaderGraphics);
    entry.leaderGraphics.destroy();
    this.entries.delete(entry.id);
    this.pendingMoves.delete(entry.id);
  }

  update(
    delta: number,
    state: TopFiveBoardState,
    getFrame: () => TopFiveFrameContext,
  ): void {
    if (this.quality === 'low' || !this.view.visible) {
      if (this.quality === 'low') this.view.visible = false;
      this.wasVisible = false;
      return;
    }
    const dtMs = clamp(delta, 0.1, 3) * (1000 / 60);
    const dtSeconds = Math.min(dtMs / 1000, TOP5_MAX_STEP_SECONDS);
    const step = dtMs / TOP5_FADE_MS;
    const now = performance.now();
    const frame = getFrame();
    const overviewVisible = this.view.visible;
    const becameVisible = overviewVisible && !this.wasVisible;
    let plannedThisFrame = false;
    if (overviewVisible) {
      const zoomShift = Math.abs(
        Math.log(Math.max(0.01, frame.zoom) / Math.max(0.01, this.planZoom)),
      );
      if (
        this.layoutDirty
        || becameVisible
        || (
          zoomShift > TOP5_REPLAN_ZOOM_RATIO
          && now - this.lastPlanAt >= TOP5_REPLAN_COOLDOWN_MS
        )
      ) {
        this.planOffsets(state, frame);
        plannedThisFrame = true;
      }
    }
    this.wasVisible = overviewVisible;

    for (const [idx, entry] of this.entries) {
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
        this.entries.delete(idx);
      }
    }
    if (this.entries.size === 0) return;

    const entries = [...this.entries.values()];
    const onScreenIds = new Set<number>();
    for (const entry of entries) {
      const anchor = this.tileScreenAnchor(entry.x, entry.y, frame);
      entry.anchorX = anchor.x;
      entry.anchorY = anchor.y;
      if (this.isAnchorOnScreen(entry.x, entry.y, frame)) onScreenIds.add(entry.id);
      if (!entry.positionInitialized) {
        const initial = this.clampLabel(anchor.x, anchor.y, entry.metrics, frame);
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
          frame.zoom,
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
      const targetBounds = this.labelBounds(entry.metrics.width, entry.metrics.height, frame);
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
    this.settleLabels(entries.filter((entry) =>
      onScreenIds.has(entry.id) && isOverviewCardCollidable(entry)), frame);

    for (const entry of entries) {
      const onScreen = onScreenIds.has(entry.id);
      entry.container.alpha = entry.alpha;
      entry.container.visible = onScreen && entry.alpha > 0.001;
      entry.leaderGraphics.alpha = entry.alpha;
      entry.leaderGraphics.visible = onScreen && entry.alpha > 0.001;
      entry.container.position.set(entry.labelX, entry.labelY);
      if (overviewVisible && entry.container.visible) this.paintGraphics(entry, frame.accentForLocalPlayer());
    }

    if (overviewVisible && !plannedThisFrame) {
      if (now - this.lastConflictCheck >= TOP5_CONFLICT_CHECK_MS) {
        const elapsed = Math.min(500, Math.max(0, now - this.lastConflictCheck));
        this.lastConflictCheck = now;
        const onScreenEntries = entries.filter((entry) => onScreenIds.has(entry.id));
        const settled = onScreenEntries.length > 0 && onScreenEntries.every((entry) =>
          ((entry.target && entry.shown) && entry.alpha >= 0.9)
          || (!(entry.target && entry.shown) && entry.alpha <= 0.25));
        // Do not re-aim targets while a pan is still in flight: the trailing
        // cards keep their relative directions and no web of changing leaders
        // appears. Once the camera rests at the edge, a persistent occlusion
        // re-plans through the same spring.
        const cameraSettled = Math.abs(frame.cameraX - frame.virtualTargetX) < 1.25
          && Math.abs(frame.cameraY - frame.virtualTargetY) < 1.25
          && Math.abs(frame.zoom - frame.zoomTarget) < 0.0008;
        const conflict = settled
          && cameraSettled
          && frame.zoom <= TOP5_LOD_FULL_ZOOM + 0.03
          && this.actualLayoutHasConflict(state, frame);
        if (conflict) this.conflictMs += elapsed;
        else this.conflictMs = 0;
        if (
          conflict
          && this.conflictMs >= TOP5_CONFLICT_PERSIST_MS
          && now - this.lastPlanAt >= TOP5_REPLAN_COOLDOWN_MS
        ) {
          this.layoutDirty = true;
          this.conflictMs = 0;
        }
      }
    } else if (plannedThisFrame) {
      this.lastConflictCheck = now;
      this.conflictMs = 0;
    }
  }

  clear(): void {
    for (const entry of this.entries.values()) {
      entry.container.parent?.removeChild(entry.container);
      entry.container.destroy({ children: true, texture: true, baseTexture: true });
      entry.leaderGraphics.parent?.removeChild(entry.leaderGraphics);
      entry.leaderGraphics.destroy();
    }
    this.entries.clear();
    this.pendingMoves.clear();
    this.nextId = 1;
    this.layoutDirty = true;
    this.wasVisible = false;
    this.needsReconcile = true;
    this.planZoom = 1;
    this.lastPlanAt = -10000;
    this.lastConflictCheck = -10000;
    this.conflictMs = 0;
  }

}
