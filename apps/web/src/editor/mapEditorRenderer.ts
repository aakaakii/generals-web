import { EditorTile, type MapDraft } from './mapEditor.js';

/** Same palette is mirrored by the brush swatches (inline styles in MapEditorView). */
export const TILE_COLORS: Record<number, string> = {
  [EditorTile.Empty]: '#172b45',
  [EditorTile.Mountain]: '#66778d',
  // Deliberately separated in hue and lightness: neutral city = burnt orange,
  // capital candidate = bright sovereign yellow. No semantic change.
  [EditorTile.City]: '#d86f3b',
  [EditorTile.Base]: '#ffe36b',
  [EditorTile.Ocean]: '#12507d',
};

const UNKNOWN_COLOR = '#2a3648';

function drawMountain(ctx: CanvasRenderingContext2D, x: number, y: number, c: number): void {
  const cx = x + c / 2;
  ctx.fillStyle = 'rgba(20, 33, 50, 0.82)';
  ctx.beginPath();
  ctx.moveTo(cx, y + c * 0.2);
  ctx.lineTo(x + c * 0.84, y + c * 0.8);
  ctx.lineTo(x + c * 0.16, y + c * 0.8);
  ctx.closePath();
  ctx.fill();
  if (c >= 14) {
    ctx.fillStyle = 'rgba(228, 239, 250, 0.78)';
    ctx.beginPath();
    ctx.moveTo(cx, y + c * 0.2);
    ctx.lineTo(cx + c * 0.17, y + c * 0.48);
    ctx.lineTo(cx - c * 0.17, y + c * 0.48);
    ctx.closePath();
    ctx.fill();
  }
}

function drawCity(ctx: CanvasRenderingContext2D, x: number, y: number, c: number, army: number): void {
  const left = x + c * 0.27;
  const right = x + c * 0.73;
  const top = y + c * 0.24;
  const base = y + c * 0.66;
  const mid = y + c * 0.37;
  ctx.fillStyle = 'rgba(45, 30, 6, 0.88)';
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
  ctx.fillStyle = 'rgba(255, 226, 156, 0.55)';
  ctx.fillRect(x + c * 0.46, mid + c * 0.02, c * 0.08, c * 0.19);
  if (c >= 18 && army > 0) {
    ctx.fillStyle = '#2a1b03';
    ctx.font = `700 ${Math.round(Math.min(12, c * 0.34))}px ui-sans-serif, "Segoe UI", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(army), x + c / 2, y + c * 0.84);
  }
}

function drawBase(ctx: CanvasRenderingContext2D, x: number, y: number, c: number): void {
  const bx = x + c * 0.2;
  const by = y + c * 0.74;
  const w = c * 0.6;
  ctx.fillStyle = 'rgba(72, 51, 6, 0.9)';
  ctx.beginPath();
  ctx.moveTo(bx, by);
  ctx.lineTo(bx + w * 0.05, by - c * 0.38);
  ctx.lineTo(bx + w * 0.35, by - c * 0.2);
  ctx.lineTo(bx + w * 0.5, by - c * 0.5);
  ctx.lineTo(bx + w * 0.65, by - c * 0.2);
  ctx.lineTo(bx + w * 0.95, by - c * 0.38);
  ctx.lineTo(bx + w, by);
  ctx.closePath();
  ctx.fill();
  if (c >= 14) {
    ctx.fillStyle = 'rgba(255, 248, 220, 0.85)';
    ctx.beginPath();
    ctx.arc(x + c / 2, y + c * 0.32, Math.max(1, c * 0.055), 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawOcean(ctx: CanvasRenderingContext2D, x: number, y: number, c: number): void {
  ctx.strokeStyle = 'rgba(168, 224, 255, 0.82)';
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

/** Draw the whole draft in CSS pixels; the caller applies the device-pixel transform. */
export function drawDraftCanvas(ctx: CanvasRenderingContext2D, draft: MapDraft, cellPx: number): void {
  const { width, height, tiles, cityArmies } = draft;
  const fullW = width * cellPx;
  const fullH = height * cellPx;
  ctx.fillStyle = '#0a1526';
  ctx.fillRect(0, 0, fullW, fullH);

  const drawGlyphs = cellPx >= 10;
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * width;
    const py = y * cellPx;
    for (let x = 0; x < width; x += 1) {
      const idx = rowStart + x;
      const tile = tiles[idx];
      ctx.fillStyle = TILE_COLORS[tile] ?? UNKNOWN_COLOR;
      ctx.fillRect(x * cellPx, py, cellPx, cellPx);
      if (!drawGlyphs) continue;
      if (tile === EditorTile.Mountain) drawMountain(ctx, x * cellPx, py, cellPx);
      else if (tile === EditorTile.City) drawCity(ctx, x * cellPx, py, cellPx, cityArmies[idx] ?? 0);
      else if (tile === EditorTile.Base) drawBase(ctx, x * cellPx, py, cellPx);
      else if (tile === EditorTile.Ocean) drawOcean(ctx, x * cellPx, py, cellPx);
    }
  }

  // Quiet grid: present for alignment, never louder than the tile colours.
  ctx.strokeStyle = cellPx < 10 ? 'rgba(200, 225, 255, 0.07)' : 'rgba(200, 225, 255, 0.11)';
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

  ctx.strokeStyle = 'rgba(170, 216, 240, 0.38)';
  ctx.lineWidth = 1;
  ctx.strokeRect(0.5, 0.5, fullW - 1, fullH - 1);
}
