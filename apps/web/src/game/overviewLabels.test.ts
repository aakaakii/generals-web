import { describe, expect, it } from 'vitest';
import {
  clusterOverviewLabelCells,
  isOverviewCardCollidable,
  OVERVIEW_LABEL_GAP,
  OVERVIEW_LABEL_TIERS,
  overviewLabelMetricsFor,
  overviewSpringAtRest,
  trailingOverviewOffset,
} from './overviewLabels.js';

describe('overview label sizing and trailing side', () => {
  it('has three strictly growing text tiers', () => {
    const small = overviewLabelMetricsFor(99);
    const medium = overviewLabelMetricsFor(100);
    const large = overviewLabelMetricsFor(1000);
    expect(small).toBe(OVERVIEW_LABEL_TIERS[0]);
    expect(medium).toBe(OVERVIEW_LABEL_TIERS[1]);
    expect(large).toBe(OVERVIEW_LABEL_TIERS[2]);
    expect(small.fontSize).toBeLessThan(medium.fontSize);
    expect(medium.fontSize).toBeLessThan(large.fontSize);
    expect(small.width).toBeLessThan(medium.width);
    expect(medium.width).toBeLessThan(large.width);
    expect(small.height).toBeLessThan(medium.height);
    expect(medium.height).toBeLessThan(large.height);
  });

  it.each([
    [1, 0, -1, 0],
    [-1, 0, 1, 0],
    [0, 1, 0, -1],
    [0, -1, 0, 1],
  ] as const)('places a label exactly behind movement (%i,%i)', (dirX, dirY, expectedX, expectedY) => {
    const metrics = overviewLabelMetricsFor(1234);
    const offset = trailingOverviewOffset(dirX, dirY, 0.5, metrics, 48);
    expect(offset).not.toBeNull();
    expect(offset!.x).toBe(expectedX * (12 + OVERVIEW_LABEL_GAP + metrics.width / 2) * Math.abs(expectedX || 1));
    expect(offset!.y).toBe(expectedY * (12 + OVERVIEW_LABEL_GAP + metrics.height / 2) * Math.abs(expectedY || 1));
  });

  it('keeps a clear gap beyond tile and label edges, scaling only with half a tile', () => {
    const metrics = overviewLabelMetricsFor(500);
    const atOverview = trailingOverviewOffset(1, 0, 0.38, metrics, 48)!;
    const atCloserZoom = trailingOverviewOffset(1, 0, 0.6, metrics, 48)!;
    // Moving right puts the card left. Its right edge is left of the tile edge.
    expect(atOverview.x + metrics.width / 2).toBeCloseTo(-(48 * 0.38 / 2 + OVERVIEW_LABEL_GAP), 9);
    expect(atCloserZoom.x + metrics.width / 2).toBeCloseTo(-(48 * 0.6 / 2 + OVERVIEW_LABEL_GAP), 9);
    expect(atOverview.x).toBeGreaterThan(atCloserZoom.x);
  });

  it('returns no forced direction before any move and normalises diagonals to one axis', () => {
    const metrics = overviewLabelMetricsFor(1);
    expect(trailingOverviewOffset(0, 0, 0.5, metrics, 48)).toBeNull();
    expect(trailingOverviewOffset(2, 1, 0.5, metrics, 48)?.y).toBe(0);
    expect(trailingOverviewOffset(2, 1, 0.5, metrics, 48)!.x).toBeLessThan(0);
    expect(trailingOverviewOffset(0, -3, 0.5, metrics, 48)!.y).toBeGreaterThan(0);
  });

  it('merges a chain of nearby tracked stacks but separates distant groups', () => {
    const clusters = clusterOverviewLabelCells([
      { id: 1, x: 10, y: 10 },
      { id: 2, x: 13, y: 10 },
      { id: 3, x: 13, y: 14 },
      { id: 4, x: 40, y: 40 },
      { id: 5, x: 42, y: 42 },
    ]);
    expect(clusters.map((group) => group.map((entry) => entry.id))).toEqual([
      [1, 2, 3],
      [4, 5],
    ]);
  });

  it('keeps the army tier but widens a merged card for the stack-count suffix', () => {
    const plain = overviewLabelMetricsFor(2029);
    const merged = overviewLabelMetricsFor(2029, 4);
    expect(merged.tier).toBe(plain.tier);
    expect(merged.width).toBeGreaterThan(plain.width);
    expect(merged.fontSize).toBe(plain.fontSize);
    expect(overviewLabelMetricsFor(2029, 12).width).toBeGreaterThan(merged.width);
    expect(overviewLabelMetricsFor(37, 0)).toBe(overviewLabelMetricsFor(37));
  });

  it('is deterministic, zoom-independent and splits beyond the radius', () => {
    const nearEdge = clusterOverviewLabelCells([
      { id: 7, x: 0, y: 0 },
      { id: 8, x: 4, y: 0 },
    ]);
    expect(nearEdge).toHaveLength(1);
    const apart = clusterOverviewLabelCells([
      { id: 7, x: 0, y: 0 },
      { id: 8, x: 5, y: 0 },
    ]);
    expect(apart).toEqual([[{ id: 7, x: 0, y: 0 }], [{ id: 8, x: 5, y: 0 }]]);
  });

  it('lets only painted cards participate in label collisions', () => {
    expect(isOverviewCardCollidable({ target: true, shown: true, alpha: 1 })).toBe(true);
    expect(isOverviewCardCollidable({ target: false, shown: false, alpha: 0.4 })).toBe(true);
    expect(isOverviewCardCollidable({ target: true, shown: false, alpha: 1 })).toBe(false);
    expect(isOverviewCardCollidable({ target: true, shown: true, alpha: 0 })).toBe(false);
    expect(isOverviewCardCollidable({ target: false, shown: true, alpha: 0 })).toBe(false);
  });
});

describe('overview spring rest deadband', () => {
  it('stops only when both sub-pixel offset and speed are negligible', () => {
    expect(overviewSpringAtRest(100, 80, 0, 0, 100, 80)).toBe(true);
    expect(overviewSpringAtRest(100.01, 79.99, 0.01, -0.01, 100, 80)).toBe(true);
    expect(overviewSpringAtRest(100.2, 80, 0, 0, 100, 80)).toBe(false);
    expect(overviewSpringAtRest(100, 80, 0.08, 0, 100, 80)).toBe(false);
  });
});
