import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { TileType } from '@generals/game-core';
import { encodeCityArmies, encodeTileGrid } from '@generals/protocol';
import { MAP_STORE_LIMIT, MapStore, MapStoreError, type PublishMapPayload } from './mapStore.js';

function emptyGrid(width: number, height: number): { terrain: Uint8Array; armies: Int32Array } {
  return {
    terrain: new Uint8Array(width * height).fill(TileType.Empty),
    armies: new Int32Array(width * height),
  };
}

function payload(
  width: number,
  height: number,
  edit?: (grid: { terrain: Uint8Array; armies: Int32Array }) => void,
  name = '测试地图',
): PublishMapPayload {
  const grid = emptyGrid(width, height);
  edit?.(grid);
  return {
    name,
    width,
    height,
    tiles: encodeTileGrid(grid.terrain),
    cityArmies: encodeCityArmies(grid.armies),
  };
}

function expectStoreError(fn: () => unknown, code: string): MapStoreError {
  let caught: unknown;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(MapStoreError);
  expect((caught as MapStoreError).code).toBe(code);
  return caught as MapStoreError;
}

function withTempDir(run: (dir: string) => void): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'generals-map-store-'));
  try {
    run(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe('MapStore publishing and lookup', () => {
  it('publishes a validated map, lists newest first, and returns detail copies', () => {
    const store = new MapStore(null);
    const first = store.publish(payload(4, 4, undefined, '  第一张  '));
    const second = store.publish(payload(5, 4, undefined, '第二张'));

    expect(first.id).toMatch(/^M[A-Z0-9]{6}$/);
    expect(second.id).toMatch(/^M[A-Z0-9]{6}$/);
    expect(first.id).not.toBe(second.id);
    expect(first.name).toBe('第一张');
    expect(first.width).toBe(4);
    expect(first.height).toBe(4);
    expect(typeof first.updatedAt).toBe('number');

    expect(store.list().map((summary) => summary.id)).toEqual([second.id, first.id]);
    const detail = store.get(first.id)!;
    expect(detail).toMatchObject({ id: first.id, name: '第一张', width: 4, height: 4 });
    expect(detail).not.toHaveProperty('cityArmies');
    detail.name = 'mutated outside';
    expect(store.get(first.id)!.name).toBe('第一张');
    expect(store.get('MZZZZZZ')).toBeUndefined();
  });

  it('keeps the store in memory only when filePath is null', () => {
    const store = new MapStore(null);
    store.publish(payload(4, 4));
    expect(store.list()).toHaveLength(1);
    expect(new MapStore(null).list()).toEqual([]);
  });

  it('rejects a duplicate trimmed name, allows a renamed publish, and persists the accepted map', () => {
    withTempDir((dir) => {
      const file = path.join(dir, 'maps.json');
      const store = new MapStore(file);
      const first = store.publish(payload(4, 4, undefined, '  同名图  '));

      let caught: unknown;
      try {
        store.publish(payload(5, 4, undefined, '同名图'));
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(MapStoreError);
      expect((caught as MapStoreError).code).toBe('MAP_NAME_TAKEN');
      expect((caught as MapStoreError).message).toBe('已有同名地图，请换个名称后再发布');
      expect(store.list().map((map) => map.id)).toEqual([first.id]);
      expect(store.get(first.id)!.width).toBe(4);

      // Changing the name publishes a separate map; the original is untouched.
      const renamed = store.publish(payload(5, 4, undefined, '同名图·改'));
      expect(renamed.id).not.toBe(first.id);
      expect(store.list()).toHaveLength(2);
      expect(store.get(first.id)!.width).toBe(4);
      expect(store.get(renamed.id)).toMatchObject({ name: '同名图·改', width: 5, height: 4 });

      const reloaded = new MapStore(file);
      expect(reloaded.list()).toHaveLength(2);
      expect(reloaded.list().map((map) => map.name).sort()).toEqual(['同名图', '同名图·改'].sort());
      expect(reloaded.list().map((map) => map.id).sort()).toEqual([first.id, renamed.id].sort());
      // The duplicate attempt never reached disk.
      const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as { maps: Array<{ name: string }> };
      expect(raw.maps.map((map) => map.name).sort()).toEqual(['同名图', '同名图·改'].sort());
    });
  });

  it('round-trips custom city armies and reports zero as absent', () => {
    const store = new MapStore(null);
    const withArmies = store.publish(
      payload(4, 4, (grid) => {
        grid.terrain[0] = TileType.City;
        grid.terrain[1] = TileType.City;
        grid.armies[0] = 45;
        grid.armies[1] = 9999;
      }, '城兵地图'),
    );
    const detail = store.get(withArmies.id)!;
    expect(detail.cityArmies).toBeDefined();
    expect(encodeCityArmies(new Int32Array([45, 9999, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe(
      detail.cityArmies,
    );

    const zeros = store.publish(
      payload(4, 4, (grid) => {
        grid.terrain[0] = TileType.City;
        grid.armies[0] = 0;
      }, '零城兵'),
    );
    expect(store.get(zeros.id)).not.toHaveProperty('cityArmies');
    const omitted = store.publish({
      name: '省略城兵',
      width: 4,
      height: 4,
      tiles: encodeTileGrid(new Uint8Array(16).fill(TileType.Empty)),
    });
    expect(store.get(omitted.id)).not.toHaveProperty('cityArmies');
    expect(store.get(omitted.id)!.cityArmies).toBeUndefined();
  });

  it('accepts Ocean and Base as valid terrain, and the full 128x128 size', () => {
    const store = new MapStore(null);
    const ocean = store.publish(
      payload(4, 4, (grid) => {
        grid.terrain.fill(TileType.Ocean);
        grid.terrain[0] = TileType.Empty;
        grid.terrain[1] = TileType.Base;
        grid.terrain[2] = TileType.City;
        grid.armies[2] = 20;
      }),
    );
    expect(store.get(ocean.id)!.width).toBe(4);

    const large = store.publish({
      name: '128²',
      width: 128,
      height: 128,
      tiles: encodeTileGrid(new Uint8Array(128 * 128).fill(TileType.Empty)),
    });
    expect(large).toMatchObject({ width: 128, height: 128 });
    expect(store.get(large.id)!.tiles.length).toBeLessThanOrEqual(30_000);
  });

  it('rejects invalid names, sizes, terrain, base64, and city armies', () => {
    const store = new MapStore(null);
    const base = payload(4, 4);
    expectStoreError(() => store.publish({ ...base, name: '   ' }), 'MAP_INVALID');
    expectStoreError(() => store.publish({ ...base, name: 'x'.repeat(33) }), 'MAP_INVALID');
    expectStoreError(() => store.publish({ ...base, width: 3 }), 'MAP_INVALID');
    expectStoreError(() => store.publish({ ...base, width: 129 }), 'MAP_INVALID');
    expectStoreError(() => store.publish({ ...base, height: 4.5 }), 'MAP_INVALID');
    expectStoreError(() => store.publish({ ...base, tiles: '' }), 'MAP_INVALID');
    expectStoreError(() => store.publish({ ...base, tiles: '!!!!' }), 'MAP_INVALID');
    expectStoreError(() => store.publish({ ...base, tiles: 'AAAA' }), 'MAP_INVALID');
    expectStoreError(() => store.publish({ ...base, tiles: 'A'.repeat(30_001) }), 'MAP_INVALID');
    expectStoreError(() => store.publish({ ...base, cityArmies: 'B'.repeat(60_001) }), 'MAP_INVALID');
    // Only one standable tile after Mountains/Ocean/Cities are discounted.
    expectStoreError(
      () =>
        store.publish(
          payload(4, 4, (grid) => {
            grid.terrain.fill(TileType.Mountain);
            grid.terrain[0] = TileType.Empty;
            grid.terrain[1] = TileType.City;
            grid.terrain[2] = TileType.Ocean;
          }),
        ),
      'MAP_INVALID',
    );
    // Nibble 0 (Unknown) and 6 are not valid stored terrain values.
    const unknownTerrain = new Uint8Array(16).fill(TileType.Empty);
    unknownTerrain[0] = TileType.Unknown;
    expectStoreError(
      () => store.publish({ ...base, tiles: encodeTileGrid(unknownTerrain) }),
      'MAP_INVALID',
    );
    const sixTerrain = new Uint8Array(16).fill(TileType.Empty);
    sixTerrain[0] = 6;
    expectStoreError(() => store.publish({ ...base, tiles: encodeTileGrid(sixTerrain) }), 'MAP_INVALID');

    // City army validation: non-city non-zero, too large, and wrong byte length.
    expectStoreError(
      () => store.publish(payload(4, 4, (grid) => { grid.armies[0] = 5; })),
      'MAP_INVALID',
    );
    expectStoreError(
      () =>
        store.publish(
          payload(4, 4, (grid) => {
            grid.terrain[0] = TileType.City;
            grid.armies[0] = 10_000;
          }),
        ),
      'MAP_INVALID',
    );
    expectStoreError(
      () => store.publish({ ...base, cityArmies: encodeCityArmies(new Int32Array(15).fill(1)) }),
      'MAP_INVALID',
    );
    // Two throne candidates are enough even with no Empty tiles.
    const twoBases = store.publish(
      payload(4, 4, (grid) => {
        grid.terrain.fill(TileType.Mountain);
        grid.terrain[0] = TileType.Base;
        grid.terrain[1] = TileType.Base;
      }),
    );
    expect(twoBases.id).toMatch(/^M/);
    expect(store.list()).toHaveLength(1);
  });

  it('caps the library at 200 maps', () => {
    const store = new MapStore(null);
    for (let i = 0; i < MAP_STORE_LIMIT; i += 1) {
      store.publish(payload(4, 4, undefined, `地图 ${i}`));
    }
    expect(store.list()).toHaveLength(200);
    expectStoreError(() => store.publish(payload(4, 4, undefined, '第 201 张')), 'MAP_LIMIT');
    expect(store.list()).toHaveLength(200);
  });
});

describe('MapStore persistence', () => {
  it('writes atomically, reloads from disk, and keeps appending across instances', () => {
    withTempDir((dir) => {
      const file = path.join(dir, 'nested', 'maps.json');
      const store = new MapStore(file);
      const first = store.publish(
        payload(4, 4, (grid) => {
          grid.terrain[0] = TileType.City;
          grid.armies[0] = 45;
        }, '持久地图'),
      );
      expect(fs.existsSync(file)).toBe(true);
      expect(fs.readdirSync(path.dirname(file))).toEqual(['maps.json']);
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      expect(raw.version).toBe(1);
      expect(raw.maps).toHaveLength(1);

      const reloaded = new MapStore(file);
      expect(reloaded.list()).toEqual(store.list());
      expect(reloaded.get(first.id)).toEqual(store.get(first.id));

      const second = reloaded.publish(payload(6, 5, undefined, '第二张'));
      const third = new MapStore(file);
      expect(third.list().map((entry) => entry.id).sort()).toEqual([first.id, second.id].sort());
      expect(third.get(second.id)).toMatchObject({ name: '第二张', width: 6, height: 5 });
      // No temp files survive a successful atomic rename.
      expect(fs.readdirSync(path.dirname(file)).filter((name) => name.endsWith('.tmp'))).toEqual([]);
    });
  });

  it('tolerates corrupt files and skips only the invalid entries', () => {
    withTempDir((dir) => {
      const broken = path.join(dir, 'broken.json');
      fs.writeFileSync(broken, '{not json', 'utf8');
      const empty = new MapStore(broken);
      expect(empty.list()).toEqual([]);
      const recovered = empty.publish(payload(4, 4, undefined, '恢复后'));
      expect(new MapStore(broken).list().map((entry) => entry.id)).toEqual([recovered.id]);

      const file = path.join(dir, 'partial.json');
      const store = new MapStore(file);
      const good = store.publish(payload(4, 4, undefined, '好地图'));
      const validRecord = store.get(good.id)!;
      fs.writeFileSync(
        file,
        JSON.stringify({
          version: 1,
          maps: [
            validRecord,
            { id: 'BROKEN', name: '坏编号' },
            { id: 'MABC123', name: '坏地形', width: 4, height: 4, tiles: '!!!!', updatedAt: 1 },
            null,
          ],
        }),
        'utf8',
      );
      const reloaded = new MapStore(file);
      expect(reloaded.list().map((entry) => entry.id)).toEqual([good.id]);
      expect(reloaded.get(good.id)).toEqual(validRecord);

      fs.writeFileSync(path.join(dir, 'wrong-shape.json'), JSON.stringify({ version: 1, maps: 'nope' }), 'utf8');
      expect(new MapStore(path.join(dir, 'wrong-shape.json')).list()).toEqual([]);
    });
  });

  it('still loads historical duplicate names, then rejects new duplicates and saves a renamed map', () => {
    withTempDir((dir) => {
      const file = path.join(dir, 'history.json');
      const seed = new MapStore(null);
      const firstSummary = seed.publish(payload(4, 4, undefined, '旧地图'));
      const secondSummary = seed.publish(payload(4, 4, undefined, '另一张'));
      const firstDetail = seed.get(firstSummary.id)!;
      // Simulate a file written before duplicate-name rejection existed.
      const secondDetail = { ...seed.get(secondSummary.id)!, name: firstDetail.name };
      fs.writeFileSync(
        file,
        JSON.stringify({
          version: 1,
          maps: [firstDetail, secondDetail, { id: 'BROKEN', name: '坏记录' }],
        }),
        'utf8',
      );

      const loaded = new MapStore(file);
      expect(loaded.list().map((entry) => entry.id).sort()).toEqual(
        [firstDetail.id, secondDetail.id].sort(),
      );
      expect(loaded.list().every((entry) => entry.name === '旧地图')).toBe(true);
      expectStoreError(() => loaded.publish(payload(4, 4, undefined, '旧地图')), 'MAP_NAME_TAKEN');
      expect(loaded.list()).toHaveLength(2);

      const renamed = loaded.publish(payload(4, 4, undefined, '新名字'));
      expect(renamed.name).toBe('新名字');
      const reloaded = new MapStore(file);
      expect(reloaded.list().map((entry) => entry.id).sort()).toEqual(
        [firstDetail.id, secondDetail.id, renamed.id].sort(),
      );
    });
  });
});
