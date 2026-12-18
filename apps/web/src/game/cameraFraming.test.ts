import { describe, expect, it } from 'vitest';
import { advanceCameraFollow } from './cameraMotion.js';
import { MAX_BOARD_ZOOM, MIN_BOARD_ZOOM } from './boardFit.js';
import {
  canApplySelectionClamp,
  clampCameraToWorld,
  clampVirtualTargetToSelection,
  dragVirtualTargetPosition,
  focusTierZoom,
  isClickRelease,
  isDragGesture,
  nextFocusTier,
  SELECTION_BOX_OVERHANG_PX,
  SELECTION_WINDOW_FRACTION,
  selectionBoxHalfExtent,
  selectionBoxScreenRect,
  selectionWindow,
  shouldShowSelectionFrame,
  type Point,
} from './cameraFraming.js';

const TILE = 48;
const SCREEN_W = 1000;
const SCREEN_H = 800;

function boxAt(selection: Point, target: Point, zoom = 1) {
  return selectionBoxScreenRect(
    selection,
    { x: target.x, y: target.y, zoom },
    SCREEN_W,
    SCREEN_H,
    TILE,
  );
}

function clampAt(
  selection: Point,
  virtualTarget: Point,
  zoom = 1,
  overhangPx?: number,
) {
  return clampVirtualTargetToSelection({
    virtualTarget,
    selection,
    zoom,
    screenWidth: SCREEN_W,
    screenHeight: SCREEN_H,
    tileSize: TILE,
    ...(overhangPx === undefined ? {} : { overhangPx }),
  });
}

describe('centred 50% × 50% virtual window', () => {
  it('is half the viewport in both axes and centred: x/y ∈ [25%, 75%]', () => {
    expect(SELECTION_WINDOW_FRACTION).toBe(0.5);
    const window = selectionWindow(SCREEN_W, SCREEN_H);
    expect(window.left).toBe(250);
    expect(window.right).toBe(750);
    expect(window.top).toBe(200);
    expect(window.bottom).toBe(600);
    expect(window.right - window.left).toBe(SCREEN_W * 0.5);
    expect(window.bottom - window.top).toBe(SCREEN_H * 0.5);
    expect((window.left + window.right) / 2).toBe(SCREEN_W / 2);
    expect((window.top + window.bottom) / 2).toBe(SCREEN_H / 2);
  });

  it('measures the selection box edges, not the tile centre', () => {
    expect(SELECTION_BOX_OVERHANG_PX).toBe(6);
    expect(selectionBoxHalfExtent(TILE, 1)).toBe(30); // 24 px tile half + 6 px frame
    expect(selectionBoxHalfExtent(TILE, 2)).toBe(54); // 48 px tile half + 6 px frame
    const box = boxAt({ x: 10, y: 8 }, { x: 500, y: 400 });
    expect(box).toEqual({ left: 474, right: 534, top: 378, bottom: 438 });
  });
});

describe('virtual-target clamp to exactly contain the selection box', () => {
  it('leaves the virtual target untouched while the whole box is inside the window', () => {
    const result = clampAt({ x: 10, y: 8 }, { x: 500, y: 400 });
    expect(result.moved).toBe(false);
    expect(result.movedX).toBe(false);
    expect(result.movedY).toBe(false);
    expect(result.x).toBe(500);
    expect(result.y).toBe(400);
    expect(result.box).toEqual({ left: 474, right: 534, top: 378, bottom: 438 });
    expect(result.box.left).toBeGreaterThan(result.window.left);
    expect(result.box.right).toBeLessThan(result.window.right);
    expect(result.box.top).toBeGreaterThan(result.window.top);
    expect(result.box.bottom).toBeLessThan(result.window.bottom);
  });

  it('moves only x by the minimal amount when the right edge crosses', () => {
    // tile (20,8): world centre (984,408). At virtual x=500 the box right is
    // 1014 > 750. Allowed virtual x is [984-220, 984+220] = [764,1204].
    const before = boxAt({ x: 20, y: 8 }, { x: 500, y: 400 });
    expect(before.right).toBe(1014);
    expect(before.right).toBeGreaterThan(750);

    const result = clampAt({ x: 20, y: 8 }, { x: 500, y: 400 });
    expect(result.movedX).toBe(true);
    expect(result.movedY).toBe(false);
    expect(result.x).toBe(764);
    expect(result.y).toBe(400);
    // Exactly contained: the right edge lands on the window's right boundary.
    expect(result.box.right).toBeCloseTo(750, 9);
    expect(result.box.left).toBeGreaterThanOrEqual(250);
    expect(result.box.top).toBeGreaterThanOrEqual(200);
    expect(result.box.bottom).toBeLessThanOrEqual(600);

    // Minimal: one hundredth of a world px less movement would still violate.
    const slightlyLess = clampAt({ x: 20, y: 8 }, { x: 763.99, y: 400 });
    expect(slightlyLess.movedX).toBe(true);
    expect(slightlyLess.x).toBeCloseTo(764, 9);
    // At the exact boundary no further movement is needed (idempotent).
    expect(clampAt({ x: 20, y: 8 }, { x: 764, y: 400 }).moved).toBe(false);
  });

  it('clamps the left/top edges independently and lands exactly on each boundary', () => {
    // tile (0,0): world centre (24,24). Allowed x [-196,244], y [-146,194].
    const result = clampAt({ x: 0, y: 0 }, { x: 500, y: 400 });
    expect(result.movedX).toBe(true);
    expect(result.movedY).toBe(true);
    expect(result.x).toBe(244);
    expect(result.y).toBe(194);
    expect(result.box.left).toBeCloseTo(250, 9);
    expect(result.box.top).toBeCloseTo(200, 9);
    expect(result.box.right).toBeLessThanOrEqual(750);
    expect(result.box.bottom).toBeLessThanOrEqual(600);
  });

  it('clamps only y when the bottom edge crosses', () => {
    // tile (10,16): world centre (504,792); at virtual y=400 box bottom=822.
    const before = boxAt({ x: 10, y: 16 }, { x: 500, y: 400 });
    expect(before.bottom).toBe(822);
    const result = clampAt({ x: 10, y: 16 }, { x: 500, y: 400 });
    expect(result.movedX).toBe(false);
    expect(result.movedY).toBe(true);
    expect(result.x).toBe(500);
    expect(result.y).toBe(622); // 792 - (200 - 30)
    expect(result.box.bottom).toBeCloseTo(600, 9);
    expect(result.box.top).toBeGreaterThanOrEqual(200);
    expect(result.box.left).toBeGreaterThanOrEqual(250);
    expect(result.box.right).toBeLessThanOrEqual(750);
  });

  it('clamps even when the tile centre is inside the window but a box edge is outside', () => {
    // zoom 2: box half = 48 + 6 = 54. Virtual x=1094 puts the box centre at
    // screen x=280 (inside [250,750]) but its left edge at 226 < 250.
    const before = boxAt({ x: 20, y: 8 }, { x: 1094, y: 400 }, 2);
    expect(before.left).toBe(226);
    expect((before.left + before.right) / 2).toBe(280);
    expect(before.left).toBeLessThan(250);

    const result = clampAt({ x: 20, y: 8 }, { x: 1094, y: 400 }, 2);
    expect(result.movedX).toBe(true);
    expect(result.x).toBe(1082); // 984 + (250 - 54) / 2
    expect(result.box.left).toBeCloseTo(250, 9);
    expect(result.box.right).toBeCloseTo(358, 9);
    expect(result.box.right).toBeLessThanOrEqual(750);
  });

  it('includes the drawn selection frame overhang beyond the zoomed tile rect', () => {
    // zoom 2, box centre at 301: tile half 48 → left 253 (fits); with the
    // 6 px frame overhang half 54 → left 247 (does not fit).
    const target = { x: 1083.5, y: 400 };
    const tileOnly = clampAt({ x: 20, y: 8 }, target, 2, 0);
    expect(tileOnly.movedX).toBe(false);
    expect(boxAt({ x: 20, y: 8 }, target, 2).left).toBeLessThan(250);

    const withFrame = clampAt({ x: 20, y: 8 }, target, 2);
    expect(withFrame.movedX).toBe(true);
    expect(withFrame.x).toBe(1082);
    expect(withFrame.box.left).toBeCloseTo(250, 9);
  });

  it('stays world-bounded and still contains the box at the map edge (no oscillation)', () => {
    // Narrow viewport at near zoom, 12×10 map, selection on the top-left tile.
    const W = 390;
    const H = 844;
    const zoom = 2.236;
    const world = { width: 12, height: 10 };
    const clampedWorld = clampCameraToWorld(0, 0, world.width, world.height, TILE);
    expect(clampedWorld).toEqual({ x: 0, y: 0 });

    const first = clampVirtualTargetToSelection({
      virtualTarget: clampedWorld,
      selection: { x: 0, y: 0 },
      zoom,
      screenWidth: W,
      screenHeight: H,
      tileSize: TILE,
    });
    const half = (TILE / 2) * zoom + SELECTION_BOX_OVERHANG_PX;
    const expectedX = 24 - (W / 4 - half) / zoom;
    expect(first.movedX).toBe(true);
    expect(first.x).toBeCloseTo(expectedX, 9);
    expect(first.x).toBeGreaterThanOrEqual(0); // world lower bound still honoured
    expect(first.x).toBeLessThanOrEqual(world.width * TILE);
    expect(first.y).toBeGreaterThanOrEqual(0);
    expect(first.y).toBeLessThanOrEqual(world.height * TILE);
    expect(first.box.left).toBeGreaterThanOrEqual(first.window.left - 1e-6);
    expect(first.box.right).toBeLessThanOrEqual(first.window.right + 1e-6);
    expect(first.box.top).toBeGreaterThanOrEqual(first.window.top - 1e-6);
    expect(first.box.bottom).toBeLessThanOrEqual(first.window.bottom + 1e-6);

    // Re-running with the result is a no-op: no edge oscillation.
    const second = clampVirtualTargetToSelection({
      virtualTarget: { x: first.x, y: first.y },
      selection: { x: 0, y: 0 },
      zoom,
      screenWidth: W,
      screenHeight: H,
      tileSize: TILE,
    });
    expect(second.moved).toBe(false);
    expect(second.x).toBeCloseTo(first.x, 12);
    expect(second.y).toBeCloseTo(first.y, 12);
  });
});

describe('held pointer: relative drag, no clamp; release clamps', () => {
  it('drags the virtual target opposite to the pointer delta, scaled by zoom', () => {
    const moved = dragVirtualTargetPosition(
      { x: 500, y: 400 },
      { x: 100, y: 100 },
      { x: 140, y: 80 },
      2,
    );
    expect(moved).toEqual({ x: 480, y: 410 });
    const zoomedOut = dragVirtualTargetPosition(
      { x: 500, y: 400 },
      { x: 100, y: 100 },
      { x: 140, y: 80 },
      0.5,
    );
    expect(zoomedOut).toEqual({ x: 420, y: 440 });
  });

  it('lets the real camera trail the dragged virtual target by 4% per 60 Hz frame', () => {
    const virtualTarget = dragVirtualTargetPosition(
      { x: 500, y: 400 },
      { x: 100, y: 100 },
      { x: 120, y: 90 },
      1,
    );
    expect(virtualTarget).toEqual({ x: 480, y: 410 });
    // Real camera is still at the old place at the moment of the drag.
    const camera = { x: 500, y: 400 };
    const firstFrame = advanceCameraFollow(camera, virtualTarget.x, virtualTarget.y, 1);
    // One 60 Hz frame moves 4% of the gap — not a hard lock to the virtual target.
    expect(firstFrame.x).toBeCloseTo(499.2, 10);
    expect(firstFrame.y).toBeCloseTo(400.4, 10);
    expect(firstFrame.x).not.toBe(virtualTarget.x);
    expect(firstFrame.y).not.toBe(virtualTarget.y);
  });

  it('disables the clamp for a held pointer even before the drag threshold', () => {
    const held = { armed: true, spectating: false, dragging: false, heldPointers: 1 };
    expect(canApplySelectionClamp(held)).toBe(false);
    expect(canApplySelectionClamp({ ...held, dragging: true })).toBe(false);
    expect(canApplySelectionClamp({ ...held, heldPointers: 0 })).toBe(true);
    expect(canApplySelectionClamp({ ...held, heldPointers: 2 })).toBe(false);
    // An active drag without a held pointer (defensive) is still gated off.
    expect(canApplySelectionClamp({ armed: true, spectating: false, dragging: true, heldPointers: 0 }))
      .toBe(false);
  });

  it('keeps the dragged target while held, then immediately clamps on release', () => {
    const selection = { x: 20, y: 8 };
    // While held, the pointer dragged virtualTarget far left of the selection.
    let virtualTarget = { x: 100, y: 400 };
    const heldGate = { armed: true, spectating: false, dragging: true, heldPointers: 1 };
    if (canApplySelectionClamp(heldGate)) {
      virtualTarget = clampAt(selection, virtualTarget);
    }
    expect(virtualTarget).toEqual({ x: 100, y: 400 });
    const whileHeld = boxAt(selection, virtualTarget);
    expect(whileHeld.right).toBeGreaterThan(750); // allowed to be outside while held

    // Release: the very next application clamps to exactly contain the box.
    const releasedGate = { armed: true, spectating: false, dragging: false, heldPointers: 0 };
    expect(canApplySelectionClamp(releasedGate)).toBe(true);
    const clamped = clampAt(selection, virtualTarget);
    expect(clamped.movedX).toBe(true);
    expect(clamped.x).toBe(764);
    expect(clamped.box.right).toBeCloseTo(750, 9);
    // And it is stable afterwards (no bounce / oscillation).
    expect(clampAt(selection, { x: clamped.x, y: clamped.y }).moved).toBe(false);
  });

  it('never clamps for spectators or before user navigation arms the rule', () => {
    expect(canApplySelectionClamp({ armed: true, spectating: true, dragging: false, heldPointers: 0 }))
      .toBe(false);
    expect(canApplySelectionClamp({ armed: false, spectating: false, dragging: false, heldPointers: 0 }))
      .toBe(false);
    // A spectator can keep a freely dragged target far from the selection.
    const virtualTarget = { x: 100, y: 400 };
    const gate = { armed: true, spectating: true, dragging: false, heldPointers: 0 };
    expect(canApplySelectionClamp(gate)).toBe(false);
    expect(virtualTarget).toEqual({ x: 100, y: 400 });
  });
});

describe('drag panning and click suppression', () => {
  it('turns a press into a drag only after the 4 px threshold', () => {
    expect(isDragGesture(100, 100, 104, 100)).toBe(false); // exactly 4 px: still a click
    expect(isDragGesture(100, 100, 103, 102)).toBe(false); // sqrt(13) ≈ 3.6 px
    expect(isDragGesture(100, 100, 104, 101)).toBe(true); // sqrt(17) ≈ 4.1 px
  });

  it('suppresses the tile click for the whole gesture once dragging', () => {
    expect(isClickRelease({ x: 100, y: 100 }, { x: 102, y: 100 }, false)).toBe(true);
    expect(isClickRelease({ x: 100, y: 100 }, { x: 100, y: 100 }, true)).toBe(false);
    // Wandering out and back still counts as a drag, never a click.
    expect(isClickRelease({ x: 100, y: 100 }, { x: 100, y: 100 }, true)).toBe(false);
    expect(isClickRelease({ x: 100, y: 100 }, { x: 100, y: 95 }, false)).toBe(false);
  });

  it('clamps the virtual target to the world rectangle so the map can be found again', () => {
    expect(clampCameraToWorld(-100, -20, 10, 8, TILE)).toEqual({ x: 0, y: 0 });
    expect(clampCameraToWorld(9999, 9999, 10, 8, TILE)).toEqual({ x: 480, y: 384 });
    expect(clampCameraToWorld(240, 192, 10, 8, TILE)).toEqual({ x: 240, y: 192 });
  });
});

describe('selection frame visibility', () => {
  it('never draws a frame for spectators, including the retained focus', () => {
    expect(shouldShowSelectionFrame(true, true)).toBe(false);
    expect(shouldShowSelectionFrame(true, false)).toBe(false);
    expect(shouldShowSelectionFrame(false, true)).toBe(true);
    expect(shouldShowSelectionFrame(false, false)).toBe(false);
  });
});

describe('C two-stop focus zoom', () => {
  it('uses the actual MIN..MAX range: low 0.844, high 2.236, midpoint 1.54', () => {
    expect(MIN_BOARD_ZOOM).toBe(0.38);
    expect(MAX_BOARD_ZOOM).toBe(2.7);
    expect(focusTierZoom('far', MIN_BOARD_ZOOM, MAX_BOARD_ZOOM)).toBeCloseTo(0.844, 10);
    expect(focusTierZoom('near', MIN_BOARD_ZOOM, MAX_BOARD_ZOOM)).toBeCloseTo(2.236, 10);
    expect((MIN_BOARD_ZOOM + MAX_BOARD_ZOOM) / 2).toBeCloseTo(1.54, 10);
    expect(focusTierZoom('far', MIN_BOARD_ZOOM, MAX_BOARD_ZOOM))
      .toBeLessThan(focusTierZoom('near', MIN_BOARD_ZOOM, MAX_BOARD_ZOOM));
  });

  it('toggles between the 20% and 80% stops by the midpoint', () => {
    const atMin = nextFocusTier(MIN_BOARD_ZOOM, MIN_BOARD_ZOOM, MAX_BOARD_ZOOM);
    expect(atMin.tier).toBe('near');
    expect(atMin.zoom).toBeCloseTo(2.236, 10);

    const atMax = nextFocusTier(MAX_BOARD_ZOOM, MIN_BOARD_ZOOM, MAX_BOARD_ZOOM);
    expect(atMax.tier).toBe('far');
    expect(atMax.zoom).toBeCloseTo(0.844, 10);

    // At or above the midpoint → low (far) stop; below → high (near) stop.
    expect(nextFocusTier(1.54, MIN_BOARD_ZOOM, MAX_BOARD_ZOOM)).toMatchObject({ tier: 'far' });
    expect(nextFocusTier(1.5401, MIN_BOARD_ZOOM, MAX_BOARD_ZOOM)).toMatchObject({ tier: 'far' });
    expect(nextFocusTier(1.5399, MIN_BOARD_ZOOM, MAX_BOARD_ZOOM)).toMatchObject({ tier: 'near' });
    expect(nextFocusTier(2.0, MIN_BOARD_ZOOM, MAX_BOARD_ZOOM).tier).toBe('far');
    expect(nextFocusTier(1.0, MIN_BOARD_ZOOM, MAX_BOARD_ZOOM).tier).toBe('near');

    // Repeated presses alternate between the two fixed stops.
    const first = nextFocusTier(1.0, MIN_BOARD_ZOOM, MAX_BOARD_ZOOM);
    const second = nextFocusTier(first.zoom, MIN_BOARD_ZOOM, MAX_BOARD_ZOOM);
    expect(first.tier).toBe('near');
    expect(second.tier).toBe('far');
    expect(nextFocusTier(second.zoom, MIN_BOARD_ZOOM, MAX_BOARD_ZOOM).tier).toBe('near');
  });
});
