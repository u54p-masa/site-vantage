// 索引のキャッシュの renderer の側(詳細設計 §65.5。単体試験仕様 test-unit/model-physics.yml・model-physics-4.yml)。本体とバイト列の往復と鍵の組み立てを値で、main の口は偽の bridge で試す。
import { describe, expect, it, vi } from 'vitest';
import { parsePhysicsIndexKey, type PhysicsKeyCloud } from '../../../src/shared/model-physics.ts';
import { err, ok, type Result } from '../../../src/shared/result.ts';
import { PhysicsIndexCache, decodeIndex, encodeIndex, encodeIndexRange, encodedIndexBytes, physicsIndexKey, type PhysicsIndexBridge, type PhysicsKeyInput } from '../../../src/renderer/physics/index-cache.ts';
import type { BitmapIndex, OccupancyIndex, PointsIndex } from '../../../src/renderer/physics/occupancy-index.ts';

const CLOUD: PhysicsKeyCloud = { datasetId: 3, points: 100, boundingBox: { min: [0, 0, 0], max: [8, 8, 8] }, firstChunkSize: 22, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], visibilityFirstChunkSize: null };
const BASE: PhysicsKeyInput = {
  mode: 'points',
  box: { center: [1, 2, 3], size: [4, 5, 6], yaw: 0.5 },
  voxel: 0.05,
  occupancyMin: 1,
  margin: 0.2,
  cell: 0.25,
  hide: [{ vertices: [[0, 0], [1, 0], [1, 1]], bottom: 0, top: 2, origin: [0, 0, 0], orientationDeg: [0, 0, 0] }],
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

describe('UT-7010 鍵は条件から組み、どれか 1 つ違えば違う鍵になり、タイルの一辺と塊の大きさを含まず、main の口を -open・-put-begin に渡す', () => {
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
    ['立体の形', { hide: [{ vertices: [[0, 0], [1, 0], [1, 2]], bottom: 0, top: 2, origin: [0, 0, 0], orientationDeg: [0, 0, 0] }] }],
    ['points', { clouds: [{ ...CLOUD, points: 101 }] }],
    ['boundingBox', { clouds: [{ ...CLOUD, boundingBox: { min: [0, 0, 0], max: [8, 8, 9] } }] }],
    ['firstChunkSize', { clouds: [{ ...CLOUD, firstChunkSize: 23 }] }],
    ['サイトへの行列', { clouds: [{ ...CLOUD, matrix: [1, 0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0] }] }],
    ['可視性の firstChunkSize', { clouds: [{ ...CLOUD, visibilityFirstChunkSize: 22 }] }],
    ['方式', { mode: 'bitmap' }],
  ] as [string, Partial<PhysicsKeyInput>][])('b. %s だけ替えると違う鍵', (_n, change) => {
    expect(JSON.stringify(physicsIndexKey({ ...BASE, ...change }))).not.toBe(JSON.stringify(KEY));
  });
  it('c. 塊の大きさ 1 MiB と 32 MiB の read と write のどちらも -open と -put-begin に同じ鍵 K が渡る', async () => {
    for (const chunk of [1024 * 1024, 32 * 1024 * 1024]) {
      const f = fakeBridge(encodeIndex(INDEX));
      const cache = new PhysicsIndexCache(f.bridge);
      expect(await cache.read(5, KEY, chunk)).toEqual(INDEX);
      expect(await cache.write(5, KEY, INDEX, chunk)).toBe(true);
      expect(f.bridge.physicsIndexOpen).toHaveBeenCalledWith(5, KEY);
      expect(f.bridge.physicsIndexPutBegin).toHaveBeenCalledWith(5, KEY, encodedIndexBytes(INDEX));
    }
  });
});

/** 本体 body を返し、書いた塊を控える偽の bridge(実物の口の型から作る)。 */
function fakeBridge(body: ArrayBuffer | null) {
  const calls: string[] = [];
  const written: { offset: number; chunk: ArrayBuffer }[] = [];
  const bridge = {
    physicsIndexOpen: vi.fn(async (): Promise<Result<number | null>> => ok(body === null ? null : body.byteLength)),
    physicsIndexRead: vi.fn(async (_h: number, offset: number, length: number): Promise<Result<ArrayBuffer | null>> => {
      calls.push(`read ${offset} ${length}`);
      return ok(body!.slice(offset, offset + length));
    }),
    physicsIndexPutBegin: vi.fn(async (_h: number, _k: unknown, _bytes: number): Promise<Result<boolean>> => ok(true)),
    physicsIndexPutChunk: vi.fn(async (_h: number, offset: number, chunk: ArrayBuffer): Promise<Result<boolean>> => {
      written.push({ offset, chunk });
      return ok(true);
    }),
    physicsIndexPutEnd: vi.fn(async (): Promise<Result<boolean>> => ok(true)),
    physicsIndexDelete: vi.fn(async (): Promise<Result<void>> => ok(undefined)),
  } satisfies PhysicsIndexBridge;
  return { bridge, calls, written };
}
const joined = (parts: readonly ArrayBuffer[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
  let at = 0;
  for (const p of parts) {
    out.set(new Uint8Array(p), at);
    at += p.byteLength;
  }
  return out;
};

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
  it('d. 版の欄は PHYSICS_INDEX_FORMAT(3。スペースクリアの立体の姿勢を鍵に足して上げた。詳細設計 §62.25.7)、方式の欄は bitmap 1・points 0', () => {
    const b = new DataView(encodeIndex(B1));
    const p = new DataView(encodeIndex(INDEX));
    expect([b.getUint32(4, true), p.getUint32(4, true)]).toEqual([3, 3]);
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

// ---- 塊の読み書き(単体試験仕様 test-unit/model-physics-4.yml の UT-7093〜UT-7095) ----

describe('UT-7093 PhysicsIndexCache.read は -open のバイト数で確保し、chunkBytes ごとに -read を先頭から順に呼んで詰めて復号し、途中の null・失敗・例外・確保できない長さで null', () => {
  const E = encodeIndex(INDEX);
  it('a. 塊 16 の -read を先頭から順に呼び、最後は残りの長さで、元の索引と一致する', async () => {
    const f = fakeBridge(E);
    let inFlight = 0;
    let overlap = false;
    f.bridge.physicsIndexRead.mockImplementation(async (_h, offset, length) => {
      overlap ||= inFlight > 0;
      inFlight++;
      await Promise.resolve();
      inFlight--;
      f.calls.push(`read ${offset} ${length}`);
      return ok(E.slice(offset, offset + length));
    });
    expect(await new PhysicsIndexCache(f.bridge).read(5, KEY, 16)).toEqual(INDEX);
    const n = E.byteLength;
    const want = Array.from({ length: Math.ceil(n / 16) }, (_, i) => `read ${i * 16} ${Math.min(16, n - i * 16)}`);
    expect(f.calls).toEqual(want);
    expect(overlap).toBe(false);
  });
  it('b. -open が null なら null で -read を呼ばない', async () => {
    const f = fakeBridge(null);
    expect(await new PhysicsIndexCache(f.bridge).read(5, KEY, 16)).toBeNull();
    expect(f.bridge.physicsIndexRead).not.toHaveBeenCalled();
  });
  it.each([
    ['c. 2 回目の -read が null', async () => ok(null)],
    ['d. 2 回目の -read が失敗', async () => err('aborted')],
    ['d. 2 回目の -read が例外', async () => Promise.reject(new Error('x'))],
    ['補. 2 回目の -read の長さが足りない', async () => ok(new ArrayBuffer(3))],
  ] as [string, () => Promise<Result<ArrayBuffer | null>>][])('%s なら null で 3 回目を呼ばない', async (_n, second) => {
    const f = fakeBridge(E);
    f.bridge.physicsIndexRead.mockImplementationOnce(async (_h, o, l) => ok(E.slice(o, o + l))).mockImplementationOnce(second);
    expect(await new PhysicsIndexCache(f.bridge).read(5, KEY, 16)).toBeNull();
    expect(f.bridge.physicsIndexRead).toHaveBeenCalledTimes(2);
  });
  it('e. -open が 2⁵³ を返すと確保できず、例外を出さず null', async () => {
    const f = fakeBridge(E);
    f.bridge.physicsIndexOpen.mockResolvedValueOnce(ok(2 ** 53));
    expect(await new PhysicsIndexCache(f.bridge).read(5, KEY, 16)).toBeNull();
  });
  it('f. 識別を替えた E は null', async () => {
    const bad = E.slice(0);
    new DataView(bad).setUint32(0, 0, true);
    expect(await new PhysicsIndexCache(fakeBridge(bad).bridge).read(5, KEY, 16)).toBeNull();
  });
  it('補. -open が失敗なら null、塊の大きさの既定は 32 MiB で -read は 1 回', async () => {
    const f = fakeBridge(E);
    f.bridge.physicsIndexOpen.mockResolvedValueOnce(err('aborted'));
    expect(await new PhysicsIndexCache(f.bridge).read(5, KEY)).toBeNull();
    expect(await new PhysicsIndexCache(f.bridge).read(5, KEY)).toEqual(INDEX);
    expect(f.calls).toEqual([`read 0 ${E.byteLength}`]);
  });
});

describe('UT-7094 PhysicsIndexCache.write は encodedIndexBytes で -put-begin、encodeIndexRange の塊を -put-chunk で順に、-put-end で終え、偽・失敗で黙って止め、書き込みを 1 つずつ順に行う', () => {
  it('a. 全部が真なら、塊を継いだものが encodeIndex と等しく、最後に -put-end が 1 回', async () => {
    const f = fakeBridge(null);
    expect(await new PhysicsIndexCache(f.bridge).write(5, KEY, INDEX, 16)).toBe(true);
    expect(f.bridge.physicsIndexPutBegin).toHaveBeenCalledWith(5, KEY, encodedIndexBytes(INDEX));
    expect(f.written.map((w) => w.offset)).toEqual(Array.from({ length: Math.ceil(encodedIndexBytes(INDEX) / 16) }, (_, i) => i * 16));
    expect(joined(f.written.map((w) => w.chunk))).toEqual(new Uint8Array(encodeIndex(INDEX)));
    expect(f.bridge.physicsIndexPutEnd).toHaveBeenCalledTimes(1);
  });
  it('b. -put-begin が偽なら -put-chunk・-put-end を呼ばない', async () => {
    const f = fakeBridge(null);
    f.bridge.physicsIndexPutBegin.mockResolvedValueOnce(ok(false));
    expect(await new PhysicsIndexCache(f.bridge).write(5, KEY, INDEX, 16)).toBe(false);
    expect(f.bridge.physicsIndexPutChunk).not.toHaveBeenCalled();
    expect(f.bridge.physicsIndexPutEnd).not.toHaveBeenCalled();
  });
  it.each([
    ['偽', async () => ok(false)],
    ['例外', async () => Promise.reject(new Error('x'))],
  ] as [string, () => Promise<Result<boolean>>][])('c. 2 回目の -put-chunk が%sなら 3 回目と -put-end を呼ばず、例外を出さない', async (_n, second) => {
    const f = fakeBridge(null);
    f.bridge.physicsIndexPutChunk.mockImplementationOnce(async () => ok(true)).mockImplementationOnce(second);
    expect(await new PhysicsIndexCache(f.bridge).write(5, KEY, INDEX, 16)).toBe(false);
    expect(f.bridge.physicsIndexPutChunk).toHaveBeenCalledTimes(2);
    expect(f.bridge.physicsIndexPutEnd).not.toHaveBeenCalled();
  });
  it('d. X の 2 回目の塊を待たせている間の Y の write は、X が止まってから -put-begin し、それより後に X の塊が無い', async () => {
    const f = fakeBridge(null);
    const log: string[] = [];
    let release: () => void = () => undefined;
    const Y: PointsIndex = { ...INDEX, unreadable: 9 };
    let n = 0;
    f.bridge.physicsIndexPutBegin.mockImplementation(async (_h, _k, bytes) => {
      log.push(`begin ${bytes}`);
      return ok(true);
    });
    f.bridge.physicsIndexPutChunk.mockImplementation(async (_h, offset, chunk) => {
      log.push(`chunk ${offset} ${new DataView(chunk).byteLength}`);
      if (++n === 2) await new Promise<void>((r) => (release = r));
      return ok(true);
    });
    f.bridge.physicsIndexPutEnd.mockImplementation(async () => {
      log.push('end');
      return ok(true);
    });
    const cache = new PhysicsIndexCache(f.bridge);
    const x = cache.write(5, KEY, INDEX, 16);
    await vi.waitFor(() => expect(n).toBe(2));
    const y = cache.write(5, KEY, Y, 16);
    await Promise.resolve();
    expect(log.filter((e) => e.startsWith('begin'))).toHaveLength(1);
    release();
    expect(await x).toBe(false);
    expect(await y).toBe(true);
    const second = log.lastIndexOf(`begin ${encodedIndexBytes(Y)}`);
    expect(second).toBe(3);
    expect(log.slice(0, 3)).toEqual(['begin ' + encodedIndexBytes(INDEX), 'chunk 0 16', 'chunk 16 16']);
    expect(log.filter((e) => e === 'end')).toHaveLength(1);
  });
  it('補. 前の書き込みを待つ間にさらに新しい書き込みが来れば、間のものは -put-begin を呼ばずに止まる', async () => {
    const f = fakeBridge(null);
    const cache = new PhysicsIndexCache(f.bridge);
    const results = await Promise.all([cache.write(5, KEY, INDEX, 16), cache.write(5, KEY, INDEX, 16), cache.write(5, KEY, INDEX, 16)]);
    expect(results).toEqual([false, false, true]);
    // 最初のものは始めてから止まり、間のものは始めない。
    expect(f.bridge.physicsIndexPutBegin).toHaveBeenCalledTimes(2);
  });
  it('補. -put-end が偽・最後の塊の後に新しい書き込みの印が付けば偽', async () => {
    const f = fakeBridge(null);
    f.bridge.physicsIndexPutEnd.mockResolvedValueOnce(ok(false));
    expect(await new PhysicsIndexCache(f.bridge).write(5, KEY, INDEX, 1024)).toBe(false);
    const g = fakeBridge(null);
    const cache = new PhysicsIndexCache(g.bridge);
    let second: Promise<boolean> | null = null;
    g.bridge.physicsIndexPutChunk.mockImplementationOnce(async () => {
      second = cache.write(5, KEY, INDEX, 1024);
      return ok(true);
    });
    expect(await cache.write(5, KEY, INDEX, 1024)).toBe(false);
    expect(await second).toBe(true);
    expect(g.bridge.physicsIndexPutEnd).toHaveBeenCalledTimes(1);
  });
  it('補. remove は -delete を呼び、例外を出さない', async () => {
    const f = fakeBridge(null);
    f.bridge.physicsIndexDelete.mockRejectedValueOnce(new Error('x'));
    await expect(new PhysicsIndexCache(f.bridge).remove(5)).resolves.toBeUndefined();
    expect(f.bridge.physicsIndexDelete).toHaveBeenCalledWith(5);
  });
});

describe('UT-7095 encodeIndexRange の塊を先頭から継ぐと encodeIndex と等しく、encodedIndexBytes がその長さで、先頭と 2 つの配列の境をまたぐ範囲も同じ値', () => {
  const B1: BitmapIndex = { kind: 'bitmap', origin: [0, 0, 0], box: { center: [0, 0, 0], size: [1, 1, 1], yaw: 0 }, margin: 0.2, voxel: 0.05, grid: { min: [0, 0, 0], cell: 0.25, nx: 3, ny: 1, nz: 1 }, count: 4, unreadable: 1, cellBlock: new Int32Array([0, -1, 1]), bits: new Uint32Array([0b10001, 0, 1 << 22, 0, 1, 0, 0, 0]) };
  const EMPTY: BitmapIndex = { ...B1, count: 0, cellBlock: new Int32Array([-1, -1, -1]), bits: new Uint32Array(0) };
  it.each([['B1', B1], ['points', INDEX], ['空の bitmap', EMPTY]] as [string, OccupancyIndex][])('%s', (_n, index) => {
    const full = new Uint8Array(encodeIndex(index));
    expect(encodedIndexBytes(index)).toBe(full.byteLength);
    for (const size of [1, 3, 7, 64, full.byteLength]) {
      const parts: ArrayBuffer[] = [];
      for (let o = 0; o < full.byteLength; o += size) parts.push(encodeIndexRange(index, o, size));
      expect(joined(parts)).toEqual(full);
    }
    const a = index.kind === 'points' ? index.cellStart.length : index.cellBlock.length;
    for (const edge of [72, 72 + a * 4]) {
      const lo = Math.max(0, edge - 4);
      const hi = Math.min(full.byteLength, edge + 4);
      expect(new Uint8Array(encodeIndexRange(index, lo, hi - lo))).toEqual(full.subarray(lo, hi));
    }
  });
  it('補. 全体の外にはみ出す範囲は全体の中へ切り詰める', () => {
    const n = encodedIndexBytes(INDEX);
    expect(encodeIndexRange(INDEX, n - 2, 10).byteLength).toBe(2);
    expect(encodeIndexRange(INDEX, n + 5, 10).byteLength).toBe(0);
    expect(encodeIndexRange(INDEX, -3, 5).byteLength).toBe(2);
  });
});
