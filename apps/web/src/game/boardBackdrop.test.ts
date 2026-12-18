import { describe, expect, it } from 'vitest';
import type { Graphics } from 'pixi.js';
import { drawWorldRim } from './boardBackdrop.js';

interface Call {
  op: string;
  args: unknown[];
}

function recorder(): { g: Graphics; calls: Call[] } {
  const calls: Call[] = [];
  const g = new Proxy({}, {
    get(_target, prop) {
      return (...args: unknown[]) => {
        calls.push({ op: String(prop), args });
      };
    },
  }) as unknown as Graphics;
  return { g, calls };
}

describe('world rim ruler batching', () => {
  it('preserves every tick geometry while collapsing repeated style switches', () => {
    const { g, calls } = recorder();
    const width = 12;
    const height = 8;
    const zoom = 2;
    drawWorldRim(g, { width, height }, zoom);

    expect(calls.filter((call) => call.op === 'drawRect')).toHaveLength(2);
    expect(calls.filter((call) => call.op === 'moveTo')).toHaveLength((width + height) * 2);
    expect(calls.filter((call) => call.op === 'lineTo')).toHaveLength((width + height) * 2);

    const styles = calls.filter((call) => call.op === 'lineStyle');
    expect(styles).toHaveLength(5); // border, outer, major ticks, minor ticks, reset
    expect(styles[0].args[0]).toMatchObject({ width: (1.4 / zoom) });
    expect(styles[2].args[0]).toMatchObject({ width: 1 / zoom, alpha: 0.82 });
    expect(styles[3].args[0]).toMatchObject({ width: 1 / zoom, alpha: 0.6 });
    // Even for the largest board the number of state changes stays constant.
    const large = recorder();
    drawWorldRim(large.g, { width: 128, height: 128 }, 1);
    expect(large.calls.filter((call) => call.op === 'lineStyle')).toHaveLength(5);
    expect(large.calls.filter((call) => call.op === 'moveTo')).toHaveLength((128 + 128) * 2);
  });
});