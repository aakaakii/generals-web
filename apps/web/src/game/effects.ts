import type { Graphics } from 'pixi.js';
import type { GameEvent } from '@generals/game-core';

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

export class EffectScheduler {
  private effects: ActiveEffect[] = [];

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
            color: event.result === 'repelled' ? 0xff6b8b : context.colorForPlayer(event.playerId),
            startedAt: now,
            duration: 380,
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
            duration: 620,
          });
          break;
        case 'cityCaptured':
          this.effects.push({
            kind: 'city',
            x: event.x,
            y: event.y,
            fromX: event.x,
            fromY: event.y,
            color: 0x19c7e6,
            startedAt: now,
            duration: 820,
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
            duration: 1100,
          });
          break;
        default:
          break;
      }
    }
  }

  render(graphics: Graphics, now: number, tileSize: number): void {
    graphics.clear();
    for (let i = this.effects.length - 1; i >= 0; i -= 1) {
      const effect = this.effects[i];
      const progress = (now - effect.startedAt) / effect.duration;
      if (progress >= 1) {
        this.effects.splice(i, 1);
        continue;
      }

      const alpha = Math.max(0, 1 - progress);
      const cx = (effect.x + 0.5) * tileSize;
      const cy = (effect.y + 0.5) * tileSize;

      if (effect.kind === 'move' || effect.kind === 'repel') {
        const fx = (effect.fromX + 0.5) * tileSize;
        const fy = (effect.fromY + 0.5) * tileSize;
        graphics.lineStyle({
          width: 2 + 4 * alpha,
          color: effect.color,
          alpha: alpha * 0.85,
        });
        graphics.moveTo(fx, fy);
        graphics.lineTo(cx, cy);
        graphics.lineStyle(0);
        continue;
      }

      const baseRadius = effect.kind === 'base' ? 0.9 : effect.kind === 'city' ? 0.75 : 0.58;
      const radius = tileSize * (0.24 + progress * baseRadius);
      graphics.lineStyle({
        width: effect.kind === 'base' ? 5 : 3,
        color: effect.color,
        alpha: alpha * 0.9,
      });
      graphics.drawCircle(cx, cy, radius);
      graphics.lineStyle(0);
      graphics.beginFill(effect.color, alpha * 0.16);
      graphics.drawCircle(cx, cy, radius * 0.82);
      graphics.endFill();

      if (effect.kind === 'base') {
        graphics.lineStyle({ width: 2, color: 0xffffff, alpha: alpha * 0.75 });
        graphics.drawCircle(cx, cy, radius * 1.28);
        graphics.lineStyle(0);
      }
    }
  }

  clear(): void {
    this.effects = [];
  }
}
