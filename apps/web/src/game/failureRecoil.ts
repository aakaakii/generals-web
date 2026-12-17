/** One outward nudge followed by one monotonic release, never a shake cycle. */
export const FAILURE_RECOIL_OUT_MS = 54;
export const FAILURE_RECOIL_TOTAL_MS = 188;
export const FAILURE_RECOIL_AMPLITUDE = { repelled: 3.4, blocked: 2.8 } as const;

/** Normalised 0→1→0 envelope. It has no second lobe and no axis wobble. */
export function failureRecoilEnvelope(ageMs: number): number {
  if (ageMs <= 0 || ageMs >= FAILURE_RECOIL_TOTAL_MS) return 0;
  if (ageMs < FAILURE_RECOIL_OUT_MS) {
    // easeOutCubic outward: quick enough to read, no first-frame snap.
    return 1 - (1 - ageMs / FAILURE_RECOIL_OUT_MS) ** 3;
  }
  // cubic release: starts softly at the peak and settles at zero with no
  // overshoot/rebound, unlike the removed 280 ms cross-axis sine wobble.
  return (1 - (ageMs - FAILURE_RECOIL_OUT_MS)
    / (FAILURE_RECOIL_TOTAL_MS - FAILURE_RECOIL_OUT_MS)) ** 3;
}

export function failureRecoilOffset(
  ageMs: number,
  amplitude: number,
  directionX: number,
  directionY: number,
): { x: number; y: number } {
  const magnitude = failureRecoilEnvelope(ageMs) * amplitude;
  return { x: directionX * magnitude, y: directionY * magnitude };
}
