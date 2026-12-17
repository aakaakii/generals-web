import { describe, expect, it } from 'vitest';
import {
  advanceCameraFollow,
  CAMERA_FOLLOW_TUNING,
  createCameraFollowState,
} from './cameraMotion.js';

const FRAME = 1 / 60;

describe('critically damped camera follow', () => {
  it('starts gently, then reaches a one-tile target without overshooting', () => {
    const start = createCameraFollowState(0, 0);
    const first = advanceCameraFollow(start, 192, 0, FRAME);
    expect(first.x).toBeGreaterThan(0);
    // Much softer than the old rate-9 exponential (~33 px in the first frame).
    expect(first.x).toBeLessThan(12);

    let state = first;
    let peakSpeed = 0;
    for (let frame = 1; frame < 60; frame += 1) {
      state = advanceCameraFollow(state, 192, 0, FRAME);
      peakSpeed = Math.max(peakSpeed, Math.abs(state.velocityX));
      expect(state.x).toBeLessThanOrEqual(192);
    }
    expect(peakSpeed).toBeLessThanOrEqual(CAMERA_FOLLOW_TUNING.maxSpeed + 1e-6);
    expect(state.x).toBe(192);
    expect(state.velocityX).toBe(0);
  });

  it('settles quickly enough for repeated one-step input', () => {
    let state = createCameraFollowState(0, 0);
    let target = 0;
    for (let frame = 0; frame < 18; frame += 1) {
      state = advanceCameraFollow(state, target, 0, FRAME);
    }
    target = 48;
    let framesToSettle = 0;
    for (let frame = 0; frame < 120 && state.x !== target; frame += 1) {
      state = advanceCameraFollow(state, target, 0, FRAME);
      framesToSettle += 1;
      expect(state.x).toBeLessThanOrEqual(target);
    }
    expect(state.x).toBe(target);
    // Roughly 450 ms; soft acceleration without feeling sticky.
    expect(framesToSettle).toBeGreaterThanOrEqual(12);
    expect(framesToSettle).toBeLessThanOrEqual(30);
  });

  it('updates the target immediately while keeping position and velocity continuous', () => {
    let state = createCameraFollowState(0, 0);
    for (let frame = 0; frame < 8; frame += 1) {
      state = advanceCameraFollow(state, 240, 0, FRAME);
    }
    const beforeX = state.x;
    const beforeVelocity = state.velocityX;
    expect(beforeVelocity).toBeGreaterThan(0);
    state = advanceCameraFollow(state, 144, 0, FRAME);
    // No teleport and no velocity reset: the next target already pulls back.
    expect(Math.abs(state.x - beforeX)).toBeLessThan(beforeVelocity * FRAME + 0.001);
    // Velocity changes by a bounded acceleration step, never a reset/teleport.
    expect(Math.abs(state.velocityX - beforeVelocity)).toBeLessThanOrEqual(
      CAMERA_FOLLOW_TUNING.maxAcceleration * FRAME + 0.1,
    );

    for (let frame = 0; frame < 90; frame += 1) {
      state = advanceCameraFollow(state, 144, 0, FRAME);
    }
    expect(state.x).toBe(144);
    expect(state.velocityX).toBe(0);
  });

  it('caps a long resume jump by speed and respects delta-time clamping', () => {
    let state = createCameraFollowState(0, 0);
    state = advanceCameraFollow(state, 4800, 4800, 1);
    expect(Math.hypot(state.velocityX, state.velocityY)).toBeLessThanOrEqual(
      CAMERA_FOLLOW_TUNING.maxSpeed + 0.01,
    );
    expect(state.x).toBeLessThanOrEqual(15);
    expect(state.x).toBeGreaterThan(0);
    expect(state.y).toBe(state.x);

    const zero = advanceCameraFollow(state, 4800, 4800, 0);
    expect(zero).toEqual(state);
  });
});
