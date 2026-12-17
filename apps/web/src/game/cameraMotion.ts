/**
 * Critically damped, speed-limited camera follow used by the battle view.
 *
 * The old first-order exponential started with a large instantaneous step and
 * then crept toward its target. A damped second-order response starts gently,
 * catches a single tile in roughly a third of a second, and never overshoots.
 * Units are world pixels and seconds; the renderer owns all screen-space and
 * artistic choices.
 */
export interface CameraFollowTuning {
  stiffness: number;
  damping: number;
  maxSpeed: number;
  maxAcceleration: number;
}

export const CAMERA_FOLLOW_TUNING: CameraFollowTuning = {
  // 2*sqrt(stiffness) is critical damping. A single step accelerates over its
  // first few frames instead of the old first-order exponential's abrupt kick,
  // then settles in roughly a third of a second without rebound.
  stiffness: 196,
  damping: 28,
  // A normal one-step follow never reaches these guards. They only keep a
  // distant click / multi-step catch-up / tab resume from becoming a whip:
  // acceleration ramps in over several frames, then speed is bounded so the
  // point still arrives within about a second instead of creeping for three.
  maxSpeed: 48 * 18,
  maxAcceleration: 48 * 250,
};

export interface CameraFollowState {
  x: number;
  y: number;
  velocityX: number;
  velocityY: number;
}

const MAX_STEP_SECONDS = 0.05;
const SUBSTEP_SECONDS = 1 / 120;
// 0.02 tile is below half a screen pixel at every supported zoom, so snapping
// there removes an invisible long tail without a perceptible final jump.
const SNAP_DISTANCE = 0.02 * 48;
const SNAP_SPEED = 14;

export function createCameraFollowState(x = 0, y = 0): CameraFollowState {
  return { x, y, velocityX: 0, velocityY: 0 };
}

/**
 * Advance the follow spring toward a (possibly newly moved) target. Position
 * and velocity stay continuous; a fresh input only changes the target.
 */
export function advanceCameraFollow(
  state: CameraFollowState,
  targetX: number,
  targetY: number,
  deltaSeconds: number,
  tuning: CameraFollowTuning = CAMERA_FOLLOW_TUNING,
): CameraFollowState {
  const dt = Math.min(Math.max(Number.isFinite(deltaSeconds) ? deltaSeconds : 0, 0), MAX_STEP_SECONDS);
  if (dt === 0) return { ...state };
  const substeps = Math.max(1, Math.ceil(dt / SUBSTEP_SECONDS));
  const h = dt / substeps;
  let { x, y, velocityX, velocityY } = state;

  for (let index = 0; index < substeps; index += 1) {
    let accelerationX = tuning.stiffness * (targetX - x) - tuning.damping * velocityX;
    let accelerationY = tuning.stiffness * (targetY - y) - tuning.damping * velocityY;
    const acceleration = Math.hypot(accelerationX, accelerationY);
    if (acceleration > tuning.maxAcceleration) {
      const scale = tuning.maxAcceleration / acceleration;
      accelerationX *= scale;
      accelerationY *= scale;
    }
    velocityX += accelerationX * h;
    velocityY += accelerationY * h;
    const speed = Math.hypot(velocityX, velocityY);
    if (speed > tuning.maxSpeed) {
      const scale = tuning.maxSpeed / speed;
      velocityX *= scale;
      velocityY *= scale;
    }
    const previousX = x;
    const previousY = y;
    x += velocityX * h;
    y += velocityY * h;
    // A critically damped spring does not overshoot on its own. Clamp the
    // integrated result too, so numerical steps can never cross a stationary
    // target; velocity is relaxed to the component at the landing point.
    if (velocityX !== 0 && (targetX - previousX) * (targetX - x) <= 0) {
      x = targetX;
      velocityX = 0;
    }
    if (velocityY !== 0 && (targetY - previousY) * (targetY - y) <= 0) {
      y = targetY;
      velocityY = 0;
    }
  }

  if (
    Math.abs(targetX - x) < SNAP_DISTANCE
    && Math.abs(targetY - y) < SNAP_DISTANCE
    && Math.abs(velocityX) < SNAP_SPEED
    && Math.abs(velocityY) < SNAP_SPEED
  ) {
    x = targetX;
    y = targetY;
    velocityX = 0;
    velocityY = 0;
  }
  return { x, y, velocityX, velocityY };
}
