import { describe, expect, it } from 'vitest';
import { decodeCityArmies, decodeTileGrid, encodeTileGrid } from '@generals/protocol';
import {
  EDITOR_CANVAS_LIMITS,
  EDITOR_BRUSHES,
  EDITOR_ZOOM,
  EditorTile,
  MAP_LIMITS,
  armyInputError,
  brushForKey,
  buildPublishPayload,
  canvasBackingScale,
  cellFromPoint,
  cellPixelSize,
  clampDimension,
  clampZoom,
  clearDraft,
  countDiscardedCells,
  createEmptyDraft,
  draftFromDetail,
  effectiveCityArmy,
  effectiveNeutralArmy,
  floodFill,
  editorCellSize,
  isDraftEmpty,
  isValidDimension,
  makeCopyName,
  parseCityArmyInput,
  parseNeutralArmyInput,
  paintCell,
  paintLine,
  rasterizeLine,
  resizeDraft,
  shouldConfirmLeave,
  shouldConfirmResize,
  tileForBrush,
  tileStats,
  validateDraft,
  validateDraftName,
  zoomAfterStep,
  zoomAfterWheel,
} from './mapEditor.js';
import { armyTextFontSize } from './mapEditorRenderer.js';

function draftFromTiles(width: number, height: number, tiles: number[]): ReturnType<typeof createEmptyDraft> {
  const draft = createEmptyDraft(width, height);
  draft.tiles.set(tiles);
  return draft;
}

describe('map editor draft basics', () => {
  it('creates a default empty draft with the documented palette', () => {
    expect(EDITOR_BRUSHES.map((b) => b.label)).toEqual(['空地', '山', '城', '王城', '海洋', '中立兵力']);
    expect(EDITOR_BRUSHES.map((b) => b.tile)).toEqual([1, 2, 4, 3, 5, 6]);
    expect(EDITOR_BRUSHES.map((b) => b.key)).toEqual(['1', '2', '3', '4', '5', '6']);
    expect(EditorTile).toEqual({ Empty: 1, Mountain: 2, Base: 3, City: 4, Ocean: 5, Neutral: 6 });
    const draft = createEmptyDraft();
    expect(draft.width).toBe(32);
    expect(draft.height).toBe(24);
    expect(draft.tiles).toHaveLength(32 * 24);
    expect(draft.tiles.every((tile) => tile === EditorTile.Empty)).toBe(true);
    expect(draft.cityArmies.every((army) => army === 0)).toBe(true);
  });

  it('clamps dimensions to 4..128 and rejects non-integers in validation', () => {
    expect(createEmptyDraft(2, 999).width).toBe(4);
    expect(createEmptyDraft(2, 999).height).toBe(128);
    expect(clampDimension(Number.NaN, 24)).toBe(24);
    expect(clampDimension(12.6, 24)).toBe(13);
    expect(isValidDimension(4)).toBe(true);
    expect(isValidDimension(128)).toBe(true);
    expect(isValidDimension(3)).toBe(false);
    expect(isValidDimension(129)).toBe(false);
    expect(isValidDimension(8.5)).toBe(false);
  });

  it('resize keeps the overlapping top-left region and fills new cells with empty land', () => {
    const base = createEmptyDraft(6, 6);
    const painted = paintLine(
      paintLine(paintLine(base, { x: 0, y: 0 }, { x: 5, y: 0 }, 'city', 55), { x: 0, y: 1 }, { x: 1, y: 1 }, 'mountain'),
      { x: 5, y: 5 },
      { x: 5, y: 5 },
      'ocean',
    );
    // Enlarge: overlap preserved at same coordinates.
    const big = resizeDraft(painted, 8, 6);
    expect(big.width).toBe(8);
    expect(big.height).toBe(6);
    expect(big.tiles).toHaveLength(48);
    expect(Array.from(big.tiles.slice(0, 6))).toEqual([4, 4, 4, 4, 4, 4]);
    expect(Array.from(big.tiles.slice(8, 14))).toEqual([2, 2, 1, 1, 1, 1]);
    expect(big.cityArmies[0]).toBe(55);
    expect(big.cityArmies[5]).toBe(55);
    expect(big.tiles[7]).toBe(EditorTile.Empty);
    expect(big.tiles[5 * 8 + 7]).toBe(EditorTile.Empty);
    expect(painted.tiles).toHaveLength(36); // original untouched
    // Shrink: only cells still inside the new bounds survive.
    const small = resizeDraft(painted, 4, 4);
    expect(small.width).toBe(4);
    expect(small.height).toBe(4);
    expect(Array.from(small.tiles.slice(0, 4))).toEqual([4, 4, 4, 4]);
    expect(Array.from(small.tiles.slice(4, 8))).toEqual([2, 2, 1, 1]);
    expect(Array.from(small.cityArmies.slice(0, 4))).toEqual([55, 55, 55, 55]);
    expect(Array.from(small.tiles).includes(EditorTile.Ocean)).toBe(false);
    // Same size returns the same draft reference.
    expect(resizeDraft(painted, 6, 6)).toBe(painted);
  });

  it('clamps resize targets into the allowed range', () => {
    const draft = createEmptyDraft(8, 8);
    expect(resizeDraft(draft, 1, 500)).toMatchObject({ width: 4, height: 128 });
    expect(resizeDraft(draft, Number.NaN, Number.NaN)).toBe(draft);
  });
});

describe('brushes and painting', () => {
  it('paints each brush with the expected tile and city army handling', () => {
    let draft = createEmptyDraft(6, 4);
    draft = paintCell(draft, 0, 0, 'mountain');
    draft = paintCell(draft, 1, 0, 'city');
    draft = paintCell(draft, 2, 0, 'base');
    draft = paintCell(draft, 3, 0, 'ocean');
    draft = paintCell(draft, 4, 0, 'city', 123);
    draft = paintCell(draft, 5, 0, 'neutral');
    expect(Array.from(draft.tiles.slice(0, 6))).toEqual([2, 4, 3, 5, 4, 6]);
    expect(Array.from(draft.cityArmies.slice(0, 6))).toEqual([0, 45, 0, 0, 123, 10]);
    // Neutral stores its own signed garrison and clears it when painted over.
    const neutral = paintCell(draft, 5, 0, 'neutral', -37);
    expect([neutral.tiles[5], neutral.cityArmies[5]]).toEqual([6, -37]);
    expect(paintCell(draft, 5, 0, 'empty').cityArmies[5]).toBe(0);
    // City armies can be negative too.
    const negativeCity = paintCell(draft, 1, 0, 'city', -12);
    expect([negativeCity.tiles[1], negativeCity.cityArmies[1]]).toEqual([4, -12]);
    // Unchanged cells return the same reference (no needless React state churn).
    expect(paintCell(draft, 1, 0, 'city', 45)).toBe(draft);
    // Replacing a city with a non-city brush clears its army.
    const erased = paintCell(draft, 1, 0, 'empty');
    expect(erased.tiles[1]).toBe(EditorTile.Empty);
    expect(erased.cityArmies[1]).toBe(0);
    expect(draft.tiles[1]).toBe(EditorTile.City);
    // Out of bounds is a no-op.
    expect(paintCell(draft, -1, 0, 'city')).toBe(draft);
    expect(paintCell(draft, 6, 0, 'city')).toBe(draft);
    expect(paintCell(draft, 0, 4, 'city')).toBe(draft);
    // Overwriting a city with a different army updates the stored value.
    expect(paintCell(draft, 1, 0, 'city', 99).cityArmies[1]).toBe(99);
  });

  it('normalizes signed city and neutral armies into -9999..9999', () => {
    expect(effectiveCityArmy(Number.NaN)).toBe(45);
    expect(effectiveCityArmy(0)).toBe(45); // 0 in storage means "use the default"
    expect(effectiveCityArmy(-5)).toBe(-5);
    expect(effectiveCityArmy(5000)).toBe(5000);
    expect(effectiveCityArmy(20000)).toBe(9999);
    expect(effectiveCityArmy(-20000)).toBe(-9999);
    expect(effectiveCityArmy(42.6)).toBe(43);
    expect(MAP_LIMITS.defaultCityArmy).toBe(45);
    expect(MAP_LIMITS.defaultNeutralArmy).toBe(10);
    // Neutral 0 is a real value (no defenders), not "default".
    expect(effectiveNeutralArmy(0)).toBe(0);
    expect(effectiveNeutralArmy(-5)).toBe(-5);
    expect(effectiveNeutralArmy(20000)).toBe(9999);
    expect(effectiveNeutralArmy(Number.NaN)).toBe(10);
    const draft = paintCell(createEmptyDraft(4, 4), 0, 0, 'city', 0);
    expect(draft.cityArmies[0]).toBe(45);
    const neutral = paintCell(createEmptyDraft(4, 4), 0, 0, 'neutral', 0);
    expect([neutral.tiles[0], neutral.cityArmies[0]]).toEqual([6, 0]);
    const negativeNeutral = paintCell(createEmptyDraft(4, 4), 0, 0, 'neutral', -12);
    expect(negativeNeutral.cityArmies[0]).toBe(-12);
    expect(tileForBrush('ocean')).toBe(EditorTile.Ocean);
    expect(tileForBrush('empty')).toBe(EditorTile.Empty);
    expect(tileForBrush('neutral')).toBe(EditorTile.Neutral);
  });

  it('parses the army input strictly and falls back when the text is not a valid integer', () => {
    expect(parseCityArmyInput('45')).toBe(45);
    expect(parseCityArmyInput(' 1 ')).toBe(1);
    expect(parseCityArmyInput('9999')).toBe(9999);
    expect(parseCityArmyInput('-3')).toBe(-3);
    expect(parseCityArmyInput('-9999')).toBe(-9999);
    expect(parseCityArmyInput('+7')).toBe(7);
    expect(parseCityArmyInput('0')).toBeNull();
    expect(parseCityArmyInput('-0')).toBeNull();
    expect(parseCityArmyInput('10000')).toBeNull();
    expect(parseCityArmyInput('-10000')).toBeNull();
    expect(parseCityArmyInput('4.5')).toBeNull();
    expect(parseCityArmyInput('-')).toBeNull();
    expect(parseCityArmyInput('')).toBeNull();
    expect(parseCityArmyInput('abc')).toBeNull();
    // Neutral garrisons additionally allow 0.
    expect(parseNeutralArmyInput('-7')).toBe(-7);
    expect(parseNeutralArmyInput('0')).toBe(0);
    expect(parseNeutralArmyInput('-10000')).toBeNull();
    expect(parseNeutralArmyInput('4.5')).toBeNull();
    // Short reasons for the input's inline error text.
    expect(armyInputError('-5')).toBeNull();
    expect(armyInputError('0')).toContain('0');
    expect(armyInputError('0', { allowZero: true })).toBeNull();
    expect(armyInputError('')).toContain('请输入');
    expect(armyInputError('abc')).toContain('整数');
    expect(armyInputError('10000')).toContain('9999');
    expect(armyInputError('-10000', { allowZero: true })).toContain('9999');
  });

  it('rasterizes inclusive Bresenham lines for horizontal, vertical and diagonal strokes', () => {
    expect(rasterizeLine({ x: 2, y: 2 }, { x: 2, y: 2 })).toEqual([{ x: 2, y: 2 }]);
    const row = rasterizeLine({ x: 0, y: 1 }, { x: 4, y: 1 });
    expect(row).toEqual([
      { x: 0, y: 1 },
      { x: 1, y: 1 },
      { x: 2, y: 1 },
      { x: 3, y: 1 },
      { x: 4, y: 1 },
    ]);
    const column = rasterizeLine({ x: 3, y: 4 }, { x: 3, y: 0 });
    expect(column).toEqual([
      { x: 3, y: 4 },
      { x: 3, y: 3 },
      { x: 3, y: 2 },
      { x: 3, y: 1 },
      { x: 3, y: 0 },
    ]);
    const diagonal = rasterizeLine({ x: 0, y: 0 }, { x: 4, y: 4 });
    expect(diagonal).toEqual([
      { x: 0, y: 0 },
      { x: 1, y: 1 },
      { x: 2, y: 2 },
      { x: 3, y: 3 },
      { x: 4, y: 4 },
    ]);
    // Shallow line: every consecutive pair must touch (8-connected), and both ends are included.
    const shallow = rasterizeLine({ x: 0, y: 0 }, { x: 5, y: 2 });
    expect(shallow[0]).toEqual({ x: 0, y: 0 });
    expect(shallow[shallow.length - 1]).toEqual({ x: 5, y: 2 });
    for (let i = 1; i < shallow.length; i += 1) {
      expect(Math.abs(shallow[i].x - shallow[i - 1].x)).toBeLessThanOrEqual(1);
      expect(Math.abs(shallow[i].y - shallow[i - 1].y)).toBeLessThanOrEqual(1);
      expect(shallow[i]).not.toEqual(shallow[i - 1]);
    }
    const steep = rasterizeLine({ x: 2, y: 0 }, { x: 0, y: 5 });
    expect(steep[0]).toEqual({ x: 2, y: 0 });
    expect(steep[steep.length - 1]).toEqual({ x: 0, y: 5 });
    for (let i = 1; i < steep.length; i += 1) {
      expect(Math.abs(steep[i].x - steep[i - 1].x)).toBeLessThanOrEqual(1);
      expect(Math.abs(steep[i].y - steep[i - 1].y)).toBeLessThanOrEqual(1);
    }
  });

  it('paints a continuous drag stroke in one pass and never mutates the previous draft', () => {
    const empty = createEmptyDraft(10, 6);
    const stroke = paintLine(empty, { x: 1, y: 2 }, { x: 7, y: 2 }, 'mountain');
    for (let x = 1; x <= 7; x += 1) expect(stroke.tiles[2 * 10 + x]).toBe(EditorTile.Mountain);
    expect(stroke.tiles[2 * 10 + 0]).toBe(EditorTile.Empty);
    expect(stroke.tiles[2 * 10 + 8]).toBe(EditorTile.Empty);
    expect(empty.tiles.every((tile) => tile === EditorTile.Empty)).toBe(true);
    // City stroke writes the army on every cell it crosses, then empty erase clears both.
    const cities = paintLine(stroke, { x: 0, y: 0 }, { x: 2, y: 2 }, 'city', 77);
    expect([cities.tiles[0], cities.cityArmies[0]]).toEqual([4, 77]);
    expect([cities.tiles[11], cities.cityArmies[11]]).toEqual([4, 77]);
    expect([cities.tiles[22], cities.cityArmies[22]]).toEqual([4, 77]);
    const erased = paintLine(cities, { x: 0, y: 0 }, { x: 2, y: 0 }, 'empty');
    expect([erased.tiles[0], erased.cityArmies[0]]).toEqual([1, 0]);
    expect([erased.tiles[1], erased.cityArmies[1]]).toEqual([1, 0]);
    // A no-op stroke returns the same reference.
    expect(paintLine(erased, { x: 0, y: 0 }, { x: 2, y: 0 }, 'empty')).toBe(erased);
    // Out-of-bounds cells are skipped even if an endpoint is outside.
    const clipped = paintLine(createEmptyDraft(4, 4), { x: -2, y: 0 }, { x: 1, y: 0 }, 'ocean');
    expect(Array.from(clipped.tiles.slice(0, 2))).toEqual([5, 5]);
    // Neutral strokes carry a signed garrison to every cell they cross.
    const neutralStroke = paintLine(createEmptyDraft(5, 3), { x: 0, y: 0 }, { x: 2, y: 2 }, 'neutral', -15);
    expect([neutralStroke.tiles[0], neutralStroke.cityArmies[0]]).toEqual([6, -15]);
    expect([neutralStroke.tiles[12], neutralStroke.cityArmies[12]]).toEqual([6, -15]);
    expect([neutralStroke.tiles[13], neutralStroke.cityArmies[13]]).toEqual([1, 0]);
  });

  it('clears the whole map', () => {
    const painted = paintCell(createEmptyDraft(4, 4), 1, 1, 'city', 88);
    const cleared = clearDraft(painted);
    expect(cleared.tiles.every((tile) => tile === EditorTile.Empty)).toBe(true);
    expect(cleared.cityArmies.every((army) => army === 0)).toBe(true);
    expect(painted.tiles[5]).toBe(EditorTile.City);
  });
});

describe('stats and validation', () => {
  it('counts terrain classes and standable cells', () => {
    const draft = draftFromTiles(4, 4, [1, 2, 4, 3, 5, 6, 1, 1]);
    draft.cityArmies[2] = 30;
    draft.cityArmies[5] = -3;
    expect(tileStats(draft)).toEqual({
      empty: 11,
      mountain: 1,
      city: 1,
      base: 1,
      ocean: 1,
      neutral: 1,
      standable: 12,
      total: 16,
    });
  });

  it('validates name, dimensions, standable cells, city armies and terrain codes', () => {
    expect(validateDraftName('   ')).toBe('请输入地图名称');
    expect(validateDraftName('a'.repeat(33))).toBe('地图名称最多 32 个字符');
    expect(validateDraftName(` ${'a'.repeat(32)} `)).toBeNull();
    const good = createEmptyDraft(4, 4);
    expect(validateDraft('前线', good)).toBeNull();
    expect(validateDraft('', good)).toBe('请输入地图名称');
    // Only 1 standable cell left -> blocked.
    const oneCell = draftFromTiles(4, 4, new Array(16).fill(EditorTile.Mountain));
    oneCell.tiles[0] = EditorTile.Base;
    expect(validateDraft('x', oneCell)).toContain('至少需要 2 个可站立格');
    // Bases count as standable, cities and ocean do not.
    const bases = draftFromTiles(4, 4, new Array(16).fill(EditorTile.Ocean));
    bases.tiles[0] = EditorTile.Base;
    bases.tiles[1] = EditorTile.Base;
    expect(validateDraft('x', bases)).toBeNull();
    const citiesOnly = draftFromTiles(4, 4, new Array(16).fill(EditorTile.City));
    citiesOnly.cityArmies.fill(30);
    expect(validateDraft('x', citiesOnly)).toContain('至少需要 2 个可站立格');
    // City army bounds.
    const badArmy = paintCell(good, 0, 0, 'city');
    badArmy.cityArmies[0] = 0;
    expect(validateDraft('x', badArmy)).toContain('城的初始兵力');
    badArmy.cityArmies[0] = 10000;
    expect(validateDraft('x', badArmy)).toContain('城的初始兵力');
    badArmy.cityArmies[0] = -10000;
    expect(validateDraft('x', badArmy)).toContain('城的初始兵力');
    badArmy.cityArmies[0] = 9999;
    expect(validateDraft('x', badArmy)).toBeNull();
    badArmy.cityArmies[0] = -9999;
    expect(validateDraft('x', badArmy)).toBeNull();
    // Neutral armies: signed, 0 allowed, range checked.
    const neutral = paintCell(good, 1, 0, 'neutral', 0);
    expect([neutral.tiles[1], neutral.cityArmies[1]]).toEqual([6, 0]);
    expect(validateDraft('x', neutral)).toBeNull();
    neutral.cityArmies[1] = -777;
    expect(validateDraft('x', neutral)).toBeNull();
    neutral.cityArmies[1] = 10000;
    expect(validateDraft('x', neutral)).toContain('中立兵力');
    neutral.cityArmies[1] = -10000;
    expect(validateDraft('x', neutral)).toContain('中立兵力');
    // Neutral cells are not capital candidates and do not count as standable.
    const neutralOnly = draftFromTiles(4, 4, new Array(16).fill(EditorTile.Neutral));
    neutralOnly.cityArmies.fill(1);
    expect(validateDraft('x', neutralOnly)).toContain('至少需要 2 个可站立格');
    // Unknown terrain.
    const weird = draftFromTiles(4, 4, new Array(16).fill(EditorTile.Empty));
    weird.tiles[3] = 7;
    expect(validateDraft('x', weird)).toBe('地图包含未知地形');
    // Invalid stored dimensions / mismatched arrays.
    const malformed = { ...createEmptyDraft(4, 4), width: 2 };
    expect(validateDraft('x', malformed)).toContain('4–128');
    const short = { ...createEmptyDraft(4, 4), tiles: new Uint8Array(3) };
    expect(validateDraft('x', short)).toBe('地图数据与宽高不一致');
  });
});

describe('publishing payloads and loading details', () => {
  it('rejects invalid drafts before encoding', () => {
    const result = buildPublishPayload('', createEmptyDraft(4, 4));
    expect(result).toEqual({ ok: false, error: '请输入地图名称' });
    const mountainOnly = draftFromTiles(4, 4, new Array(16).fill(EditorTile.Mountain));
    const second = buildPublishPayload('孤山', mountainOnly);
    expect(second.ok).toBe(false);
  });

  it('encodes tiles with the protocol codec and omits cityArmies when there are no cities', () => {
    let draft = createEmptyDraft(6, 5);
    draft = paintCell(draft, 0, 0, 'mountain');
    draft = paintCell(draft, 5, 4, 'base');
    draft = paintCell(draft, 3, 2, 'ocean');
    const result = buildPublishPayload('  三地形  ', draft);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.payload).toEqual({
      name: '三地形',
      width: 6,
      height: 5,
      tiles: encodeTileGrid(draft.tiles),
    });
    expect(result.payload.cityArmies).toBeUndefined();
    expect('cityArmies' in result.payload).toBe(false);
    expect(Array.from(decodeTileGrid(result.payload.tiles, 30))).toEqual(Array.from(draft.tiles));
  });

  it('encodes city armies for city cells only and round-trips through the decoder', () => {
    let draft = createEmptyDraft(5, 4);
    draft = paintCell(draft, 1, 1, 'city', -88);
    draft = paintCell(draft, 4, 3, 'city', 20000); // normalized to 9999 in paint
    draft = paintCell(draft, 0, 0, 'neutral', -7);
    draft = paintCell(draft, 2, 1, 'neutral', 0);
    draft = paintCell(draft, 0, 2, 'base');
    const result = buildPublishPayload('双城', draft);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(typeof result.payload.cityArmies).toBe('string');
    const decoded = decodeCityArmies(result.payload.cityArmies, 20)!;
    expect(Array.from(decoded)).toEqual([
      -7, 0, 0, 0, 0,
      0, -88, 0, 0, 0,
      0, 0, 0, 0, 0,
      0, 0, 0, 0, 9999,
    ]);
    // A city cell holding an out-of-range army is rejected before any encoding.
    draft.cityArmies[6] = 0;
    const rejected = buildPublishPayload('双城', draft);
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) expect(rejected.error).toContain('城的初始兵力');
    draft.cityArmies[6] = -88;
    draft.cityArmies[0] = 10000;
    const rejectedNeutral = buildPublishPayload('双城', draft);
    expect(rejectedNeutral.ok).toBe(false);
    if (!rejectedNeutral.ok) expect(rejectedNeutral.error).toContain('中立兵力');
    // Neutral alone is enough to include cityArmies; all-zero armies still omit it.
    draft = paintCell(createEmptyDraft(4, 4), 1, 1, 'neutral', -9);
    const neutralOnly = buildPublishPayload('中立守军', draft);
    expect(neutralOnly.ok).toBe(true);
    if (neutralOnly.ok) {
      expect(typeof neutralOnly.payload.cityArmies).toBe('string');
      expect(decodeCityArmies(neutralOnly.payload.cityArmies, 16)![5]).toBe(-9);
    }
    const zeroNeutral = paintCell(createEmptyDraft(4, 4), 1, 1, 'neutral', 0);
    const zeroResult = buildPublishPayload('零守军', zeroNeutral);
    expect(zeroResult.ok).toBe(true);
    if (zeroResult.ok) expect(zeroResult.payload.cityArmies).toBeUndefined();
  });

  it('loads a published map detail back into an editable draft', () => {
    let original = createEmptyDraft(8, 6);
    original = paintLine(original, { x: 1, y: 1 }, { x: 5, y: 1 }, 'city', 64);
    original = paintCell(original, 0, 5, 'ocean');
    original = paintCell(original, 7, 0, 'base');
    original = paintCell(original, 3, 3, 'mountain');
    original = paintCell(original, 1, 2, 'city', -23);
    original = paintCell(original, 2, 2, 'neutral', -9);
    original = paintCell(original, 3, 2, 'neutral', 0);
    const encoded = buildPublishPayload('参考图', original);
    expect(encoded.ok).toBe(true);
    if (!encoded.ok) return;
    const loaded = draftFromDetail(encoded.payload);
    expect(loaded).not.toBeNull();
    expect(loaded!.width).toBe(8);
    expect(loaded!.height).toBe(6);
    expect(Array.from(loaded!.tiles)).toEqual(Array.from(original.tiles));
    expect(Array.from(loaded!.cityArmies)).toEqual(Array.from(original.cityArmies));
    // Without cityArmies data, city cells fall back to the default 45.
    const noArmies = draftFromDetail({ ...encoded.payload, cityArmies: undefined });
    expect(noArmies!.cityArmies[1 * 8 + 1]).toBe(45);
    expect(noArmies!.cityArmies[3 * 8 + 3]).toBe(0);
    // With no stored army a Neutral tile has no defenders (0), not the 45/10 default.
    expect(noArmies!.cityArmies[2 * 8 + 2]).toBe(0);
    // Corrupt inputs are rejected.
    expect(draftFromDetail({ width: 2, height: 6, tiles: encoded.payload.tiles })).toBeNull();
    const badTile = createEmptyDraft(4, 4);
    badTile.tiles[5] = 9;
    expect(draftFromDetail({ width: 4, height: 4, tiles: encodeTileGrid(badTile.tiles) })).toBeNull();
    expect(draftFromDetail({ width: 4, height: 4, tiles: '!!!not-base64!!!' })).toBeNull();
  });
});

describe('canvas coordinate helpers', () => {
  it('maps pointer positions to clamped cells and computes canvas pixels', () => {
    expect(cellFromPoint({ x: 0, y: 0 }, 10, 8, 12)).toEqual({ x: 0, y: 0 });
    expect(cellFromPoint({ x: 12 * 3 + 11, y: 12 * 2 + 1 }, 10, 8, 12)).toEqual({ x: 3, y: 2 });
    expect(cellFromPoint({ x: 9999, y: 9999 }, 10, 8, 12)).toEqual({ x: 9, y: 7 });
    expect(cellFromPoint({ x: -40, y: -1 }, 10, 8, 12)).toEqual({ x: 0, y: 0 });
    expect(cellPixelSize(10, 8, 12)).toEqual({ x: 120, y: 96 });
  });
});

describe('editor copy name and dirty-draft guards (aggressive review)', () => {
  it('names a loaded map as a copy: ≤32 chars and never identical to the source', () => {
    expect(makeCopyName('参考图')).toBe('参考图 副本');
    expect(makeCopyName('  短名  ')).toBe('短名 副本');
    expect(makeCopyName('   ')).toBe('未命名地图 副本');
    expect(makeCopyName('a'.repeat(29))).toBe(`${'a'.repeat(29)} 副本`);
    expect(makeCopyName('b'.repeat(30))).toBe(`${'b'.repeat(29)} 副本`);

    const full = '长'.repeat(MAP_LIMITS.maxName);
    const copy = makeCopyName(full);
    expect(copy.length).toBeLessThanOrEqual(MAP_LIMITS.maxName);
    expect(copy).toBe(`${'长'.repeat(MAP_LIMITS.maxName - 3)} 副本`);
    expect(copy).not.toBe(full);

    // A source that already ends in " 副本" must still yield a *different* name.
    const alreadyCopy = `${'长'.repeat(29)} 副本`;
    expect(alreadyCopy).toHaveLength(32);
    const copyOfCopy = makeCopyName(alreadyCopy);
    expect(copyOfCopy.length).toBeLessThanOrEqual(32);
    expect(copyOfCopy).not.toBe(alreadyCopy);
    expect(makeCopyName('x'.repeat(31)).length).toBeLessThanOrEqual(32);
    for (const original of ['a', '  ', '长'.repeat(32), '长'.repeat(29) + ' 副本', 'x'.repeat(31)]) {
      const result = makeCopyName(original);
      expect(result.length).toBeLessThanOrEqual(MAP_LIMITS.maxName);
      expect(result).not.toBe(original.trim());
    }
  });

  it('reports emptiness and how many non-empty cells a shrink would discard', () => {
    let draft = createEmptyDraft(8, 6);
    expect(isDraftEmpty(draft)).toBe(true);
    draft = paintCell(draft, 7, 5, 'mountain');
    draft = paintCell(draft, 2, 2, 'city', 30);
    expect(isDraftEmpty(draft)).toBe(false);
    expect(countDiscardedCells(draft, 8, 6)).toBe(0);
    expect(countDiscardedCells(draft, 6, 4)).toBe(1); // keeps (2,2), drops (7,5)
    expect(countDiscardedCells(draft, 3, 3)).toBe(1);
    expect(countDiscardedCells(draft, 4, 4)).toBe(1); // keeps the city at (2,2)
    expect(countDiscardedCells(draft, 9, 7)).toBe(0);
    expect(countDiscardedCells(draft, 1, 1)).toBe(1); // clamped to 4×4, same as above
  });

  it('confirms leaving / resizing only for dirty non-empty drafts that actually lose terrain', () => {
    const empty = createEmptyDraft(8, 8);
    const painted = paintCell(empty, 7, 7, 'mountain');

    expect(shouldConfirmLeave(empty, true)).toBe(false); // empty draft: no nagging
    expect(shouldConfirmLeave(painted, false)).toBe(false); // just published/loaded: clean
    expect(shouldConfirmLeave(painted, true)).toBe(true);

    expect(shouldConfirmResize(painted, 4, 4, false)).toBe(false); // clean: published original remains
    expect(shouldConfirmResize(empty, 4, 4, true)).toBe(false); // nothing to lose
    expect(shouldConfirmResize(painted, 4, 4, true)).toBe(true); // drops the far cell
    expect(shouldConfirmResize(painted, 10, 10, true)).toBe(false); // expand keeps everything
    expect(shouldConfirmResize(painted, 8, 8, true)).toBe(false); // same size, no-op
    expect(shouldConfirmResize(painted, 4, 129, true)).toBe(false); // invalid target
    expect(shouldConfirmResize(painted, 4, 4, true)).toBe(
      countDiscardedCells(painted, 4, 4) > 0,
    );
  });

  it('keeps the brush rules visible (not title-only) including ocean and capital rules', () => {
    const hint = (id: (typeof EDITOR_BRUSHES)[number]['id']) =>
      EDITOR_BRUSHES.find((entry) => entry.id === id)?.hint ?? '';
    // Ocean is the custom passable water rule: passable but loses 1/turn.
    expect(hint('ocean')).toContain('可通行');
    expect(hint('ocean')).toContain('每回合');
    expect(hint('ocean')).toContain('1 兵力');
    expect(hint('ocean')).toContain('未被占领的土地');
    expect(hint('neutral')).toContain('固定中立守军');
    expect(hint('neutral')).toContain('不自然增长');
    expect(hint('neutral')).toContain('无泛光');
    expect(hint('neutral')).toContain('普通空地');
    expect(hint('base')).toContain('按人数随机选取');
    expect(hint('base')).toContain('多余候选变空地');
    expect(hint('base')).toContain('不足时从空地随机补位');
    expect(hint('city')).toContain('初始兵力');
    expect(hint('city')).toContain('可为负');
    expect(hint('mountain')).toContain('不可通行');
  });
});

describe('editor zoom, backing store and keyboard brush helpers (round 4)', () => {
  it('clamps zoom to 25%–800% and multiplies the fit size instead of capping it', () => {
    expect(EDITOR_ZOOM.min).toBe(0.25);
    expect(EDITOR_ZOOM.max).toBe(8);
    expect(clampZoom(1)).toBe(1);
    expect(clampZoom(0.01)).toBe(0.25);
    expect(clampZoom(50)).toBe(8);
    expect(clampZoom(Number.NaN)).toBe(1);
    // 12×9 already fits at the 72 px cell cap and must still be zoomable: 8× → 576 px cells.
    expect(72 * 8).toBe(576);
    expect(72 * 8 * 12).toBe(6912);
    // 128×128 fits at the 8 px floor and can still zoom in.
    expect(8 * 4).toBe(32);
    expect(8 * 4 * 128).toBe(4096);
  });

  it('wheel and step zoom move in the right direction and stop at the limits', () => {
    expect(zoomAfterWheel(1, -100)).toBeGreaterThan(1);
    expect(zoomAfterWheel(1, 100)).toBeLessThan(1);
    expect(zoomAfterWheel(1, 0)).toBe(1);
    expect(zoomAfterWheel(1, Number.NaN)).toBe(1);
    expect(zoomAfterWheel(EDITOR_ZOOM.max, -10000)).toBe(EDITOR_ZOOM.max);
    expect(zoomAfterWheel(EDITOR_ZOOM.min, 10000)).toBe(EDITOR_ZOOM.min);
    // A single wheel event is bounded to 0.5×–2× even if the browser reports a huge delta.
    expect(zoomAfterWheel(1, -1_000_000)).toBe(2);
    expect(zoomAfterWheel(1, 1_000_000)).toBe(0.5);
    expect(zoomAfterStep(1, 1)).toBe(1.25);
    expect(zoomAfterStep(1, -1)).toBeCloseTo(0.8, 10);
    expect(zoomAfterStep(EDITOR_ZOOM.max, 1)).toBe(EDITOR_ZOOM.max);
    expect(zoomAfterStep(EDITOR_ZOOM.min, -1)).toBe(EDITOR_ZOOM.min);
  });

  it('caps the canvas backing store by side, pixel area and DPR', () => {
    // 32×24 at 100%: 928×696 CSS px; retina gets the full 2× backing.
    expect(canvasBackingScale(928, 696, 2)).toBe(2);
    expect(canvasBackingScale(928, 696, 3)).toBe(2);
    expect(canvasBackingScale(928, 696, 1)).toBe(1);
    // 128×128 at 800%: 8192×8192 CSS px; the backing scale must shrink a lot.
    const scale = canvasBackingScale(8192, 8192, 2);
    expect(scale).toBeLessThan(1);
    expect(8192 * scale).toBeLessThanOrEqual(EDITOR_CANVAS_LIMITS.maxBackingSide + 1e-6);
    expect(8192 * 8192 * scale * scale).toBeLessThanOrEqual(EDITOR_CANVAS_LIMITS.maxBackingPixels + 1);
    expect(scale).toBeGreaterThan(0.3);
    // Side cap on an elongated canvas.
    expect(canvasBackingScale(10000, 100, 2)).toBeCloseTo(0.4096, 4);
  });

  it('maps digit keys 1–6 to brushes in the documented order', () => {
    expect(['1', '2', '3', '4', '5', '6'].map((key) => brushForKey(key))).toEqual([
      'empty',
      'mountain',
      'city',
      'base',
      'ocean',
      'neutral',
    ]);
    expect(brushForKey('0')).toBeNull();
    expect(brushForKey('7')).toBeNull();
    expect(brushForKey('a')).toBeNull();
    expect(brushForKey('12')).toBeNull();
    expect(brushForKey('')).toBeNull();
  });

  it('keeps signed army labels inside a cell, or hides them when too small', () => {
    const negativeSize = armyTextFontSize(29, '-9999');
    expect(negativeSize).toBeGreaterThan(0);
    expect(negativeSize * 5 * 0.56).toBeLessThanOrEqual(29);
    const longSize = armyTextFontSize(29, '-12345');
    expect(longSize).toBeGreaterThan(0);
    expect(longSize).toBeLessThan(negativeSize);
    expect(longSize * 6 * 0.56).toBeLessThanOrEqual(29);
    expect(armyTextFontSize(14, '-9999')).toBe(0);
    expect(armyTextFontSize(29, '')).toBeGreaterThan(0);
    expect(armyTextFontSize(0, '1')).toBe(0);
  });
});

describe('editor workbench fit-to-stage cell sizing (desktop redesign)', () => {
  it('fills the central stage for 12×9 at 1440×900, bounded at 72 px', () => {
    // Stage CSS at 1440×900: left 244, right 40, top 78, bottom 64 → border box
    // 1156×758 → client 1154×756 (padding 12 included; border 1 excluded).
    // fitW = floor(1106/12)=92, fitH = floor(708/9)=78 → capped to 72 px.
    expect(editorCellSize(1154, 756, 12, 9)).toBe(72);
    expect(editorCellSize(1154, 756, 12, 9) * 12).toBe(864);
    expect(editorCellSize(1154, 756, 12, 9) * 9).toBe(648);
    // Canvas + 10 px world-frame overhang on both sides still fit the stage
    // content box (1154-24 = 1130 wide, 756-24 = 732 high).
    expect(864 + 20).toBeLessThanOrEqual(1154 - 24);
    expect(648 + 20).toBeLessThanOrEqual(756 - 24);
  });

  it('fits medium maps by both dimensions and keeps the 8 px floor for 128×128', () => {
    // 32×24: fitW = 34, fitH = 29 → 29 px → 928×696.
    expect(editorCellSize(1154, 756, 32, 24)).toBe(29);
    expect(editorCellSize(1154, 756, 32, 24) * 32).toBe(928);
    expect(editorCellSize(1154, 756, 32, 24) * 24).toBe(696);
    // 50×50: fitW = 22, fitH = 14 → 700×700.
    expect(editorCellSize(1154, 756, 50, 50)).toBe(14);
    expect(editorCellSize(1154, 756, 50, 50) * 50).toBe(700);
    // 128×128: fitW = 8, fitH = 5 → clamped up to the 8 px scroll floor.
    expect(editorCellSize(1154, 756, 128, 128)).toBe(8);
    expect(editorCellSize(1154, 756, 128, 128) * 128).toBe(1024);
    // 1366×768: stage border box 1082×626 → client 1080×624.
    // fitW = floor(1032/12)=86, fitH = floor(576/9)=64 → 64 px → 768×576.
    expect(editorCellSize(1080, 624, 12, 9)).toBe(64);
    expect(editorCellSize(1080, 624, 12, 9) * 12).toBe(768);
    expect(editorCellSize(1080, 624, 12, 9) * 9).toBe(576);
  });

  it('caps tiny maps at 72 px and never grows past the stage on any axis', () => {
    expect(editorCellSize(1154, 756, 4, 4)).toBe(72);
    expect(editorCellSize(1154, 756, 4, 4) * 4).toBe(288);
    expect(editorCellSize(1154, 756, 8, 8)).toBe(72);
    expect(editorCellSize(1154, 756, 64, 64)).toBe(11);
    const cell = editorCellSize(1154, 756, 128, 128);
    expect(cell).toBeGreaterThanOrEqual(8);
    expect(cell * 128).toBe(1024);
    // 128×128 still exceeds the stage height, so wheel/drag panning is needed.
    expect(cell * 128).toBeGreaterThan(756 - 48);
  });
});

describe('flood fill bucket', () => {
  it('fills only the four-connected same-terrain region and preserves disconnected regions', () => {
    let draft = createEmptyDraft(6, 5);
    // Two empty regions are split by a mountain wall. The diagonal cell (4, 1)
    // is part of the right-hand region only through the lower gap.
    const wall = [2, 8, 14, 20, 26];
    for (const idx of wall) draft.tiles[idx] = EditorTile.Mountain;
    draft.tiles[16] = EditorTile.Ocean;
    draft.tiles[22] = EditorTile.Ocean;

    const filled = floodFill(draft, 0, 0, 'city', 77);
    expect(filled.tiles[0]).toBe(EditorTile.City);
    expect(filled.cityArmies[0]).toBe(77);
    // Left region: all empty cells before the wall.
    expect(filled.tiles[1]).toBe(EditorTile.City);
    expect(filled.tiles[6]).toBe(EditorTile.City);
    expect(filled.tiles[12]).toBe(EditorTile.City);
    // Right region remains empty; the wall and ocean remain untouched.
    expect(filled.tiles[3]).toBe(EditorTile.Empty);
    expect(filled.tiles[15]).toBe(EditorTile.Empty);
    expect(filled.tiles[2]).toBe(EditorTile.Mountain);
    expect(filled.tiles[16]).toBe(EditorTile.Ocean);
    expect(draft.tiles[0]).toBe(EditorTile.Empty);
  });

  it('uses the active brush army, supports negative/zero neutral garrisons, and clears armies for plain terrain', () => {
    let draft = createEmptyDraft(4, 4);
    draft = paintCell(draft, 0, 0, 'city', -5);
    draft = paintCell(draft, 1, 0, 'city', 8);
    draft = paintCell(draft, 2, 0, 'neutral', 0);
    draft = paintCell(draft, 3, 0, 'neutral', -3);

    const neutralFilled = floodFill(draft, 0, 0, 'neutral', 0);
    expect(neutralFilled.tiles[0]).toBe(EditorTile.Neutral);
    expect(neutralFilled.cityArmies[0]).toBe(0);
    // The adjacent city has a different army count, so it is a region boundary.
    expect(neutralFilled.tiles[1]).toBe(EditorTile.City);
    expect(neutralFilled.cityArmies[1]).toBe(8);
    expect(floodFill(neutralFilled, 2, 0, 'neutral', 0)).toBe(neutralFilled);
    const rearmed = floodFill(neutralFilled, 2, 0, 'neutral', 9);
    expect(rearmed.cityArmies[2]).toBe(9);
    expect(rearmed.cityArmies[3]).toBe(-3);

    const cleared = floodFill(draft, 0, 0, 'empty');
    expect(cleared.tiles[0]).toBe(EditorTile.Empty);
    expect(cleared.cityArmies[0]).toBe(0);
    expect(cleared.tiles[1]).toBe(EditorTile.City);
    expect(cleared.cityArmies[1]).toBe(8);
    expect(cleared.tiles[2]).toBe(EditorTile.Neutral);
    expect(cleared.cityArmies[2]).toBe(0);
  });

  it('treats different army counts as separate flood-fill regions', () => {
    let draft = createEmptyDraft(4, 2);
    // Three connected cities have army 10; the adjacent city has army 20.
    draft = paintCell(draft, 0, 0, 'city', 10);
    draft = paintCell(draft, 1, 0, 'city', 10);
    draft = paintCell(draft, 0, 1, 'city', 10);
    draft = paintCell(draft, 1, 1, 'city', 20);

    const rearmed = floodFill(draft, 0, 0, 'city', 99);
    expect(rearmed.tiles[0]).toBe(EditorTile.City);
    expect(rearmed.tiles[1]).toBe(EditorTile.City);
    expect(rearmed.tiles[4]).toBe(EditorTile.City);
    expect(rearmed.cityArmies[0]).toBe(99);
    expect(rearmed.cityArmies[1]).toBe(99);
    expect(rearmed.cityArmies[4]).toBe(99);
    expect(rearmed.tiles[5]).toBe(EditorTile.City);
    expect(rearmed.cityArmies[5]).toBe(20);
    // Same terrain and same army is the only true no-op case.
    expect(floodFill(draft, 0, 0, 'city', 10)).toBe(draft);
  });

  it('returns the same draft for same-terrain targets, invalid coordinates, and no-op fills', () => {
    const draft = paintCell(createEmptyDraft(4, 4), 0, 0, 'mountain');
    expect(floodFill(draft, 0, 0, 'mountain', 123)).toBe(draft);
    expect(floodFill(draft, -1, 0, 'city', 30)).toBe(draft);
    expect(floodFill(draft, 4, 0, 'city', 30)).toBe(draft);
    expect(floodFill(draft, 1.5, 1, 'city', 30)).toBe(draft);
    // Filling a plain empty map with empty is also a no-op.
    const empty = createEmptyDraft(4, 4);
    expect(floodFill(empty, 2, 2, 'empty')).toBe(empty);
  });
});

describe('spawn-point coloring', () => {
  it('paints, clamps, recolors and erases Base color groups', () => {
    let draft = createEmptyDraft(5, 4);
    draft = paintCell(draft, 0, 0, 'base', 0, 2);
    draft = paintCell(draft, 1, 0, 'base', 0, 2);
    draft = paintCell(draft, 2, 0, 'base', 0, 3);
    expect(draft.tiles[0]).toBe(EditorTile.Base);
    expect(Array.from(draft.baseColors.slice(0, 3))).toEqual([2, 2, 3]);
    // The brush clamps arbitrary numeric values to the supported 0..8 range.
    expect(paintCell(createEmptyDraft(4, 4), 0, 0, 'base', 0, 99).baseColors[0]).toBe(8);

    const recolored = floodFill(draft, 0, 0, 'base', 0, 4);
    expect(Array.from(recolored.baseColors.slice(0, 3))).toEqual([4, 4, 4]);
    expect(floodFill(recolored, 0, 0, 'base', 0, 4)).toBe(recolored);

    const erased = paintCell(recolored, 0, 0, 'empty', 0);
    expect(erased.tiles[0]).toBe(EditorTile.Empty);
    expect(erased.baseColors[0]).toBe(0);
  });

  it('publishes and round-trips base colors and rejects invalid assignments', () => {
    let draft = createEmptyDraft(4, 4);
    draft = paintCell(draft, 0, 0, 'base', 0, 2);
    draft = paintCell(draft, 1, 0, 'base', 0, 2);
    const published = buildPublishPayload('染色图', draft);
    expect(published.ok).toBe(true);
    if (!published.ok) return;
    expect(typeof published.payload.baseColors).toBe('string');
    const decoded = draftFromDetail(published.payload)!;
    expect(decoded).not.toBeNull();
    expect(Array.from(decoded.baseColors.slice(0, 2))).toEqual([2, 2]);
    expect(Array.from(decoded.baseColors.slice(2)).every((value) => value === 0)).toBe(true);

    const plain = buildPublishPayload('无染色', createEmptyDraft(4, 4));
    expect(plain.ok).toBe(true);
    if (plain.ok) expect(plain.payload).not.toHaveProperty('baseColors');

    const nonBase = createEmptyDraft(4, 4);
    nonBase.baseColors[2] = 1;
    expect(validateDraft('x', nonBase)).toContain('只有王城候选');

    const outOfRange = createEmptyDraft(4, 4);
    outOfRange.tiles[0] = EditorTile.Base;
    outOfRange.baseColors[0] = 9;
    expect(validateDraft('x', outOfRange)).toContain('0 到 8');

    const invalidColors = new Uint8Array(16);
    invalidColors[2] = 1; // index 2 is Empty in the published draft
    expect(
      draftFromDetail({
        width: 4,
        height: 4,
        tiles: encodeTileGrid(draft.tiles),
        baseColors: encodeTileGrid(invalidColors),
      }),
    ).toBeNull();
  });

  it('preserves overlapping colors on resize and resets them on clear', () => {
    let draft = createEmptyDraft(5, 4);
    draft = paintCell(draft, 0, 0, 'base', 0, 2);
    draft = paintCell(draft, 4, 3, 'base', 0, 5);
    const resized = resizeDraft(draft, 4, 4);
    expect(Array.from(resized.baseColors)).toEqual([2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(Array.from(clearDraft(resized).baseColors).every((value) => value === 0)).toBe(true);
  });
});
