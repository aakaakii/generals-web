import { BORDER_INSET, clamp, NUMBER_TIERS, TILE_SIZE } from './boardTheme.js';

export interface BoundaryRun {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  ownerId: number;
  side: 'top' | 'right' | 'bottom' | 'left';
}

export interface ContourEdge {
  ax: number;
  ay: number;
  bx: number;
  by: number;
}

export interface ContourPath {
  ownerId: number;
  closed: boolean;
  raw: Array<{ x: number; y: number }>;
  inset: Array<{ x: number; y: number }>;
}

export function numberTierFor(army: number): number {
  const magnitude = Math.abs(army);
  for (let index = 0; index < NUMBER_TIERS.length; index += 1) {
    if (magnitude < NUMBER_TIERS[index].maxExclusive) return index;
  }
  return NUMBER_TIERS.length - 1;
}

export function topFiveLeaderAttach(
  offset: { x: number; y: number },
  width: number,
  height: number,
  radius: number,
): { x: number; y: number } {
  const left = offset.x - width / 2;
  const right = offset.x + width / 2;
  const top = offset.y - height / 2;
  const bottom = offset.y + height / 2;
  const nearestX = clamp(0, left, right);
  const nearestY = clamp(0, top, bottom);
  const onSide = nearestX === left || nearestX === right;
  const onTopBottom = nearestY === top || nearestY === bottom;
  if (!onSide || !onTopBottom) return { x: nearestX, y: nearestY };
  const cornerX = nearestX === left ? left + radius : right - radius;
  const cornerY = nearestY === top ? top + radius : bottom - radius;
  const length = Math.hypot(cornerX, cornerY);
  if (length <= 0) return { x: nearestX, y: nearestY };
  return {
    x: cornerX - (cornerX / length) * radius,
    y: cornerY - (cornerY / length) * radius,
  };
}

export function rectOverlapArea(
  ax: number,
  ay: number,
  ahw: number,
  ahh: number,
  bx: number,
  by: number,
  bhw: number,
  bhh: number,
): number {
  const overlapX = Math.min(ax + ahw, bx + bhw) - Math.max(ax - ahw, bx - bhw);
  if (overlapX <= 0) return 0;
  const overlapY = Math.min(ay + ahh, by + bhh) - Math.max(ay - ahh, by - bhh);
  return overlapY > 0 ? overlapX * overlapY : 0;
}

export function segmentsCross(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): boolean {
  const cross = (px: number, py: number, qx: number, qy: number, rx: number, ry: number): number =>
    (qx - px) * (ry - py) - (qy - py) * (rx - px);
  const abC = cross(ax, ay, bx, by, cx, cy);
  const abD = cross(ax, ay, bx, by, dx, dy);
  const cdA = cross(cx, cy, dx, dy, ax, ay);
  const cdB = cross(cx, cy, dx, dy, bx, by);
  return ((abC > 0.001 && abD < -0.001) || (abC < -0.001 && abD > 0.001))
    && ((cdA > 0.001 && cdB < -0.001) || (cdA < -0.001 && cdB > 0.001));
}

export function distanceToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared <= 0.0001) return Math.hypot(px - ax, py - ay);
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / lengthSquared, 0, 1);
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

export function segmentIntersectsRect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  halfW: number,
  halfH: number,
): boolean {
  const left = cx - halfW;
  const right = cx + halfW;
  const top = cy - halfH;
  const bottom = cy + halfH;
  if (
    (ax >= left && ax <= right && ay >= top && ay <= bottom)
    || (bx >= left && bx <= right && by >= top && by <= bottom)
  ) return true;
  return segmentsCross(ax, ay, bx, by, left, top, right, top)
    || segmentsCross(ax, ay, bx, by, right, top, right, bottom)
    || segmentsCross(ax, ay, bx, by, right, bottom, left, bottom)
    || segmentsCross(ax, ay, bx, by, left, bottom, left, top);
}

/**
 * Build ordered boundary chains per owner from directed lattice edges.
 * Territory is on the right of every edge (clockwise around outer rings),
 * so a rightmost-turn pairing keeps clean rings even where two cells only
 * touch diagonally. Edges continue along fog, memory, non-owned terrain and
 * map borders, so visible silhouettes close into complete rings.
 */
export function traceBoundaryContours(
  ownerId: number,
  edges: ContourEdge[],
  width: number,
  height: number,
  tileSize = TILE_SIZE,
  borderInset = BORDER_INSET,
): ContourPath[] {
  const stride = width + 1;
  const keyOf = (x: number, y: number): number => y * stride + x;
  const outgoing = new Map<number, ContourEdge[]>();
  const incoming = new Int32Array((width + 1) * (height + 1));
  for (const edge of edges) {
    const start = keyOf(edge.ax, edge.ay);
    let list = outgoing.get(start);
    if (!list) {
      list = [];
      outgoing.set(start, list);
    }
    list.push(edge);
    incoming[keyOf(edge.bx, edge.by)] += 1;
  }

  const used = new Set<ContourEdge>();
  const follow = (first: ContourEdge): ContourEdge[] => {
    const chain: ContourEdge[] = [];
    let current: ContourEdge | null = first;
    while (current && !used.has(current)) {
      used.add(current);
      chain.push(current);
      const candidates = outgoing.get(keyOf(current.bx, current.by));
      if (!candidates) break;
      const inX = current.bx - current.ax;
      const inY = current.by - current.ay;
      let best: ContourEdge | null = null;
      let bestScore = Number.NEGATIVE_INFINITY;
      for (const next of candidates) {
        if (used.has(next)) continue;
        const outX = next.bx - next.ax;
        const outY = next.by - next.ay;
        const cross = inX * outY - inY * outX;
        const dot = inX * outX + inY * outY;
        // At a diagonal pinch prefer keeping to the same cell (right turn).
        const score = cross * 2 + dot;
        if (score > bestScore) {
          bestScore = score;
          best = next;
        }
      }
      current = best;
    }
    return chain;
  };

  const chains: ContourEdge[][] = [];
  for (const edge of edges) {
    if (!used.has(edge) && incoming[keyOf(edge.ax, edge.ay)] === 0) {
      chains.push(follow(edge));
    }
  }
  for (const edge of edges) {
    if (!used.has(edge)) chains.push(follow(edge));
  }

  const result: ContourPath[] = [];
  for (const chain of chains) {
    if (chain.length === 0) continue;
    let ordered = chain;
    let closed = keyOf(chain[chain.length - 1].bx, chain[chain.length - 1].by)
      === keyOf(chain[0].ax, chain[0].ay);
    if (closed) {
      let seam = -1;
      for (let index = 0; index < ordered.length; index += 1) {
        const previous = ordered[(index - 1 + ordered.length) % ordered.length];
        const current = ordered[index];
        if (
          previous.bx - previous.ax !== current.bx - current.ax
          || previous.by - previous.ay !== current.by - current.ay
        ) {
          seam = index;
          break;
        }
      }
      if (seam < 0) closed = false;
      else if (seam > 0) ordered = [...ordered.slice(seam), ...ordered.slice(0, seam)];
    }

    const m = ordered.length;
    const dirs = ordered.map((edge) => ({
      x: edge.bx - edge.ax,
      y: edge.by - edge.ay,
    }));
    const vertices: Array<{ x: number; y: number }> = [{
      x: ordered[0].ax * tileSize,
      y: ordered[0].ay * tileSize,
    }];
    for (const edge of ordered) {
      vertices.push({ x: edge.bx * tileSize, y: edge.by * tileSize });
    }

    const corners: number[] = [0];
    for (let index = 1; index < m; index += 1) {
      if (
        dirs[index].x !== dirs[index - 1].x
        || dirs[index].y !== dirs[index - 1].y
      ) corners.push(index);
    }
    if (!closed) corners.push(m);

    const raw = corners.map((index) => vertices[index]);
    const inset = corners.map((index) => {
      const point = vertices[index];
      if (closed) {
        const before = dirs[(index - 1 + m) % m];
        const after = dirs[index];
        // For a clockwise ring the interior-right normal is (-dy, dx).
        return {
          x: point.x + (-before.y + -after.y) * borderInset,
          y: point.y + (before.x + after.x) * borderInset,
        };
      }
      if (index === 0) {
        const direction = dirs[0];
        return {
          x: point.x - direction.y * borderInset,
          y: point.y + direction.x * borderInset,
        };
      }
      if (index === m) {
        const direction = dirs[m - 1];
        return {
          x: point.x - direction.y * borderInset,
          y: point.y + direction.x * borderInset,
        };
      }
      const before = dirs[index - 1];
      const after = dirs[index];
      return {
        x: point.x + (-before.y + -after.y) * borderInset,
        y: point.y + (before.x + after.x) * borderInset,
      };
    });
    result.push({ ownerId, closed, raw, inset });
  }
  return result;
}