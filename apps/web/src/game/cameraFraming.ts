/**
 * Pure camera model for the battle board (round-4 user correction, revised).
 *
 * State split (see PixiBoard):
 *   virtualTarget — world-space ideal camera centre. While a pointer is held it
 *                   is dragged by the pointer's relative delta only. The
 *                   selection-window clamp is a ONE-SHOT reset after a direct
 *                   selection move (`setSelected(..., { armSelectionClamp })`),
 *                   never a permanent leash: releasing a drag, resizing,
 *                   wheeling or simply rendering later never pulls the camera
 *                   back to the candidate frame.
 *   camera        — the REAL rendered camera. Every tick its x/y mix 10% toward
 *                   virtualTarget (cameraMotion.ts); the real camera is never
 *                   snapped by the selection clamp.
 *   zoomTarget    — independent zoom goal (C tiers / wheel / ±).
 *
 * The one-shot window is half the viewport in BOTH axes and centred, i.e.
 * x∈[25%,75%] and y∈[25%,75%]. Containment uses the selection box's outer
 * edges (tile rect + a conservative screen-px overhang for the drawn brackets),
 * not the tile centre. Only an axis whose edge crosses a window edge moves,
 * and only by the minimal amount needed to put that edge exactly on the
 * boundary. A box already inside the window moves nothing. Explicit C / Space /
 * G recenter requests move virtualTarget directly and are not clamped back.
 */

export interface Point {
  x: number;
  y: number;
}

/** Centred virtual window: half the viewport in both axes → [25%,75%]. */
export const SELECTION_WINDOW_FRACTION = 0.5;
/**
 * Screen px added to the zoomed tile rectangle on every side so the clamp
 * contains the existing selection frame's outermost bracket stroke too.
 * (The drawn dark keel extends ≈4.1 px normally and ≈5.5 px in overview.)
 */
export const SELECTION_BOX_OVERHANG_PX = 6;
/** Pointer travel (CSS px) beyond which a press becomes a drag, not a click. */
export const DRAG_THRESHOLD_PX = 4;

export interface ScreenRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** Screen-space rectangle covered by the centred virtual window. */
export function selectionWindow(
  screenWidth: number,
  screenHeight: number,
  fraction: number = SELECTION_WINDOW_FRACTION,
): ScreenRect {
  const insetX = (screenWidth * (1 - fraction)) / 2;
  const insetY = (screenHeight * (1 - fraction)) / 2;
  return {
    left: insetX,
    right: screenWidth - insetX,
    top: insetY,
    bottom: screenHeight - insetY,
  };
}

/** World-pixel centre of a tile. */
export function tileCenterWorld(x: number, y: number, tileSize: number): Point {
  return { x: (x + 0.5) * tileSize, y: (y + 0.5) * tileSize };
}

function safeZoom(zoom: number): number {
  return Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
}

/** Project a world point to viewport pixels for a camera at `camera`. */
export function worldToScreen(
  world: Point,
  camera: { x: number; y: number; zoom: number },
  screenWidth: number,
  screenHeight: number,
): Point {
  const zoom = safeZoom(camera.zoom);
  return {
    x: screenWidth / 2 + (world.x - camera.x) * zoom,
    y: screenHeight / 2 + (world.y - camera.y) * zoom,
  };
}

/**
 * Screen-px half extent of the selection box: the zoomed tile half-size plus
 * the frame overhang. Square tile → same extent on both axes.
 */
export function selectionBoxHalfExtent(
  tileSize: number,
  zoom: number,
  overhangPx: number = SELECTION_BOX_OVERHANG_PX,
): number {
  return (tileSize / 2) * safeZoom(zoom) + Math.max(0, overhangPx);
}

/**
 * The selection box's screen rectangle when the camera centre is `target`.
 * The clamp uses this with the virtual target: it is the box the virtual
 * target is trying to contain, independent of the lagging real camera.
 */
export function selectionBoxScreenRect(
  selection: Point,
  target: { x: number; y: number; zoom: number },
  screenWidth: number,
  screenHeight: number,
  tileSize: number,
  overhangPx: number = SELECTION_BOX_OVERHANG_PX,
): ScreenRect {
  const zoom = safeZoom(target.zoom);
  const centre = worldToScreen(tileCenterWorld(selection.x, selection.y, tileSize), target, screenWidth, screenHeight);
  const half = selectionBoxHalfExtent(tileSize, zoom, overhangPx);
  return {
    left: centre.x - half,
    right: centre.x + half,
    top: centre.y - half,
    bottom: centre.y + half,
  };
}

export interface SelectionClampInput {
  /** Current virtual target (world-space ideal camera centre). */
  virtualTarget: Point;
  /** Selected tile in grid coordinates. */
  selection: Point;
  zoom: number;
  screenWidth: number;
  screenHeight: number;
  tileSize: number;
  overhangPx?: number;
}

export interface SelectionClampResult {
  x: number;
  y: number;
  movedX: boolean;
  movedY: boolean;
  moved: boolean;
  /** Selection box under the returned target (diagnostics / tests). */
  box: ScreenRect;
  window: ScreenRect;
}

const CLAMP_EPSILON = 1e-9;

/**
 * Jump the VIRTUAL target by the minimal per-axis amount that makes the
 * selection box fit the centred 50%×50% virtual window.
 *
 * For an axis with viewport length S, window half-size S/4 and box half
 * extent h (screen px), the box fits iff
 *   selectionCentreWorld − (S/4 − h)/zoom ≤ virtualTargetAxis
 *                                   ≤ selectionCentreWorld + (S/4 − h)/zoom.
 * We clamp the current virtual target into that interval. If the box is wider
 * than the half-window (h ≥ S/4) containment is impossible; the target is set
 * to the selection centre as a stable best effort (no oscillation).
 *
 * This function does not know about pointer state or world bounds; the caller
 * invokes it once after a direct selection move and applies the world clamp
 * before it. Because the interval is centred on a selection inside the world,
 * clamping a world-bounded target can never push it outside the world.
 */
export function clampVirtualTargetToSelection(input: SelectionClampInput): SelectionClampResult {
  const zoom = safeZoom(input.zoom);
  const window = selectionWindow(input.screenWidth, input.screenHeight);
  const half = selectionBoxHalfExtent(input.tileSize, zoom, input.overhangPx);
  const centre = tileCenterWorld(input.selection.x, input.selection.y, input.tileSize);
  const reachX = (window.right - window.left) / 2 - half;
  const reachY = (window.bottom - window.top) / 2 - half;

  let x = input.virtualTarget.x;
  let y = input.virtualTarget.y;
  if (reachX <= 0) {
    x = centre.x;
  } else {
    const worldReach = reachX / zoom;
    x = Math.min(Math.max(x, centre.x - worldReach), centre.x + worldReach);
  }
  if (reachY <= 0) {
    y = centre.y;
  } else {
    const worldReach = reachY / zoom;
    y = Math.min(Math.max(y, centre.y - worldReach), centre.y + worldReach);
  }

  const movedX = Math.abs(x - input.virtualTarget.x) > CLAMP_EPSILON;
  const movedY = Math.abs(y - input.virtualTarget.y) > CLAMP_EPSILON;
  return {
    x,
    y,
    movedX,
    movedY,
    moved: movedX || movedY,
    box: selectionBoxScreenRect(input.selection, { x, y, zoom }, input.screenWidth, input.screenHeight, input.tileSize, input.overhangPx),
    window,
  };
}

/** Keep a world-space camera centre inside the map's world rectangle. */
export function clampCameraToWorld(
  x: number,
  y: number,
  mapWidth: number,
  mapHeight: number,
  tileSize: number,
): Point {
  const maxX = Math.max(0, mapWidth * tileSize);
  const maxY = Math.max(0, mapHeight * tileSize);
  return {
    x: Math.min(Math.max(x, 0), maxX),
    y: Math.min(Math.max(y, 0), maxY),
  };
}

export interface SelectionClampGate {
  spectating: boolean;
  dragging: boolean;
  /** Number of pointers currently held on the canvas. */
  heldPointers: number;
}

/**
 * Gate for the one-shot clamp that may run only inside `setSelected` after a
 * direct user selection move. It is never consulted by the frame loop, resize,
 * wheel, pointer release/cancel, blur or recenter paths.
 */
export function canApplySelectionClamp(gate: SelectionClampGate): boolean {
  return !gate.spectating && !gate.dragging && gate.heldPointers === 0;
}

/**
 * The selection clamp runs exactly once when a selection move asks for it
 * (`armSelectionClamp`) and no conflicting pointer/spectator state is active.
 * Receipts, drags, wheel/resize and per-frame rendering pass `false`.
 */
export function shouldClampAfterSelectionMove(
  armSelectionClamp: boolean,
  gate: SelectionClampGate,
): boolean {
  return armSelectionClamp && canApplySelectionClamp(gate);
}

/** The candidate frame is drawn for a live player with a selection only. */
export function shouldShowSelectionFrame(spectating: boolean, hasSelection: boolean): boolean {
  return !spectating && hasSelection;
}

/** True once pointer travel exceeds the click-vs-drag threshold. */
export function isDragGesture(
  startX: number,
  startY: number,
  currentX: number,
  currentY: number,
): boolean {
  return Math.hypot(currentX - startX, currentY - startY) > DRAG_THRESHOLD_PX;
}

/**
 * "Grab the map": the VIRTUAL target moves opposite to the pointer's relative
 * delta from where it was at pointerdown, scaled by zoom. The real camera is
 * not touched here; it mixes toward this value at 10%/frame.
 */
export function dragVirtualTargetPosition(
  startVirtualTarget: Point,
  startPointer: Point,
  pointer: Point,
  zoom: number,
): Point {
  const scale = safeZoom(zoom);
  return {
    x: startVirtualTarget.x - (pointer.x - startPointer.x) / scale,
    y: startVirtualTarget.y - (pointer.y - startPointer.y) / scale,
  };
}

/**
 * A release is a tile click only when the gesture never crossed the drag
 * threshold (including a press that wandered and came back: `wasDragging`
 * stays true for the whole gesture, so it can never become a click again).
 */
export function isClickRelease(
  start: Point,
  end: Point,
  wasDragging: boolean,
): boolean {
  return !wasDragging && !isDragGesture(start.x, start.y, end.x, end.y);
}

export type FocusTier = 'far' | 'near';

export interface FocusTierChoice {
  tier: FocusTier;
  zoom: number;
}

/** 20% / 80% of the linear zoom range. */
export function focusTierZoom(tier: FocusTier, minZoom: number, maxZoom: number): number {
  const fraction = tier === 'far' ? 0.2 : 0.8;
  return minZoom + (maxZoom - minZoom) * fraction;
}

/**
 * C's two-stop zoom. The current zoom is compared with the range midpoint:
 * at or above it → the low (far) stop, otherwise → the high (near) stop.
 * With MIN 0.38 and MAX 2.7 this is 0.844 and 2.236, midpoint 1.54.
 */
export function nextFocusTier(currentZoom: number, minZoom: number, maxZoom: number): FocusTierChoice {
  const midpoint = (minZoom + maxZoom) / 2;
  const tier: FocusTier = currentZoom >= midpoint ? 'far' : 'near';
  return { tier, zoom: focusTierZoom(tier, minZoom, maxZoom) };
}
