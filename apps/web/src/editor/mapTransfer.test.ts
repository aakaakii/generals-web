import { describe, expect, it } from 'vitest';
import {
  EditorTile,
  createEmptyDraft,
  paintCell,
  type MapDraft,
} from './mapEditor.js';
import {
  buildMapAgentPrompt,
  exportMapDocument,
  parseMapDocument,
  type MapTransferDocument,
} from './mapTransfer.js';

function sampleDraft(): MapDraft {
  let draft = createEmptyDraft(6, 5);
  draft = paintCell(draft, 0, 0, 'mountain');
  draft = paintCell(draft, 1, 0, 'city', 73);
  draft = paintCell(draft, 2, 0, 'base', 0, 2);
  draft = paintCell(draft, 3, 0, 'ocean');
  draft = paintCell(draft, 4, 0, 'neutral', -8);
  draft = paintCell(draft, 5, 0, 'neutral', 0);
  draft = paintCell(draft, 4, 4, 'city', -25);
  return draft;
}

function documentObject(draft: MapDraft = sampleDraft()): MapTransferDocument {
  return JSON.parse(exportMapDocument('前线', draft)) as MapTransferDocument;
}

function parseEdited(edit: (doc: Record<string, unknown>) => void): ReturnType<typeof parseMapDocument> {
  const doc = documentObject() as unknown as Record<string, unknown>;
  edit(doc);
  return parseMapDocument(JSON.stringify(doc));
}

describe('map transfer documents', () => {
  it('exports a pretty JSON document with the fixed legend, equal rows, and row-major armies', () => {
    const draft = sampleDraft();
    const text = exportMapDocument('前线', draft);
    expect(text).toContain('\n  "format": "generals-map"');
    const doc = JSON.parse(text) as MapTransferDocument;
    expect(doc.format).toBe('generals-map');
    expect(doc.version).toBe(1);
    expect(doc.name).toBe('前线');
    expect([doc.width, doc.height]).toEqual([6, 5]);
    expect(doc.legend).toEqual({
      '.': '空地',
      '^': '山',
      C: '城',
      B: '王城候选',
      '~': '海洋',
      N: '中立兵力',
    });
    expect(doc.rows).toEqual([
      '^CB~NN',
      '......',
      '......',
      '......',
      '....C.',
    ]);
    expect(doc.rows.every((row) => row.length === 6)).toBe(true);
    expect(doc.armies).toEqual([
      { x: 1, y: 0, army: 73 },
      { x: 4, y: 0, army: -8 },
      { x: 5, y: 0, army: 0 },
      { x: 4, y: 4, army: -25 },
    ]);
    expect(doc.baseColors).toEqual([{ x: 2, y: 0, color: 2 }]);
  });

  it('round-trips export, parse, and export exactly', () => {
    const draft = sampleDraft();
    const text = exportMapDocument('  带空格的名字  ', draft);
    const parsed = parseMapDocument(text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.name).toBe('  带空格的名字  ');
    expect(parsed.draft.width).toBe(draft.width);
    expect(parsed.draft.height).toBe(draft.height);
    expect(Array.from(parsed.draft.tiles)).toEqual(Array.from(draft.tiles));
    expect(Array.from(parsed.draft.cityArmies)).toEqual(Array.from(draft.cityArmies));
    expect(Array.from(parsed.draft.baseColors)).toEqual(Array.from(draft.baseColors));
    expect(exportMapDocument(parsed.name, parsed.draft)).toBe(text);
  });

  it('defaults City to 45 and Neutral to 0 when armies is omitted', () => {
    const doc = documentObject();
    delete (doc as Partial<MapTransferDocument>).armies;
    const parsed = parseMapDocument(JSON.stringify(doc));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const width = parsed.draft.width;
    expect(parsed.draft.tiles[1]).toBe(EditorTile.City);
    expect(parsed.draft.cityArmies[1]).toBe(45);
    expect(parsed.draft.cityArmies[4]).toBe(0);
    expect(parsed.draft.cityArmies[5]).toBe(0);
    expect(parsed.draft.cityArmies[4 * width + 4]).toBe(45);
  });

  it('fills omitted entries from the same defaults when armies is present', () => {
    const doc = documentObject();
    doc.armies = [{ x: 4, y: 0, army: -12 }];
    const parsed = parseMapDocument(JSON.stringify(doc));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.draft.cityArmies[1]).toBe(45);
    expect(parsed.draft.cityArmies[4]).toBe(-12);
    expect(parsed.draft.cityArmies[4 * 6 + 4]).toBe(45);
  });

  it('rejects malformed JSON, wrong contract fields, bad rows, and invalid symbols', () => {
    expect(parseMapDocument('{').ok).toBe(false);
    expect(parseMapDocument('[]').ok).toBe(false);
    expect(parseEdited((doc) => { doc.format = 'other'; }).ok).toBe(false);
    expect(parseEdited((doc) => { doc.version = 2; }).ok).toBe(false);
    expect(parseEdited((doc) => { doc.name = 3; }).ok).toBe(false);
    expect(parseEdited((doc) => { doc.width = 3; }).ok).toBe(false);
    expect(parseEdited((doc) => { doc.height = 129; }).ok).toBe(false);
    expect(parseEdited((doc) => { doc.width = 4.5; }).ok).toBe(false);
    expect(parseEdited((doc) => { delete doc.legend; }).ok).toBe(false);
    expect(parseEdited((doc) => { (doc.legend as Record<string, string>)['?'] = '未知'; }).ok).toBe(false);
    expect(parseEdited((doc) => { doc.rows = ['......']; }).ok).toBe(false);
    expect(parseEdited((doc) => { (doc.rows as string[])[0] = 'C'; }).ok).toBe(false);
    expect(parseEdited((doc) => { (doc.rows as string[])[0] = '?CB~NN'; }).ok).toBe(false);
  });

  it('validates army bounds, City/Neutral rules, target terrain, duplicates, and standable cells', () => {
    expect(parseEdited((doc) => { (doc.armies as Array<{ army: number }>)[0].army = 10000; }).ok).toBe(false);
    expect(parseEdited((doc) => { (doc.armies as Array<{ army: number }>)[0].army = -10000; }).ok).toBe(false);
    expect(parseEdited((doc) => { (doc.armies as Array<{ army: number }>)[0].army = 1.5; }).ok).toBe(false);
    expect(parseEdited((doc) => { (doc.armies as Array<{ army: number }>)[0].army = 0; }).ok).toBe(false);
    expect(parseEdited((doc) => { doc.armies = [{ x: 0, y: 0, army: 1 }]; }).ok).toBe(false);
    expect(parseEdited((doc) => { doc.armies = [{ x: 1, y: 0, army: 1 }, { x: 1, y: 0, army: 2 }]; }).ok).toBe(false);
    expect(parseEdited((doc) => { doc.armies = [{ x: 6, y: 0, army: 1 }]; }).ok).toBe(false);
    expect(parseEdited((doc) => { doc.armies = [{ x: 1, y: 0, army: 0 }]; }).ok).toBe(false);
    expect(parseEdited((doc) => {
      doc.rows = ['^CCCCC', 'CCCCCC', 'CCCCCC', 'CCCCCC', 'CCCCCC'];
      doc.armies = [];
    }).ok).toBe(false);
  });

  it('accepts legacy documents without baseColors and defaults every candidate to ungrouped', () => {
    const doc = documentObject();
    delete (doc as Partial<MapTransferDocument>).baseColors;
    const parsed = parseMapDocument(JSON.stringify(doc));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(Array.from(parsed.draft.baseColors).every((color) => color === 0)).toBe(true);
  });

  it('validates baseColors bounds, duplicates, colors, and target terrain', () => {
    expect(parseEdited((doc) => { (doc as Record<string, unknown>).baseColors = 'x'; }).ok).toBe(false);
    expect(parseEdited((doc) => { (doc.baseColors as Array<{ color: number }>)[0]!.color = 0; }).ok).toBe(false);
    expect(parseEdited((doc) => { (doc.baseColors as Array<{ color: number }>)[0]!.color = 9; }).ok).toBe(false);
    expect(parseEdited((doc) => { (doc.baseColors as Array<{ color: number }>)[0]!.color = 1.5; }).ok).toBe(false);
    expect(parseEdited((doc) => { (doc.baseColors as Array<{ x: number; y: number }>)[0]!.x = 0; }).ok).toBe(false);
    expect(parseEdited((doc) => { (doc.baseColors as Array<{ x: number; y: number }>)[0]!.x = 9; }).ok).toBe(false);
    expect(parseEdited((doc) => { doc.baseColors = [{ x: 2, y: 0, color: 1 }, { x: 2, y: 0, color: 2 }]; }).ok).toBe(false);
  });

  it('always returns the strict blank agent prompt with corrected ocean semantics', () => {
    const blank = buildMapAgentPrompt();
    expect(blank).toContain('只输出一个合法 JSON 对象');
    expect(blank).toContain('不要输出 Markdown 代码块');
    expect(blank).toContain('王城候选');
    expect(blank).toContain('baseColors');
    expect(blank).toContain('同色');
    expect(blank).toContain('最多同时选中 1 个');
    expect(blank).toContain('海洋，是本作自定义地形而非官方地形');
    expect(blank).toContain('每回合损失 1 兵力');
    expect(blank).toContain('恢复为未占领的海洋（不是普通空地）');
    expect(blank).toContain('不会自然增长');
    expect(blank).toContain('可为负');
    expect(blank).toContain('空白模板');
    expect(blank).toContain('"format": "generals-map"');
    expect(blank).not.toContain('当前地图 JSON');

    const invokeWithLegacyInput = buildMapAgentPrompt as unknown as (input: {
      name: string;
      draft: MapDraft;
    }) => string;
    expect(invokeWithLegacyInput({ name: '前线', draft: sampleDraft() })).toBe(blank);
    expect(blank).not.toContain('前线');

    const templateStart = blank.indexOf('{', blank.indexOf('空白模板'));
    expect(templateStart).toBeGreaterThanOrEqual(0);
    const template = JSON.parse(blank.slice(templateStart)) as MapTransferDocument;
    expect(template.width).toBe(16);
    expect(template.height).toBe(12);
    expect(template.rows).toHaveLength(12);
    expect(template.baseColors).toEqual([]);
  });
});


