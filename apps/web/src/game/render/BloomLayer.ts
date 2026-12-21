import { Container, Graphics, Sprite, Texture } from 'pixi.js';
import type { Palette } from '../boardTheme.js';
import { TILE_SIZE } from '../boardTheme.js';
import {
  BLOOM_CULL_WORLD_MARGIN,
  BLOOM_MAX_REACH,
  BLOOM_MIN_DRAW,
  BLOOM_RADIAL_PEAK,
  BLOOM_STAMP_SIZE,
  BLOOM_TEXTURE_SIZE,
  bloomCoverageNeedsRedraw,
  bloomRadialAlphaAt,
  bloomReachForStrength,
  bloomSampleCount,
  collectBloomMaskRuns,
  collectBloomSources,
  collectBloomSubtractRuns,
  computeBloomRoi,
  createBloomField,
  createBloomTileRunBuffer,
  stepBloomField,
  updateBloomTargets,
  type BloomBoardState,
} from '../bloomField.js';
import {
  intersectWorldRects,
  padWorldRect,
  tileBoundsForViewport,
  type TileBounds,
  type WorldRect,
} from '../viewportCulling.js';

/**
 * Owns the radial-bloom field, its screen-space canvas texture and the local
 * mask used to keep halo light out of fog and territory interiors.
 */
export class BloomLayer {
  readonly view = new Container();
  readonly mask = new Graphics();

  private readonly canvas: HTMLCanvasElement;
  private readonly texture: Texture;
  private readonly sprite: Sprite;
  private readonly field = createBloomField();
  private readonly maskRuns = createBloomTileRunBuffer();
  private readonly subtractRuns = createBloomTileRunBuffer();
  private readonly stamps = new Map<number, HTMLCanvasElement>();
  private stampMask: HTMLCanvasElement | null = null;
  /** World rectangle covered by the last canvas pass (not just its source ROI). */
  private renderedCoverage: WorldRect | null = null;
  private enabled: boolean;

  constructor(enabled: boolean) {
    this.enabled = enabled;
    this.canvas = document.createElement('canvas');
    this.canvas.width = BLOOM_TEXTURE_SIZE;
    this.canvas.height = BLOOM_TEXTURE_SIZE;
    this.texture = Texture.from(this.canvas);
    this.sprite = new Sprite(this.texture);
    this.sprite.visible = false;
    this.view.addChild(this.sprite);
    this.view.visible = enabled;
  }

  /** Mirror the board's quality stop without rebuilding the texture. */
  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.view.visible = enabled;
    if (!enabled) this.sprite.visible = false;
    if (!enabled) this.renderedCoverage = null;
  }

  /** Force one canvas repaint after a quality restore. */
  invalidate(): void {
    this.field.dirty = true;
    this.field.renderedZoom = -1;
    this.renderedCoverage = null;
  }

  /** Mark geometry/mask changes that the smoothed targets alone cannot see. */
  markDirty(): void {
    this.field.dirty = true;
  }

  updateTargets(state: BloomBoardState, paletteFor: (ownerId: number) => Palette): void {
    updateBloomTargets(state, paletteFor, this.field);
  }

  /** Step the EMA field and repaint only when its visual output changed. */
  update(
    delta: number,
    state: BloomBoardState,
    zoom: number,
    getViewport: () => WorldRect,
  ): void {
    if (!this.enabled || this.field.intensity.length === 0) return;
    const viewport = getViewport();
    // The EMA and zoom checks are blind to camera translation. Without this
    // containment check a pan inside the already-drawn map keeps the old
    // canvas rectangle in world space, leaving bloom behind on the new side.
    const movedOutsideCoverage = bloomCoverageNeedsRedraw(this.renderedCoverage, viewport);
    if (movedOutsideCoverage) this.field.dirty = true;
    if (stepBloomField(this.field, delta, zoom) || movedOutsideCoverage) {
      this.redraw(state, viewport, zoom);
    }
  }

  /**
   * Build radial emitters on each glowing territory's real land boundary,
   * including boundaries that face an enclosed non-land hole. Each emitter is
   * a circular distance falloff; nothing is drawn over any owner's filled land,
   * so numerals and the path are never veiled. Geometry is rebuilt while the
   * EMA, camera zoom, or covered world viewport changes (small pans inside
   * the padded pass reuse it).
   */
  redraw(state: BloomBoardState, viewport: WorldRect, zoomInput: number): void {
    const zoom = Math.max(0.01, zoomInput);
    this.field.renderedZoom = zoomInput;
    if (!this.enabled) {
      this.sprite.visible = false;
      return;
    }
    const ctx = this.canvas.getContext('2d');
    if (!ctx) {
      this.sprite.visible = false;
      return;
    }

    const textureSize = BLOOM_TEXTURE_SIZE;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, textureSize, textureSize);
    const cullWorld = padWorldRect(viewport, BLOOM_CULL_WORLD_MARGIN);
    // Remember the padded rectangle, not the tight source ROI: every source
    // inside this region was painted, so small camera pans stay valid until
    // the visible viewport would leave it.
    this.renderedCoverage = cullWorld;
    const cullBounds = tileBoundsForViewport(
      cullWorld,
      TILE_SIZE,
      state.width,
      state.height,
      0,
    );
    this.paintMask(state, cullBounds, cullWorld);

    const sourceField = collectBloomSources(state, cullBounds, this.field.intensity);
    const roi = sourceField ? computeBloomRoi(sourceField, cullWorld) : null;
    if (!sourceField || !roi) {
      this.sprite.visible = false;
      this.texture.baseTexture.update();
      return;
    }

    const pixelsPerWorld = roi.pixelsPerWorld;
    let drewAny = false;
    // Draw every owner into one transparent pass (the per-owner subtractions
    // below are identical masks), then subtract visible land once. This keeps
    // exactly the same source-over ordering while removing K canvases/clears.
    for (const [, ownerSources] of sourceField.sources) {
      for (const source of ownerSources) {
        const strength = this.field.intensity[source.idx];
        if (strength < BLOOM_MIN_DRAW) continue;
        const rgbIndex = source.idx * 3;
        const red = Math.round(this.field.rgb[rgbIndex]);
        const green = Math.round(this.field.rgb[rgbIndex + 1]);
        const blue = Math.round(this.field.rgb[rgbIndex + 2]);
        const stamp = this.stampFor(red, green, blue);
        if (!stamp) continue;
        const reach = bloomReachForStrength(strength, zoom);
        const count = bloomSampleCount(reach);
        const radius = reach * pixelsPerWorld;
        if (radius <= 0) continue;
        const peak = Math.min(1, BLOOM_RADIAL_PEAK * strength);
        const px = source.x * TILE_SIZE;
        const py = source.y * TILE_SIZE;
        ctx.globalAlpha = peak;
        for (let sample = 0; sample < count; sample += 1) {
          const along = ((sample + 0.5) / count) * TILE_SIZE;
          let wx = px;
          let wy = py;
          if (source.side === 0) {
            wx = px + along;
          } else if (source.side === 1) {
            wx = px + TILE_SIZE;
            wy = py + along;
          } else if (source.side === 2) {
            wy = py + TILE_SIZE;
            wx = px + along;
          } else {
            wy = py + along;
          }
          const cx = (wx - roi.x) * pixelsPerWorld;
          const cy = (wy - roi.y) * pixelsPerWorld;
          ctx.drawImage(stamp, cx - radius, cy - radius, radius * 2, radius * 2);
          drewAny = true;
        }
      }
    }

    if (drewAny) {
      // Subtract visible owned land and Neutral garrisons only. Visible ocean
      // is deliberately left in place so adjacent territory bloom may fall
      // softly onto the water; ocean still never emits because it is not
      // territory or part of the component pass.
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = 'rgba(0, 0, 0, 1)';
      const runs = collectBloomSubtractRuns(state, cullBounds, this.subtractRuns);
      const data = runs.data;
      for (let i = 0; i < runs.count; i += 1) {
        const offset = i * 3;
        const tileX = data[offset];
        const tileY = data[offset + 1];
        const width = data[offset + 2];
        ctx.fillRect(
          (tileX * TILE_SIZE - roi.x) * pixelsPerWorld,
          (tileY * TILE_SIZE - roi.y) * pixelsPerWorld,
          width * TILE_SIZE * pixelsPerWorld,
          TILE_SIZE * pixelsPerWorld,
        );
      }
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
    }

    this.sprite.position.set(roi.x, roi.y);
    this.sprite.scale.set(1 / pixelsPerWorld);
    this.sprite.visible = drewAny;
    this.texture.baseTexture.update();
  }

  /** One reusable white-alpha radial stamp; colours are cached as tinted copies. */
  private ensureStampMask(): HTMLCanvasElement | null {
    if (this.stampMask) return this.stampMask;
    const size = BLOOM_STAMP_SIZE;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const image = ctx.createImageData(size, size);
    const data = image.data;
    let offset = 0;
    for (let y = 0; y < size; y += 1) {
      const ny = ((y + 0.5) / size) * 2 - 1;
      for (let x = 0; x < size; x += 1, offset += 4) {
        const nx = ((x + 0.5) / size) * 2 - 1;
        const q = Math.hypot(nx, ny);
        data[offset] = 255;
        data[offset + 1] = 255;
        data[offset + 2] = 255;
        data[offset + 3] = Math.round(bloomRadialAlphaAt(q) * 255);
      }
    }
    ctx.putImageData(image, 0, 0);
    this.stampMask = canvas;
    return canvas;
  }

  private stampFor(red: number, green: number, blue: number): HTMLCanvasElement | null {
    const r = red & 0xff;
    const g = green & 0xff;
    const b = blue & 0xff;
    const key = (r << 16) | (g << 8) | b;
    const cached = this.stamps.get(key);
    if (cached) return cached;
    const mask = this.ensureStampMask();
    if (!mask) return null;
    const stamp = document.createElement('canvas');
    stamp.width = BLOOM_STAMP_SIZE;
    stamp.height = BLOOM_STAMP_SIZE;
    const stampCtx = stamp.getContext('2d');
    if (!stampCtx) return null;
    stampCtx.drawImage(mask, 0, 0);
    stampCtx.globalCompositeOperation = 'source-in';
    stampCtx.fillStyle = `rgb(${r}, ${g}, ${b})`;
    stampCtx.fillRect(0, 0, BLOOM_STAMP_SIZE, BLOOM_STAMP_SIZE);
    // Steady states need at most one tint per player; the small LRU bound
    // covers owner-transition frames without unbounded canvas growth.
    if (this.stamps.size >= 32) {
      const oldest = this.stamps.keys().next().value;
      if (oldest !== undefined) this.stamps.delete(oldest);
    }
    this.stamps.set(key, stamp);
    return stamp;
  }

  private paintMask(
    state: BloomBoardState,
    bounds: TileBounds,
    cullWorld: WorldRect,
  ): void {
    const mask = this.mask;
    mask.clear();
    mask.beginFill(0xffffff, 1);
    const runs = collectBloomMaskRuns(state, bounds, this.maskRuns);
    const data = runs.data;
    for (let i = 0; i < runs.count; i += 1) {
      // Fog (hidden or remembered), unknown cells and Neutral garrisons never
      // receive light. Visible ocean is allowed so adjacent land bloom can
      // soften onto the water without making the sea itself glow.
      const offset = i * 3;
      mask.drawRect(
        data[offset] * TILE_SIZE,
        data[offset + 1] * TILE_SIZE,
        data[offset + 2] * TILE_SIZE,
        TILE_SIZE,
      );
    }
    // Out-of-map is known backdrop, not fog: let capped glow round the map
    // edge. Clip each strip to the culling viewport so the mask stays local.
    const mapWidth = state.width * TILE_SIZE;
    const mapHeight = state.height * TILE_SIZE;
    const pad = BLOOM_MAX_REACH;
    const strips: WorldRect[] = [
      { left: -pad, top: -pad, right: mapWidth + pad, bottom: 0 },
      { left: -pad, top: mapHeight, right: mapWidth + pad, bottom: mapHeight + pad },
      { left: -pad, top: 0, right: 0, bottom: mapHeight },
      { left: mapWidth, top: 0, right: mapWidth + pad, bottom: mapHeight },
    ];
    for (const strip of strips) {
      const clipped = intersectWorldRects(strip, cullWorld);
      if (!clipped) continue;
      mask.drawRect(
        clipped.left,
        clipped.top,
        clipped.right - clipped.left,
        clipped.bottom - clipped.top,
      );
    }
    mask.endFill();
  }
}
