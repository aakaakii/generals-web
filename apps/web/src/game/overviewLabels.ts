/**
 * Screen-space rules for the strategic-overview labels. Pure geometry only;
 * PixiBoard owns springs, visual styling, and the persistent DisplayObjects.
 */
export interface OverviewLabelMetrics {
  tier: number;
  fontSize: number;
  width: number;
  height: number;
  radius: number;
}

export const OVERVIEW_LABEL_TIERS: ReadonlyArray<OverviewLabelMetrics> = [
  { tier: 0, fontSize: 13, width: 52, height: 24, radius: 4.5 },
  { tier: 1, fontSize: 15, width: 64, height: 28, radius: 5 },
  { tier: 2, fontSize: 17, width: 80, height: 33, radius: 5.5 },
];

export function overviewLabelMetricsFor(army: number, mergedPeers = 0): OverviewLabelMetrics {
  const base = army >= 1000
    ? OVERVIEW_LABEL_TIERS[2]
    : army >= 100
      ? OVERVIEW_LABEL_TIERS[1]
      : OVERVIEW_LABEL_TIERS[0];
  if (mergedPeers <= 0) return base;
  // " +N支" is an unambiguous stack count, not extra troops. Widen the same
  // tier's card instead of shrinking its readable number to fit the suffix.
  const extraDigitGrowth = Math.max(0, String(mergedPeers).length - 1) * base.fontSize * 0.62;
  return { ...base, width: Math.ceil(base.width + base.fontSize + extraDigitGrowth) };
}

// Screen-space air between the tile edge and the trailing card. At overview
// zoom this clears the ~12 px focus brackets on the tile itself and on the
// adjacent tile behind a tracked stack, not just the tile's fill.
export const OVERVIEW_LABEL_GAP = 14;
/** Nearby callouts within this many map tiles are presented as one card. */
export const OVERVIEW_CLUSTER_TILE_RADIUS = 4.25;

export interface OverviewLabelCell {
  id: number;
  x: number;
  y: number;
}

/** Painted cards only: hidden cluster peers and fully faded ghosts cannot push. */
export function isOverviewCardCollidable(entry: {
  target: boolean;
  shown: boolean;
  alpha: number;
}): boolean {
  return entry.alpha > 0.001 && (entry.shown || !entry.target);
}

/**
 * Single-linkage groups of callout anchors in world-tile units. The grouping
 * is zoom-independent: an A–B–C chain shares a card while A–B–C stay within
 * this radius, and splits deterministically as the tracked stacks move apart.
 */
export function clusterOverviewLabelCells<T extends OverviewLabelCell>(
  entries: readonly T[],
  radius = OVERVIEW_CLUSTER_TILE_RADIUS,
): T[][] {
  const remaining = new Map(entries.map((entry) => [entry.id, entry]));
  const clusters: T[][] = [];
  const maxDistanceSquared = radius * radius;
  while (remaining.size > 0) {
    const seed = remaining.values().next().value as T;
    remaining.delete(seed.id);
    const queue = [seed];
    const cluster: T[] = [];
    for (let head = 0; head < queue.length; head += 1) {
      const current = queue[head];
      cluster.push(current);
      for (const other of [...remaining.values()]) {
        const dx = other.x - current.x;
        const dy = other.y - current.y;
        if (dx * dx + dy * dy <= maxDistanceSquared) {
          remaining.delete(other.id);
          queue.push(other);
        }
      }
    }
    clusters.push(cluster);
  }
  return clusters;
}

/**
 * A label that has observed a move always sits on the opposite side of that
 * movement. The offset is screen-space; only tile half-extent scales with zoom.
 * Returns null before the first move, when the collision planner chooses a
 * free side. A zero direction never produces a forced side.
 */
export function trailingOverviewOffset(
  directionX: number,
  directionY: number,
  zoom: number,
  metrics: Pick<OverviewLabelMetrics, 'width' | 'height'>,
  tileSize: number,
): { x: number; y: number } | null {
  const dx = Math.abs(directionX) >= Math.abs(directionY) ? Math.sign(directionX) : 0;
  const dy = dx === 0 ? Math.sign(directionY) : 0;
  if (dx === 0 && dy === 0) return null;
  const halfTile = tileSize * Math.max(0.01, zoom) * 0.5;
  if (dx !== 0) {
    return { x: -dx * (halfTile + OVERVIEW_LABEL_GAP + metrics.width / 2), y: 0 };
  }
  return { x: 0, y: -dy * (halfTile + OVERVIEW_LABEL_GAP + metrics.height / 2) };
}

/** Invisible rest thresholds for the constant-screen-size callout spring. */
export const OVERVIEW_SPRING_REST_DISTANCE = 0.02;
export const OVERVIEW_SPRING_REST_SPEED = 0.05;

/**
 * Snap a settled overview card onto its exact target. Without this deadband
 * a damped spring approaches asymptotically and repaints its two Graphics
 * layers forever (sub-pixel movement is not visible).
 */
export function overviewSpringAtRest(
  x: number,
  y: number,
  velocityX: number,
  velocityY: number,
  targetX: number,
  targetY: number,
  maxDistance = OVERVIEW_SPRING_REST_DISTANCE,
  maxSpeed = OVERVIEW_SPRING_REST_SPEED,
): boolean {
  return Math.abs(targetX - x) <= maxDistance
    && Math.abs(targetY - y) <= maxDistance
    && Math.hypot(velocityX, velocityY) <= maxSpeed;
}
