/**
 * First-order exponential camera follow: the "mix" feel chosen for round 4.
 *
 * One 60 Hz frame moves the camera 4% (0.04) of the remaining distance:
 *   camera = mix(camera, target, 0.04)
 * Ticker `delta` is expressed in 60 Hz frames, so the same physical easing at
 * any refresh rate is
 *   alpha = 1 - (1 - 0.04) ^ delta
 * (120 Hz gives delta = 0.5 → alpha ≈ 2.02%; two of those frames equal one
 * 60 Hz frame). Do not apply a flat 0.04 per rendered frame.
 *
 * This replaces the old critically damped spring. A first-order mix has no
 * velocity, acceleration, spring or speed-limit state; it is monotonic toward
 * the target and can never overshoot. Only an initial fit or an explicit snap
 * may teleport the camera. The time-based alpha naturally gets large after a
 * long pause, so the step is capped at 100 ms (Pixi's default ticker cap) to
 * keep a tab resume a fast glide instead of a hard cut.
 */
export const CAMERA_FOLLOW_PER_FRAME = 0.04;
export const CAMERA_FOLLOW_REFERENCE_FPS = 60;
/** Longest single tick accepted: 6 reference frames = 100 ms. */
export const CAMERA_MAX_STEP_FRAMES = 6;

export interface CameraFollowState {
  x: number;
  y: number;
}

export function createCameraFollowState(x = 0, y = 0): CameraFollowState {
  return { x, y };
}

/**
 * Fraction of the remaining distance covered by a ticker delta measured in
 * 60 Hz frames. Negative / non-finite deltas are inert (alpha 0).
 */
export function cameraFollowAlpha(deltaFrames: number): number {
  if (!Number.isFinite(deltaFrames) || deltaFrames <= 0) return 0;
  const frames = Math.min(deltaFrames, CAMERA_MAX_STEP_FRAMES);
  return 1 - Math.pow(1 - CAMERA_FOLLOW_PER_FRAME, frames);
}

/**
 * Advance the camera one ticker step toward a (possibly newly moved) target.
 * A new target only changes the destination; the current position is kept, so
 * there is never a teleport. The returned state is a fresh object.
 */
export function advanceCameraFollow(
  state: CameraFollowState,
  targetX: number,
  targetY: number,
  deltaFrames: number,
): CameraFollowState {
  const alpha = cameraFollowAlpha(deltaFrames);
  if (alpha === 0) return { x: state.x, y: state.y };
  return {
    x: state.x + (targetX - state.x) * alpha,
    y: state.y + (targetY - state.y) * alpha,
  };
}
