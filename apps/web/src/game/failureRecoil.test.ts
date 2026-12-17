import { describe, expect, it } from 'vitest';
import {
  FAILURE_RECOIL_AMPLITUDE,
  FAILURE_RECOIL_OUT_MS,
  FAILURE_RECOIL_TOTAL_MS,
  failureRecoilEnvelope,
  failureRecoilOffset,
} from './failureRecoil.js';

describe('single-pulse failure recoil', () => {
  it('has exactly one gentle peak, far below the removed 7–10 px wobble', () => {
    expect(failureRecoilEnvelope(0)).toBe(0);
    expect(failureRecoilEnvelope(FAILURE_RECOIL_OUT_MS)).toBe(1);
    expect(failureRecoilEnvelope(FAILURE_RECOIL_TOTAL_MS)).toBe(0);
    expect(FAILURE_RECOIL_AMPLITUDE.repelled).toBeLessThan(4);
    expect(FAILURE_RECOIL_AMPLITUDE.blocked).toBeLessThan(FAILURE_RECOIL_AMPLITUDE.repelled);
    let peak = 0;
    for (let age = 0; age <= FAILURE_RECOIL_TOTAL_MS; age += 1) {
      peak = Math.max(peak, failureRecoilEnvelope(age));
    }
    expect(peak).toBeCloseTo(1, 10);
  });

  it('rises monotonically then releases monotonically along one fixed vector', () => {
    let previous = 0;
    for (let age = 1; age <= FAILURE_RECOIL_OUT_MS; age += 1) {
      const value = failureRecoilEnvelope(age);
      expect(value).toBeGreaterThanOrEqual(previous);
      previous = value;
    }
    for (let age = FAILURE_RECOIL_OUT_MS + 1; age < FAILURE_RECOIL_TOTAL_MS; age += 1) {
      const value = failureRecoilEnvelope(age);
      expect(value).toBeLessThanOrEqual(previous);
      previous = value;
    }
  });

  it('follows the failed step direction and is identically zero outside its window', () => {
    expect(failureRecoilOffset(0, 3.4, 0, 1)).toEqual({ x: 0, y: 0 });
    expect(failureRecoilOffset(FAILURE_RECOIL_TOTAL_MS + 1, 3.4, 0, 1)).toEqual({ x: 0, y: 0 });
    const peak = failureRecoilOffset(FAILURE_RECOIL_OUT_MS, 3.4, -1, 0);
    expect(peak).toEqual({ x: -3.4, y: 0 });
    for (let age = 0; age <= FAILURE_RECOIL_TOTAL_MS; age += 2) {
      const offset = failureRecoilOffset(age, 3.4, 0, -1);
      expect(offset.x).toBe(0);
      expect(offset.y).toBeLessThanOrEqual(0);
      expect(offset.y).toBeGreaterThanOrEqual(-3.4);
    }
  });
});
