import { describe, expect, it } from 'vitest';
import { encodeTileGrid } from '@generals/protocol';
import { EditorTile, createEmptyDraft, paintCell, type EditorTileCode } from '../editor/mapEditor.js';
import {
  decodeDraftPreview,
  decodeMapPreview,
  projectPreviewTile,
} from './MapPreview.js';

describe('map preview spawn colors', () => {
  it('summarizes colored and ungrouped draft candidates', () => {
    let draft = createEmptyDraft(4, 4);
    draft = paintCell(draft, 0, 0, 'base', 0, 1);
    draft = paintCell(draft, 1, 0, 'base', 0, 1);
    draft = paintCell(draft, 2, 0, 'base', 0, 2);
    const decoded = decodeDraftPreview(draft)!;
    expect(decoded.stats.base).toBe(3);
    expect(decoded.stats.baseUncolored).toBe(0);
    expect(decoded.stats.baseGroups).toEqual([
      { color: 1, count: 2 },
      { color: 2, count: 1 },
    ]);
    expect(Array.from(decoded.baseColors.slice(0, 3))).toEqual([1, 1, 2]);
  });

  it('decodes published baseColors and rejects colors on non-candidate tiles', () => {
    const tiles = new Uint8Array(16).fill(EditorTile.Empty);
    tiles[0] = EditorTile.Base;
    tiles[1] = EditorTile.Base;
    const colors = new Uint8Array(16);
    colors[0] = 2;
    const detail = {
      width: 4,
      height: 4,
      tiles: encodeTileGrid(tiles),
      baseColors: encodeTileGrid(colors),
    };
    const decoded = decodeMapPreview(detail)!;
    expect(decoded.stats.base).toBe(2);
    expect(decoded.stats.baseUncolored).toBe(1);
    expect(decoded.stats.baseGroups).toEqual([{ color: 2, count: 1 }]);

    const bad = new Uint8Array(16);
    bad[2] = 1; // empty land, not a Base candidate
    expect(decodeMapPreview({ ...detail, baseColors: encodeTileGrid(bad) })).toBeNull();
  });

  it('hides every candidate Base position and group color in the public projection', () => {
    const tiles = new Uint8Array(16).fill(EditorTile.Empty);
    tiles[0] = EditorTile.Base;
    tiles[1] = EditorTile.Base;
    tiles[2] = EditorTile.City;
    tiles[3] = EditorTile.Mountain;
    const projected = Array.from(tiles, (tile) => projectPreviewTile('public', tile as EditorTileCode));
    expect(projected[0]).toBe(EditorTile.Empty);
    expect(projected[1]).toBe(EditorTile.Empty);
    expect(projected[2]).toBe(EditorTile.City);
    expect(projected[3]).toBe(EditorTile.Mountain);
    // Library/editor projection still shows the candidate and its group color.
    expect(projectPreviewTile('library', EditorTile.Base)).toBe(EditorTile.Base);
  });
});
