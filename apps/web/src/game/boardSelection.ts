import { LINE_CAP, LINE_JOIN, type Graphics, type Text } from 'pixi.js';
import { ABSOLUTE_MIN_BOARD_ZOOM, MAX_BOARD_ZOOM } from './boardFit.js';
import {
  BASE_IVORY,
  BASE_RING_DARK,
  BASE_SHADOW,
  TILE_SIZE,
  TOP5_LOD_HIDDEN_ZOOM,
  clamp,
  mixColor,
  type Palette,
} from './boardTheme.js';
import { shouldShowSelectionFrame } from './cameraFraming.js';

export interface SelectionFrameInput {
  selection: { x: number; y: number } | null;
  splitMode: boolean;
  spectating: boolean;
  zoom: number;
  palette: Palette;
}

/** Last painted selection inputs; a steady frame skips Graphics.clear/rebuild. */
export interface SelectionFrameCache {
  visible: boolean;
  x: number;
  y: number;
  splitMode: boolean;
  zoom: number;
  paletteLight: number;
  overview: boolean;
}

const SELECTION_OVERVIEW_ZOOM = TOP5_LOD_HIDDEN_ZOOM + 0.04;
const SELECTION_ZOOM_EPSILON = 0.00025;

/**
 * The frame is a constant-screen-size lens, so it must never assume the old
 * global 0.38 floor: the board can now zoom far below it (dynamic minZoom).
 * Only the absolute safety bound and MAX are enforced; a non-finite zoom falls
 * back to 1 so the geometry stays sane instead of collapsing to NaN.
 */
function selectionZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return clamp(zoom, ABSOLUTE_MIN_BOARD_ZOOM, MAX_BOARD_ZOOM);
}

export function selectionFrameCacheFor(input: SelectionFrameInput): SelectionFrameCache {
  const zoom = selectionZoom(input.zoom);
  return {
    visible: shouldShowSelectionFrame(input.spectating, input.selection !== null),
    x: input.selection?.x ?? 0,
    y: input.selection?.y ?? 0,
    splitMode: input.splitMode,
    zoom,
    paletteLight: input.palette.light,
    overview: zoom <= SELECTION_OVERVIEW_ZOOM,
  };
}

/**
 * Return false only when repainting would produce the same screen-constant
 * lens. A tiny sub-pixel zoom regression is ignored so the settled camera
 * stops rebuilding two Graphics layers every rAF.
 */
export function selectionFrameNeedsRedrawFor(
  previous: SelectionFrameCache | null,
  selection: { x: number; y: number } | null,
  splitMode: boolean,
  spectating: boolean,
  zoomValue: number,
  paletteLight: number,
  zoomEpsilon = SELECTION_ZOOM_EPSILON,
): boolean {
  if (!previous) return true;
  const visible = shouldShowSelectionFrame(spectating, selection !== null);
  if (previous.visible !== visible) return true;
  if (!visible) return false;
  const zoom = selectionZoom(zoomValue);
  return previous.x !== selection!.x
    || previous.y !== selection!.y
    || previous.splitMode !== splitMode
    || previous.paletteLight !== paletteLight
    || previous.overview !== (zoom <= SELECTION_OVERVIEW_ZOOM)
    || Math.abs(previous.zoom - zoom) > zoomEpsilon;
}

export function selectionFrameNeedsRedraw(
  previous: SelectionFrameCache | null,
  next: SelectionFrameInput,
  zoomEpsilon = SELECTION_ZOOM_EPSILON,
): boolean {
  return selectionFrameNeedsRedrawFor(
    previous,
    next.selection,
    next.splitMode,
    next.spectating,
    next.zoom,
    next.palette.light,
    zoomEpsilon,
  );
}

function drawCornerBrackets(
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

/**
 * Draw the constant-screen-weight focus frame and its optional 50% split
 * cue. This is the single visibility gate for live player vs spectator.
 */
export function drawSelectionFrame(
  g: Graphics,
  splitBadge: Text,
  input: SelectionFrameInput,
): void {
  g.clear();
  splitBadge.visible = false;
  if (!shouldShowSelectionFrame(input.spectating, input.selection !== null)) return;
  const selection = input.selection;
  if (!selection) return;
  const px = selection.x * TILE_SIZE;
  const py = selection.y * TILE_SIZE;

  // The focus is a constant-screen-size lens, not a world-width 1.65px
  // corner that vanishes when zoomed out. In the Top5 overview:
  //   • four near-white brackets sit just OUTSIDE the tile with a dark keel,
  //   • a thin owner-colour keyline sits just inside it.
  // That survives dark fog, bright territory and bloom alike, and stays
  // present even when the route begins on the selected tile.
  const zoom = selectionZoom(input.zoom);
  const pxPerWorld = 1 / zoom;
  const tileScreen = TILE_SIZE * zoom;
  const overview = zoom <= SELECTION_OVERVIEW_ZOOM;
  const outerInsetScreen = overview ? -3.2 : -2.2;
  const frameScreen = tileScreen - outerInsetScreen * 2;
  // Never let a bracket arm exceed half the frame: at very low zoom the whole
  // lens is only a few screen pixels and the four arms would otherwise fuse
  // into one blob.
  const armScreen = Math.min(clamp(frameScreen * 0.36, 8.5, 14), frameScreen * 0.48);
  const palette = input.palette;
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

  if (input.splitMode) {
    // Restrained split-order cue: a second warm ivory/gold ring plus a small
    // ½ badge. Both keep constant screen weight and never alter the tile fill.
    const splitInset = (overview ? 5.2 : 5.0) * pxPerWorld;
    const splitRadius = (overview ? 2.2 : 3.0) * pxPerWorld;
    g.lineStyle({
      width: (overview ? 3.1 : 2.8) * pxPerWorld,
      color: BASE_RING_DARK,
      alpha: 0.82,
      join: LINE_JOIN.ROUND,
    });
    g.drawRoundedRect(
      px + splitInset,
      py + splitInset,
      TILE_SIZE - splitInset * 2,
      TILE_SIZE - splitInset * 2,
      splitRadius,
    );
    g.lineStyle({
      width: (overview ? 1.6 : 1.45) * pxPerWorld,
      color: BASE_IVORY,
      alpha: 0.99,
      join: LINE_JOIN.ROUND,
    });
    g.drawRoundedRect(
      px + splitInset,
      py + splitInset,
      TILE_SIZE - splitInset * 2,
      TILE_SIZE - splitInset * 2,
      splitRadius,
    );
    const badgeRadius = (overview ? 6.3 : 7.2) * pxPerWorld;
    const badgeX = px + TILE_SIZE - 5.2 * pxPerWorld;
    const badgeY = py + 5.2 * pxPerWorld;
    g.beginFill(BASE_RING_DARK, 0.96);
    g.drawCircle(badgeX, badgeY, badgeRadius);
    g.endFill();
    g.lineStyle({
      width: (overview ? 2.0 : 1.8) * pxPerWorld,
      color: BASE_SHADOW,
      alpha: 0.95,
      join: LINE_JOIN.ROUND,
    });
    g.drawCircle(badgeX, badgeY, badgeRadius);
    g.lineStyle({
      width: (overview ? 1.35 : 1.2) * pxPerWorld,
      color: BASE_IVORY,
      alpha: 1,
      join: LINE_JOIN.ROUND,
    });
    g.drawCircle(badgeX, badgeY, badgeRadius);
    splitBadge.position.set(badgeX, badgeY);
    splitBadge.scale.set(pxPerWorld * (overview ? 0.86 : 1));
    splitBadge.visible = true;
  }

  // Dark keel first, bright brackets on top. Rounded caps echo the contour
  // language; the wider overview brackets are the unmistakable selection cue.
  drawCornerBrackets(
    g, px, py,
    (overview ? 4.6 : 3.8) * pxPerWorld,
    0x020811,
    overview ? 0.9 : 0.72,
    outerInset,
    arm,
  );
  drawCornerBrackets(
    g, px, py,
    (overview ? 2.25 : 1.8) * pxPerWorld,
    bright,
    1,
    outerInset,
    arm,
  );
  g.lineStyle(0);
}
