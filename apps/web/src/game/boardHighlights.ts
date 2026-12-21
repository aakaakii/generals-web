import { LINE_CAP, LINE_JOIN, type Graphics } from 'pixi.js';
import { ABSOLUTE_MIN_BOARD_ZOOM, MAX_BOARD_ZOOM } from './boardFit.js';
import { TILE_SIZE, clamp, mixColor } from './boardTheme.js';
import type { Position } from '@generals/game-core';

/** One spectator-visible player focus, already resolved to its display color. */
export interface BoardHighlightFocus extends Position {
  playerId: number;
  color: number;
}

export interface BoardHighlightsInput {
  /** Local player's persistent right-click tile marker (live play only). */
  manualMarker: Position | null;
  /** All active players' selected tiles, shown only while spectating. */
  spectatorFocuses: readonly BoardHighlightFocus[];
  spectating: boolean;
  zoom: number;
}

const MANUAL_DARK = 0x241500;
const MANUAL_GOLD = 0xffd83d;
const MANUAL_CORE = 0xfff8cf;
const FOCUS_DARK = 0x020811;

function safeZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return clamp(zoom, ABSOLUTE_MIN_BOARD_ZOOM, MAX_BOARD_ZOOM);
}

function drawManualMarker(g: Graphics, marker: Position, pxPerWorld: number): void {
  const px = marker.x * TILE_SIZE;
  const py = marker.y * TILE_SIZE;
  const outerInset = -2.6 * pxPerWorld;
  const size = TILE_SIZE - outerInset * 2;
  const radius = 5 * pxPerWorld;

  // Luminous tile wash stays under numerals and always marks the exact cell.
  g.beginFill(MANUAL_GOLD, 0.2);
  g.drawRoundedRect(
    px + 2.2 * pxPerWorld,
    py + 2.2 * pxPerWorld,
    TILE_SIZE - 4.4 * pxPerWorld,
    TILE_SIZE - 4.4 * pxPerWorld,
    3.4 * pxPerWorld,
  );
  g.endFill();

  // Dark keel + thick gold band + white-hot hairline. Constant screen weight
  // keeps this marker unmistakable at overview zoom instead of shrinking away.
  g.lineStyle({
    width: 8.6 * pxPerWorld,
    color: MANUAL_DARK,
    alpha: 0.95,
    cap: LINE_CAP.ROUND,
    join: LINE_JOIN.ROUND,
  });
  g.drawRoundedRect(px + outerInset, py + outerInset, size, size, radius);
  g.lineStyle({
    width: 5.2 * pxPerWorld,
    color: MANUAL_GOLD,
    alpha: 1,
    cap: LINE_CAP.ROUND,
    join: LINE_JOIN.ROUND,
  });
  g.drawRoundedRect(px + outerInset, py + outerInset, size, size, radius);
  g.lineStyle({
    width: 1.7 * pxPerWorld,
    color: MANUAL_CORE,
    alpha: 1,
    cap: LINE_CAP.ROUND,
    join: LINE_JOIN.ROUND,
  });
  g.drawRoundedRect(
    px + outerInset + 2.2 * pxPerWorld,
    py + outerInset + 2.2 * pxPerWorld,
    size - 4.4 * pxPerWorld,
    size - 4.4 * pxPerWorld,
    Math.max(1, radius - 2.2 * pxPerWorld),
  );

  // Four proud corner pins add a target-like silhouette over any terrain.
  const pinOutset = -5.4 * pxPerWorld;
  const pinArm = 9.5 * pxPerWorld;
  const left = px + pinOutset;
  const top = py + pinOutset;
  const right = px + TILE_SIZE - pinOutset;
  const bottom = py + TILE_SIZE - pinOutset;
  for (const pass of [
    { width: 7.6 * pxPerWorld, color: MANUAL_DARK, alpha: 0.9 },
    { width: 4.2 * pxPerWorld, color: MANUAL_GOLD, alpha: 1 },
  ]) {
    g.lineStyle({
      width: pass.width,
      color: pass.color,
      alpha: pass.alpha,
      cap: LINE_CAP.ROUND,
      join: LINE_JOIN.ROUND,
    });
    g.moveTo(left, top + pinArm);
    g.lineTo(left, top);
    g.lineTo(left + pinArm, top);
    g.moveTo(right - pinArm, top);
    g.lineTo(right, top);
    g.lineTo(right, top + pinArm);
    g.moveTo(right, bottom - pinArm);
    g.lineTo(right, bottom);
    g.lineTo(right - pinArm, bottom);
    g.moveTo(left + pinArm, bottom);
    g.lineTo(left, bottom);
    g.lineTo(left, bottom - pinArm);
  }
  g.lineStyle(0);
}

interface FocusRect {
  x: number;
  y: number;
  size: number;
  color: number;
  white: number;
}

function drawSpectatorFocuses(
  g: Graphics,
  focuses: readonly BoardHighlightFocus[],
  pxPerWorld: number,
): void {
  const groups = new Map<string, BoardHighlightFocus[]>();
  for (const focus of focuses) {
    const key = `${focus.x},${focus.y}`;
    const group = groups.get(key);
    if (group) group.push(focus);
    else groups.set(key, [focus]);
  }

  // Group by tile so stacked focuses become concentric player-color bands
  // rather than one color hiding every other player's position.
  for (const group of groups.values()) {
    const x = group[0]!.x * TILE_SIZE;
    const y = group[0]!.y * TILE_SIZE;
    const tint = mixColor(group[0]!.color, 0xffffff, 0.22);
    g.beginFill(tint, 0.18);
    g.drawRoundedRect(
      x + 2.4 * pxPerWorld,
      y + 2.4 * pxPerWorld,
      TILE_SIZE - 4.8 * pxPerWorld,
      TILE_SIZE - 4.8 * pxPerWorld,
      3.4 * pxPerWorld,
    );
    g.endFill();

    const rects: FocusRect[] = group.map((focus, index) => {
      const outset = (1.7 + index * 3.8) * pxPerWorld;
      return {
        x: x - outset,
        y: y - outset,
        size: TILE_SIZE + outset * 2,
        color: mixColor(focus.color, 0xffffff, 0.16),
        white: mixColor(focus.color, 0xffffff, 0.7),
      };
    });

    // First every dark keel, then every colored band: no inner ring's dark
    // outline can bite through a neighboring player's band.
    for (const rect of rects) {
      g.lineStyle({
        width: 7.2 * pxPerWorld,
        color: FOCUS_DARK,
        alpha: 0.92,
        cap: LINE_CAP.ROUND,
        join: LINE_JOIN.ROUND,
      });
      g.drawRoundedRect(rect.x, rect.y, rect.size, rect.size, 5.4 * pxPerWorld);
    }
    for (const rect of rects) {
      g.lineStyle({
        width: 4.4 * pxPerWorld,
        color: rect.color,
        alpha: 1,
        cap: LINE_CAP.ROUND,
        join: LINE_JOIN.ROUND,
      });
      g.drawRoundedRect(rect.x, rect.y, rect.size, rect.size, 5.4 * pxPerWorld);
      g.lineStyle({
        width: 1.35 * pxPerWorld,
        color: rect.white,
        alpha: 0.96,
        cap: LINE_CAP.ROUND,
        join: LINE_JOIN.ROUND,
      });
      g.drawRoundedRect(
        rect.x + 1.7 * pxPerWorld,
        rect.y + 1.7 * pxPerWorld,
        rect.size - 3.4 * pxPerWorld,
        rect.size - 3.4 * pxPerWorld,
        Math.max(1, 5.4 * pxPerWorld - 1.7 * pxPerWorld),
      );
    }
  }
  g.lineStyle(0);
}

/** Draw both strong-highlight families. Caller owns clear()/visibility gating. */
export function drawBoardHighlights(g: Graphics, input: BoardHighlightsInput): void {
  g.clear();
  const zoom = safeZoom(input.zoom);
  const pxPerWorld = 1 / zoom;
  if (!input.spectating && input.manualMarker) {
    drawManualMarker(g, input.manualMarker, pxPerWorld);
  }
  if (input.spectating && input.spectatorFocuses.length > 0) {
    drawSpectatorFocuses(g, input.spectatorFocuses, pxPerWorld);
  }
}
