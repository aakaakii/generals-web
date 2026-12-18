import { describe, expect, it } from 'vitest';
import { projectAuthoritativeTick } from './tickPrediction.js';

describe('local authoritative tick projection', () => {
  it('advances one displayed turn per room tick interval', () => {
    expect(projectAuthoritativeTick(12, 0, 500)).toBe(12);
    expect(projectAuthoritativeTick(12, 499, 500)).toBe(12);
    expect(projectAuthoritativeTick(12, 500, 500)).toBe(13);
    expect(projectAuthoritativeTick(12, 1499, 500)).toBe(14);
    expect(projectAuthoritativeTick(12, 1500, 500)).toBe(15);
    expect(projectAuthoritativeTick(12, 5000, 200)).toBe(37);
  });

  it('never goes backwards for negative or invalid elapsed time', () => {
    expect(projectAuthoritativeTick(8, -500, 500)).toBe(8);
    expect(projectAuthoritativeTick(8, Number.NaN, 500)).toBe(8);
    expect(projectAuthoritativeTick(8, Number.POSITIVE_INFINITY, 500)).toBe(8);
  });

  it('is inert when the room has no valid tick duration', () => {
    expect(projectAuthoritativeTick(8, 5000, 0)).toBe(8);
    expect(projectAuthoritativeTick(8, 5000, -100)).toBe(8);
    expect(projectAuthoritativeTick(8, 5000, Number.NaN)).toBe(8);
    expect(projectAuthoritativeTick(Number.NaN, 5000, 500)).toBe(0);
  });

  it('resets to a newer authoritative tick rather than keeping a stale anchor', () => {
    // A skipped no-change interval may show 15 locally; the next authoritative
    // packet resets the anchor to the server's true tick.
    const projected = projectAuthoritativeTick(12, 1500, 500);
    expect(projected).toBe(15);
    expect(projectAuthoritativeTick(17, 0, 500)).toBe(17);
    expect(projectAuthoritativeTick(17, 499, 500)).toBe(17);
  });
});