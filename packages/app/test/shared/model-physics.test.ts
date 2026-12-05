// 簡易物理の設定とキャッシュの鍵(詳細設計 §65.2.1・§65.5.1・§65.12.4。単体試験仕様 test-unit/model-physics.yml)。鍵の立体の姿勢(§62.25.7。hide-volume-7.yml の UT-8641)。
import { describe, expect, it } from 'vitest';
import { parseSettingsPatch } from '../../src/shared/bridge-api.ts';
import { MAX_SITE_ROWS, filterSiteRows } from '../../src/shared/site-rows.ts';
import {
  DEFAULT_MODEL_PHYSICS,
  PHYSICS_INDEX_CHUNK_BYTES,
  PHYSICS_INDEX_FORMAT,
  PHYSICS_INDEX_MAX_BYTES,
  type PhysicsVoxelRow,
  acceptsPhysicsIndexBytes,
  acceptsPhysicsIndexChunk,
  applyPhysicsVoxelPatch,
  findPhysicsMode,
  findPhysicsVoxel,
  parseModelPhysicsPatch,
  parsePhysicsIndexKey,
  parsePhysicsVoxelPatch,
  readModelPhysics,
  readPhysicsVoxelRows,
} from '../../src/shared/model-physics.ts';
import { physicsIndexKey } from '../../src/renderer/physics/index-cache.ts';

describe('UT-7000 設定の既定と範囲、patch の拒み、読み込みの正規化、サイトごとの v の行', () => {
  it('a. 既定値', () => {
    expect(DEFAULT_MODEL_PHYSICS).toEqual({ enabled: false, occupancyMin: 1, clearance: 0.02, stepHeight: 0.03, bottomSpacing: 0.01, supportRatio: 0.01, fallback: 'boxBottom', slide: true, stack: true, targets: { cloud: true, models: true }, direction: 'down', outside: 'stop' });
    expect(findPhysicsVoxel([], 'i', 1)).toBe(0.01);
  });
  it('b. 範囲の中の値を受ける', () => {
    for (const voxel of [0.01, 0.07, 0.2]) expect(parseSettingsPatch({ physicsVoxel: { instanceId: 'i', siteId: 1, voxel } })).not.toBeNull();
    const ok = [{ occupancyMin: 100 }, { clearance: 0.2 }, { stepHeight: 0.5 }, { bottomSpacing: 0.2 }, { supportRatio: 0.01 }, { supportRatio: 1 }, { direction: 'down' }, { targets: { cloud: false } }];
    for (const p of ok) expect(parseModelPhysicsPatch(p), JSON.stringify(p)).toEqual(p);
    expect(parseSettingsPatch({ modelPhysics: { clearance: 0.2 } })).toEqual({ modelPhysics: { clearance: 0.2 } });
  });
  it('c. 範囲の外・型違い・知らないキー・up と face は拒む(invalidArgument)', () => {
    for (const voxel of [0.015, 0.21]) expect(parseSettingsPatch({ physicsVoxel: { instanceId: 'i', siteId: 1, voxel } })).toBeNull();
    const bad = [{ occupancyMin: 0 }, { occupancyMin: 101 }, { occupancyMin: 1.5 }, { clearance: 0.21 }, { stepHeight: 0.51 }, { bottomSpacing: 0.005 }, { supportRatio: 0 }, { fallback: 'x' }, { outside: 'x' }, { direction: 'up' }, { direction: 'face' }, { slide: 'yes' }, { clearance: Number.NaN }, { unknown: 1 }, { targets: { mesh: true } }];
    for (const p of bad) {
      expect(parseModelPhysicsPatch(p), JSON.stringify(p)).toBeNull();
      expect(parseSettingsPatch({ modelPhysics: p })).toBeNull();
    }
  });
  it('d. 読み込みは範囲の外と型違いを既定に、direction を down に寄せる', () => {
    expect(readModelPhysics({ clearance: -1, stack: 'yes', direction: 'up', targets: { cloud: false } })).toEqual({ ...DEFAULT_MODEL_PHYSICS, targets: { cloud: false, models: true } });
    expect(readModelPhysics({ direction: 'face' }).direction).toBe('down');
    expect(readModelPhysics(null)).toEqual(DEFAULT_MODEL_PHYSICS);
  });
  it('e. v の行は 1 組を差し替えて末尾へ、500 行まで、インスタンスの削除で消え、行が無ければ 1 cm', () => {
    let rows: PhysicsVoxelRow[] = applyPhysicsVoxelPatch([], { instanceId: 'i1', siteId: 1, voxel: 0.02 });
    expect(rows).toHaveLength(1);
    rows = applyPhysicsVoxelPatch(rows, { instanceId: 'i1', siteId: 2, voxel: 0.1 });
    rows = applyPhysicsVoxelPatch(rows, { instanceId: 'i1', siteId: 1, voxel: 0.03 });
    expect(rows).toEqual([{ instanceId: 'i1', siteId: 2, voxel: 0.1 }, { instanceId: 'i1', siteId: 1, voxel: 0.03 }]);
    const full = Array.from({ length: MAX_SITE_ROWS }, (_, i): PhysicsVoxelRow => ({ instanceId: 'i2', siteId: i, voxel: 0.05 }));
    const next = applyPhysicsVoxelPatch(full, { instanceId: 'i3', siteId: 0, voxel: 0.05 });
    expect(next).toHaveLength(MAX_SITE_ROWS);
    expect(next.some((r) => r.instanceId === 'i2' && r.siteId === 0)).toBe(false);
    expect(filterSiteRows(rows, new Set(['other']))).toEqual([]);
    expect(readPhysicsVoxelRows([...rows, { instanceId: 'gone', siteId: 1, voxel: 0.05 }, { instanceId: 'i1', siteId: 3, voxel: 0.3 }], new Set(['i1']))).toEqual(rows);
    expect(findPhysicsVoxel(rows, 'i9', 9)).toBe(0.01);
  });
});

const KEY = {
  format: PHYSICS_INDEX_FORMAT,
  mode: 'points',
  box: { center: [0, 0, 1], size: [10, 10, 4], yaw: 0 },
  voxel: 0.05,
  occupancyMin: 1,
  margin: 0.2,
  cell: 0.25,
  datasets: [3],
  hide: [{ vertices: [[0, 0], [1, 0], [1, 1]], bottom: 0, top: 1, origin: [10, 20, 3], orientationDeg: [0, 0, 30] }],
  clouds: [{ datasetId: 3, points: 10, boundingBox: { min: [0, 0, 0], max: [1, 1, 1] }, firstChunkSize: 22, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], visibilityFirstChunkSize: null }],
  overlap: null,
} as const;

describe('UT-7001 キャッシュの鍵の形の検証と、バイト列の全体の長さ 1 GiB と塊の長さ 32 MiB の上限の境界', () => {
  it('a. そろった鍵を受ける', () => {
    expect(parsePhysicsIndexKey(KEY)).toEqual(KEY);
  });
  it.each(Object.keys(KEY))('b. %s を欠かした鍵を拒む', (k) => {
    const v: Record<string, unknown> = { ...KEY };
    delete v[k];
    expect(parsePhysicsIndexKey(v)).toBeNull();
  });
  it.each(Object.keys(KEY))('c. %s の型を違えた鍵を拒む', (k) => {
    const v: Record<string, unknown> = { ...KEY, [k]: Array.isArray((KEY as Record<string, unknown>)[k]) ? { a: 1 } : 'x' };
    expect(parsePhysicsIndexKey(v)).toBeNull();
  });
  it('c. 中の項目の型違い(指紋の points・立体の頂点)も拒む', () => {
    expect(parsePhysicsIndexKey({ ...KEY, clouds: [{ ...KEY.clouds[0], points: '10' }] })).toBeNull();
    expect(parsePhysicsIndexKey({ ...KEY, hide: [{ ...KEY.hide[0], vertices: [[0, 0], [1, 0], ['1', 1]] }] })).toBeNull();
  });
  it('d. 知らないキーを足した鍵を拒む', () => {
    expect(parsePhysicsIndexKey({ ...KEY, extra: 1 })).toBeNull();
  });
  it('e. 全体の長さは 1 と 1 GiB だけ受け、0・1 GiB + 1・1.5・NaN は拒む', () => {
    expect([0, 1, PHYSICS_INDEX_MAX_BYTES, PHYSICS_INDEX_MAX_BYTES + 1, 1.5, Number.NaN].map(acceptsPhysicsIndexBytes)).toEqual([false, true, true, false, false, false]);
  });
  it('f. 塊の長さは 1 と 32 MiB だけ受け、0・32 MiB + 1・1.5 は拒む', () => {
    expect([0, 1, PHYSICS_INDEX_CHUNK_BYTES, PHYSICS_INDEX_CHUNK_BYTES + 1, 1.5].map(acceptsPhysicsIndexChunk)).toEqual([false, true, true, false, false]);
  });
  it('g. PHYSICS_INDEX_MAX_BYTES は 1073741824、PHYSICS_INDEX_CHUNK_BYTES は 33554432', () => {
    expect(PHYSICS_INDEX_MAX_BYTES).toBe(1073741824);
    expect(PHYSICS_INDEX_CHUNK_BYTES).toBe(33554432);
  });
});

describe('UT-7000 の分岐: patch と読み込みの形', () => {
  it('オブジェクトでない patch・targets、行の形の違いは拒む', () => {
    expect(parseModelPhysicsPatch(1)).toBeNull();
    expect(parseModelPhysicsPatch({ targets: 1 })).toBeNull();
    expect(parseSettingsPatch({ physicsVoxel: 1 })).toBeNull();
    expect(parseSettingsPatch({ physicsVoxel: { instanceId: 'i', siteId: 1, voxel: 0.05, x: 1 } })).toBeNull();
  });
  it('範囲の中の値はそのまま読む', () => {
    const v = { enabled: true, occupancyMin: 3, clearance: 0.05, stepHeight: 0.2, bottomSpacing: 0.1, supportRatio: 0.5, fallback: 'floorZ', slide: false, stack: false, targets: { cloud: false, models: false }, direction: 'down', outside: 'free' } as const;
    expect(readModelPhysics(v)).toEqual(v);
  });
});

describe('UT-7001 の分岐: 立体と指紋の中の形', () => {
  const bad = (v: Record<string, unknown>): void => expect(parsePhysicsIndexKey({ ...KEY, ...v })).toBeNull();
  it('立体の欠け・頂点の数・高さの型', () => {
    bad({ hide: [1] });
    bad({ hide: [{ ...KEY.hide[0], extra: 1 }] });
    bad({ hide: [{ ...KEY.hide[0], vertices: [[0, 0], [1, 0]] }] });
    bad({ hide: [{ ...KEY.hide[0], vertices: 'x' }] });
    bad({ hide: [{ ...KEY.hide[0], bottom: 'x' }] });
  });
  it('指紋の欠け・可視性・箱・行列', () => {
    const c = KEY.clouds[0];
    bad({ clouds: [1] });
    bad({ clouds: [{ ...c, extra: 1 }] });
    bad({ clouds: [{ ...c, visibilityFirstChunkSize: 'x' }] });
    expect(parsePhysicsIndexKey({ ...KEY, clouds: [{ ...c, visibilityFirstChunkSize: 5 }] })).not.toBeNull();
    bad({ clouds: [{ ...c, boundingBox: 1 }] });
    bad({ clouds: [{ ...c, boundingBox: { min: [0, 0, 0], max: [1, 1, 1], x: 1 } }] });
    bad({ clouds: [{ ...c, boundingBox: { min: [0, 0], max: [1, 1, 1] } }] });
    bad({ clouds: [{ ...c, boundingBox: { min: [0, 0, 0], max: [1, 1] } }] });
    bad({ clouds: [{ ...c, matrix: [1, 2, 3] }] });
    bad({ clouds: [{ ...c, matrix: 'x' }] });
    bad({ clouds: [{ ...c, matrix: [Number.NaN, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0] }] });
  });
});

describe('UT-7071 鍵の検証は mode が points・bitmap の鍵だけを受け、mode の欠け・不正な値と版 1・版 2 の形の鍵を拒む(詳細設計 §65.2.2・§65.5.1・§62.25.7)', () => {
  it("a. mode 'points' と 'bitmap' を受ける", () => {
    expect(parsePhysicsIndexKey(KEY)).toEqual(KEY);
    expect(parsePhysicsIndexKey({ ...KEY, mode: 'bitmap' })).toEqual({ ...KEY, mode: 'bitmap' });
  });
  it('b. mode を欠かした鍵は null', () => {
    const { mode: _mode, ...rest } = KEY;
    expect(parsePhysicsIndexKey(rest)).toBeNull();
  });
  it.each([['x'], [1], [null]])('c. mode %j は null', (mode) => {
    expect(parsePhysicsIndexKey({ ...KEY, mode })).toBeNull();
  });
  it('d. 版 1 の形の鍵(版 1・mode 無し)と版 2 の形の鍵(版 2・立体に基準の点と向きが無い)は null', () => {
    const { mode: _mode, ...rest } = KEY;
    expect(parsePhysicsIndexKey({ ...rest, format: 1 })).toBeNull();
    expect(parsePhysicsIndexKey({ ...KEY, format: 1 })).toBeNull();
    expect(parsePhysicsIndexKey({ ...KEY, format: 2, hide: [{ vertices: KEY.hide[0].vertices, bottom: 0, top: 1 }] })).toBeNull();
  });
  it('e. PHYSICS_INDEX_FORMAT は 4(重なりの整理の要約を鍵に足して上げた。UT-9920)', () => {
    expect(PHYSICS_INDEX_FORMAT).toBe(4);
  });
});

describe('UT-7072 サイトごとの行の mode は無い・不正なら points として読み、physicsVoxel の patch は不正な方式を拒み、findPhysicsMode は行の無いサイトで points(詳細設計 §65.2.1・§65.12.4)', () => {
  const raw = [
    { instanceId: 'i1', siteId: 1, voxel: 0.02 },
    { instanceId: 'i1', siteId: 2, voxel: 0.03, mode: 'bitmap' },
    { instanceId: 'i1', siteId: 3, voxel: 0.04, mode: 'x' },
  ];
  const rows = readPhysicsVoxelRows(raw, new Set(['i1']));
  it('a. 3 行とも残る', () => {
    expect(rows.map((r) => r.siteId)).toEqual([1, 2, 3]);
  });
  it('b. 方式は points・bitmap・points・points、v は 0.02・0.03・0.04・0.01', () => {
    expect([1, 2, 3, 9].map((s) => findPhysicsMode(rows, 'i1', s))).toEqual(['points', 'bitmap', 'points', 'points']);
    expect([1, 2, 3, 9].map((s) => findPhysicsVoxel(rows, 'i1', s))).toEqual([0.02, 0.03, 0.04, 0.01]);
  });
  it('c. patch の mode bitmap は受け、無ければ points として受け、x・1 は null', () => {
    const p = { instanceId: 'i1', siteId: 1, voxel: 0.02 };
    expect(parsePhysicsVoxelPatch({ ...p, mode: 'bitmap' })).toEqual({ ...p, mode: 'bitmap' });
    const none = parsePhysicsVoxelPatch(p);
    expect(none).toEqual(p);
    expect(findPhysicsMode(applyPhysicsVoxelPatch([], none!), 'i1', 1)).toBe('points');
    expect(parsePhysicsVoxelPatch({ ...p, mode: 'x' })).toBeNull();
    expect(parsePhysicsVoxelPatch({ ...p, mode: 1 })).toBeNull();
    expect(parseSettingsPatch({ physicsVoxel: { ...p, mode: 'x' } })).toBeNull();
  });
  it('d. a の行に mode bitmap の patch を当てると s1 の行が 1 つで mode bitmap・v 0.02', () => {
    const next = applyPhysicsVoxelPatch(rows, { instanceId: 'i1', siteId: 1, voxel: 0.02, mode: 'bitmap' });
    expect(next.filter((r) => r.siteId === 1)).toEqual([{ instanceId: 'i1', siteId: 1, voxel: 0.02, mode: 'bitmap' }]);
    expect(findPhysicsMode(next, 'i1', 1)).toBe('bitmap');
  });
});

describe('UT-8641 簡易物理の索引の鍵の立体は局所の形と origin・orientationDeg を持ち、姿勢だけが違っても鍵が別になり、PHYSICS_INDEX_FORMAT は今の版', () => {
  const K = KEY;
  it('a. 今の版の鍵を受ける', () => {
    expect(parsePhysicsIndexKey(K)).toEqual(K);
  });
  it('b. 立体の姿勢の欠け・2 要素・文字列・知らないキーは null', () => {
    const h = K.hide[0];
    for (const key of ['origin', 'orientationDeg'] as const) {
      const { [key]: _k, ...rest } = h;
      expect(parsePhysicsIndexKey({ ...K, hide: [rest] })).toBeNull();
      expect(parsePhysicsIndexKey({ ...K, hide: [{ ...h, [key]: [1, 2] }] })).toBeNull();
      expect(parsePhysicsIndexKey({ ...K, hide: [{ ...h, [key]: 'x' }] })).toBeNull();
    }
    expect(parsePhysicsIndexKey({ ...K, hide: [{ ...h, extra: 1 }] })).toBeNull();
  });
  it('c. 版 2 の鍵は null', () => {
    expect(parsePhysicsIndexKey({ ...K, format: 2 })).toBeNull();
  });
  type Hide = { readonly origin: readonly [number, number, number]; readonly orientationDeg: readonly [number, number, number]; readonly vertices: readonly (readonly [number, number])[]; readonly bottom: number; readonly top: number };
  const B: Hide = { origin: [10, 20, 5], orientationDeg: [90, 0, 0], vertices: [[0, 0], [2, 0], [2, 1], [0, 1]], bottom: 0, top: 3 };
  const keyOf = (hide: Hide) => physicsIndexKey({ mode: 'points', box: { center: [0, 0, 1], size: [10, 10, 4], yaw: 0 }, voxel: 0.05, occupancyMin: 1, margin: 0.2, cell: 0.25, hide: [hide], clouds: [] });
  it('d. physicsIndexKey は姿勢を写す', () => {
    expect(keyOf(B).hide).toEqual([{ vertices: B.vertices, bottom: 0, top: 3, origin: [10, 20, 5], orientationDeg: [90, 0, 0] }]);
  });
  it('e. 基準の点の x だけ・向きの X だけが違えば鍵が別', () => {
    const d = JSON.stringify(keyOf(B));
    expect(JSON.stringify(keyOf({ ...B, origin: [10.5, 20, 5] }))).not.toBe(d);
    expect(JSON.stringify(keyOf({ ...B, orientationDeg: [91, 0, 0] }))).not.toBe(d);
  });
  it('f. PHYSICS_INDEX_FORMAT', () => {
    expect(PHYSICS_INDEX_FORMAT).toBe(4);
  });
});

describe('UT-9920 鍵は重なりの整理の要約 overlap(null か SHA-256 の 16 進 64 字)を持ち、欠け・形違いと版 3 の鍵を拒む(詳細設計 §65.5.1)', () => {
  const DIGEST = 'ab'.repeat(32);
  it('a. overlap null と 64 字の小文字の 16 進を受ける', () => {
    expect(parsePhysicsIndexKey(KEY)).toEqual(KEY);
    expect(parsePhysicsIndexKey({ ...KEY, overlap: DIGEST })).toEqual({ ...KEY, overlap: DIGEST });
  });
  it('b. overlap の欠けは null', () => {
    const { overlap: _o, ...rest } = KEY;
    expect(parsePhysicsIndexKey(rest)).toBeNull();
  });
  it.each([[''], ['ab'], ['AB'.repeat(32)], ['g'.repeat(64)], ['a'.repeat(65)], [1], [{}]])('c. overlap %j は null', (overlap) => {
    expect(parsePhysicsIndexKey({ ...KEY, overlap })).toBeNull();
  });
  it('d. 版 3 の形の鍵(版 3・overlap 無し)は null', () => {
    const { overlap: _o, ...rest } = KEY;
    expect(parsePhysicsIndexKey({ ...rest, format: 3 })).toBeNull();
    expect(parsePhysicsIndexKey({ ...KEY, format: 3 })).toBeNull();
  });
  it('e. physicsIndexKey は overlap を写し、無ければ null。要約だけが違えば鍵が別', () => {
    const input = { mode: 'points' as const, box: { center: [0, 0, 1] as const, size: [10, 10, 4] as const, yaw: 0 }, voxel: 0.05, occupancyMin: 1, margin: 0.2, cell: 0.25, hide: [], clouds: [] };
    expect(physicsIndexKey(input).overlap).toBeNull();
    expect(physicsIndexKey({ ...input, overlap: null }).overlap).toBeNull();
    expect(physicsIndexKey({ ...input, overlap: DIGEST }).overlap).toBe(DIGEST);
    expect(JSON.stringify(physicsIndexKey({ ...input, overlap: DIGEST }))).not.toBe(JSON.stringify(physicsIndexKey({ ...input, overlap: 'cd'.repeat(32) })));
    expect(parsePhysicsIndexKey(physicsIndexKey({ ...input, overlap: DIGEST }))).toEqual(physicsIndexKey({ ...input, overlap: DIGEST }));
  });
});
