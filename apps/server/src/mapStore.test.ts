import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { TileType } from '@generals/game-core';
import { decodeCityArmies, decodeTileGrid, encodeCityArmies, encodeTileGrid } from '@generals/protocol';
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

/**
 * Hand-built cityArmies text for values that the public encoder now refuses
 * (out-of-contract int16 values), so MapStore's own range checks can be tested.
 */
function rawCityArmies(cells: number, entries: Record<number, number>): string {
  const bytes = Buffer.alloc(cells * 2);
  for (const [index, value] of Object.entries(entries)) {
    bytes.writeInt16LE(value, Number(index) * 2);
  }
  return bytes.toString('base64');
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

  it('deletes a map, rejects missing ids with MAP_NOT_FOUND, and frees its name', () => {
    const store = new MapStore(null);
    const first = store.publish(payload(4, 4, undefined, '可删除'));
    const second = store.publish(payload(5, 4, undefined, '保留'));

    store.delete(first.id);
    expect(store.get(first.id)).toBeUndefined();
    expect(store.list().map((map) => map.id)).toEqual([second.id]);
    expectStoreError(() => store.delete(first.id), 'MAP_NOT_FOUND');
    expectStoreError(() => store.delete('MZZZZZZ'), 'MAP_NOT_FOUND');

    const republished = store.publish(payload(4, 4, undefined, '可删除'));
    expect(republished.id).not.toBe(first.id);
    expect(store.list()).toHaveLength(2);
  });

  it('persists owners and allows deletion only by the creator or an admin', () => {
    withTempDir((dir) => {
      const file = path.join(dir, 'maps.json');
      const store = new MapStore(file);
      const owned = store.publish(payload(4, 4, undefined, '有主地图'), 7);
      expect(owned.ownerId).toBe(7);
      expect(store.get(owned.id)!.ownerId).toBe(7);
      expect(new MapStore(file).get(owned.id)!.ownerId).toBe(7);

      expectStoreError(
        () => store.delete(owned.id, { id: 8, role: 'user' }),
        'MAP_FORBIDDEN',
      );
      expect(store.get(owned.id)).toBeDefined();

      // Legacy maps without an owner are protected from ordinary users but
      // remain manageable by administrators.
      const legacy = store.publish(payload(5, 4, undefined, '旧地图'));
      expect(legacy.ownerId).toBeNull();
      expectStoreError(
        () => store.delete(legacy.id, { id: 7, role: 'user' }),
        'MAP_FORBIDDEN',
      );
      store.delete(legacy.id, { id: 99, role: 'admin' });
      expect(store.get(legacy.id)).toBeUndefined();

      store.delete(owned.id, { id: 7, role: 'user' });
      expect(store.get(owned.id)).toBeUndefined();
      expectStoreError(
        () => store.delete('MZZZZZZ', { id: 99, role: 'admin' }),
        'MAP_NOT_FOUND',
      );

      const moderated = store.publish(payload(6, 4, undefined, '管理员可删'), 12);
      store.delete(moderated.id, { id: 99, role: 'admin' });
      expect(store.get(moderated.id)).toBeUndefined();

      const persisted = new MapStore(file);
      expect(persisted.list()).toEqual([]);
    });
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

  it('accepts Ocean, Neutral and Base as valid terrain, and the full 128x128 size', () => {
    const store = new MapStore(null);
    const ocean = store.publish(
      payload(4, 4, (grid) => {
        grid.terrain.fill(TileType.Ocean);
        grid.terrain[0] = TileType.Empty;
        grid.terrain[1] = TileType.Base;
        grid.terrain[2] = TileType.City;
        grid.terrain[3] = TileType.Neutral;
        grid.armies[2] = 20;
        grid.armies[3] = -3;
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

  it('stores signed initial armies for City and Neutral tiles in the shared int16 array', () => {
    const store = new MapStore(null);
    const summary = store.publish(
      payload(4, 4, (grid) => {
        grid.terrain[0] = TileType.Base;
        grid.terrain[1] = TileType.Base;
        grid.terrain[2] = TileType.City;
        grid.terrain[3] = TileType.City;
        grid.terrain[4] = TileType.Neutral;
        grid.terrain[5] = TileType.Neutral;
        grid.terrain[6] = TileType.Neutral;
        grid.terrain[7] = TileType.Neutral;
        grid.armies[2] = -5;
        grid.armies[3] = 0; // City 0 still means the default roll.
        grid.armies[4] = -9999;
        grid.armies[5] = 0; // Neutral 0 is a real zero garrison.
        grid.armies[6] = 7;
        grid.armies[7] = 9999;
      }, '带符号初始兵力'),
    );
    const detail = store.get(summary.id)!;
    const decoded = decodeCityArmies(detail.cityArmies, 16)!;
    expect(Array.from(decoded.slice(0, 8))).toEqual([0, 0, -5, 0, -9999, 0, 7, 9999]);

    // Legacy 0..9999 payloads are byte-for-byte the same encoding.
    const legacy = store.publish(
      payload(4, 4, (grid) => {
        grid.terrain[0] = TileType.City;
        grid.terrain[1] = TileType.City;
        grid.armies[0] = 45;
        grid.armies[1] = 9999;
      }, '旧正数城兵'),
    );
    expect(store.get(legacy.id)!.cityArmies).toBe(
      encodeCityArmies(new Int32Array([45, 9999, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])),
    );
    // A hand-written legacy record ('Dyc=' is 9999 in both uint16 and int16)
    // reloads unchanged.
    expect(Array.from(decodeCityArmies('Dyc=', 1)!)).toEqual([9999]);

    // Negative values round-trip through disk persistence as well.
    withTempDir((dir) => {
      const file = path.join(dir, 'signed.json');
      const writer = new MapStore(file);
      const first = writer.publish(
        payload(4, 4, (grid) => {
          grid.terrain[3] = TileType.Neutral;
          grid.terrain[4] = TileType.City;
          grid.armies[3] = -12;
          grid.armies[4] = -34;
        }, '负兵持久化'),
      );
      const reader = new MapStore(file);
      expect(reader.get(first.id)).toEqual(writer.get(first.id));
      expect(Array.from(decodeCityArmies(reader.get(first.id)!.cityArmies, 16)!.slice(3, 5))).toEqual([
        -12, -34,
      ]);
    });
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
    // Nibble 0 (Unknown) and 7 are not valid stored terrain values.
    const unknownTerrain = new Uint8Array(16).fill(TileType.Empty);
    unknownTerrain[0] = TileType.Unknown;
    expectStoreError(
      () => store.publish({ ...base, tiles: encodeTileGrid(unknownTerrain) }),
      'MAP_INVALID',
    );
    const sevenTerrain = new Uint8Array(16).fill(TileType.Empty);
    sevenTerrain[0] = 7;
    expectStoreError(() => store.publish({ ...base, tiles: encodeTileGrid(sevenTerrain) }), 'MAP_INVALID');
    // Neutral is not a throne candidate or fallback capital: one Empty tile and
    // two Neutral garrisons still leave only one standable cell.
    expectStoreError(
      () =>
        store.publish(
          payload(4, 4, (grid) => {
            grid.terrain.fill(TileType.Mountain);
            grid.terrain[0] = TileType.Empty;
            grid.terrain[1] = TileType.Neutral;
            grid.terrain[2] = TileType.Neutral;
          }),
        ),
      'MAP_INVALID',
    );

    // Initial army validation: non-City/Neutral non-zero (negative counts too),
    // too large, and wrong byte length.
    expectStoreError(
      () => store.publish(payload(4, 4, (grid) => { grid.armies[0] = 5; })),
      'MAP_INVALID',
    );
    expectStoreError(
      () => store.publish(payload(4, 4, (grid) => { grid.armies[0] = -5; })),
      'MAP_INVALID',
    );
    // Out-of-range int16 values: writeInt16LE accepts ±10_000, the map contract does not.
    const tooLarge = payload(4, 4, (grid) => {
      grid.terrain[0] = TileType.City;
    });
    expectStoreError(
      () => store.publish({ ...tooLarge, cityArmies: rawCityArmies(16, { 0: 10_000 }) }),
      'MAP_INVALID',
    );
    const tooSmall = payload(4, 4, (grid) => {
      grid.terrain[0] = TileType.Neutral;
    });
    expectStoreError(
      () => store.publish({ ...tooSmall, cityArmies: rawCityArmies(16, { 0: -10_000 }) }),
      'MAP_INVALID',
    );
    // The inclusive bounds are accepted for both City and Neutral.
    const bounds = payload(4, 4, (grid) => {
      grid.terrain[0] = TileType.City;
      grid.terrain[1] = TileType.Neutral;
      grid.terrain[2] = TileType.Neutral;
      grid.armies[0] = -9999;
      grid.armies[1] = 9999;
      grid.armies[2] = -9999;
    });
    const boundStore = new MapStore(null);
    const boundSummary = boundStore.publish(bounds);
    expect(Array.from(decodeCityArmies(boundStore.get(boundSummary.id)!.cityArmies, 16)!.slice(0, 3))).toEqual([
      -9999, 9999, -9999,
    ]);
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

  it('stores spawn-point color groups, persists them, and rejects invalid color data', () => {
    withTempDir((dir) => {
      const file = path.join(dir, 'maps.json');
      const store = new MapStore(file);
      const grid = emptyGrid(4, 4);
      grid.terrain[0] = TileType.Base;
      grid.terrain[1] = TileType.Base;
      const tiles = encodeTileGrid(grid.terrain);
      const colors = new Uint8Array(16);
      colors[0] = 1;
      colors[1] = 2;
      const colored = store.publish({
        name: '染色出生点',
        width: 4,
        height: 4,
        tiles,
        baseColors: encodeTileGrid(colors),
      });
      const reloaded = new MapStore(file);
      const detail = reloaded.get(colored.id)!;
      expect(detail.baseColors).toBeTypeOf('string');
      expect(Array.from(decodeTileGrid(detail.baseColors!, 16).slice(0, 2))).toEqual([1, 2]);

      const badColor = new Uint8Array(16);
      badColor[0] = 9;
      expectStoreError(
        () => store.publish({ name: '颜色越界', width: 4, height: 4, tiles, baseColors: encodeTileGrid(badColor) }),
        'MAP_INVALID',
      );
      const nonBase = new Uint8Array(16);
      nonBase[2] = 1;
      expectStoreError(
        () => store.publish({ name: '非王城染色', width: 4, height: 4, tiles, baseColors: encodeTileGrid(nonBase) }),
        'MAP_INVALID',
      );
      expectStoreError(
        () => store.publish({ name: '坏颜色', width: 4, height: 4, tiles, baseColors: '!!!!' }),
        'MAP_INVALID',
      );
      expectStoreError(
        () => store.publish({ name: '长颜色', width: 4, height: 4, tiles, baseColors: 'A'.repeat(30_001) }),
        'MAP_INVALID',
      );
      const zero = store.publish({ name: '零颜色', width: 4, height: 4, tiles, baseColors: encodeTileGrid(new Uint8Array(16)) });
      expect(store.get(zero.id)).not.toHaveProperty('baseColors');
    });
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

  it('persists deletions across reloads', () => {
    withTempDir((dir) => {
      const file = path.join(dir, 'maps.json');
      const store = new MapStore(file);
      const kept = store.publish(payload(4, 4, undefined, '保留地图'));
      const removed = store.publish(payload(5, 4, undefined, '删除地图'));

      store.delete(removed.id);
      expect(store.get(removed.id)).toBeUndefined();
      expect(store.list().map((entry) => entry.id)).toEqual([kept.id]);
      const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as { maps: Array<{ id: string }> };
      expect(raw.maps.map((entry) => entry.id)).toEqual([kept.id]);

      const reloaded = new MapStore(file);
      expect(reloaded.list().map((entry) => entry.id)).toEqual([kept.id]);
      expect(reloaded.get(removed.id)).toBeUndefined();
      expectStoreError(() => reloaded.delete(removed.id), 'MAP_NOT_FOUND');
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
