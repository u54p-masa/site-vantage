// 索引のキャッシュの renderer の側(詳細設計 §65.5。単体試験仕様 test-unit/model-physics.yml)。本体とバイト列の往復と鍵の組み立てを値で、main の口は偽の bridge で試す。
import { describe, expect, it, vi } from 'vitest';
import { parsePhysicsIndexKey, type PhysicsKeyCloud } from '../../../src/shared/model-physics.ts';
import { ok } from '../../../src/shared/result.ts';
import { PhysicsIndexCache, decodeIndex, encodeIndex, physicsIndexKey, type PhysicsKeyInput } from '../../../src/renderer/physics/index-cache.ts';
import type { BitmapIndex, OccupancyIndex, PointsIndex } from '../../../src/renderer/physics/occupancy-index.ts';

const CLOUD: PhysicsKeyCloud = { datasetId: 3, points: 100, boundingBox: { min: [0, 0, 0], max: [8, 8, 8] }, firstChunkSize: 22, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], visibilityFirstChunkSize: null };
const BASE: PhysicsKeyInput = {
  mode: 'points',
  box: { center: [1, 2, 3], size: [4, 5, 6], yaw: 0.5 },
  voxel: 0.05,
  occupancyMin: 1,
  margin: 0.2,
  cell: 0.25,
  hide: [{ vertices: [[0, 0], [1, 0], [1, 1]], bottom: 0, top: 2 }],
  clouds: [CLOUD],
};
const KEY = physicsIndexKey(BASE);

const INDEX: PointsIndex = {
  kind: 'points',
  origin: KEY.box.center,
  box: KEY.box,
  margin: KEY.margin,
  grid: { min: [-1.5, -2, -0.25], cell: 0.25, nx: 3, ny: 1, nz: 1 },
  count: 5,
  cellStart: new Uint32Array([0, 2, 2, 5]),
  positions: new Float32Array([0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9]),
  unreadable: 2,
};

describe('UT-7009 索引の本体をバイト列にして戻すと同じ索引になり、崩れたバイト列は読めない', () => {
  it('a. セル 3 個・代表点 5 個・読めないノード 2 の往復', () => {
    expect(decodeIndex(encodeIndex(INDEX), KEY)).toEqual(INDEX);
  });
  it('b. 代表点 0 の索引の往復', () => {
    const empty: OccupancyIndex = { ...INDEX, count: 0, cellStart: new Uint32Array([0, 0, 0, 0]), positions: new Float32Array(0), unreadable: 0 };
    expect(decodeIndex(encodeIndex(empty), KEY)).toEqual(empty);
  });
  it('c. 末尾を 4 バイト切ったバイト列は null', () => {
    const bytes = encodeIndex(INDEX);
    expect(decodeIndex(bytes.slice(0, bytes.byteLength - 4), KEY)).toBeNull();
  });
  it('d. cellStart の末尾が代表点の数と違えば null', () => {
    const bytes = encodeIndex({ ...INDEX, cellStart: new Uint32Array([0, 2, 2, 4]) });
    expect(decodeIndex(bytes, KEY)).toBeNull();
  });
});

describe('UT-7010 鍵は条件から組み、どれか 1 つ違えば違う鍵になり、main の口を get・put で呼ぶ', () => {
  it('a. 鍵は shared の検証を通り、点群の版を含まない', () => {
    expect(parsePhysicsIndexKey(KEY)).toEqual(KEY);
    expect(JSON.stringify(KEY)).not.toContain('version');
  });
  it.each([
    ['箱の中心', { box: { ...BASE.box, center: [1, 2, 3.01] } }],
    ['3 辺', { box: { ...BASE.box, size: [4, 5, 6.5] } }],
    ['yaw', { box: { ...BASE.box, yaw: 0.6 } }],
    ['v', { voxel: 0.06 }],
    ['occupancyMin', { occupancyMin: 2 }],
    ['データセットの ID の列', { clouds: [{ ...CLOUD, datasetId: 4 }] }],
    ['立体の形', { hide: [{ vertices: [[0, 0], [1, 0], [1, 2]], bottom: 0, top: 2 }] }],
    ['points', { clouds: [{ ...CLOUD, points: 101 }] }],
    ['boundingBox', { clouds: [{ ...CLOUD, boundingBox: { min: [0, 0, 0], max: [8, 8, 9] } }] }],
    ['firstChunkSize', { clouds: [{ ...CLOUD, firstChunkSize: 23 }] }],
    ['サイトへの行列', { clouds: [{ ...CLOUD, matrix: [1, 0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0] }] }],
    ['可視性の firstChunkSize', { clouds: [{ ...CLOUD, visibilityFirstChunkSize: 22 }] }],
    ['方式', { mode: 'bitmap' }],
  ] as [string, Partial<PhysicsKeyInput>][])('b. %s だけ替えると違う鍵', (_n, change) => {
    expect(JSON.stringify(physicsIndexKey({ ...BASE, ...change }))).not.toBe(JSON.stringify(KEY));
  });
  it('c. index-get がバイト列なら索引、null なら null', async () => {
    const get = vi.fn().mockResolvedValueOnce(ok(encodeIndex(INDEX))).mockResolvedValueOnce(ok(null));
    const cache = new PhysicsIndexCache({ physicsIndexGet: get, physicsIndexPut: vi.fn(), physicsIndexDelete: vi.fn() });
    expect(await cache.read(5, KEY)).toEqual(INDEX);
    expect(await cache.read(5, KEY)).toBeNull();
    expect(get).toHaveBeenCalledWith(5, KEY);
  });
  it('d. put に鍵とバイト列が渡る', async () => {
    const put = vi.fn().mockResolvedValue(ok(true));
    const cache = new PhysicsIndexCache({ physicsIndexGet: vi.fn(), physicsIndexPut: put, physicsIndexDelete: vi.fn() });
    expect(await cache.write(5, KEY, INDEX)).toBe(true);
    expect(put.mock.calls[0]![0]).toBe(5);
    expect(put.mock.calls[0]![1]).toBe(KEY);
    expect(decodeIndex(put.mock.calls[0]![2] as ArrayBuffer, KEY)).toEqual(INDEX);
  });
});

describe('UT-7009 の分岐: 先頭が足りない・識別の違うバイト列', () => {
  it('64 バイトに満たない・識別が違えば null', () => {
    expect(decodeIndex(new ArrayBuffer(10), KEY)).toBeNull();
    const bytes = encodeIndex(INDEX);
    new DataView(bytes).setUint32(0, 0, true);
    expect(decodeIndex(bytes, KEY)).toBeNull();
  });
});

// ---- 索引の方式 bitmap(単体試験仕様 test-unit/model-physics-3.yml の索引 B1) ----

const BKEY = physicsIndexKey({ ...BASE, mode: 'bitmap' });
const B1: BitmapIndex = {
  kind: 'bitmap',
  origin: BKEY.box.center,
  box: BKEY.box,
  margin: BKEY.margin,
  grid: { min: [0, 0, 0], cell: 0.25, nx: 3, ny: 1, nz: 1 },
  count: 4,
  unreadable: 1,
  voxel: 0.05,
  cellBlock: new Int32Array([0, -1, 1]),
  // A (q 0)・E (q 4)・B (q 86 = 語 2 の位 22)・C(ブロック 1 の q 0)
  bits: new Uint32Array([(1 << 0) | (1 << 4), 0, 1 << 22, 0, 1, 0, 0, 0]),
};
const HEADER = 72;

describe('UT-7069 encodeIndex と decodeIndex は bitmap と points のどちらの索引も往復で同じ索引に戻し、版の欄は 2・方式の欄は points 0・bitmap 1', () => {
  it('a. B1(読めないノード 1)を mode bitmap の鍵で戻すと一致し、o・箱・広げた幅が鍵の値', () => {
    const back = decodeIndex(encodeIndex(B1), BKEY);
    expect(back).toEqual(B1);
    expect(back?.box).toBe(BKEY.box);
  });
  it('b. cellBlock がすべて −1・bits が空・count 0 の bitmap の往復', () => {
    const empty: BitmapIndex = { ...B1, count: 0, cellBlock: new Int32Array([-1, -1, -1]), bits: new Uint32Array(0) };
    expect(decodeIndex(encodeIndex(empty), BKEY)).toEqual(empty);
  });
  it('c. UT-7009 の a の points の索引を mode points の鍵で戻すと一致', () => {
    expect(decodeIndex(encodeIndex(INDEX), KEY)).toEqual(INDEX);
  });
  it('d. 版の欄は 2、方式の欄は bitmap 1・points 0', () => {
    const b = new DataView(encodeIndex(B1));
    const p = new DataView(encodeIndex(INDEX));
    expect([b.getUint32(4, true), p.getUint32(4, true)]).toEqual([2, 2]);
    expect([b.getUint32(56, true), p.getUint32(56, true)]).toEqual([1, 0]);
  });
});

describe('UT-7070 decodeIndex は識別・版・方式の食い違い・長さ・bitmap の cellBlock の並び・bits の長さ・cell / v・count の不一致で null', () => {
  const bytes = (): ArrayBuffer => encodeIndex(B1);
  const patched = (f: (v: DataView) => void): ArrayBuffer => {
    const b = bytes();
    f(new DataView(b));
    return b;
  };
  it('a. 版の欄が 1(版 1 の控え)なら null', () => {
    expect(decodeIndex(patched((v) => v.setUint32(4, 1, true)), BKEY)).toBeNull();
  });
  it('b. 識別が違えば null', () => {
    expect(decodeIndex(patched((v) => v.setUint32(0, 0x12345678, true)), BKEY)).toBeNull();
  });
  it('c. 方式と鍵の mode が食い違えば null', () => {
    expect(decodeIndex(bytes(), KEY)).toBeNull();
    expect(decodeIndex(encodeIndex(INDEX), BKEY)).toBeNull();
  });
  it('d. 末尾を 4 バイト切る・4 バイト足すと null', () => {
    const b = bytes();
    expect(decodeIndex(b.slice(0, b.byteLength - 4), BKEY)).toBeNull();
    const longer = new Uint8Array(b.byteLength + 4);
    longer.set(new Uint8Array(b));
    expect(decodeIndex(longer.buffer, BKEY)).toBeNull();
  });
  it.each([[[1, -1, 0]], [[0, -1, 2]]])('e. cellBlock %j は null', (cb) => {
    expect(decodeIndex(encodeIndex({ ...B1, cellBlock: new Int32Array(cb) }), BKEY)).toBeNull();
  });
  it('f. count が立つビットの数と違えば null', () => {
    expect(decodeIndex(encodeIndex({ ...B1, count: 5 }), BKEY)).toBeNull();
  });
  it('g. bits の要素の数の欄と本体を 1 語減らすと null', () => {
    const b = encodeIndex({ ...B1, bits: B1.bits.slice(0, 7) });
    expect(new DataView(b).getUint32(68, true)).toBe(7);
    expect(decodeIndex(b, BKEY)).toBeNull();
  });
  it('h. v 0.03 の鍵(0.25 / 0.03 が整数でない)では null', () => {
    expect(decodeIndex(bytes(), { ...BKEY, voxel: 0.03 })).toBeNull();
  });
  it('i. points の cellStart の長さ・先頭が合わなければ null、先頭が足りなければ null', () => {
    expect(decodeIndex(encodeIndex({ ...INDEX, cellStart: new Uint32Array([0, 2, 5]) }), KEY)).toBeNull();
    expect(decodeIndex(encodeIndex({ ...INDEX, cellStart: new Uint32Array([1, 2, 2, 5]) }), KEY)).toBeNull();
    expect(decodeIndex(new ArrayBuffer(HEADER - 4), BKEY)).toBeNull();
    expect(decodeIndex(patched((v) => v.setFloat64(32, 0, true)), BKEY)).toBeNull();
  });
});
