// 簡易物理の設定とキャッシュの鍵(詳細設計 §65.2.1・§65.5.1・§65.12.4。単体試験仕様 test-unit/model-physics.yml)。
import { describe, expect, it } from 'vitest';
import { parseSettingsPatch } from '../../src/shared/bridge-api.ts';
import { MAX_SITE_ROWS, filterSiteRows } from '../../src/shared/site-rows.ts';
import {
  DEFAULT_MODEL_PHYSICS,
  PHYSICS_INDEX_FORMAT,
  PHYSICS_INDEX_MAX_BYTES,
  type PhysicsVoxelRow,
  acceptsPhysicsIndexBytes,
  applyPhysicsVoxelPatch,
  findPhysicsVoxel,
  parseModelPhysicsPatch,
  parsePhysicsIndexKey,
  readModelPhysics,
  readPhysicsVoxelRows,
} from '../../src/shared/model-physics.ts';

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
  box: { center: [0, 0, 1], size: [10, 10, 4], yaw: 0 },
  voxel: 0.05,
  occupancyMin: 1,
  margin: 0.2,
  cell: 0.25,
  datasets: [3],
  hide: [{ vertices: [[0, 0], [1, 0], [1, 1]], bottom: 0, top: 1 }],
  clouds: [{ datasetId: 3, points: 10, boundingBox: { min: [0, 0, 0], max: [1, 1, 1] }, firstChunkSize: 22, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], visibilityFirstChunkSize: null }],
} as const;

describe('UT-7001 キャッシュの鍵の形の検証と、バイト列の上限 128 MiB の境界', () => {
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
  it('e. 128 MiB は受け、+1 は拒む', () => {
    expect(PHYSICS_INDEX_MAX_BYTES).toBe(134217728);
    expect(acceptsPhysicsIndexBytes(PHYSICS_INDEX_MAX_BYTES)).toBe(true);
    expect(acceptsPhysicsIndexBytes(PHYSICS_INDEX_MAX_BYTES + 1)).toBe(false);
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
