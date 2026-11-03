// shared/mesh-tiled-api.ts(詳細設計 §19.2.2・§19.2.4・§19.3.1、機能設計 §18.2.4・§18.7)。条件・口の引数・目録の検証。
import { describe, expect, it } from 'vitest';
import { DEFAULT_MESH_CONDITIONS } from '../../src/shared/mesh-api.ts';
import {
  checkTiledConditions,
  countTileStates,
  DEFAULT_TILED_CONDITIONS,
  isMeshTiledChanged,
  isMeshTiledReason,
  parseTiledBuild,
  parseTiledDeleteFaces,
  parseTiledExportPly,
  parseTiledLibraryPrepare,
  parseTiledManifest,
  parseTiledPatch,
  parseTiledPlan,
  parseTiledPointed,
  parseTiledRedo,
  parseTiledSave,
  parseTiledStart,
  parseTiledTileAbort,
  parseTiledTileGlb,
  parseTileFileName,
  readTiledSettings,
  tileLevelFile,
  tileMarksFile,
  type TiledManifest,
} from '../../src/shared/mesh-tiled-api.ts';
import { doneFiles, tiledManifest } from './tiled-fixture.ts';

const UUID = '01234567-89ab-cdef-0123-456789abcdef';
const UUID2 = 'fedcba98-7654-3210-fedc-ba9876543210';
const DEF = DEFAULT_TILED_CONDITIONS;
const BOX = { center: [10, 20, 1.5], size: [30, 12, 4], yaw: 0.3 };
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
type Mutable = Record<string, unknown> & { tiles: Record<string, unknown>[] };
const mutate = (fn: (m: Mutable) => void): unknown => {
  const m = clone(tiledManifest()) as unknown as Mutable;
  fn(m);
  return m;
};

describe('UT-2408 checkTiledConditions は既定と各項目の範囲の両端を受ける', () => {
  it.each([
    ['a', {}],
    ['b', { threshold: 10, tileSize: 10 }],
    ['b', { threshold: 50, tileSize: 10 }],
    ['c', { threshold: 15, tileSize: 5 }],
    ['c', { threshold: 15, tileSize: 15 }],
    ['d', { overlap: 0.5 }],
    ['d', { overlap: 3 }],
    ['e', { concurrency: 1 }],
    ['e', { concurrency: 8 }],
  ])('%s %j', (_, over) => {
    const v = { ...DEF, ...over };
    expect(checkTiledConditions(v)).toEqual({ ok: true, conditions: v });
  });
});

describe('UT-2409 checkTiledConditions は範囲と刻みの外を拒み、閾値を超えるタイルの大きさは tileSize の誤りにする', () => {
  it.each([
    [{ threshold: 9 }, 'threshold'],
    [{ threshold: 51 }, 'threshold'],
    [{ threshold: 15.5 }, 'threshold'],
    [{ tileSize: 4 }, 'tileSize'],
    [{ tileSize: 21 }, 'tileSize'],
    [{ tileSize: 10.5 }, 'tileSize'],
    [{ overlap: 0.4 }, 'overlap'],
    [{ overlap: 3.5 }, 'overlap'],
    [{ overlap: 0.75 }, 'overlap'],
    [{ threshold: 10, tileSize: 11 }, 'tileSize'],
    [{ concurrency: 0 }, 'concurrency'],
    [{ concurrency: -1 }, 'concurrency'],
    [{ concurrency: 1.5 }, 'concurrency'],
    [{ concurrency: 'AUTO' }, 'concurrency'],
  ])('%j', (over, field) => {
    expect(checkTiledConditions({ ...DEF, ...over })).toEqual({ ok: false, field });
  });
});

describe('UT-2432 checkTiledConditions の concurrency の上限は 32 で、論理コアの数に依らない', () => {
  it('a. 32 b. 33 c. 1000 d. 2^53', () => {
    expect(checkTiledConditions({ ...DEF, concurrency: 32 })).toEqual({ ok: true, conditions: { ...DEF, concurrency: 32 } });
    for (const c of [33, 1000, 2 ** 53]) expect(checkTiledConditions({ ...DEF, concurrency: c })).toEqual({ ok: false, field: 'concurrency' });
  });
});

const planArgs = (over: Record<string, unknown> = {}) => ({
  handle: 1,
  range: { kind: 'box', box: BOX },
  datasets: [5],
  conditions: { ...DEFAULT_MESH_CONDITIONS },
  tiled: { ...DEF },
  estimates: [{ range: 10, core: 5 }],
  ...over,
});

describe('UT-2411 mesh-tiled:plan の引数の検証(範囲の種類・見積もりの値・条件)', () => {
  it('a. 箱と階の正しい引数 c. 見積もりの両端', () => {
    expect(parseTiledPlan(planArgs())).toEqual(planArgs());
    expect(parseTiledPlan(planArgs({ range: { kind: 'floor', floorId: 'f2' } }))?.range).toEqual({ kind: 'floor', floorId: 'f2' });
    const est = [{ range: 0, core: 0 }, { range: 2 ** 53 - 1, core: 2 ** 53 - 1 }];
    expect(parseTiledPlan(planArgs({ estimates: est }))?.estimates).toEqual(est);
  });
  it('b・d・e・f は invalidArgument', () => {
    for (const range of [{ kind: 'room', box: BOX }, { kind: 'floor' }]) expect(parseTiledPlan(planArgs({ range }))).toBeNull();
    for (const n of [-1, 1.5, 2 ** 53, '3']) {
      expect(parseTiledPlan(planArgs({ estimates: [{ range: n, core: 0 }] }))).toBeNull();
      expect(parseTiledPlan(planArgs({ estimates: [{ range: 0, core: n }] }))).toBeNull();
    }
    expect(parseTiledPlan(planArgs({ tiled: { ...DEF, tileSize: 21 } }))).toBeNull();
    expect(parseTiledPlan(planArgs({ conditions: { ...DEFAULT_MESH_CONDITIONS, depth: 13 } }))).toBeNull();
  });
});

describe('UT-2412 タイルを指す口の引数の検証(redo・tile-glb・delete-faces・tile-abort・pointed・export-ply)', () => {
  const redo = (tiles: unknown) => parseTiledRedo({ workId: UUID, tiles, conditions: { ...DEFAULT_MESH_CONDITIONS }, discardEdits: false });
  it('a. redo b. tile-glb c. delete-faces', () => {
    for (const t of [[], ['A1', 'A1'], ['a1']]) expect(redo(t)).toBeNull();
    expect(redo(['A1', 'B2'])?.tiles).toEqual(['A1', 'B2']);
    for (const level of [-1, 3, 1.5]) expect(parseTiledTileGlb({ workId: UUID, tile: 'A1', level })).toBeNull();
    expect(parseTiledTileGlb({ workId: UUID, tile: 'A1', level: 2 })).toEqual({ workId: UUID, tile: 'A1', level: 2 });
    for (const deleted of [[3, 1], [1, 1], [-1]]) expect(parseTiledDeleteFaces({ workId: UUID, tile: 'A1', deleted })).toBeNull();
  });
  it('d. tile-abort e. pointed f. export-ply', () => {
    expect(parseTiledTileAbort({ tileRunId: UUID, state: 'done', reason: 'tooFewPoints' })).toBeNull();
    expect(parseTiledTileAbort({ tileRunId: UUID, state: 'skipped', reason: 'busy' })).toBeNull();
    expect(parseTiledTileAbort({ tileRunId: UUID, state: 'skipped', reason: 'tooFewPoints' })).toEqual({ tileRunId: UUID, state: 'skipped', reason: 'tooFewPoints' });
    expect(parseTiledPointed({ workId: UUID, tile: 'A1', items: [{ id: UUID2, faces: [1.5] }] })).toBeNull();
    expect(parseTiledExportPly({ workId: UUID, tile: null, warned: false })).toEqual({ workId: UUID, tile: null, warned: false });
    expect(parseTiledExportPly({ workId: UUID, tile: 'B2', warned: true })).toEqual({ workId: UUID, tile: 'B2', warned: true });
  });
});

describe('UT-2413 parseTiledManifest は正しい目録を受け、未知のキーを捨てる', () => {
  it('a. 2 × 2 の目録はそのまま', () => {
    expect(parseTiledManifest(tiledManifest())).toEqual({ ok: true, manifest: tiledManifest() });
    expect(parseTiledManifest(JSON.stringify(tiledManifest()))).toEqual({ ok: true, manifest: tiledManifest() });
  });
  it('b. 最上位とタイルの未知のキーを捨てる', () => {
    const r = parseTiledManifest(mutate((m) => {
      m['extra'] = 1;
      m.tiles[0]!['extra'] = 'x';
    }));
    expect(r).toEqual({ ok: true, manifest: tiledManifest() });
    expect(JSON.stringify(r)).not.toContain('extra');
  });
  it('c. 階の範囲', () => {
    const range = { kind: 'floor' as const, floorId: 'f2', floorName: '2F', center: [15, 10, 3] as const, yaw: 0, size: [20, 20, 3] as const };
    expect(parseTiledManifest(tiledManifest({ range }))).toEqual({ ok: true, manifest: tiledManifest({ range }) });
  });
});

describe('UT-2414 parseTiledManifest は食い違いと不変条件の違反を corrupt、新しい版を newerFormat にする', () => {
  const corrupt = { ok: false, reason: 'corrupt' };
  it('a・b・c・e・f・h・i は corrupt', () => {
    expect(parseTiledManifest(mutate((m) => void m.tiles.pop()))).toEqual(corrupt);
    expect(parseTiledManifest(mutate((m) => void (m.tiles[1]!['name'] = 'A1')))).toEqual(corrupt);
    expect(parseTiledManifest(mutate((m) => void ((m.tiles[0]!['core'] as { min: number[] }).min[0] = -10 + 1.1e-6)))).toEqual(corrupt);
    expect(parseTiledManifest(mutate((m) => void (m.tiles[1] = { ...m.tiles[1], ...clone(doneFiles('A1')) })))).toEqual(corrupt);
    expect(parseTiledManifest(mutate((m) => void (m['format'] = 'sv-mesh')))).toEqual(corrupt);
    expect(parseTiledManifest(mutate((m) => void (m.tiles[2] = { ...m.tiles[2], levels: clone(doneFiles('A2').levels) })))).toEqual(corrupt);
    expect(parseTiledManifest(mutate((m) => void (m.tiles[3] = { ...m.tiles[3], marks: clone(doneFiles('B2').marks) })))).toEqual(corrupt);
  });
  it('d. 0.9e-6 m のずれ j. levels を持つ wait は成功', () => {
    expect(parseTiledManifest(mutate((m) => void ((m.tiles[0]!['core'] as { min: number[] }).min[0] = -10 + 0.9e-6))).ok).toBe(true);
    expect(parseTiledManifest(mutate((m) => void (m.tiles[0]!['state'] = 'wait'))).ok).toBe(true);
  });
  it('g. version 2 は newerFormat', () => {
    expect(parseTiledManifest(mutate((m) => void (m['version'] = 2)))).toEqual({ ok: false, reason: 'newerFormat' });
  });
});

describe('UT-W1301 mesh-tiled-api.ts の checkTiledConditions・口の引数・parseTiledManifest の分岐', () => {
  it('条件: 形の違い・欠落・設定の読みと書き', () => {
    for (const v of [null, [], 'x', { ...DEF, extra: 1 }, { threshold: 15 }]) expect(checkTiledConditions(v)).toEqual({ ok: false, field: null });
    for (const bad of [null, [1], '15']) expect(checkTiledConditions({ ...DEF, threshold: bad })).toEqual({ ok: false, field: 'threshold' });
    expect(readTiledSettings(null)).toEqual(DEF);
    expect(readTiledSettings({ threshold: 'x', tileSize: 16, overlap: null, concurrency: 33 })).toEqual({ ...DEF, tileSize: 10 });
    expect(readTiledSettings({ threshold: 20, tileSize: 20, concurrency: 'auto' })).toEqual({ ...DEF, threshold: 20, tileSize: 20 });
    expect(parseTiledPatch({ overlap: 2 })).toEqual({ overlap: 2 });
    for (const v of [null, [], { overlap: 2.25 }, { other: 1 }]) expect(parseTiledPatch(v)).toBeNull();
  });
  it('口の引数: 余分なキー・型の違い', () => {
    expect(parseTiledPlan(null)).toBeNull();
    expect(parseTiledPlan({ ...planArgs(), extra: 1 })).toBeNull();
    for (const datasets of [[], [5, 5], ['5'], Array.from({ length: 65 }, (_, i) => i), 'x']) expect(parseTiledPlan(planArgs({ datasets }))).toBeNull();
    expect(parseTiledPlan(planArgs({ handle: 0 }))).toBeNull();
    for (const range of [null, { kind: 'box', box: { ...BOX, size: [0.01, 1, 1] } }, { kind: 'floor', floorId: '' }, { kind: 'floor', floorId: 'x'.repeat(201) }, { kind: 'box', box: BOX, floorId: 'f' }])
      expect(parseTiledPlan(planArgs({ range }))).toBeNull();
    for (const estimates of [null, [null], [{ range: 1 }], Array.from({ length: 401 }, () => ({ range: 0, core: 0 }))]) expect(parseTiledPlan(planArgs({ estimates }))).toBeNull();
    expect(parseTiledStart({ planId: UUID, discard: true })).toEqual({ planId: UUID, discard: true });
    for (const v of [null, { planId: 'x', discard: true }, { planId: UUID, discard: 1 }]) expect(parseTiledStart(v)).toBeNull();
    const build = { tileRunId: UUID, representatives: 1, chunks: 1, rangePoints: 2, boxPoints: 1 };
    expect(parseTiledBuild(build)).toEqual(build);
    for (const v of [null, { ...build, chunks: -1 }, { ...build, extra: 0 }]) expect(parseTiledBuild(v)).toBeNull();
    expect(parseTiledTileAbort({ tileRunId: UUID, state: 'failed', reason: 'cloudUnreadable', cause: 'network' })).toEqual({ tileRunId: UUID, state: 'failed', reason: 'cloudUnreadable', cause: 'network' });
    for (const v of [null, { tileRunId: UUID, state: 'failed', reason: 'cloudUnreadable', cause: 3 }, { tileRunId: UUID, state: 'failed', reason: 'cloudUnreadable', cause: '' }, { tileRunId: 'x', state: 'failed', reason: 'timeout' }, { tileRunId: UUID, state: 'failed' }])
      expect(parseTiledTileAbort(v)).toBeNull();
    expect(parseTiledPointed({ workId: UUID, tile: 'A1', items: [{ id: UUID2, faces: [1, 2] }] })).toEqual({ workId: UUID, tile: 'A1', items: [{ id: UUID2, faces: [1, 2] }] });
    for (const v of [null, { workId: UUID, tile: 'a1', items: [] }, { workId: UUID, tile: 'A1', items: null }]) expect(parseTiledPointed(v)).toBeNull();
    for (const v of [null, { workId: UUID, tiles: ['A1'], conditions: {}, discardEdits: false }, { workId: UUID, tiles: ['A1'], conditions: DEFAULT_MESH_CONDITIONS, discardEdits: 'no' }, { workId: UUID, tiles: 'A1', conditions: DEFAULT_MESH_CONDITIONS, discardEdits: true }])
      expect(parseTiledRedo(v)).toBeNull();
    for (const v of [null, { workId: UUID, tile: 'A1' }, { workId: UUID, tile: 'A0', level: 0 }]) expect(parseTiledTileGlb(v)).toBeNull();
    expect(parseTiledDeleteFaces({ workId: UUID, tile: 'A1', deleted: [0, 5] })).toEqual({ workId: UUID, tile: 'A1', deleted: [0, 5] });
    expect(parseTiledDeleteFaces(null)).toBeNull();
    expect(parseTiledSave({ workId: UUID, name: ' 1F ', overwrite: false })).toEqual({ workId: UUID, name: '1F', overwrite: false });
    for (const v of [null, { workId: UUID, name: '', overwrite: false }, { workId: UUID, name: 'a', overwrite: 0 }]) expect(parseTiledSave(v)).toBeNull();
    expect(parseTiledLibraryPrepare({ workId: UUID, opId: UUID2 })).toEqual({ workId: UUID, opId: UUID2 });
    for (const v of [null, { workId: UUID, opId: 'x' }]) expect(parseTiledLibraryPrepare(v)).toBeNull();
    for (const v of [null, { workId: UUID, tile: 'b2', warned: false }, { workId: UUID, tile: null, warned: 1 }]) expect(parseTiledExportPly(v)).toBeNull();
  });
  it('目録: 任意の項目の有無と状態 4 種', () => {
    const base = tiledManifest();
    const bare: TiledManifest = { ...base, pointed: undefined, work: undefined, tiles: base.tiles.map((t) => ({ ...t, src: undefined, deleted: undefined, depth: undefined })) };
    const r = parseTiledManifest(JSON.parse(JSON.stringify(bare)));
    expect(r.ok).toBe(true);
    expect(r.ok && 'work' in r.manifest).toBe(false);
    const saved = tiledManifest({ name: '1F', savedAt: '2026-11-03T11:00:00Z', work: { state: 'done', dirty: false, base: { resultId: 'r1', version: 'v1' }, reason: 'disk' }, pointed: [{ id: UUID, tile: 'A1', imageId: 3, face: 2, box: [1, 2, 3, 4], text: '扉' }] });
    expect(parseTiledManifest(saved)).toEqual({ ok: true, manifest: saved });
    const HEX = 'a'.repeat(64);
    const pano = (depthSource: 'tile' | 'cloud' | null) => ({ imageId: 1, datasetId: 5, position: [0, 0, 0] as const, uses: { B2: { membrane: { state: 'used' as const }, holes: { state: 'notPlanned' as const }, pointing: { state: 'used' as const }, depthSource } } });
    const other = tiledManifest({
      datasets: [{ id: 5, name: 'DS', version: { metadataSha256: HEX, hierarchySha256: HEX, octreeLength: 10 } }],
      panoramas: [pano('tile'), pano('cloud'), pano(null)],
      inference: { variant: 'gpu', form: 'wsl', version: null, models: [{ name: 'm', version: '1' }], libs: [] },
    });
    expect(parseTiledManifest(other)).toEqual({ ok: true, manifest: other });
    expect(parseTiledManifest(mutate((m) => void (m.tiles[0]!['state'] = 'wait'))).ok).toBe(true);
    expect(countTileStates(base.tiles)).toEqual({ wait: 0, done: 2, failed: 1, skipped: 1 });
  });
  it('目録: 読めない形と各項目の違反は corrupt', () => {
    const corrupt = { ok: false, reason: 'corrupt' };
    for (const v of ['{', null, [], { format: 'sv-mesh-tiled', version: '1' }, { format: 'sv-mesh-tiled', version: 0 }]) expect(parseTiledManifest(v)).toEqual(corrupt);
    const bad: ((m: Mutable) => void)[] = [
      (m) => void (m['range'] = null),
      (m) => void (m['range'] = { ...(m['range'] as object), kind: 'room' }),
      (m) => void (m['range'] = { ...(m['range'] as object), size: [0, 20, 3] }),
      (m) => void (m['range'] = { ...(m['range'] as object), floorId: '' }),
      (m) => void (m['range'] = { ...(m['range'] as object), floorName: 5 }),
      (m) => void delete (m['range'] as Record<string, unknown>)['yaw'],
      (m) => void (m['grid'] = null),
      (m) => void (m['grid'] = { ...(m['grid'] as object), cols: 3 }),
      (m) => void (m['grid'] = { ...(m['grid'] as object), overlap: 0.25 }),
      (m) => void delete (m['grid'] as Record<string, unknown>)['rows'],
      (m) => void (m['conditions'] = null),
      (m) => void (m['conditions'] = { ...(m['conditions'] as object), threads: 0 }),
      (m) => void (m['conditions'] = { ...(m['conditions'] as object), concurrency: 0 }),
      (m) => void (m['conditions'] = { ...(m['conditions'] as object), plan: [{ stage: 'x', state: 'run' }] }),
      (m) => void (m['conditions'] = { ...(m['conditions'] as object), plan: 'x' }),
      (m) => void (m['conditions'] = { ...(m['conditions'] as object), mask: { state: 'maybe' } }),
      (m) => void (m['conditions'] = { ...(m['conditions'] as object), voxelSize: 1 }),
      (m) => void (m['datasets'] = [{ id: -1, name: 'x', version: null }]),
      (m) => void (m['datasets'] = 'x'),
      (m) => void (m['datasets'] = [{ id: 1, name: 'x', version: { metadataSha256: 'z' } }]),
      (m) => void (m['panoramas'] = 'x'),
      (m) => void (m['panoramas'] = [null]),
      (m) => void (m['panoramas'] = [{ imageId: 1, datasetId: 1, position: [0, 0] }]),
      (m) => void (m['panoramas'] = [{ imageId: 1, datasetId: 1, position: [0, 0, 0], uses: { a1: {} } }]),
      (m) => void (m['panoramas'] = [{ imageId: 1, datasetId: 1, position: [0, 0, 0], uses: { A1: { membrane: { state: 'skipped' }, holes: { state: 'used' }, pointing: { state: 'used' }, depthSource: null } } }]),
      (m) => void (m['inference'] = null),
      (m) => void (m['inference'] = { ...(m['inference'] as object), variant: 'tpu' }),
      (m) => void (m['inference'] = { ...(m['inference'] as object), version: 3 }),
      (m) => void (m['inference'] = { ...(m['inference'] as object), libs: 'x' }),
      (m) => void (m['ranAt'] = 'yesterday'),
      (m) => void (m['stats'] = null),
      (m) => void delete (m['stats'] as Record<string, unknown>)['elapsedMs'],
      (m) => void (m['stats'] = { ...(m['stats'] as object), points: { range: -1 } }),
      (m) => void (m['stats'] = { ...(m['stats'] as object), faces: {} }),
      (m) => void (m['stats'] = { ...(m['stats'] as object), marks: {} }),
      (m) => void (m['stats'] = { ...(m['stats'] as object), counts: { wait: 0 } }),
      (m) => void (m['stats'] = { ...(m['stats'] as object), reasons: { skipped: { busy: 1 }, failed: {} } }),
      (m) => void (m['stats'] = { ...(m['stats'] as object), reasons: null }),
      (m) => void (m['stats'] = { ...(m['stats'] as object), durationMs: -1 }),
      (m) => void ((m as Record<string, unknown>)['tiles'] = 'x'),
      (m) => void (m.tiles[0] = null as unknown as Record<string, unknown>),
      (m) => void delete m.tiles[0]!['gen'],
      (m) => void (m.tiles[0]!['col'] = 1),
      (m) => void (m.tiles[0]!['core'] = { min: [0, 0, 0] }),
      (m) => void (m.tiles[0]!['core'] = { min: [-10, -10, 0], max: [0, 0, 3.1] }),
      (m) => void (m.tiles[0]!['state'] = 'running'),
      (m) => void (m.tiles[0]!['reason'] = 'busy'),
      (m) => void (m.tiles[0]!['gen'] = 0),
      (m) => void (m.tiles[0]!['depth'] = { value: 10 }),
      (m) => void (m.tiles[0]!['stats'] = {}),
      (m) => void (m.tiles[0]!['levels'] = 'x'),
      (m) => void (m.tiles[0]!['levels'] = (m.tiles[0]!['levels'] as unknown[]).slice(0, 2)),
      (m) => void ((m.tiles[0]!['levels'] as Record<string, unknown>[])[1]!['file'] = 'A1-g1-l2.glb'),
      (m) => void ((m.tiles[0]!['levels'] as Record<string, unknown>[])[0]!['file'] = 'B1-g1-l0.glb'),
      (m) => void ((m.tiles[0]!['levels'] as Record<string, unknown>[])[0]!['file'] = '../A1-g1-l0.glb'),
      (m) => void ((m.tiles[0]!['levels'] as Record<string, unknown>[])[0]!['bytes'] = -1),
      (m) => void ((m.tiles[0]!['levels'] as unknown[])[0] = null),
      (m) => void delete (m.tiles[0]!['levels'] as Record<string, unknown>[])[0]!['bbox'],
      (m) => void (m.tiles[0]!['marks'] = null),
      (m) => void (m.tiles[0]!['marks'] = { file: 'A1-g1-l0.glb', bytes: 1 }),
      (m) => void (m.tiles[0]!['marks'] = { file: 'A1-g1-marks.bin', bytes: 'x' }),
      (m) => void (m.tiles[0]!['src'] = 'disk'),
      (m) => void (m.tiles[0]!['deleted'] = -1),
      (m) => void (m['pointed'] = 'x'),
      (m) => void (m['pointed'] = [null]),
      (m) => void (m['pointed'] = [{ id: UUID, tile: 'A1', imageId: 3, face: 6, box: [1, 2, 3, 4], text: 'a' }]),
      (m) => void (m['pointed'] = [{ id: UUID, tile: 'A1', imageId: 3, face: 0, box: [3, 2, 1, 4], text: 'a' }]),
      (m) => void (m['pointed'] = [{ id: UUID, tile: 'A1', imageId: 3, face: 0, box: [1, 2, 3, 4], text: 'a'.repeat(201) }]),
      (m) => void (m['pointed'] = [{ id: 'x', tile: 'A1', imageId: 3, face: 0, box: [1, 2, 3, 4], text: 'a' }]),
      (m) => void (m['work'] = null),
      (m) => void (m['work'] = { state: 'running' }),
      (m) => void (m['work'] = { state: 'paused', dirty: true, base: { resultId: '' , version: 'v' } }),
      (m) => void (m['work'] = { state: 'paused', dirty: true, base: null }),
      (m) => void (m['work'] = { state: 'paused', dirty: true, reason: 'tooLarge' }),
      (m) => void (m['name'] = ''),
      (m) => void (m['savedAt'] = 'x'),
      (m) => void (m['panoramas'] = [{ imageId: 1, datasetId: 1, position: [0, 0, 0], uses: { A1: { membrane: null, holes: { state: 'used' }, pointing: { state: 'used' }, depthSource: null } } }]),
      (m) => void (m['panoramas'] = [{ imageId: 1, datasetId: 1, position: [0, 0, 0], uses: { A1: { membrane: { state: 'used' }, holes: { state: 'used' }, pointing: { state: 'used' }, depthSource: 'lidar' } } }]),
      (m) => void (m['inference'] = { ...(m['inference'] as object), form: 'vm' }),
    ];
    bad.forEach((fn, i) => expect(parseTiledManifest(mutate(fn)), String(i)).toEqual(corrupt));
  });
  it('ファイルの名前・理由・知らせの形', () => {
    expect(tileLevelFile('AA12', 3, 1)).toBe('AA12-g3-l1.glb');
    expect(tileMarksFile('B2', 1)).toBe('B2-g1-marks.bin');
    expect(parseTileFileName('AA12-g3-l1.glb')).toEqual({ tile: 'AA12', gen: 3, kind: 'l1' });
    expect(parseTileFileName('B2-g1-marks.bin')).toEqual({ tile: 'B2', gen: 1, kind: 'marks' });
    for (const bad of [null, 'B2-g0-l0.glb', 'B2-g1-l3.glb', 'b2-g1-l0.glb', 'B2-g1-marks.glb', '../B2-g1-l0.glb', 'B2-g1-l0.glb/x']) expect(parseTileFileName(bad)).toBeNull();
    expect(isMeshTiledReason('networkRepeated')).toBe(true);
    expect(isMeshTiledReason('rangeMismatch')).toBe(false);
    expect(isMeshTiledChanged({ workId: UUID, state: 'running', tiles: [], running: [], stats: {}, concurrency: { n: 1 } })).toBe(true);
    expect(isMeshTiledChanged({ workId: 'x', state: 'running', tiles: [], running: [], stats: {}, concurrency: {} })).toBe(false);
    expect(isMeshTiledChanged(null)).toBe(false);
  });
});
