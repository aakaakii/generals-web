import { LINE_CAP, LINE_JOIN, type Graphics } from 'pixi.js';
import type { GameEvent } from '@generals/game-core';
import { rectsIntersect, type WorldRect } from './viewportCulling.js';

type EffectKind = 'capture' | 'city' | 'base' | 'move' | 'repel';

interface ActiveEffect {
  kind: EffectKind;
  x: number;
  y: number;
  fromX: number;
  fromY: number;
  color: number;
  startedAt: number;
  duration: number;
}

export interface EffectContext {
  colorForPlayer: (playerId: number) => number;
}

const SHADE = 0x020811;
const REPEL_COLOR = 0xff6b87;
const REPEL_SHADE = 0x1a0710;
const CITY_COLOR = 0xf0cd88;

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function easeOutCubic(value: number): number {
  return 1 - (1 - value) ** 3;
}

/**
 * Quiet, short-lived tile feedback. The old double rings, rays, sparks, broad
 * glow and travelling pulse are intentionally gone: events mark a tile for a
 * moment and then leave the map and its numerals alone.
 */
export class EffectScheduler {
  private effects: ActiveEffect[] = [];
  /** Whether the layer currently contains painted effect geometry. */
  private drewLastFrame = false;

  enqueue(events: GameEvent[], context: EffectContext): void {
    const now = performance.now();
    for (const event of events) {
      switch (event.type) {
        case 'moveResolved':
          this.effects.push({
            kind: event.result === 'repelled' ? 'repel' : 'move',
            x: event.to.x,
            y: event.to.y,
            fromX: event.from.x,
            fromY: event.from.y,
            color: event.result === 'repelled' ? REPEL_COLOR : context.colorForPlayer(event.playerId),
            startedAt: now,
            duration: event.result === 'repelled'
              ? 520
              : 340 + Math.min(180, event.troopsMoved * 1.2),
          });
          break;
        case 'tileCaptured':
          this.effects.push({
            kind: 'capture',
            x: event.x,
            y: event.y,
            fromX: event.x,
            fromY: event.y,
            color: context.colorForPlayer(event.playerId),
            startedAt: now,
            duration: 460,
          });
          break;
        case 'cityCaptured':
          this.effects.push({
            kind: 'city',
            x: event.x,
            y: event.y,
            fromX: event.x,
            fromY: event.y,
            color: CITY_COLOR,
            startedAt: now,
            duration: 620,
          });
          break;
        case 'baseCaptured':
          this.effects.push({
            kind: 'base',
            x: event.x,
            y: event.y,
            fromX: event.x,
            fromY: event.y,
            color: context.colorForPlayer(event.playerId),
            startedAt: now,
            duration: 780,
          });
          break;
        default:
          break;
      }
    }
  }

  render(
    graphics: Graphics,
    now: number,
    tileSize: number,
    viewport?: WorldRect,
  ): void {
    for (let i = this.effects.length - 1; i >= 0; i -= 1) {
      const effect = this.effects[i];
      if ((now - effect.startedAt) / effect.duration >= 1) this.effects.splice(i, 1);
    }
    if (this.effects.length === 0) {
      if (this.drewLastFrame) {
        graphics.clear();
        this.drewLastFrame = false;
      }
      return;
    }

    const reach = tileSize * 0.8;
    let anyVisible = false;
    for (const effect of this.effects) {
      const cx = (effect.x + 0.5) * tileSize;
      const cy = (effect.y + 0.5) * tileSize;
      const fx = (effect.fromX + 0.5) * tileSize;
      const fy = (effect.fromY + 0.5) * tileSize;
      if (
        !viewport
        || (
          Math.max(fx, cx) + reach >= viewport.left
          && Math.min(fx, cx) - reach <= viewport.right
          && Math.max(fy, cy) + reach >= viewport.top
          && Math.min(fy, cy) - reach <= viewport.bottom
        )
      ) {
        anyVisible = true;
        break;
      }
    }
    if (!anyVisible) {
      if (this.drewLastFrame) {
        graphics.clear();
        this.drewLastFrame = false;
      }
      return;
    }

    graphics.clear();
    this.drewLastFrame = false;
    for (let i = this.effects.length - 1; i >= 0; i -= 1) {
      const effect = this.effects[i];
      const progress = (now - effect.startedAt) / effect.duration;
      const t = clamp01(progress);
      const fade = 1 - t;
      const eased = easeOutCubic(t);
      const cx = (effect.x + 0.5) * tileSize;
      const cy = (effect.y + 0.5) * tileSize;
      const fx = (effect.fromX + 0.5) * tileSize;
      const fy = (effect.fromY + 0.5) * tileSize;
      if (
        viewport
        && (
          Math.max(fx, cx) + reach < viewport.left
          || Math.min(fx, cx) - reach > viewport.right
          || Math.max(fy, cy) + reach < viewport.top
          || Math.min(fy, cy) - reach > viewport.bottom
        )
      ) continue;

      if (effect.kind === 'move') {
        this.drawMoveTrace(graphics, effect.color, fx, fy, cx, cy, fade);
      } else if (effect.kind === 'repel') {
        this.drawMoveTrace(graphics, REPEL_COLOR, fx, fy, cx, cy, fade * 0.62);
        this.drawRepelMark(graphics, cx, cy, eased, fade);
      } else if (effect.kind === 'capture') {
        this.drawCaptureMark(graphics, effect.color, cx, cy, tileSize, eased, fade);
      } else if (effect.kind === 'city') {
        this.drawCityMark(graphics, cx, cy, tileSize, eased, fade);
      } else {
        this.drawBaseMark(graphics, effect.color, cx, cy, tileSize, eased, fade);
      }
      this.drewLastFrame = true;
    }
    if (this.drewLastFrame) graphics.lineStyle(0);
  }

  /** A hairline afterimage only; no wide beam and no moving bright dot. */
  private drawMoveTrace(
    graphics: Graphics,
    color: number,
    fx: number,
    fy: number,
    cx: number,
    cy: number,
    fade: number,
  ): void {
    if (fade <= 0.01) return;
    graphics.lineStyle({ width: 3.2, color: SHADE, alpha: fade * 0.34, cap: LINE_CAP.ROUND });
    graphics.moveTo(fx, fy);
    graphics.lineTo(cx, cy);
    graphics.lineStyle({ width: 1.4, color, alpha: fade * 0.66, cap: LINE_CAP.ROUND });
    graphics.moveTo(fx, fy);
    graphics.lineTo(cx, cy);
    graphics.lineStyle(0);
  }

  /**
   * Repelled moves remain unmistakable at a glance without a firework: a dark
   * bed under one red cross and one compact ring at the rejected destination.
   */
  private drawRepelMark(
    graphics: Graphics,
    cx: number,
    cy: number,
    eased: number,
    fade: number,
  ): void {
    const radius = 8.5 + eased * 6.5;
    const arm = 5.6;

    graphics.lineStyle({ width: 3.8, color: REPEL_SHADE, alpha: fade * 0.7, cap: LINE_CAP.ROUND });
    graphics.drawCircle(cx, cy, radius);
    graphics.moveTo(cx - arm, cy - arm);
    graphics.lineTo(cx + arm, cy + arm);
    graphics.moveTo(cx + arm, cy - arm);
    graphics.lineTo(cx - arm, cy + arm);

    graphics.lineStyle({ width: 1.6, color: REPEL_COLOR, alpha: fade * 0.96, cap: LINE_CAP.ROUND });
    graphics.drawCircle(cx, cy, radius);
    graphics.moveTo(cx - arm, cy - arm);
    graphics.lineTo(cx + arm, cy + arm);
    graphics.moveTo(cx + arm, cy - arm);
    graphics.lineTo(cx - arm, cy + arm);
    graphics.lineStyle(0);
  }

  private drawCaptureMark(
    graphics: Graphics,
    color: number,
    cx: number,
    cy: number,
    tileSize: number,
    eased: number,
    fade: number,
  ): void {
    const half = tileSize * (0.34 + eased * 0.055);
    graphics.lineStyle({
      width: 3,
      color: SHADE,
      alpha: fade * 0.32,
      join: LINE_JOIN.ROUND,
    });
    graphics.drawRoundedRect(cx - half, cy - half, half * 2, half * 2, 3);
    graphics.lineStyle({
      width: 1.45,
      color,
      alpha: fade * 0.86,
      join: LINE_JOIN.ROUND,
    });
    graphics.drawRoundedRect(cx - half, cy - half, half * 2, half * 2, 3);
    graphics.lineStyle(0);
  }

  private drawCityMark(
    graphics: Graphics,
    cx: number,
    cy: number,
    tileSize: number,
    eased: number,
    fade: number,
  ): void {
    const radius = tileSize * (0.19 + eased * 0.16);
    graphics.lineStyle({ width: 3.4, color: SHADE, alpha: fade * 0.32, cap: LINE_CAP.ROUND });
    graphics.drawCircle(cx, cy, radius);
    graphics.lineStyle({ width: 1.55, color: CITY_COLOR, alpha: fade * 0.84, cap: LINE_CAP.ROUND });
    graphics.drawCircle(cx, cy, radius);
    graphics.lineStyle(0);
  }

  private drawBaseMark(
    graphics: Graphics,
    color: number,
    cx: number,
    cy: number,
    tileSize: number,
    eased: number,
    fade: number,
  ): void {
    const radius = tileSize * (0.24 + eased * 0.27);
    graphics.lineStyle({ width: 3.6, color: SHADE, alpha: fade * 0.32, cap: LINE_CAP.ROUND });
    graphics.drawCircle(cx, cy, radius);
    graphics.lineStyle({ width: 1.9, color, alpha: fade * 0.9, cap: LINE_CAP.ROUND });
    graphics.drawCircle(cx, cy, radius);
    graphics.lineStyle({ width: 1, color, alpha: fade * 0.38, cap: LINE_CAP.ROUND });
    graphics.drawCircle(cx, cy, radius * 0.62);
    graphics.lineStyle(0);
  }

  clear(): void {
    this.effects = [];
    this.drewLastFrame = false;
  }
}
