// 簡易物理の状態のサービス(詳細設計 §65.12。単体試験仕様 test-unit/model-physics-2.yml)。偽の箱・場面・層・構築・キャッシュの口で状態と契機を見る。
import { createHash } from 'node:crypto';
import { signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type AppSettings, type SettingsPatch } from '../../../src/shared/bridge-api.ts';
import type { CropBox } from '../../../src/shared/crop.ts';
import { DEFAULT_MODEL_PHYSICS, DEFAULT_PHYSICS_VOXEL, type PhysicsIndexKey, type PhysicsKeyCloud } from '../../../src/shared/model-physics.ts';
import type { Vec3 } from '../../../src/shared/node-box.ts';
import type { IndexRunInput, IndexRunOutcome, IndexRunProgress } from '../../../src/renderer/physics/index-run.ts';
import type { OccupancyIndex } from '../../../src/renderer/physics/occupancy-index.ts';
import { ModelPhysicsService, type PhysicsLayerPort, type PhysicsRow } from '../../../src/renderer/services/model-physics.service.ts';
import { mergeSettings } from '../../../src/renderer/services/settings.service.ts';
import { startContactRule, sweepMove } from '../../../src/renderer/physics/sweep.ts';
import type { HideShape } from '../../../src/renderer/view/hide-volume.ts';
import type { OverlapJudge } from '../../../src/renderer/view/cloud-overlap.ts';
import { planOverlapGrid } from '../../../src/shared/overlap-grid.ts';
import { WinnerTable } from '../../../src/shared/overlap-table.ts';
import { BOX, FLOOR, FakeShape, ID, makeIndex, modelM, plane, wallX } from '../physics/physics-fakes.ts';

// 規則 B を作った回数と、startContactRule・sweepMove に渡る接地を見るため、本物へ素通しする spy に包む(UT-7710・UT-7711・UT-7733〜UT-7739)。
vi.mock('../../../src/renderer/physics/sweep.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/renderer/physics/sweep.ts')>();
  return { ...actual, startContactRule: vi.fn(actual.startContactRule), sweepMove: vi.fn(actual.sweepMove) };
});

const CLOUD: PhysicsKeyCloud = { datasetId: 1, points: 10, boundingBox: { min: [0, 0, 0], max: [1, 1, 1] }, firstChunkSize: 22, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], visibilityFirstChunkSize: null };

interface Pending {
  readonly input: IndexRunInput;
  readonly signal: AbortSignal;
  readonly progress: (p: IndexRunProgress) => void;
  resolve(o: IndexRunOutcome): void;
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

/** 四元数 ID の姿勢(サイト座標)。 */
const at = (position: Vec3) => ({ position, quaternion: ID });

function harness(options: { settled?: CropBox | null; cached?: OccupancyIndex | null; points?: readonly Vec3[] } = {}) {
  const settings = signal<AppSettings>(DEFAULT_SETTINGS);
  const patches: SettingsPatch[] = [];
  const settingsPort = {
    settings,
    patch: vi.fn(async (p: SettingsPatch) => {
      patches.push(p);
      settings.update((s) => mergeSettings(s, p));
      return true;
    }),
  };
  const settled = signal<CropBox | null>(options.settled === undefined ? BOX : options.settled);
  const box = signal<CropBox | null>(settled());
  const site = signal<{ handle: number; instanceId: string; siteId: number } | null>({ handle: 3, instanceId: 'i1', siteId: 7 });
  const clouds = signal<PhysicsKeyCloud[]>([CLOUD]);
  const hide = signal<HideShape[]>([]);
  const judge = signal<OverlapJudge | null>(null);
  const overlapPending = signal(false);
  const sha256 = vi.fn(async (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex'));
  const rows = signal<PhysicsRow[]>([
    { id: 'A', visible: true, ready: true },
    { id: 'B', visible: true, ready: true },
  ]);
  const poses = new Map<string, { position: Vec3; quaternion: readonly [number, number, number, number]; scale: Vec3 }>([
    ['A', { position: [0, 0, 0.02], quaternion: ID, scale: [1, 1, 1] }],
    ['B', { position: [3, 0, 0.02], quaternion: ID, scale: [1, 1, 1] }],
  ]);
  const revisions = new Map([['A', 1], ['B', 2]]);
  const tints: [string, string | null][] = [];
  const contacts: (Float32Array | null)[] = [];
  const flags = { layerOn: true, ready: true, buildNull: false };
  const floors: { floor: number; region: { xMin: number; yMin: number; xMax: number; yMax: number } | null }[] = [];
  const layer: PhysicsLayerPort = {
    pose: (id) => poses.get(id) ?? null,
    shapeRevision: (id) => revisions.get(id) ?? null,
    setPhysicsTint: (id, t) => void tints.push([id, t]),
    setPhysicsContacts: (_o, p) => void contacts.push(p),
  };
  const shapes = new Map<string, FakeShape>();
  const buildShape = vi.fn((id: string, scale: Vec3 = [1, 1, 1]): FakeShape | null => {
    if (flags.buildNull) return null;
    // M(x・y [−0.25, 0.25]・z [0, 0.5])に尺度を当てた形(尺度 1 なら modelM と同じ)。
    const s = scale.every((v) => v === 1) ? modelM() : new FakeShape([{ min: [-0.25 * scale[0], -0.25 * scale[1], 0], max: [0.25 * scale[0], 0.25 * scale[1], 0.5 * scale[2]] }]);
    shapes.set(id, s);
    return s;
  });
  const pending: Pending[] = [];
  const run = vi.fn((input: IndexRunInput, sig: AbortSignal, progress: (p: IndexRunProgress) => void) => new Promise<IndexRunOutcome>((resolve) => pending.push({ input, signal: sig, progress, resolve })));
  const order: string[] = [];
  const cache = {
    read: vi.fn(async () => (order.push('read'), options.cached ?? null)),
    write: vi.fn(async () => true),
    remove: vi.fn(async () => void order.push('remove')),
  };
  run.mockImplementation((input, sig, progress) => {
    order.push('run');
    return new Promise<IndexRunOutcome>((resolve) => pending.push({ input, signal: sig, progress, resolve }));
  });
  const service = new ModelPhysicsService({
    settings: settingsPort,
    crop: { settled: () => settled(), box: () => box() },
    site: () => site(),
    sources: () => [],
    clouds: () => clouds(),
    ready: () => flags.ready,
    hide: () => hide(),
    overlap: { judge: () => judge(), pending: () => overlapPending(), sha256 },
    layer: () => (flags.layerOn ? layer : null),
    rows: () => rows(),
    floors: () => floors,
    run,
    cache,
    buildShape,
  });
  const index = (pts: readonly Vec3[] = options.points ?? FLOOR, b: CropBox = settled() ?? BOX): OccupancyIndex => ({ ...makeIndex(pts, b), unreadable: 1 });
  /** 走っている最後の構築を成功で終える。 */
  const finish = async (o: IndexRunOutcome | null = null): Promise<void> => {
    const p = pending.at(-1)!;
    p.resolve(o ?? { ok: true, index: index(), stats: { nodes: 1, points: 1, representatives: 1, unreadable: 1, elapsedMs: 1 } });
    await flush();
  };
  /** 入れて構築まで終える。 */
  const ready = async (): Promise<void> => {
    service.setEnabled(true);
    await flush();
    await finish();
  };
  return { flags, floors, service, settings, settingsPort, patches, settled, box, site, clouds, hide, judge, overlapPending, sha256, rows, poses, revisions, tints, contacts, shapes, buildShape, run, pending, cache, order, finish, ready, index };
}

describe('UT-7037 setEnabled・active・切ったときの後始末', () => {
  it('a. 確定した箱が無ければ入れずに案内、patch を呼ばない', () => {
    const h = harness({ settled: null });
    h.service.setEnabled(true);
    expect(h.service.needCrop()).toBe(true);
    expect(h.settingsPort.patch).not.toHaveBeenCalled();
    expect(h.service.settings().enabled).toBe(false);
  });
  it('b. キャッシュに無ければ loading → building → ready、stats と形 2 つ', async () => {
    const h = harness();
    h.service.setEnabled(true);
    expect(h.patches[0]).toEqual({ modelPhysics: { enabled: true } });
    expect(h.service.indexState()).toBe('loading');
    await flush();
    expect(h.service.indexState()).toBe('building');
    h.pending[0]!.progress({ stage: 'points', done: 1, total: 2 });
    expect(h.service.progress()?.stage).toBe('points');
    await h.finish();
    expect(h.service.indexState()).toBe('ready');
    expect(h.service.stats()).toEqual({ kind: 'points', indexCount: FLOOR.length, voxel: DEFAULT_PHYSICS_VOXEL, unreadable: 1 });
    expect(h.buildShape).toHaveBeenCalledTimes(2);
    expect(h.cache.write).toHaveBeenCalledTimes(1);
  });
  it('c. キャッシュに一致する索引があれば構築を呼ばない', async () => {
    const h = harness({ cached: makeIndex(FLOOR) });
    h.service.setEnabled(true);
    expect(h.service.indexState()).toBe('loading');
    await flush();
    expect(h.service.indexState()).toBe('ready');
    expect(h.run).not.toHaveBeenCalled();
  });
  it('d. active は使える索引がある間だけ真(古い索引の building・stale・failed も真)', async () => {
    const h = harness();
    h.service.setEnabled(true);
    expect(h.service.active()).toBe(false);
    await flush();
    expect(h.service.active()).toBe(false);
    await h.finish({ ok: false, reason: 'memory' });
    expect([h.service.indexState(), h.service.active()]).toEqual(['failed', false]);
    h.service.rebuild();
    await flush();
    await h.finish();
    expect([h.service.indexState(), h.service.active()]).toEqual(['ready', true]);
    h.settled.set({ ...BOX, size: [9, 9, 4] });
    h.box.set(h.settled());
    h.service.refresh();
    await flush();
    expect([h.service.indexState(), h.service.active()]).toEqual(['building', true]);
    h.box.set({ ...BOX, size: [8, 8, 4] });
    h.service.cancel();
    expect([h.service.indexState(), h.service.active()]).toEqual(['stale', true]);
    h.service.rebuild();
    await flush();
    await h.finish({ ok: false, reason: 'hierarchy' });
    expect([h.service.indexState(), h.service.active()]).toEqual(['failed', true]);
  });
  it('e. 切ると off、judgement null、上掛けを外して接触点 null', async () => {
    const h = harness({ points: [...FLOOR, ...wallX(1, -2, 2, 0, 2)] });
    await h.ready();
    h.service.dragBegin('A', 'x');
    h.service.dragMove('A', at([0, 0, 0.02]), at([2, 0, 0.02]));
    expect(h.service.judgement()).not.toBeNull();
    h.service.setEnabled(false);
    expect(h.service.indexState()).toBe('off');
    expect(h.service.judgement()).toBeNull();
    expect(h.tints).toEqual(expect.arrayContaining([['A', null], ['B', null]]));
    expect(h.contacts.at(-1)).toBeNull();
    expect(h.service.active()).toBe(false);
  });
});

describe('UT-7038 setSetting・setVoxel・rebuild・cancel と構築の失敗', () => {
  it('a. clearance は保存だけで構築を呼ばない', async () => {
    const h = harness();
    await h.ready();
    h.service.setSetting({ clearance: 0.03 });
    expect(h.patches.at(-1)).toEqual({ modelPhysics: { clearance: 0.03 } });
    expect(h.run).toHaveBeenCalledTimes(1);
  });
  it('b. occupancyMin は作り直す', async () => {
    const h = harness();
    await h.ready();
    h.service.setSetting({ occupancyMin: 2 });
    await flush();
    expect(h.run).toHaveBeenCalledTimes(2);
  });
  it('c. setVoxel は physicsVoxel を保存して作り直す', async () => {
    const h = harness();
    await h.ready();
    h.service.setVoxel(0.02);
    await flush();
    expect(h.patches.at(-1)).toEqual({ physicsVoxel: { instanceId: 'i1', siteId: 7, voxel: 0.02, mode: 'points' } });
    expect(h.run).toHaveBeenCalledTimes(2);
    expect(h.pending.at(-1)!.input.voxel).toBe(0.02);
  });
  it('d. bottomSpacing は構築を呼ばず、次の判定で高さマップを作り直す', async () => {
    const h = harness();
    await h.ready();
    h.service.judge('A');
    const ups = h.shapes.get('A')!.calls.up;
    h.service.judge('A');
    expect(h.shapes.get('A')!.calls.up).toBe(ups);
    h.service.setSetting({ bottomSpacing: 0.1 });
    expect(h.run).toHaveBeenCalledTimes(1);
    h.service.judge('A');
    expect(h.shapes.get('A')!.calls.up).toBeGreaterThan(ups);
  });
  it('e. rebuild はキャッシュを消してから構築する', async () => {
    const h = harness();
    await h.ready();
    h.service.rebuild();
    await flush();
    expect(h.order.slice(-2)).toEqual(['remove', 'run']);
    expect(h.cache.remove).toHaveBeenCalledWith(3);
  });
  it('f. 古い索引のある構築を cancel すると stale・failure null で判定を続ける', async () => {
    const h = harness();
    await h.ready();
    h.service.rebuild();
    await flush();
    h.service.cancel();
    expect(h.pending.at(-1)!.signal.aborted).toBe(true);
    expect([h.service.indexState(), h.service.failure(), h.service.active()]).toEqual(['stale', null, true]);
  });
  it('g. 索引の無い構築を cancel すると off で enabled は真のまま', async () => {
    const h = harness();
    h.service.setEnabled(true);
    await flush();
    h.service.cancel();
    expect(h.service.indexState()).toBe('off');
    expect(h.service.settings().enabled).toBe(true);
  });
  it.each(['tooMany', 'memory', 'hierarchy'] as const)('h. 構築が %s に終わると failed', async (reason) => {
    const h = harness();
    h.service.setEnabled(true);
    await flush();
    await h.finish({ ok: false, reason });
    expect([h.service.indexState(), h.service.failure()]).toEqual(['failed', reason]);
  });
});

describe('UT-7039 箱・サイト・点群・スペースクリア・場面の契機', () => {
  it('a. box だけが替わる間は stale で判定する', async () => {
    const h = harness();
    await h.ready();
    h.box.set({ ...BOX, center: [0.5, 0, 1] });
    h.service.refresh();
    expect(h.service.indexState()).toBe('stale');
    h.service.dragBegin('A', 'x');
    expect(h.service.dragMove('A', at([0, 0, 0.02]), at([0.3, 0, 0.02]))).not.toBeNull();
  });
  it('b. settled が替わると構築の間は古い索引で判定し、終えると新しい索引に替わる', async () => {
    const h = harness();
    await h.ready();
    const moved: CropBox = { ...BOX, center: [0.5, 0, 1] };
    h.settled.set(moved);
    h.box.set(moved);
    h.service.refresh();
    await flush();
    expect(h.service.indexState()).toBe('building');
    expect(h.service.judge('A')).not.toBeNull();
    await h.finish({ ok: true, index: h.index(FLOOR, moved), stats: { nodes: 1, points: 1, representatives: 1, unreadable: 0, elapsedMs: 1 } });
    expect(h.service.indexState()).toBe('ready');
    expect(h.service.judge('A')!.origin).toEqual([0.5, 0, 1]);
  });
  it('c. 構築の途中の別の契機は走っている構築を止めて始め直す', async () => {
    const h = harness();
    h.service.setEnabled(true);
    await flush();
    h.service.setSetting({ occupancyMin: 3 });
    await flush();
    expect(h.pending[0]!.signal.aborted).toBe(true);
    expect(h.run).toHaveBeenCalledTimes(2);
  });
  it('d. settled が null なら noCrop で索引を捨て、enabled を書き換えず、戻すと用意し直す', async () => {
    const h = harness();
    await h.ready();
    h.settled.set(null);
    h.service.refresh();
    expect([h.service.indexState(), h.service.active(), h.service.settings().enabled]).toEqual(['noCrop', false, true]);
    h.settled.set(BOX);
    h.service.refresh();
    await flush();
    expect(h.cache.read).toHaveBeenCalledTimes(2);
    expect(h.run).toHaveBeenCalledTimes(2);
  });
  it('e. サイトが替わると構築を止め、新しいサイトの v と箱でキャッシュを読む', async () => {
    const h = harness();
    h.service.setEnabled(true);
    await flush();
    h.settings.update((s) => ({ ...s, physicsVoxels: [{ instanceId: 'i1', siteId: 8, voxel: 0.1 }] }));
    h.site.set({ handle: 4, instanceId: 'i1', siteId: 8 });
    h.service.refresh();
    expect(h.pending[0]!.signal.aborted).toBe(true);
    const calls = h.cache.read.mock.calls as unknown as [number, { voxel: number }][];
    expect(calls.at(-1)![0]).toBe(4);
    expect(calls.at(-1)![1].voxel).toBe(0.1);
  });
  it('f・g. 補助の指紋・スペースクリアの立体の変化で作り直す', async () => {
    const h = harness();
    await h.ready();
    h.clouds.set([{ ...CLOUD, points: 11 }]);
    h.service.refresh();
    await flush();
    expect(h.run).toHaveBeenCalledTimes(2);
    await h.finish();
    h.hide.set([{ origin: [0, 0, 0], orientationDeg: [0, 0, 0], vertices: [[0, 0], [1, 0], [1, 1]], bottom: 0, top: 1 }]);
    h.service.refresh();
    await flush();
    expect(h.run).toHaveBeenCalledTimes(3);
  });
  it('h・i. 行が消えるとその形を捨て、新しい行の読み込みが ready になると形を作る', async () => {
    const h = harness();
    await h.ready();
    expect(h.buildShape).toHaveBeenCalledTimes(2);
    h.rows.set([{ id: 'A', visible: true, ready: true }]);
    h.service.rowsChanged();
    h.rows.set([{ id: 'A', visible: true, ready: true }, { id: 'B', visible: true, ready: true }]);
    h.service.rowsChanged();
    expect(h.buildShape).toHaveBeenCalledTimes(3);
    h.poses.set('C', { position: [-3, 0, 0.02], quaternion: ID, scale: [1, 1, 1] });
    h.revisions.set('C', 3);
    h.rows.set([...h.rows(), { id: 'C', visible: true, ready: false }]);
    h.service.rowsChanged();
    expect(h.buildShape).toHaveBeenCalledTimes(3);
    h.rows.set([...h.rows().slice(0, 2), { id: 'C', visible: true, ready: true }]);
    h.service.rowsChanged();
    expect(h.buildShape).toHaveBeenLastCalledWith('C', [1, 1, 1]);
  });
});

describe('UT-7040 コントローラへの口は姿勢と判定を返すだけで、dragMove は from と to の姿勢を受けて軸に応じて拘束する', () => {
  const wall = [...FLOOR, ...wallX(1, -2, 2, 0, 2)];
  it('a. X の軸のドラッグは壁の手前の位置と hit を返し、層へ書かない', async () => {
    const h = harness({ points: wall });
    await h.ready();
    h.service.dragBegin('A', 'x');
    const tints = h.tints.length;
    const r = h.service.dragMove('A', at([0, 0, 0.02]), at([2, 0, 0.02]))!;
    expect(r.position![0]).toBeCloseTo(0.73, 2);
    expect(r.quaternion).toEqual(ID);
    expect(h.service.judgement()?.kind).toBe('hit');
    expect(h.service.judgement()!.contacts).toBeGreaterThanOrEqual(1);
    h.service.dragEnd('A', false);
    expect(h.tints.length).toBe(tints);
  });
  it('b. Z の軸のドラッグは当たらない to をその位置と四元数で、床へ食い込む to を from の位置と四元数で返す', async () => {
    const h = harness();
    await h.ready();
    h.service.dragBegin('A', 'z');
    const up = h.service.dragMove('A', at([0, 0, 0.02]), at([0, 0, 0.5]))!;
    up.position!.forEach((v, a) => expect(v).toBeCloseTo([0, 0, 0.5][a]!, 9));
    expect(up.quaternion).toEqual(ID);
    expect(up.kind).toBeNull();
    const down = h.service.dragMove('A', at([0, 0, 0.02]), at([0, 0, 0.01]))!;
    down.position!.forEach((v, a) => expect(v).toBeCloseTo([0, 0, 0.02][a]!, 9));
    expect(down.quaternion).toEqual(ID);
    expect(down.kind).toBe('hit');
  });
  it('g. 回転のドラッグで壁へ食い込む四元数の to は from の位置と四元数を返す', async () => {
    const h = harness({ points: [...FLOOR, ...wallX(0.3, -1, 1, 0, 2)] });
    await h.ready();
    h.service.dragBegin('A', null, 'rotate');
    const q20: readonly [number, number, number, number] = [0, 0, Math.sin(Math.PI / 18), Math.cos(Math.PI / 18)];
    const r = h.service.dragMove('A', at([0, 0, 0.02]), { position: [0, 0, 0.02], quaternion: q20 })!;
    r.position!.forEach((v, a) => expect(v).toBeCloseTo([0, 0, 0.02][a]!, 9));
    expect(r.quaternion).toEqual(ID);
    expect(r.kind).toBe('hit');
  });
  it('c. 回した後の settle は落とし直した z を返す', async () => {
    const h = harness();
    await h.ready();
    h.poses.set('A', { position: [0, 0, 0.7], quaternion: [0, 0, Math.SQRT1_2, Math.SQRT1_2], scale: [1, 1, 1] });
    const r = h.service.settle('A')!;
    expect(r.position![2]).toBeCloseTo(0.02, 6);
  });
  it('d. 相手と重なる位置の judge は位置を返さず hit で相手の ID を含む', async () => {
    const h = harness();
    await h.ready();
    h.poses.set('B', { position: [0.3, 0, 0.02], quaternion: ID, scale: [1, 1, 1] });
    const r = h.service.judge('A')!;
    expect(r.position).toBeNull();
    expect(r.kind).toBe('hit');
    expect(r.models).toEqual(['B']);
  });
  it('UT-7040 (judge の範囲の外). outside が free で外接箱が範囲の外の judge は kind outside・接触点 null、stop なら今までどおり edge', async () => {
    const h = harness();
    await h.ready();
    h.poses.set('A', { position: [0, 6, 0.02], quaternion: ID, scale: [1, 1, 1] });
    expect(h.service.judge('A')!.kind).toBe('edge');
    h.service.setSetting({ outside: 'free' });
    const r = h.service.judge('A')!;
    expect(r.kind).toBe('outside');
    expect(r.contacts).toBeNull();
    expect(r.position).toBeNull();
    expect(h.service.judgement()?.kind).toBe('outside');
  });
  it('e. 範囲の外の手がかりの dropAt は outside で位置を変えない', async () => {
    const h = harness();
    await h.ready();
    const r = h.service.dropAt('A', { point: [0, 0, 3.5], source: 'cloud', normal: null, view: [0, 0, -1] })!;
    expect([r.kind, r.position]).toEqual(['outside', null]);
  });
  it('f. queueDrop は takeQueued で 1 度だけ受ける', () => {
    const h = harness();
    const hint = { point: [0, 0, 0] as Vec3, source: 'cloud' as const, normal: null, view: [0, 0, -1] as Vec3 };
    h.service.queueDrop('A', hint);
    expect(h.service.takeQueued('A')).toBe(hint);
    expect(h.service.takeQueued('A')).toBeNull();
  });
});

describe('UT-7037 の分岐: 入切と active の前提', () => {
  it('サイトが無い間の settings は既定の v、indexCount は索引が無ければ 0', () => {
    const h = harness();
    h.site.set(null);
    expect(h.service.settings().voxel).toBe(DEFAULT_PHYSICS_VOXEL);
    expect(h.service.indexCount()).toBe(0);
  });
  it('入っているときの入・切っているときの切は patch を呼ばない', async () => {
    const h = harness();
    h.service.setEnabled(false);
    expect(h.settingsPort.patch).not.toHaveBeenCalled();
    await h.ready();
    h.settingsPort.patch.mockClear();
    h.service.setEnabled(true);
    expect(h.settingsPort.patch).not.toHaveBeenCalled();
    expect(h.service.indexCount()).toBe(FLOOR.length);
  });
  it('層が無い間に切っても投げず、層・形・姿勢が無ければ判定しない', async () => {
    const h = harness();
    await h.ready();
    h.flags.layerOn = false;
    expect(h.service.judge('A')).toBeNull();
    h.service.setEnabled(false);
    expect(h.service.indexState()).toBe('off');
    const g = harness();
    g.flags.buildNull = true;
    await g.ready();
    expect(g.service.judge('A')).toBeNull();
    expect(g.service.judge('Z')).toBeNull();
    g.revisions.delete('A');
    expect(g.service.judge('A')).toBeNull();
  });
  it('足元の無い形(上向きのレイが当たらない)は判定しない', async () => {
    const h = harness();
    h.buildShape.mockImplementation(() => {
      const s = modelM();
      s.raycastUp = () => null;
      return s;
    });
    await h.ready();
    expect(h.service.judge('A')).toBeNull();
  });
  it('索引を入れ替えるとき、box が settled と違えば stale、読み込み中の行の形は作らない', async () => {
    const h = harness();
    h.rows.set([{ id: 'A', visible: true, ready: true }, { id: 'B', visible: true, ready: false }]);
    h.service.setEnabled(true);
    await flush();
    h.box.set({ ...BOX, center: [0.5, 0, 1] });
    await h.finish();
    expect(h.service.indexState()).toBe('stale');
    expect(h.buildShape).toHaveBeenCalledTimes(1);
  });
});

describe('UT-7038 の分岐: rebuild・cancel・構築の世代', () => {
  it('rebuild はサイト・箱・入が無ければ何もしない', () => {
    const h = harness();
    h.service.rebuild();
    expect(h.cache.remove).not.toHaveBeenCalled();
    const n = harness({ settled: null });
    n.settingsPort.patch({ modelPhysics: { enabled: true } });
    n.service.rebuild();
    n.site.set(null);
    n.service.rebuild();
    expect(n.cache.remove).not.toHaveBeenCalled();
  });
  it('キャッシュを消している間に切ると構築しない。サイトが消えても構築しない', async () => {
    const h = harness();
    await h.ready();
    h.service.rebuild();
    h.service.setEnabled(false);
    await flush();
    expect(h.run).toHaveBeenCalledTimes(1);
    const g = harness();
    await g.ready();
    g.service.rebuild();
    g.site.set(null);
    await flush();
    expect(g.run).toHaveBeenCalledTimes(1);
  });
  it('構築していなければ cancel は何もしない', async () => {
    const h = harness();
    await h.ready();
    h.service.cancel();
    expect(h.service.indexState()).toBe('ready');
  });
  it('setVoxel はサイトが無ければ保存しない', () => {
    const h = harness();
    h.site.set(null);
    h.service.setVoxel(0.02);
    expect(h.settingsPort.patch).not.toHaveBeenCalled();
  });
  it('古い世代の読み込み・進み具合・結果は捨て、aborted の結果は索引の有無で stale か off', async () => {
    const h = harness();
    let release: (v: OccupancyIndex | null) => void = () => undefined;
    h.cache.read.mockImplementationOnce(() => new Promise((r) => (release = r)));
    h.service.setEnabled(true);
    h.service.setEnabled(false);
    release(makeIndex(FLOOR));
    await flush();
    expect(h.service.indexState()).toBe('off');
    h.service.setEnabled(true);
    await flush();
    const old = h.pending.at(-1)!;
    h.service.setSetting({ occupancyMin: 4 });
    await flush();
    old.progress({ stage: 'points', done: 9, total: 9 });
    expect(h.service.progress()?.done).not.toBe(9);
    old.resolve({ ok: false, reason: 'memory' });
    await flush();
    expect(h.service.failure()).toBeNull();
    await h.finish({ ok: false, reason: 'aborted' });
    expect(h.service.indexState()).toBe('off');
    h.service.rebuild();
    await flush();
    await h.finish();
    h.service.rebuild();
    await flush();
    await h.finish({ ok: false, reason: 'aborted' });
    expect(h.service.indexState()).toBe('stale');
  });
});

describe('UT-7039 の分岐: refresh の早い戻り', () => {
  it('切のまま・サイトが無い・準備ができていない・同じ構築の契機・元の条件へ戻ったとき', async () => {
    const h = harness();
    h.service.refresh();
    expect(h.service.indexState()).toBe('off');
    await h.ready();
    h.settings.update((s) => ({ ...s, modelPhysics: { ...s.modelPhysics, enabled: false } }));
    h.service.refresh();
    expect(h.service.indexState()).toBe('off');
    h.settings.update((s) => ({ ...s, modelPhysics: { ...s.modelPhysics, enabled: true } }));
    h.site.set(null);
    h.service.refresh();
    expect(h.service.indexState()).toBe('off');
    const g = harness();
    g.flags.ready = false;
    g.service.setEnabled(true);
    expect(g.cache.read).not.toHaveBeenCalled();
    const k = harness();
    await k.ready();
    k.service.setSetting({ occupancyMin: 2 });
    await flush();
    k.service.refresh();
    expect(k.run).toHaveBeenCalledTimes(2);
    k.service.setSetting({ occupancyMin: 1 });
    expect(k.pending.at(-1)!.signal.aborted).toBe(true);
    expect(k.service.indexState()).toBe('ready');
  });
  it('切の間の行の変化は形を作らず、消えた行の待ちを捨て、shapeChanged は入のときだけ作り直す', async () => {
    const h = harness();
    const hint = { point: [0, 0, 0] as Vec3, source: 'cloud' as const, normal: null, view: [0, 0, -1] as Vec3 };
    h.service.queueDrop('B', hint);
    h.rows.set([{ id: 'A', visible: true, ready: true }]);
    h.service.rowsChanged();
    expect(h.service.takeQueued('B')).toBeNull();
    expect(h.buildShape).not.toHaveBeenCalled();
    h.service.shapeChanged('A');
    expect(h.buildShape).not.toHaveBeenCalled();
    await h.ready();
    const n = h.buildShape.mock.calls.length;
    h.service.shapeChanged('A');
    expect(h.buildShape.mock.calls.length).toBe(n + 1);
  });
});

describe('UT-7040 の分岐: コントローラの口の前提と落下先', () => {
  it('判定できない間・dragBegin の無い dragMove は null、別の ID の dragEnd は持ち続ける', async () => {
    const h = harness();
    expect(h.service.dragMove('A', at([0, 0, 0.02]), at([1, 0, 0.02]))).toBeNull();
    expect(h.service.dropAt('A', null)).toBeNull();
    await h.ready();
    expect(h.service.dragMove('A', at([0, 0, 0.02]), at([1, 0, 0.02]))).toBeNull();
    h.service.dragBegin('A', 'x');
    h.service.dragEnd('B', false);
    expect(h.service.dragMove('A', at([0, 0, 0.02]), at([0.1, 0, 0.02]))).not.toBeNull();
    h.service.dragEnd('A', true);
    expect(h.service.dragMove('A', at([0, 0, 0.02]), at([0.1, 0, 0.02]))).toBeNull();
  });
  it('outside が free で範囲の外へ出す移動は outside', async () => {
    const h = harness();
    await h.ready();
    h.service.setSetting({ outside: 'free' });
    h.service.dragBegin('A', 'y');
    expect(h.service.dragMove('A', at([0, 0, 0.02]), at([0, 6, 0.02]))!.kind).toBe('outside');
  });
  it('姿勢の無い行と読み込み中の行は相手の形を持たない', async () => {
    const h = harness();
    await h.ready();
    h.rows.set([...h.rows(), { id: 'Q', visible: true, ready: true }, { id: 'R', visible: true, ready: false }]);
    h.poses.set('R', { position: [0.3, 0, 0.02], quaternion: ID, scale: [1, 1, 1] });
    h.revisions.set('R', 9);
    expect(h.service.judge('A')!.kind).toBeNull();
  });
  it('floorZ の落下先は H 以下で区画の中の最も高い階、無ければ箱の底面', async () => {
    const h = harness({ points: [] });
    await h.ready();
    h.service.setSetting({ fallback: 'floorZ' });
    h.floors.push({ floor: 5, region: null }, { floor: 0.3, region: { xMin: 10, yMin: 10, xMax: 11, yMax: 11 } }, { floor: -0.5, region: { xMin: -1, yMin: -1, xMax: 1, yMax: 1 } }, { floor: -0.7, region: null });
    expect(h.service.settle('A')!.position![2]).toBeCloseTo(-0.5, 9);
    h.floors.splice(0);
    expect(h.service.settle('A')!.position![2]).toBeCloseTo(-1, 9);
  });
  it('direction が down でなければ位置を返さず判定も無し', async () => {
    const h = harness();
    await h.ready();
    h.settings.update((s) => ({ ...s, modelPhysics: { ...s.modelPhysics, direction: 'up' } }));
    const r = h.service.dropAt('A', null)!;
    expect([r.position, r.kind, r.models]).toEqual([null, null, []]);
  });
});

describe('UT-7040 の分岐: 縁の判定・区画の外の階・残る待ち', () => {
  it('範囲の縁を越える位置の judge は edge', async () => {
    const h = harness();
    await h.ready();
    h.poses.set('A', { position: [5, 0, 0.02], quaternion: ID, scale: [1, 1, 1] });
    expect(h.service.judge('A')!.kind).toBe('edge');
  });
  it('H 以下でも区画が xy を含まない階は採らない', async () => {
    const h = harness({ points: [] });
    await h.ready();
    h.service.setSetting({ fallback: 'floorZ' });
    h.floors.push({ floor: -0.2, region: { xMin: 10, yMin: 10, xMax: 11, yMax: 11 } }, { floor: -0.6, region: null });
    expect(h.service.settle('A')!.position![2]).toBeCloseTo(-0.6, 9);
  });
  it('残っている行の待ちは行の変化で捨てない', () => {
    const h = harness();
    const hint = { point: [0, 0, 0] as Vec3, source: 'cloud' as const, normal: null, view: [0, 0, -1] as Vec3 };
    h.service.queueDrop('A', hint);
    h.service.rowsChanged();
    expect(h.service.takeQueued('A')).toBe(hint);
  });
});

describe('UT-7075 setMode は方式を今の v といっしょに 1 つの行で保存して作り直し、同じ値では作り直さず、鍵と構築の入力に方式が入り、統計は方式と indexCount を持ち、tooLarge で failed', () => {
  const keysRead = (h: ReturnType<typeof harness>): PhysicsIndexKey[] => (h.cache.read.mock.calls as unknown as [number, PhysicsIndexKey][]).map((c) => c[1]);
  const bitmapIndex = (count: number): OccupancyIndex => {
    const base = makeIndex([]);
    return { kind: 'bitmap', origin: base.origin, box: base.box, margin: base.margin, grid: base.grid, count, unreadable: 0, voxel: 0.02, cellBlock: new Int32Array(base.grid.nx * base.grid.ny * base.grid.nz).fill(-1), bits: new Uint32Array(0) };
  };
  it('a〜d. setMode(bitmap) は v 0.01 と一緒に保存し、鍵と入力の mode が bitmap、同じ値では作り直さず、setVoxel は mode bitmap を保ち、bitmap の索引で ready', async () => {
    const h = harness();
    await h.ready();
    expect(h.service.settings().mode).toBe('points');
    h.service.setMode('bitmap');
    await flush();
    expect(h.patches.at(-1)).toEqual({ physicsVoxel: { instanceId: 'i1', siteId: 7, voxel: 0.01, mode: 'bitmap' } });
    expect(h.service.settings().mode).toBe('bitmap');
    expect(keysRead(h).at(-1)).toMatchObject({ mode: 'bitmap', cell: 0.25, voxel: 0.01 });
    expect(h.pending.at(-1)!.input).toMatchObject({ mode: 'bitmap', cell: 0.25 });
    expect(h.run).toHaveBeenCalledTimes(2);
    // b. 同じ値では作り直さない
    h.service.setMode('bitmap');
    await flush();
    expect(h.run).toHaveBeenCalledTimes(2);
    // c. setVoxel は今の方式と一緒の行(v 0.02 の bitmap のセルの一辺は 0.26)
    h.service.setVoxel(0.02);
    await flush();
    expect(h.patches.at(-1)).toEqual({ physicsVoxel: { instanceId: 'i1', siteId: 7, voxel: 0.02, mode: 'bitmap' } });
    expect(h.pending.at(-1)!.input).toMatchObject({ mode: 'bitmap', voxel: 0.02 });
    expect(h.pending.at(-1)!.input.cell).toBeCloseTo(0.26, 12);
    // d. bitmap の索引で ready
    await h.finish({ ok: true, index: bitmapIndex(9), stats: { nodes: 1, points: 1, representatives: 9, unreadable: 0, elapsedMs: 1 } });
    expect(h.service.indexState()).toBe('ready');
    expect(h.service.stats()).toEqual({ kind: 'bitmap', indexCount: 9, voxel: 0.02, unreadable: 0 });
    expect(h.service.indexCount()).toBe(9);
    expect(h.service.index()).toEqual({ kind: 'bitmap', count: 9 });
  });
  it('e. 構築が tooLarge に終わると failed・failure tooLarge', async () => {
    const h = harness();
    h.service.setEnabled(true);
    await flush();
    await h.finish({ ok: false, reason: 'tooLarge' });
    expect([h.service.indexState(), h.service.failure()]).toEqual(['failed', 'tooLarge']);
    expect(h.service.index()).toBeNull();
  });
  it('f. 行の mode が bitmap のサイトへ替えると、キャッシュを読む鍵の mode が bitmap', async () => {
    const h = harness();
    await h.ready();
    h.settings.update((s) => ({ ...s, physicsVoxels: [{ instanceId: 'i1', siteId: 8, voxel: 0.03, mode: 'bitmap' }] }));
    h.site.set({ handle: 4, instanceId: 'i1', siteId: 8 });
    h.service.refresh();
    await flush();
    const key = keysRead(h).at(-1)!;
    expect(key).toMatchObject({ mode: 'bitmap', voxel: 0.03 });
    expect(key.cell).toBeCloseTo(0.27, 12);
  });
  it('setMode はサイトが無ければ何もしない', () => {
    const h = harness();
    h.site.set(null);
    h.service.setMode('bitmap');
    expect(h.patches).toEqual([]);
    expect(h.service.settings().mode).toBe('points');
  });
});

describe('UT-7096 setTuning はタイルの一辺と塊の大きさを項目ごとに受けて範囲の外を無視し、次の構築の tileM と次の read・write の塊に使い、走っている構築を替えず、新しいサービスは既定', () => {
  const MiB = 1024 * 1024;
  const lastTile = (h: ReturnType<typeof harness>): number | undefined => h.pending.at(-1)!.input.tileM;
  const chunkOf = (calls: unknown[][], at: number): unknown => calls.at(-1)![at];
  /** 作り直して構築を終える(キャッシュの書き込みまで)。 */
  const rebuild = async (h: ReturnType<typeof harness>): Promise<void> => {
    h.service.rebuild();
    await flush();
    await h.finish();
  };
  it('a・h. 何も呼ばずに入れると tileM 10、read・write の塊は 32 MiB(新しいサービスも同じ)', async () => {
    for (let i = 0; i < 2; i++) {
      const h = harness();
      await h.ready();
      expect(h.pending[0]!.input.tileM).toBe(10);
      expect(chunkOf(h.cache.read.mock.calls, 2)).toBe(32 * MiB);
      expect(chunkOf(h.cache.write.mock.calls, 3)).toBe(32 * MiB);
    }
  });
  it('b・c. tile 3 の後の rebuild は tileM 3・塊 32 MiB、続けて chunk 1 MiB の後はサイトを開き直した read と write の塊が 1 MiB で tileM 3 のまま', async () => {
    const h = harness();
    await h.ready();
    h.service.setTuning({ tile: 3 });
    await rebuild(h);
    expect(lastTile(h)).toBe(3);
    expect(chunkOf(h.cache.write.mock.calls, 3)).toBe(32 * MiB);
    h.service.setTuning({ chunk: MiB });
    h.site.set({ handle: 4, instanceId: 'i1', siteId: 8 });
    h.service.refresh();
    await flush();
    expect(chunkOf(h.cache.read.mock.calls, 2)).toBe(MiB);
    await h.finish();
    expect(lastTile(h)).toBe(3);
    expect(chunkOf(h.cache.write.mock.calls, 3)).toBe(MiB);
  });
  it('d・e. 範囲の外の値は無視し、tile 1・chunk 64 KiB と 32 MiB は受ける', async () => {
    const h = harness();
    await h.ready();
    h.service.setTuning({ tile: 3, chunk: MiB });
    for (const t of [0.99, Number.NaN, Number.POSITIVE_INFINITY, '3' as unknown as number]) h.service.setTuning({ tile: t });
    for (const c of [65535, 32 * MiB + 1, 65536.5]) h.service.setTuning({ chunk: c });
    await rebuild(h);
    expect(lastTile(h)).toBe(3);
    expect(chunkOf(h.cache.write.mock.calls, 3)).toBe(MiB);
    h.service.setTuning({ tile: 1, chunk: 65536 });
    await rebuild(h);
    expect(lastTile(h)).toBe(1);
    expect(chunkOf(h.cache.write.mock.calls, 3)).toBe(65536);
    h.service.setTuning({ chunk: 32 * MiB });
    await rebuild(h);
    expect(chunkOf(h.cache.write.mock.calls, 3)).toBe(32 * MiB);
  });
  it('f. 構築を待たせている間の tile 5 はその構築を替えず、次の構築から', async () => {
    const h = harness();
    h.service.setTuning({ tile: 3 });
    h.service.setEnabled(true);
    await flush();
    const first = h.pending.at(-1)!.input;
    h.service.setTuning({ tile: 5 });
    expect(first.tileM).toBe(3);
    await h.finish();
    await rebuild(h);
    expect(lastTile(h)).toBe(5);
  });
  it('g. サイトを開く前の tile 2 は最初の構築に効く', async () => {
    const h = harness();
    h.site.set(null);
    h.service.setTuning({ tile: 2 });
    h.site.set({ handle: 3, instanceId: 'i1', siteId: 7 });
    await h.ready();
    expect(h.pending[0]!.input.tileM).toBe(2);
  });
});

// ---- 規則 B の持ち方(単体試験仕様 test-unit/model-physics-5.yml) ----

describe('UT-7710 移動・回転の dragBegin で規則 B を 1 回作って dragMove に渡し、作れなかった・索引の入れ替え・設定の変更ではその回の from で作り直し、尺度では作らず、dragEnd で捨てる', () => {
  /** 床と、A(z 0.02)の +x の側面から 0.01 の 1 点(z 0.3)。 */
  const NEAR: Vec3[] = [...FLOOR, [0.26, 0, 0.3]];
  const rules = vi.mocked(startContactRule);
  const setup = async () => {
    const h = harness({ points: NEAR });
    await h.ready();
    rules.mockClear();
    return h;
  };
  it('a. dragBegin(X) で 1 回作り、2 回目の dragMove も始めの d0 で (−0.002, 0, 0.02) へ通る', async () => {
    const h = await setup();
    h.service.dragBegin('A', 'x');
    expect(rules).toHaveBeenCalledTimes(1);
    h.service.dragMove('A', at([0, 0, 0.02]), at([-0.005, 0, 0.02]));
    const r = h.service.dragMove('A', at([-0.005, 0, 0.02]), at([-0.002, 0, 0.02]))!;
    expect(rules).toHaveBeenCalledTimes(1);
    r.position!.forEach((v, a) => expect(v).toBeCloseTo([-0.002, 0, 0.02][a]!, 6));
  });
  it('b. dragBegin(rotate) → dragMove 2 回でも 1 回', async () => {
    const h = await setup();
    h.service.dragBegin('A', null, 'rotate');
    h.service.dragMove('A', at([0, 0, 0.02]), at([0, 0, 0.02]));
    h.service.dragMove('A', at([0, 0, 0.02]), at([0, 0, 0.02]));
    expect(rules).toHaveBeenCalledTimes(1);
  });
  it('c. 形がまだ無い間の dragBegin では作らず、最初の dragMove で 1 回、2 回目は増えない', async () => {
    const h = await setup();
    h.flags.buildNull = true;
    h.service.shapeChanged('A');
    h.service.dragBegin('A', 'x');
    expect(rules).toHaveBeenCalledTimes(0);
    h.flags.buildNull = false;
    h.service.shapeChanged('A');
    h.service.dragMove('A', at([0, 0, 0.02]), at([-0.005, 0, 0.02]));
    expect(rules).toHaveBeenCalledTimes(1);
    h.service.dragMove('A', at([-0.005, 0, 0.02]), at([-0.002, 0, 0.02]));
    expect(rules).toHaveBeenCalledTimes(1);
  });
  it('d. 途中で新しい索引へ入れ替えると次の dragMove で 1 回増える', async () => {
    const h = await setup();
    h.service.dragBegin('A', 'x');
    h.service.dragMove('A', at([0, 0, 0.02]), at([-0.005, 0, 0.02]));
    h.service.rebuild();
    await flush();
    await h.finish();
    expect(rules).toHaveBeenCalledTimes(1);
    h.service.dragMove('A', at([-0.005, 0, 0.02]), at([-0.002, 0, 0.02]));
    expect(rules).toHaveBeenCalledTimes(2);
  });
  it('e. 途中で setSetting({ clearance: 0.03 }) すると次の dragMove で 1 回増える', async () => {
    const h = await setup();
    h.service.dragBegin('A', 'x');
    h.service.dragMove('A', at([0, 0, 0.02]), at([-0.005, 0, 0.02]));
    h.service.setSetting({ clearance: 0.03 });
    h.service.dragMove('A', at([-0.005, 0, 0.02]), at([-0.002, 0, 0.02]));
    expect(rules).toHaveBeenCalledTimes(2);
  });
  it('f. dragBegin(scale) と尺度の dragMove では作らない', async () => {
    const h = await setup();
    h.service.dragBegin('A', null, 'scale');
    h.service.dragMove('A', at([0, 0, 0.02]), at([0, 0, 0.02]));
    expect(rules).toHaveBeenCalledTimes(0);
  });
  it('g. dragEnd の後の dragBegin(X) は前の規則を使わず 1 回増える', async () => {
    const h = await setup();
    h.service.dragBegin('A', 'x');
    h.service.dragMove('A', at([0, 0, 0.02]), at([-0.005, 0, 0.02]));
    h.service.dragEnd('A', false);
    h.service.dragBegin('A', 'x');
    expect(rules).toHaveBeenCalledTimes(2);
  });
});

describe('UT-7711 規則 B を作り直すかの分岐: 持っていない・索引が違う・設定の値が違う・どれも同じ', () => {
  const NEAR: Vec3[] = [...FLOOR, [0.26, 0, 0.3]];
  const rules = vi.mocked(startContactRule);
  const begin = async () => {
    const h = harness({ points: NEAR });
    await h.ready();
    h.service.dragBegin('A', 'x');
    rules.mockClear();
    return h;
  };
  const step = (h: ReturnType<typeof harness>) => h.service.dragMove('A', at([0, 0, 0.02]), at([-0.005, 0, 0.02]));
  it('a. 何も替えなければ作り直さない', async () => {
    const h = await begin();
    step(h);
    expect(rules).toHaveBeenCalledTimes(0);
  });
  it('b. clearance を同じ値 0.02 にしても作り直さない', async () => {
    const h = await begin();
    h.service.setSetting({ clearance: 0.02 });
    step(h);
    expect(rules).toHaveBeenCalledTimes(0);
  });
  it('c. targets を { cloud: true, models: false } にすると作り直し、d. その直後の dragMove では作り直さない', async () => {
    const h = await begin();
    h.service.setSetting({ targets: { cloud: true, models: false } });
    step(h);
    expect(rules).toHaveBeenCalledTimes(1);
    step(h);
    expect(rules).toHaveBeenCalledTimes(1);
  });
});

// ---- 接地の控え(単体試験仕様 test-unit/model-physics-6.yml) ----

const rulesG = vi.mocked(startContactRule);
const sweepsG = vi.mocked(sweepMove);
/** 床の上向きの手がかり。 */
const FLOOR_HINT = { point: [0, 0, 0] as Vec3, source: 'cloud' as const, normal: [0, 0, 1] as Vec3, view: [0, 0, -1] as Vec3 };
/** 床と x 0.5 より先の上面 0.08 の段(上面と縦の面の点)。 */
const STEP_PTS: Vec3[] = [...FLOOR.filter((p) => p[0] < 0.5), ...plane(0.5, 3, -2, 2, 0.08), ...wallX(0.5, -2, 2, 0, 0.08 - 1e-9, 0.04)];
/** 床と、A の側面の外 0.01・支持 + stepHeight 以下の低い点。 */
const LOW_PTS: Vec3[] = [...FLOOR, [0.26, 0, 0.05]];

type H = ReturnType<typeof harness>;
/** 返した姿勢を外側へ set する(コントローラの代わり)。 */
const apply = (h: H, id: string, r: { readonly position: Vec3 | null; readonly quaternion: readonly [number, number, number, number] | null } | null): void => {
  const p = h.poses.get(id)!;
  h.poses.set(id, { position: r?.position ?? p.position, quaternion: r?.quaternion ?? p.quaternion, scale: p.scale });
};
/** 最後の startContactRule の接地のサイトの z(null は接地なし)。 */
const lastRuleGround = (origin = 1): number | null => {
  const g = rulesG.mock.calls.at(-1)![2];
  return g === undefined || g === null ? null : g.support + origin;
};
/** dragBegin(X) して、startContactRule に渡った接地のサイトの z を読む。 */
const beginGround = (h: H, origin = 1): number | null => {
  rulesG.mockClear();
  h.service.dragBegin('A', 'x');
  expect(rulesG).toHaveBeenCalledTimes(1);
  const g = lastRuleGround(origin);
  h.service.dragEnd('A', false);
  return g;
};
/** 共通の場面の設定(v 0.05・クリアランス 0.02・stepHeight 0.10・bottomSpacing 0.05・supportRatio 0.30)で ready にし、A を start に置く。 */
const setup = async (points: readonly Vec3[], start: Vec3 = [0, 0, 0.5]) => {
  const h = harness({ points });
  h.settings.update((s) => ({ ...s, modelPhysics: { ...DEFAULT_MODEL_PHYSICS, stepHeight: 0.1, bottomSpacing: 0.05, supportRatio: 0.3 }, physicsVoxels: [{ instanceId: 'i1', siteId: 7, voxel: 0.05 }] }));
  await h.ready();
  h.poses.set('A', { position: start, quaternion: ID, scale: [1, 1, 1] });
  return h;
};
/** 床の手がかりで dropAt して返した姿勢を set する。 */
const dropped = async (points: readonly Vec3[]) => {
  const h = await setup(points);
  apply(h, 'A', h.service.dropAt('A', FLOOR_HINT));
  return h;
};
/** 箱を z だけ 0.5 上げて作り直す(索引の原点の z が 1.5 になる)。 */
const raiseBox = async (h: H) => {
  const raised: CropBox = { ...BOX, center: [0, 0, 1.5] };
  h.settled.set(raised);
  h.box.set(raised);
  h.service.refresh();
  await flush();
  await h.finish();
};

describe('UT-7733 サービスの #drop は support なら返す位置と ctx.pose の四元数で接地を控え、fallback・outside なら控えを捨てる', () => {
  const FLOOR2 = plane(-3, 2, -3, 3, 0);
  it('a. 床の手がかりで dropAt すると {support: 0}', async () => {
    const h = await dropped(FLOOR2);
    expect(beginGround(h)).toBeCloseTo(0, 9);
  });
  it('b. a の後に M を (3, 0, 0.5) へ set して settle(fallback)すると null', async () => {
    const h = await dropped(FLOOR2);
    // 相手 B(3, 0)を避けて、床の無い (3, 1) へ置く。
    h.poses.set('A', { position: [3, 1, 0.5], quaternion: ID, scale: [1, 1, 1] });
    const r = h.service.settle('A');
    expect(r?.kind).toBeNull();
    apply(h, 'A', r);
    expect(beginGround(h)).toBeNull();
  });
  it('c. a の後に範囲の外の手がかりで dropAt すると null', async () => {
    const h = await dropped(FLOOR2);
    apply(h, 'A', h.service.dropAt('A', { ...FLOOR_HINT, point: [0, 0, 3.5] }));
    expect(beginGround(h)).toBeNull();
  });
  it('d. Z まわりに回した M を settle すると {support: 0}', async () => {
    const h = await setup(FLOOR2);
    h.poses.set('A', { position: [0, 0, 0.5], quaternion: [0, 0, Math.sin(Math.PI / 12), Math.cos(Math.PI / 12)], scale: [1, 1, 1] });
    apply(h, 'A', h.service.settle('A'));
    expect(beginGround(h)).toBeCloseTo(0, 9);
  });
  it('UT-7733 分岐: direction が down でない settle(unsupported)も控えを捨てる', async () => {
    const h = await dropped(FLOOR2);
    h.service.setSetting({ direction: 'up' });
    apply(h, 'A', h.service.settle('A'));
    h.service.setSetting({ direction: 'down' });
    expect(beginGround(h)).toBeNull();
  });
});

describe('UT-7734 接地の控えは外側の位置か四元数が完全一致でなければ捨てて null を返し、尺度は比べず、I へは今の索引の原点で直す', () => {
  it('a. 何も変えなければ {support: 0}', async () => {
    const h = await dropped(FLOOR);
    expect(beginGround(h)).toBeCloseTo(0, 9);
  });
  it('b. x を +1e-9 だけ set すると null、続けて元の位置へ戻しても null(一度捨てた控えは戻らない)', async () => {
    const h = await dropped(FLOOR);
    const p = h.poses.get('A')!;
    h.poses.set('A', { ...p, position: [p.position[0] + 1e-9, p.position[1], p.position[2]] });
    expect(beginGround(h)).toBeNull();
    h.poses.set('A', p);
    expect(beginGround(h)).toBeNull();
  });
  it('c. 四元数を Z まわり 1e-6 rad 回すと null', async () => {
    const h = await dropped(FLOOR);
    const p = h.poses.get('A')!;
    h.poses.set('A', { ...p, quaternion: [0, 0, Math.sin(5e-7), Math.cos(5e-7)] });
    expect(beginGround(h)).toBeNull();
  });
  it('d. 尺度だけを 2 にしても {support: 0}', async () => {
    const h = await dropped(FLOOR);
    const p = h.poses.get('A')!;
    h.poses.set('A', { ...p, scale: [2, 2, 2] });
    expect(beginGround(h)).toBeCloseTo(0, 9);
  });
  it('e. 索引を z を 0.5 上げた箱で作り直すと、サイトの支持 0 から新しい原点の z を引いた値', async () => {
    const h = await dropped(FLOOR);
    await raiseBox(h);
    rulesG.mockClear();
    h.service.dragBegin('A', 'x');
    expect(rulesG.mock.calls.at(-1)![2]!.support).toBeCloseTo(0 - 1.5, 9);
  });
  it('UT-7734 分岐: 層が無い間に読むと控えを捨てる', async () => {
    const h = await dropped(FLOOR);
    h.flags.layerOn = false;
    h.service.dragBegin('A', 'x');
    h.service.dragEnd('A', false);
    h.flags.layerOn = true;
    expect(beginGround(h)).toBeNull();
  });
});

describe('UT-7735 dragMove は戻りの ground があれば返す姿勢で接地を控え、無ければ捨て、そのドラッグの今の接地を更新して次の dragMove の sweepMove へ I で渡す', () => {
  const groundOfSweep = (i: number, origin = 1): number | null => {
    const g = sweepsG.mock.calls[i]![5];
    return g === undefined || g === null ? null : g.support + origin;
  };
  it('a. 段の上へ dragMove → 続けて dragMove は、1 回目の sweepMove の ground {support: 0}、2 回目は {support: 0.08}', async () => {
    const h = await dropped(STEP_PTS);
    h.service.dragBegin('A', 'x');
    sweepsG.mockClear();
    const from = h.poses.get('A')!.position;
    const r1 = h.service.dragMove('A', at(from), at([1.5, 0, from[2]]))!;
    expect(r1.position![2]).toBeCloseTo(0.1, 6);
    h.service.dragMove('A', at(r1.position!), at([1.6, 0, r1.position![2]]));
    expect(groundOfSweep(0)).toBeCloseTo(0, 9);
    expect(groundOfSweep(1)).toBeCloseTo(0.08, 6);
  });
  it('b. 2 回目の前に索引を z を 0.5 上げた箱で作り直すと、2 回目の ground は 0.08 から新しい原点の z を引いた値', async () => {
    const h = await dropped(STEP_PTS);
    h.service.dragBegin('A', 'x');
    const from = h.poses.get('A')!.position;
    const r1 = h.service.dragMove('A', at(from), at([1.5, 0, from[2]]))!;
    await raiseBox(h);
    sweepsG.mockClear();
    h.service.dragMove('A', at(r1.position!), at([1.6, 0, r1.position![2]]));
    expect(sweepsG.mock.calls[0]![5]!.support).toBeCloseTo(0.08 - 1.5, 6);
  });
  it('c. a の後に dragEnd(false) → dragBegin(X) は {support: 0.08}', async () => {
    const h = await dropped(STEP_PTS);
    h.service.dragBegin('A', 'x');
    const from = h.poses.get('A')!.position;
    const r1 = h.service.dragMove('A', at(from), at([1.5, 0, from[2]]))!;
    apply(h, 'A', r1);
    const r2 = h.service.dragMove('A', at(r1.position!), at([1.6, 0, r1.position![2]]))!;
    apply(h, 'A', r2);
    h.service.dragEnd('A', false);
    expect(beginGround(h)).toBeCloseTo(0.08, 6);
  });
  it('d. outside free で範囲の外へ dragMove → dragEnd(false) → dragBegin(X) は null', async () => {
    const h = await dropped(STEP_PTS);
    h.service.setSetting({ outside: 'free' });
    h.service.dragBegin('A', 'x');
    const from = h.poses.get('A')!.position;
    const r = h.service.dragMove('A', at(from), at([-6, 0, from[2]]))!;
    expect(r.kind).toBe('outside');
    apply(h, 'A', r);
    h.service.dragEnd('A', false);
    expect(beginGround(h)).toBeNull();
  });
  it('e. dragBegin(rotate) → 当たらない回転の dragMove → dragEnd(false) → dragBegin(X) は {support: 0}', async () => {
    const h = await dropped(STEP_PTS);
    h.service.dragBegin('A', null, 'rotate');
    const p = h.poses.get('A')!.position;
    const r = h.service.dragMove('A', at(p), { position: p, quaternion: [0, 0, Math.sin(Math.PI / 36), Math.cos(Math.PI / 36)] })!;
    expect(r.kind).toBeNull();
    apply(h, 'A', r);
    h.service.dragEnd('A', false);
    expect(beginGround(h)).toBeCloseTo(0, 9);
  });
});

describe('UT-7736 dragEnd(id, true) は dragBegin で読んだ始めの控えを書き戻し、始めに無ければ捨て、dragEnd(id, false) は最後の控えを残す', () => {
  const climb = (h: H, cancelled: boolean) => {
    const pressed = h.poses.get('A')!;
    h.service.dragBegin('A', 'x');
    const r = h.service.dragMove('A', at(pressed.position), at([1.5, 0, pressed.position[2]]))!;
    apply(h, 'A', r);
    h.service.dragEnd('A', cancelled);
    // 取り消しは gizmo.cancel が押した時の姿勢へ戻す。
    if (cancelled) h.poses.set('A', pressed);
  };
  it('a. dropAt した M を段の上へ動かして dragEnd(true) し、押した時の姿勢へ戻すと {support: 0}', async () => {
    const h = await dropped(STEP_PTS);
    climb(h, true);
    expect(beginGround(h)).toBeCloseTo(0, 9);
  });
  it('b. 控えの無い M で同じ手順は null', async () => {
    const h = await setup(STEP_PTS, [0, 0, 0.02]);
    climb(h, true);
    expect(beginGround(h)).toBeNull();
  });
  it('c. a を dragEnd(false) にし、返した姿勢のままなら {support: 0.08}', async () => {
    const h = await dropped(STEP_PTS);
    climb(h, false);
    expect(beginGround(h)).toBeCloseTo(0.08, 6);
  });
});

describe('UT-7737 接地の控えは shapeChanged・rowsChanged で消えた行・簡易物理を切る・サイトの切り替え・確定した箱が無くなるで捨てる', () => {
  it('a. shapeChanged(M) で null', async () => {
    const h = await dropped(FLOOR);
    h.service.shapeChanged('A');
    expect(beginGround(h)).toBeNull();
  });
  it('b. M の無い行を渡した rowsChanged → 同じ ID・姿勢の行を戻すと null', async () => {
    const h = await dropped(FLOOR);
    const rows = h.rows();
    h.rows.set(rows.filter((r) => r.id !== 'A'));
    h.service.rowsChanged();
    h.rows.set(rows);
    h.service.rowsChanged();
    expect(beginGround(h)).toBeNull();
  });
  it('c. setEnabled(false) → setEnabled(true) で null', async () => {
    const h = await dropped(FLOOR);
    h.service.setEnabled(false);
    h.service.setEnabled(true);
    await flush();
    await h.finish();
    expect(beginGround(h)).toBeNull();
  });
  it('d. サイトを切り替えて戻すと null', async () => {
    const h = await dropped(FLOOR);
    const site = h.site();
    h.site.set({ handle: 4, instanceId: 'i1', siteId: 8 });
    h.service.refresh();
    h.site.set(site);
    h.service.refresh();
    await flush();
    await h.finish();
    expect(beginGround(h)).toBeNull();
  });
  it('e. settled を null にして戻すと null', async () => {
    const h = await dropped(FLOOR);
    h.settled.set(null);
    h.service.refresh();
    h.settled.set(BOX);
    h.service.refresh();
    await flush();
    await h.finish();
    expect(beginGround(h)).toBeNull();
  });
  it('UT-7737 分岐: 残っている行の控えは rowsChanged で捨てない', async () => {
    const h = await dropped(FLOOR);
    h.service.rowsChanged();
    expect(beginGround(h)).toBeCloseTo(0, 9);
  });
});

describe('UT-7738 #makeRule は水平のドラッグでは horizontalBase の姿勢と今の接地で horizontal 真、回転・Z の軸だけ・自由移動では押した時の姿勢で偽、作り直しではその回の from と今の接地で作り、尺度では作らない', () => {
  const ruleCall = () => {
    const c = rulesG.mock.calls.at(-1)!;
    return { fromZ: c[1].position[2] + 1, ground: c[2] === undefined || c[2] === null ? null : c[2].support + 1, horizontal: c[3] };
  };
  const prepared = async () => {
    const h = await dropped(STEP_PTS);
    h.service.setSetting({ clearance: 0.05 });
    rulesG.mockClear();
    return h;
  };
  it('a. dragBegin(X) は from の z 0.05(底を支持 + 今のクリアランスへ上げた姿勢)・ground {support: 0}・horizontal 真', async () => {
    const h = await prepared();
    h.service.dragBegin('A', 'x');
    const c = ruleCall();
    expect(c.fromZ).toBeCloseTo(0.05, 9);
    expect(c.ground).toBeCloseTo(0, 9);
    expect(c.horizontal).toBe(true);
  });
  it('b. dragBegin(rotate)・dragBegin(Z)・dragBegin(free) は押した時の姿勢(z 0.02)・horizontal 偽', async () => {
    const h = await prepared();
    for (const [axis, mode] of [[null, 'rotate'], ['z', 'translate'], [null, 'translate']] as const) {
      rulesG.mockClear();
      h.service.dragBegin('A', axis, mode);
      const c = ruleCall();
      expect(c.fromZ).toBeCloseTo(0.02, 9);
      expect(c.horizontal).toBe(false);
      h.service.dragEnd('A', false);
    }
  });
  it('c. 段の上へ dragMove した後の作り直しはどちらも ground {support: 0.08}・horizontal 真で、from の z は返した姿勢からなら 0.13 のまま、clearance 0.035 で z 0.10 からなら 0.115', async () => {
    const h = await prepared();
    h.service.dragBegin('A', 'x');
    const r1 = h.service.dragMove('A', at([0, 0, 0.02]), at([1.5, 0, 0.02]))!;
    h.service.setSetting({ clearance: 0.03 });
    rulesG.mockClear();
    // 返した姿勢(クリアランス 0.05 で段に置いた z 0.13)からは上げない。
    h.service.dragMove('A', at(r1.position!), at([1.6, 0, r1.position![2]]));
    expect(rulesG).toHaveBeenCalledTimes(1);
    expect(ruleCall()).toMatchObject({ horizontal: true });
    expect(ruleCall().ground).toBeCloseTo(0.08, 6);
    expect(ruleCall().fromZ).toBeCloseTo(Math.max(r1.position![2], 0.11), 6);
    // その回の from が段の支持 + 今のクリアランスより低ければ上げる(クリアランス 0.035 で作り直すと 0.08 + 0.035)。
    h.service.setSetting({ clearance: 0.035 });
    h.service.dragMove('A', at([1.6, 0, 0.1]), at([1.7, 0, 0.1]));
    expect(ruleCall().fromZ).toBeCloseTo(0.115, 6);
    expect(ruleCall().ground).toBeCloseTo(0.08, 6);
  });
  it('d. dragBegin(scale) は startContactRule を呼ばない', async () => {
    const h = await prepared();
    h.service.dragBegin('A', null, 'scale');
    expect(rulesG).toHaveBeenCalledTimes(0);
  });
});

describe('UT-7739 judge は接地の控えが合うときだけ、その支持と今の姿勢の外接箱で作った範囲を当てて側面の低い物を数えず、控えを書かない', () => {
  it('a. judge は judgement の種類 null(低い点を数えない)', async () => {
    const h = await dropped(LOW_PTS);
    h.service.judge('A');
    expect(h.service.judgement()).toBeNull();
  });
  it('b. x を +0.001 だけ set して judge すると種類 hit', async () => {
    const h = await dropped(LOW_PTS);
    const p = h.poses.get('A')!;
    h.poses.set('A', { ...p, position: [p.position[0] + 0.001, p.position[1], p.position[2]] });
    h.service.judge('A');
    expect(h.service.judgement()?.kind).toBe('hit');
  });
  it('c. dragBegin(scale) し、外接箱の底を変えず xy を 1.1 倍にする尺度を set して judge すると種類 null(範囲は尺度を変えた後の外接箱で作る)', async () => {
    const h = await dropped(LOW_PTS);
    h.service.dragBegin('A', null, 'scale');
    const p = h.poses.get('A')!;
    h.poses.set('A', { ...p, scale: [1.1, 1.1, 1] });
    h.service.judge('A');
    expect(h.service.judgement()).toBeNull();
    h.service.dragEnd('A', false);
    // 尺度を離して形の控えを捨てると接地の控えも捨てるので、尺度を変えた形は低い点に当たる。
    h.service.shapeChanged('A');
    h.service.judge('A');
    expect(h.service.judgement()?.kind).toBe('hit');
  });
  it('d. judge の後の dragBegin(X) は {support: 0}(judge が控えを変えない)', async () => {
    const h = await dropped(LOW_PTS);
    h.service.judge('A');
    expect(beginGround(h)).toBeCloseTo(0, 9);
  });
});

describe('UT-8792 dragMove は当たったまま始まった移動で当たりが悪くならない向きへ動けた(free)ときは当たりを出さず、止めたときと箱の縁は出す', () => {
  // 壁 x 0.2 に、M(x [−0.25, 0.25])を (0, 0, 0.02) で 0.05 めり込ませて置く。
  const embedded = [...FLOOR, ...wallX(0.2, -2, 2, 0, 2)];
  it('a. 壁に沿う Y の軸のドラッグは動け、kind null・judgement null・接触点 null', async () => {
    const h = harness({ points: embedded });
    await h.ready();
    h.service.dragBegin('A', 'y');
    const r = h.service.dragMove('A', at([0, 0, 0.02]), at([0, 0.5, 0.02]))!;
    expect(r.position![1]).toBeCloseTo(0.5, 6);
    expect([r.kind, r.contacts, r.models]).toEqual([null, null, []]);
    expect(h.service.judgement()).toBeNull();
  });
  it('b. 壁へ押す X の軸のドラッグは止まり、kind hit・judgement hit', async () => {
    const h = harness({ points: embedded });
    await h.ready();
    h.service.dragBegin('A', 'x');
    const r = h.service.dragMove('A', at([0, 0, 0.02]), at([0.3, 0, 0.02]))!;
    expect(r.position![0]).toBeCloseTo(0, 6);
    expect(r.kind).toBe('hit');
    expect(h.service.judgement()?.kind).toBe('hit');
  });
  it('c. 動けた(free)結果でも当たりの種類が箱の縁なら edge を出す(計算の層の戻りを差し替えて見る。今の規則では縁は止めるので届かない)', async () => {
    const h = harness();
    await h.ready();
    h.service.dragBegin('A', 'y');
    vi.mocked(sweepMove).mockReturnValueOnce({ position: [0, 0.5, -0.98], quaternion: ID, kind: 'free', contact: { hit: true, kind: 'edge', contacts: [], models: [], normal: null, nearest: null }, ground: null });
    const r = h.service.dragMove('A', at([0, 0, 0.02]), at([0, 0.5, 0.02]))!;
    expect(r.kind).toBe('edge');
    expect(h.service.judgement()?.kind).toBe('edge');
  });
});

describe('UT-8793 settle は直前の判定が同じモデルの箱の縁で、落とし直しで位置が変わらない(支持が無いを含む)なら縁の判定を保ち、位置が変われば落とし直しの判定に従う', () => {
  /** A を箱の縁 (5, 0) で judge して縁の判定にし、pose を p へ移す。 */
  const edgeThen = (h: ReturnType<typeof harness>, p: Vec3): void => {
    h.poses.set('A', { position: [5, 0, 0.02], quaternion: ID, scale: [1, 1, 1] });
    expect(h.service.judge('A')!.kind).toBe('edge');
    h.poses.set('A', { position: p, quaternion: ID, scale: [1, 1, 1] });
  };
  it('a. 床に接した (0, 0, 0.02) では動かず、kind edge・接触点 null・judgement は縁のまま', async () => {
    const h = harness();
    await h.ready();
    edgeThen(h, [0, 0, 0.02]);
    const r = h.service.settle('A')!;
    r.position!.forEach((v, a) => expect(v).toBeCloseTo([0, 0, 0.02][a]!, 9));
    expect([r.kind, r.contacts, r.models]).toEqual(['edge', null, []]);
    expect(h.service.judgement()).toEqual({ id: 'A', kind: 'edge', contacts: 0 });
  });
  it('b. 天井 z 0.53 に当たりが残る位置でも、動かなければ縁のまま(hit にしない)', async () => {
    const h = harness({ points: [...FLOOR, ...plane(-0.5, 0.5, -0.5, 0.5, 0.53)] });
    await h.ready();
    edgeThen(h, [0, 0, 0.02]);
    expect(h.service.settle('A')!.kind).toBe('edge');
    expect(h.service.judgement()?.kind).toBe('edge');
  });
  it('c. 落とす向きが下でない(支持が無い)なら位置 null・縁のまま', async () => {
    const h = harness();
    await h.ready();
    edgeThen(h, [0, 0, 0.5]);
    h.service.setSetting({ direction: 'up' });
    const r = h.service.settle('A')!;
    expect([r.position, r.kind]).toEqual([null, 'edge']);
    expect(h.service.judgement()?.kind).toBe('edge');
  });
  it('d. (0, 0, 0.5) からは z 0.02 へ落ち、判定は落とし直しに従って消える', async () => {
    const h = harness();
    await h.ready();
    edgeThen(h, [0, 0, 0.5]);
    const r = h.service.settle('A')!;
    expect(r.position![2]).toBeCloseTo(0.02, 6);
    expect(r.kind).toBeNull();
    expect(h.service.judgement()).toBeNull();
  });
  it('e. 直前の縁が別のモデルなら保たない(B の縁の後の A の settle は A の判定)', async () => {
    const h = harness();
    await h.ready();
    h.poses.set('B', { position: [5, 1, 0.02], quaternion: ID, scale: [1, 1, 1] });
    expect(h.service.judge('B')!.kind).toBe('edge');
    expect(h.service.settle('A')!.kind).toBeNull();
    expect(h.service.judgement()).toBeNull();
  });
});

describe('UT-9925 索引の鍵は重なりの整理の判定の要約を持ち、判定の変化は立体の変化と同じく鍵を替え、構築には鍵と同じ判定を渡す(詳細設計 §65.5.1・§65.12.3)', () => {
  const grid = planOverlapGrid([{ min: [0, 0, 0], max: [8, 8, 8] }], 4)!;
  const judgeOf = (generation: number, winner = 2): OverlapJudge => ({ generation, grid, table: WinnerTable.build([[13, winner]]) });
  const keyOf = (call: unknown[]): PhysicsIndexKey => call[1] as PhysicsIndexKey;
  it('a. 切 → 入 → 切: 入で要約の鍵で読んで作り直し(判定を渡す)、切に戻すと最初の鍵で読む', async () => {
    const h = harness();
    await h.ready();
    const first = keyOf(h.cache.read.mock.calls[0]!);
    expect(first.overlap).toBeNull();
    expect(h.pending[0]!.input.overlap ?? null).toBeNull();
    const j = judgeOf(1);
    h.judge.set(j);
    h.service.refresh();
    await flush();
    expect(h.cache.read).toHaveBeenCalledTimes(2);
    const second = keyOf(h.cache.read.mock.calls[1]!);
    expect(second.overlap).toMatch(/^[0-9a-f]{64}$/);
    expect({ ...second, overlap: null }).toEqual(first);
    expect(h.run).toHaveBeenCalledTimes(2);
    expect(h.pending[1]!.input.overlap).toBe(j);
    await h.finish();
    expect((h.cache.write.mock.calls.at(-1) as unknown[])[1]).toEqual(second);
    h.judge.set(null);
    h.service.refresh();
    await flush();
    expect(keyOf(h.cache.read.mock.calls[2]!)).toEqual(first);
  });
  it('b. 世代だけが違う同じ中身の判定では作り直さず ready のまま。中身が違えば作り直す', async () => {
    const h = harness();
    h.judge.set(judgeOf(1));
    await h.ready();
    expect(h.run).toHaveBeenCalledTimes(1);
    h.judge.set(judgeOf(2));
    h.service.refresh();
    await flush();
    expect(h.run).toHaveBeenCalledTimes(1);
    expect(h.cache.read).toHaveBeenCalledTimes(1);
    expect(h.service.indexState()).toBe('ready');
    h.judge.set(judgeOf(3, 1));
    h.service.refresh();
    await flush();
    expect(h.run).toHaveBeenCalledTimes(2);
  });
  it('c. 同じ判定の要約は 1 度だけ求め、求めている間は構築を始めない', async () => {
    const h = harness();
    let release: () => void = () => undefined;
    h.sha256.mockImplementationOnce(async (bytes: Uint8Array) => {
      await new Promise<void>((r) => (release = r));
      return createHash('sha256').update(bytes).digest('hex');
    });
    h.judge.set(judgeOf(1));
    h.service.setEnabled(true);
    h.service.refresh();
    await flush();
    expect(h.cache.read).not.toHaveBeenCalled();
    expect(h.run).not.toHaveBeenCalled();
    release();
    await flush();
    await flush();
    expect(h.cache.read).toHaveBeenCalledTimes(1);
    expect(keyOf(h.cache.read.mock.calls[0]!).overlap).toMatch(/^[0-9a-f]{64}$/);
    h.service.refresh();
    await flush();
    expect(h.sha256).toHaveBeenCalledTimes(1);
  });
});

describe('UT-9927 重なりの整理の判定が決まっていない(pending)間は鍵を組まず読みも構築もせず、決まった判定の要約の鍵で用意する(詳細設計 §65.5.1)', () => {
  const grid = planOverlapGrid([{ min: [0, 0, 0], max: [8, 8, 8] }], 4)!;
  const judgeOf = (generation: number, cell = 13): OverlapJudge => ({ generation, grid, table: WinnerTable.build([[cell, 2]]) });
  const keyOf = (call: unknown[]): PhysicsIndexKey => call[1] as PhysicsIndexKey;
  it('a. 開き直し(入・表がまだ無い)では読みも構築も無く、数え終えた判定で要約の鍵を読み、その判定で作る', async () => {
    const h = harness();
    h.overlapPending.set(true);
    h.service.setEnabled(true);
    h.service.refresh();
    await flush();
    expect(h.cache.read).not.toHaveBeenCalled();
    expect(h.run).not.toHaveBeenCalled();
    const j = judgeOf(4);
    h.judge.set(j);
    h.overlapPending.set(false);
    h.service.refresh();
    await flush();
    expect(h.cache.read).toHaveBeenCalledTimes(1);
    expect(keyOf(h.cache.read.mock.calls[0]!).overlap).toMatch(/^[0-9a-f]{64}$/);
    expect(h.run).toHaveBeenCalledTimes(1);
    expect(h.pending[0]!.input.overlap).toBe(j);
  });
  it('b. 数えている間に世代ごとの判定が来ても構築を始めず、走っている構築も止めない', async () => {
    const h = harness();
    await h.ready();
    expect(h.run).toHaveBeenCalledTimes(1);
    h.overlapPending.set(true);
    for (const g of [1, 2, 3]) {
      h.judge.set(judgeOf(g, 10 + g));
      h.service.refresh();
      await flush();
    }
    expect(h.cache.read).toHaveBeenCalledTimes(1);
    expect(h.run).toHaveBeenCalledTimes(1);
    expect(h.sha256).not.toHaveBeenCalled();
    expect(h.service.indexState()).toBe('ready');
    h.overlapPending.set(false);
    h.service.refresh();
    await flush();
    expect(h.run).toHaveBeenCalledTimes(2);
    expect(h.pending.at(-1)!.input.overlap?.generation).toBe(3);
  });
});

describe('UT-9928 判定が決まっている(切・IVION・数え終えた)なら待たず、判定が無ければ overlap null の鍵ですぐ用意する', () => {
  it('a. pending 偽・判定 null(切か IVION)では入れてすぐ overlap null の鍵で読む', async () => {
    const h = harness();
    h.service.setEnabled(true);
    await flush();
    expect(h.cache.read).toHaveBeenCalledTimes(1);
    expect((h.cache.read.mock.calls[0] as unknown[])[1]).toMatchObject({ overlap: null });
    expect(h.sha256).not.toHaveBeenCalled();
  });
});

describe('UT-9975 要約の求め直しの待ちは、切にしたとき・サイトが替わったときに消す(詳細設計 §65.5.1)', () => {
  const grid = planOverlapGrid([{ min: [0, 0, 0], max: [8, 8, 8] }], 4)!;
  for (const [name, leave] of [
    ['a. 切にする', (h: ReturnType<typeof harness>) => h.service.setEnabled(false)],
    ['b. サイトが替わる', (h: ReturnType<typeof harness>) => (h.site.set({ ...h.site()!, siteId: 99 }), h.service.refresh())],
  ] as const) {
    it(name, async () => {
      vi.useFakeTimers();
      try {
        const h = harness();
        h.sha256.mockRejectedValueOnce(new Error('x'));
        h.judge.set({ generation: 1, grid, table: WinnerTable.build([[13, 2]]) });
        h.service.setEnabled(true);
        await flush();
        expect(vi.getTimerCount()).toBe(1);
        const refresh = vi.spyOn(h.service, 'refresh');
        leave(h);
        expect(vi.getTimerCount()).toBe(0);
        const before = refresh.mock.calls.length;
        await vi.advanceTimersByTimeAsync(1000);
        // 切では何も呼ばない。サイトが替わったときは新しいサイトで求め直した要約の refresh だけ(待ちからの refresh は無い)。
        expect(refresh.mock.calls.length - before).toBe(name.startsWith('a') ? 0 : 1);
      } finally {
        vi.useRealTimers();
      }
    });
  }
  it('c. 求めている途中で切にし、その後に失敗しても待ちを作らない', async () => {
    vi.useFakeTimers();
    try {
      const h = harness();
      let fail: (e: Error) => void = () => undefined;
      h.sha256.mockImplementationOnce(() => new Promise<string>((_resolve, reject) => (fail = reject)));
      h.judge.set({ generation: 1, grid, table: WinnerTable.build([[13, 2]]) });
      h.service.setEnabled(true);
      await flush();
      expect(h.sha256).toHaveBeenCalledTimes(1);
      h.service.setEnabled(false);
      fail(new Error('x'));
      await flush();
      expect(vi.getTimerCount()).toBe(0);
      const refresh = vi.spyOn(h.service, 'refresh');
      await vi.advanceTimersByTimeAsync(1000);
      expect(refresh).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('UT-9929 要約を求められなければ間を置いて求め直し、判定を待つ間の「作り直す」は鍵が組めたときに作り直す(詳細設計 §65.5.1・§65.12.2)', () => {
  const grid = planOverlapGrid([{ min: [0, 0, 0], max: [8, 8, 8] }], 4)!;
  it('a. SHA-256 が 1 度失敗しても 1 秒後に求め直して読む', async () => {
    vi.useFakeTimers();
    try {
      const h = harness();
      h.sha256.mockRejectedValueOnce(new Error('x'));
      h.judge.set({ generation: 1, grid, table: WinnerTable.build([[13, 2]]) });
      h.service.setEnabled(true);
      await flush();
      expect(h.cache.read).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1000);
      await flush();
      expect(h.sha256).toHaveBeenCalledTimes(2);
      expect(h.cache.read).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
  it('b. 判定を待つ間に rebuild を呼ぶと、その場では消さず、判定が決まったときに消してから作り直す(キャッシュを読まない)', async () => {
    const h = harness();
    await h.ready();
    h.overlapPending.set(true);
    h.service.rebuild();
    await flush();
    expect(h.cache.remove).not.toHaveBeenCalled();
    h.overlapPending.set(false);
    h.service.refresh();
    await flush();
    expect(h.cache.remove).toHaveBeenCalledTimes(1);
    expect(h.order.slice(-2)).toEqual(['remove', 'run']);
    expect(h.run).toHaveBeenCalledTimes(2);
  });
});
