import { EditorTile, type MapDraft } from './mapEditor.js';
import { baseColorHex } from './baseColors.js';

/**
 * Light paper palette (mirrored by the brush swatches inline in
 * MapEditorView). Terrain keeps clear hue families: slate mountain, warm
 * amber city / sovereign yellow capital, blue ocean, and a separate
 * steel-violet neutral garrison that cannot be mistaken for either.
 */
export const TILE_COLORS: Record<number, string> = {
  [EditorTile.Empty]: '#efede6',
  [EditorTile.Mountain]: '#98a2af',
  [EditorTile.City]: '#e4a15c',
  [EditorTile.Base]: baseColorHex(0),
  [EditorTile.Ocean]: '#7eacc8',
  [EditorTile.Neutral]: '#8588b8',
};

const UNKNOWN_COLOR = '#cfd3d9';

/** Smallest army label we still draw; below this we hide the digits instead of smearing them. */
export const ARMY_LABEL_MIN_FONT = 6;

/**
 * Font size that keeps even "-9999" inside one cell. Digits advance ≈0.56em;
 * 84% of the cell width is the usable band. Returns 0 when the cell is too
 * small (caller then hides the number rather than letting it overflow).
 */
export function armyTextFontSize(cellPx: number, text: string): number {
  if (!(cellPx > 0)) return 0;
  const chars = Math.max(1, text.length);
  const cap = Math.min(22, cellPx * 0.3);
  const fit = (cellPx * 0.84) / (chars * 0.56);
  const size = Math.min(cap, fit);
  return size >= ARMY_LABEL_MIN_FONT ? size : 0;
}

function drawArmyLabel(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  c: number,
  army: number,
  color: string,
): void {
  if (army === 0) return;
  const text = String(army);
  const size = armyTextFontSize(c, text);
  if (size <= 0) return;
  ctx.fillStyle = color;
  ctx.font = `700 ${size.toFixed(2)}px "Segoe UI", "Microsoft YaHei", system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + c / 2, y + c * 0.84);
}

function drawMountain(ctx: CanvasRenderingContext2D, x: number, y: number, c: number): void {
  const cx = x + c / 2;
  ctx.fillStyle = 'rgba(44, 53, 66, 0.88)';
  ctx.beginPath();
  ctx.moveTo(cx, y + c * 0.2);
  ctx.lineTo(x + c * 0.84, y + c * 0.8);
  ctx.lineTo(x + c * 0.16, y + c * 0.8);
  ctx.closePath();
  ctx.fill();
  if (c >= 14) {
    ctx.fillStyle = 'rgba(247, 250, 253, 0.9)';
    ctx.beginPath();
    ctx.moveTo(cx, y + c * 0.2);
    ctx.lineTo(cx + c * 0.17, y + c * 0.48);
    ctx.lineTo(cx - c * 0.17, y + c * 0.48);
    ctx.closePath();
    ctx.fill();
  }
}

function drawCity(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  c: number,
  army: number,
): void {
  const left = x + c * 0.27;
  const right = x + c * 0.73;
  const top = y + c * 0.24;
  const base = y + c * 0.66;
  const mid = y + c * 0.37;
  ctx.fillStyle = 'rgba(80, 47, 12, 0.9)';
  ctx.beginPath();
  ctx.moveTo(left, base);
  ctx.lineTo(left, top + c * 0.06);
  ctx.lineTo(left + c * 0.1, top + c * 0.06);
  ctx.lineTo(left + c * 0.1, top);
  ctx.lineTo(left + c * 0.22, top);
  ctx.lineTo(left + c * 0.22, top + c * 0.06);
  ctx.lineTo(x + c * 0.5, top + c * 0.06);
  ctx.lineTo(x + c * 0.5, top);
  ctx.lineTo(x + c * 0.62, top);
  ctx.lineTo(x + c * 0.62, top + c * 0.06);
  ctx.lineTo(right - c * 0.1, top + c * 0.06);
  ctx.lineTo(right - c * 0.1, top);
  ctx.lineTo(right, top);
  ctx.lineTo(right, base);
  ctx.closePath();
  ctx.fill();
  // Keep the middle course readable against the amber plate.
  ctx.fillStyle = 'rgba(255, 239, 203, 0.6)';
  ctx.fillRect(x + c * 0.46, mid + c * 0.02, c * 0.08, c * 0.19);
  drawArmyLabel(ctx, x, y, c, army, 'rgba(42, 25, 4, 0.96)');
}

function drawBase(ctx: CanvasRenderingContext2D, x: number, y: number, c: number): void {
  const bx = x + c * 0.2;
  const by = y + c * 0.74;
  const w = c * 0.6;
  const trace = () => {
    ctx.beginPath();
    ctx.moveTo(bx, by);
    ctx.lineTo(bx + w * 0.05, by - c * 0.38);
    ctx.lineTo(bx + w * 0.35, by - c * 0.2);
    ctx.lineTo(bx + w * 0.5, by - c * 0.5);
    ctx.lineTo(bx + w * 0.65, by - c * 0.2);
    ctx.lineTo(bx + w * 0.95, by - c * 0.38);
    ctx.lineTo(bx + w, by);
    ctx.closePath();
  };
  ctx.lineJoin = 'round';
  // Solid ivory crown with a dark keyline: readable on every dark mineral
  // candidate fill, including at the editor's smallest glyph cell size.
  trace();
  ctx.fillStyle = 'rgba(255, 246, 224, 0.97)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(24, 21, 16, 0.92)';
  ctx.lineWidth = Math.max(1, c * 0.075);
  ctx.stroke();
  if (c >= 14) {
    ctx.fillStyle = 'rgba(255, 252, 232, 0.96)';
    ctx.beginPath();
    ctx.arc(x + c / 2, y + c * 0.32, Math.max(1, c * 0.055), 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawOcean(ctx: CanvasRenderingContext2D, x: number, y: number, c: number): void {
  ctx.strokeStyle = 'rgba(241, 250, 255, 0.88)';
  ctx.lineWidth = Math.max(1, c * 0.06);
  ctx.lineCap = 'round';
  for (const offset of [0.42, 0.66]) {
    const yy = y + c * offset;
    ctx.beginPath();
    ctx.moveTo(x + c * 0.16, yy);
    ctx.quadraticCurveTo(x + c * 0.28, yy - c * 0.1, x + c * 0.4, yy);
    ctx.quadraticCurveTo(x + c * 0.52, yy + c * 0.1, x + c * 0.64, yy);
    ctx.quadraticCurveTo(x + c * 0.72, yy - c * 0.06, x + c * 0.84, yy);
    ctx.stroke();
  }
}

/** Steel-violet flag: a distinct silhouette from the city/capital glyphs. */
function drawNeutral(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  c: number,
  army: number,
): void {
  const poleX = x + c * 0.39;
  const top = y + c * 0.2;
  const bottom = y + c * 0.58;
  ctx.strokeStyle = 'rgba(31, 34, 55, 0.92)';
  ctx.lineWidth = Math.max(1, c * 0.06);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(poleX, top + c * 0.02);
  ctx.lineTo(poleX, bottom);
  ctx.stroke();
  ctx.fillStyle = 'rgba(245, 244, 255, 0.96)';
  ctx.beginPath();
  ctx.moveTo(poleX, top);
  ctx.lineTo(poleX + c * 0.32, top + c * 0.1);
  ctx.lineTo(poleX, top + c * 0.2);
  ctx.closePath();
  ctx.fill();
  drawArmyLabel(ctx, x, y, c, army, 'rgba(25, 28, 48, 0.96)');
}

/** Draw the whole draft in CSS pixels; the caller applies the device-pixel transform. */
export function drawDraftCanvas(ctx: CanvasRenderingContext2D, draft: MapDraft, cellPx: number): void {
  const { width, height, tiles, cityArmies, baseColors } = draft;
  const fullW = width * cellPx;
  const fullH = height * cellPx;
  ctx.fillStyle = TILE_COLORS[EditorTile.Empty] ?? '#efede6';
  ctx.fillRect(0, 0, fullW, fullH);

  const drawGlyphs = cellPx >= 10;
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * width;
    const py = y * cellPx;
    for (let x = 0; x < width; x += 1) {
      const idx = rowStart + x;
      const tile = tiles[idx];
      ctx.fillStyle =
        tile === EditorTile.Base
          ? baseColorHex(baseColors[idx] ?? 0)
          : (TILE_COLORS[tile] ?? UNKNOWN_COLOR);
      ctx.fillRect(x * cellPx, py, cellPx, cellPx);
      if (!drawGlyphs) continue;
      if (tile === EditorTile.Mountain) drawMountain(ctx, x * cellPx, py, cellPx);
      else if (tile === EditorTile.City) drawCity(ctx, x * cellPx, py, cellPx, cityArmies[idx] ?? 0);
      else if (tile === EditorTile.Base) drawBase(ctx, x * cellPx, py, cellPx);
      else if (tile === EditorTile.Ocean) drawOcean(ctx, x * cellPx, py, cellPx);
      else if (tile === EditorTile.Neutral) drawNeutral(ctx, x * cellPx, py, cellPx, cityArmies[idx] ?? 0);
    }
  }

  // Quiet ink grid: present for alignment, never louder than the terrain colours.
  ctx.strokeStyle = cellPx < 10 ? 'rgba(28, 33, 44, 0.07)' : 'rgba(28, 33, 44, 0.12)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x <= width; x += 1) {
    const px = Math.min(fullW - 0.5, x * cellPx + 0.5);
    ctx.moveTo(px, 0);
    ctx.lineTo(px, fullH);
  }
  for (let y = 0; y <= height; y += 1) {
    const py = Math.min(fullH - 0.5, y * cellPx + 0.5);
    ctx.moveTo(0, py);
    ctx.lineTo(fullW, py);
  }
  ctx.stroke();

  ctx.strokeStyle = 'rgba(28, 33, 44, 0.34)';
  ctx.lineWidth = 1;
  ctx.strokeRect(0.5, 0.5, Math.max(1, fullW - 1), Math.max(1, fullH - 1));
}
