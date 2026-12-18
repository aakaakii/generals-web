/**
 * Signed tile-army captions.
 *
 * Round 4 allows negative city / neutral garrisons. The old formatter clamped
 * everything to `Math.max(0, …)`, which turned a negative garrison into `0`.
 * Live and remembered-intel captions stay bare (`777`, `-5`, `0`); remembered
 * intel is distinguished by style in rememberedIntel.ts, not by text.
 */
export const ARMY_NUMBER_MAX_WIDTH = 46;

/** Rough glyph widths in em: digits and signs are narrow, wide glyphs take a full em. */
const NARROW_GLYPH_EM = 0.56;
const WIDE_GLYPH_EM = 1;

export function formatArmyNumber(army: number): string {
  if (!Number.isFinite(army)) return '0';
  const value = Math.abs(Math.trunc(army));
  if (value === 0) return '0';
  const sign = army < 0 ? '-' : '';
  if (value < 10000) return `${sign}${value}`;
  if (value < 1_000_000) {
    // One decimal of K, always rounded down: 12,399 -> 12.3K, -12,399 -> -12.3K.
    const tenths = Math.floor(value / 100);
    return `${sign}${Math.floor(tenths / 10)}.${tenths % 10}K`;
  }
  if (value < 1_000_000_000) {
    const tenths = Math.floor(value / 100_000);
    return `${sign}${Math.floor(tenths / 10)}.${tenths % 10}M`;
  }
  const tenths = Math.floor(value / 100_000_000);
  return `${sign}${Math.floor(tenths / 10)}.${tenths % 10}B`;
}

export function estimateArmyLabelWidth(text: string, fontSize: number): number {
  let em = 0;
  for (const character of text) {
    em += character.charCodeAt(0) >= 0x2e80 ? WIDE_GLYPH_EM : NARROW_GLYPH_EM;
  }
  return em * fontSize;
}

/**
 * Horizontal text scale (≤ 1) that keeps a signed army caption inside the
 * 48 px tile. Short labels are untouched; `-9999` and packed forms like `12.3K`
 * shrink just enough that the sign or suffix never pushes the number over a
 * neighbour or an icon.
 */
export function armyNumberScale(
  text: string,
  fontSize: number,
  maxWidth: number = ARMY_NUMBER_MAX_WIDTH,
): number {
  if (!(fontSize > 0) || text.length === 0) return 1;
  const width = estimateArmyLabelWidth(text, fontSize);
  if (width <= maxWidth) return 1;
  return Math.max(0.5, maxWidth / width);
}
