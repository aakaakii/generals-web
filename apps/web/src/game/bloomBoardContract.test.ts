import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const boardSource = readFileSync(fileURLToPath(new URL('./PixiBoard.ts', import.meta.url)), 'utf8');
const layerSource = readFileSync(
  fileURLToPath(new URL('./render/BloomLayer.ts', import.meta.url)),
  'utf8',
);

function bloomCallGate(scope: string, needle: string): string {
  const call = scope.indexOf(needle);
  expect(call).toBeGreaterThan(-1);
  const lowGate = scope.lastIndexOf("if (this.quality !== 'low')", call);
  expect(lowGate).toBeGreaterThan(-1);
  return scope.slice(lowGate, call).replace(/\/\/[^\n]*/g, '');
}

describe('default global bloom contract', () => {
  it('keeps bloom updates and pan redraws outside the overview/drag detail suspension', () => {
    const frameStart = boardSource.indexOf('private readonly onFrame');
    const frameEnd = boardSource.indexOf('\n  private ', frameStart + 10);
    const frame = boardSource.slice(frameStart, frameEnd);
    expect(bloomCallGate(frame, 'this.bloom.update(')).not.toContain('detailSuspended');

    const ensureStart = boardSource.indexOf('private ensureViewportCoverage');
    const ensure = boardSource.slice(ensureStart, boardSource.indexOf('private reconcileTopFiveIfVisible'));
    expect(bloomCallGate(ensure, 'this.bloom.redraw(')).not.toContain('detailSuspended');
  });

  it('lets the layer repaint on a stable-zoom pan, not only EMA/zoom changes', () => {
    expect(layerSource).toContain('bloomCoverageNeedsRedraw(this.renderedCoverage, viewport)');
    expect(layerSource).toContain('if (movedOutsideCoverage) this.field.dirty = true;');
    expect(layerSource).toContain('|| movedOutsideCoverage)');
  });
});
