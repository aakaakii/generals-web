import { describe, expect, it } from 'vitest';
import { SIMPLIFIED_LOD_ZOOM } from './boardTheme.js';
import {
  advanceCameraFollow,
  CAMERA_FOLLOW_PER_FRAME,
  CAMERA_MAX_STEP_FRAMES,
  cameraFollowAlpha,
  createCameraFollowState,
  DRAG_DETAIL_IDLE_MS,
  shouldSuspendWideDragDetail,
  WIDE_DRAG_DETAIL_ZOOM,
  WIDE_DRAG_RESTORE_LAG_PX,
} from './cameraMotion.js';

const PER_FRAME = CAMERA_FOLLOW_PER_FRAME;

describe('first-order exponential camera mix', () => {
  it('moves 10% of the remaining distance in one 60 Hz frame and never overshoots', () => {
    expect(CAMERA_FOLLOW_PER_FRAME).toBe(0.1);
    const start = createCameraFollowState(0, 0);
    const first = advanceCameraFollow(start, 100, -100, 1);
    expect(first.x).toBeCloseTo(100 * PER_FRAME, 10);
    expect(first.y).toBeCloseTo(-100 * PER_FRAME, 10);
    // The source state is untouched (pure).
    expect(start).toEqual({ x: 0, y: 0 });

    let state = first;
    let previousGap = Math.abs(100 - state.x);
    for (let frame = 1; frame < 120; frame += 1) {
      state = advanceCameraFollow(state, 100, -100, 1);
      expect(state.x).toBeLessThanOrEqual(100);
      expect(state.x).toBeGreaterThanOrEqual(first.x);
      expect(state.y).toBeGreaterThanOrEqual(-100);
      expect(state.y).toBeLessThanOrEqual(first.y);
      const gap = Math.abs(100 - state.x);
      expect(gap).toBeLessThan(previousGap);
      previousGap = gap;
    }
    // Smooth asymptotic approach: still short after 2 s, no snap-to-target.
    expect(state.x).toBeGreaterThan(99);
    expect(state.x).toBeLessThan(100);
    expect(state.y).toBeGreaterThan(-100);
    expect(state.y).toBeLessThan(-99);
  });

  it('uses the same physical easing at other refresh rates', () => {
    expect(cameraFollowAlpha(1)).toBeCloseTo(PER_FRAME, 12);
    expect(cameraFollowAlpha(0.5)).toBeCloseTo(1 - Math.sqrt(1 - PER_FRAME), 12);

    const at60 = advanceCameraFollow(createCameraFollowState(0, 0), 100, 0, 1);
    let at120 = createCameraFollowState(0, 0);
    at120 = advanceCameraFollow(at120, 100, 0, 0.5);
    expect(at120.x).toBeCloseTo(100 * (1 - Math.sqrt(1 - PER_FRAME)), 10); // not a flat 10% per rendered frame
    at120 = advanceCameraFollow(at120, 100, 0, 0.5);
    expect(at120.x).toBeCloseTo(at60.x, 12);

    let at240 = createCameraFollowState(0, 0);
    for (let i = 0; i < 4; i += 1) at240 = advanceCameraFollow(at240, 100, 0, 0.25);
    expect(at240.x).toBeCloseTo(at60.x, 12);

    const at30 = advanceCameraFollow(createCameraFollowState(0, 0), 100, 0, 2);
    expect(at30.x).toBeCloseTo(100 * (1 - (1 - PER_FRAME) ** 2), 10);
  });

  it('updates the target without a position jump and stays monotonic toward it', () => {
    let state = createCameraFollowState(0, 0);
    for (let frame = 0; frame < 10; frame += 1) {
      state = advanceCameraFollow(state, 240, 0, 1);
    }
    const beforeX = state.x;
    const next = advanceCameraFollow(state, 0, 0, 1);
    // Continuous: the very next frame is between the old position and the new target.
    expect(next.x).toBeGreaterThan(0);
    expect(next.x).toBeLessThan(beforeX);
    expect(beforeX - next.x).toBeCloseTo(beforeX * PER_FRAME, 10);

    state = next;
    for (let frame = 0; frame < 300; frame += 1) {
      state = advanceCameraFollow(state, 0, 0, 1);
      expect(state.x).toBeGreaterThanOrEqual(0);
      expect(state.x).toBeLessThanOrEqual(beforeX);
    }
    expect(state.x).toBeGreaterThan(0);
    expect(state.x).toBeLessThan(0.01);
  });

  it('treats zero/negative/non-finite deltas as inert and caps a long pause', () => {
    const state = createCameraFollowState(10, 20);
    expect(advanceCameraFollow(state, 100, 100, 0)).toEqual(state);
    expect(advanceCameraFollow(state, 100, 100, -1)).toEqual(state);
    expect(advanceCameraFollow(state, 100, 100, Number.NaN)).toEqual(state);
    expect(cameraFollowAlpha(0)).toBe(0);
    expect(cameraFollowAlpha(-2)).toBe(0);

    // A tab resume is a bounded fast glide, not a hard cut to the target.
    const resumed = advanceCameraFollow(state, 1000, 1000, 10000);
    expect(resumed.x).toBeCloseTo(
      10 + (1000 - 10) * (1 - (1 - PER_FRAME) ** CAMERA_MAX_STEP_FRAMES),
      8,
    );
    expect(resumed.x).toBeLessThan(1000);
    expect(resumed.x).toBeGreaterThan(10);
  });
});

describe('transient wide-drag detail LOD', () => {
  it('activates only for a recent held drag at overview zoom', () => {
    expect(shouldSuspendWideDragDetail(true, WIDE_DRAG_DETAIL_ZOOM, 16)).toBe(true);
    expect(shouldSuspendWideDragDetail(true, 0.38, DRAG_DETAIL_IDLE_MS)).toBe(true);
    expect(shouldSuspendWideDragDetail(true, 0.53, 16)).toBe(false);
    expect(shouldSuspendWideDragDetail(false, 0.38, 16)).toBe(false);
    expect(shouldSuspendWideDragDetail(true, 0.38, DRAG_DETAIL_IDLE_MS + 1)).toBe(false);
    expect(shouldSuspendWideDragDetail(true, Number.NaN, 16)).toBe(false);
  });

  it('keeps the LOD through camera settle, then restores once motion is at rest', () => {
    expect(shouldSuspendWideDragDetail(
      false,
      0.38,
      1000,
      true,
      WIDE_DRAG_RESTORE_LAG_PX + 1,
    )).toBe(true);
    expect(shouldSuspendWideDragDetail(
      false,
      0.38,
      1000,
      true,
      WIDE_DRAG_RESTORE_LAG_PX,
    )).toBe(false);
    expect(shouldSuspendWideDragDetail(false, 0.38, 1000, false, 100)).toBe(false);
    expect(shouldSuspendWideDragDetail(true, 0.7, 0, true, 100)).toBe(false);
  });
});

describe('permanent simplified LOD', () => {
  it('stays on below the simplified threshold with no pointer and no camera lag', () => {
    expect(shouldSuspendWideDragDetail(false, SIMPLIFIED_LOD_ZOOM, 100000)).toBe(true);
    expect(shouldSuspendWideDragDetail(false, 0.2, 100000, false, 0)).toBe(true);
    expect(shouldSuspendWideDragDetail(false, 0.098, 100000, false, 0)).toBe(true);
    expect(shouldSuspendWideDragDetail(true, 0.05, 0)).toBe(true);
  });

  it('does not change the transient wide-drag rule above the threshold', () => {
    expect(shouldSuspendWideDragDetail(false, SIMPLIFIED_LOD_ZOOM + 0.01, 100000)).toBe(false);
    expect(shouldSuspendWideDragDetail(true, SIMPLIFIED_LOD_ZOOM + 0.01, 16)).toBe(true);
    expect(shouldSuspendWideDragDetail(true, 0.53, 16)).toBe(false);
    expect(shouldSuspendWideDragDetail(false, Number.NaN, 16)).toBe(false);
  });
});
