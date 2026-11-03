// services/bim.service.ts の BimService(詳細設計 §18.5.1)と unsaved-guard.service.ts の部材の未保存。
// bridge は BimBridge の型から Pick した偽物、BimRun は BimRunPort の偽物、未保存の確かめの他の依存は model3d-fakes の偽物。
import { describe, expect, it, vi } from 'vitest';
import type { AiStatus } from '../../../src/shared/ai-api.ts';
import type { BimChanged, BimLoaded, BimMember, BimState, BimUpdateRequest, BimUpdated, BimKindNameKey } from '../../../src/shared/bim-api.ts';
import type { Model3dBridge } from '../../../src/shared/model3d-api.ts';
import { type Result, err, ok } from '../../../src/shared/result.ts';
import { BimService, type BimRunPort, type BimServiceBridge } from '../../../src/renderer/services/bim.service.ts';
import { UnsavedGuardService } from '../../../src/renderer/services/unsaved-guard.service.ts';
import { catalogHarness, openWith, record } from './model3d-fakes.ts';

const OP1 = '10000000-0000-4000-8000-000000000001';
const OP2 = '10000000-0000-4000-8000-000000000002';
const RUN = '20000000-0000-4000-8000-000000000001';
const T0 = '2026-11-01T00:00:00.000Z';
const NOW = '2026-11-04T00:00:00.000Z';

const idOf = (n: number): string => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function wall(n: number, state: BimState, changedAt = T0): BimMember {
  const params = { start: [0, n] as const, end: [4, n] as const, thickness: 0.15, bottom: 0, top: 2.8, openings: [] };
  return {
    id: idOf(n),
    kind: 'wall',
    seq: n,
    params,
    fitted: params,
    state,
    defaultThickness: false,
    evidence: { confidence: 0.9, points: 100, rmsMm: 2, p95Mm: 4, coverage: 0.8, labelRatio: null, hullOutline: false, panoramas: [] },
    external: { plateRecordId: null, equipmentKey: null, poiId: null },
    runId: RUN,
    changedAt,
    changedBy: 'fit',
  };
}

const loadedOf = (members: readonly BimMember[], version = 'v1'): BimLoaded => ({ state: 'ok', version, writable: true, members, runs: [] });

const KIND_NAMES: Record<BimKindNameKey, string> = { wall: '壁', floor: '床', ceiling: '天井', column: '柱', pipe: '配管', object: 'オブジェクト' };

function harness(initial: readonly BimMember[]) {
  let loaded: BimLoaded = loadedOf(initial);
  let changed: (c: BimChanged) => void = () => undefined;
  const updates: BimUpdateRequest[] = [];
  let updateImpl: (r: BimUpdateRequest) => Promise<Result<BimUpdated>> = async () => err('noSpace');
  const bridge = {
    bimLoad: vi.fn<BimServiceBridge['bimLoad']>(async () => ok(loaded)),
    bimUpdate: vi.fn<BimServiceBridge['bimUpdate']>(async (r) => {
      updates.push(r);
      return updateImpl(r);
    }),
    bimDelete: vi.fn<BimServiceBridge['bimDelete']>(async () => ok({ version: 'v9' })),
    bimExport: vi.fn<BimServiceBridge['bimExport']>(async () => ok({ count: 1 })),
    onBimProgress: vi.fn<BimServiceBridge['onBimProgress']>(() => () => undefined),
    onBimChanged: vi.fn<BimServiceBridge['onBimChanged']>((l) => {
      changed = l;
      return () => undefined;
    }),
  } satisfies BimServiceBridge;
  const ids = [OP1, OP2, '10000000-0000-4000-8000-000000000003'];
  let next = 0;
  const status = { bim: { usable: true, reasons: [] }, running: null } as unknown as AiStatus;
  const service = new BimService({
    bridge,
    status: () => status,
    site: { handle: () => 1, volumeSources: () => [] },
    crop: () => ({ center: [0, 0, 1], size: [10, 10, 4], yaw: 0 }),
    floors: () => null,
    siteBox: () => null,
    createRun: () => ({}) as BimRunPort,
    newId: () => ids[next++]!,
    now: () => NOW,
    kindNames: () => KIND_NAMES,
  });
  return {
    service,
    bridge,
    updates,
    setLoaded: (l: BimLoaded) => (loaded = l),
    setUpdate: (f: typeof updateImpl) => (updateImpl = f),
    fireChanged: (c: BimChanged) => changed(c),
  };
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

describe('UT-2314 bim.service は bim:changed の読み直しに未保存の変更を重ね、保存の失敗で未保存の印を付ける', () => {
  it('UT-2314 a 失敗で仮の当てと未保存 1、b 読み直しに重ねる、c 同じ opId で保存し直す', async () => {
    const a = wall(1, 'candidate');
    const b = wall(2, 'candidate');
    const h = harness([a, b]);
    await h.service.siteChanged(1);
    // a. approve して bim:update が失敗。
    await h.service.change(a.id, 'approve');
    expect(h.service.members().find((m) => m.id === a.id)!.state).toBe('approved');
    expect(h.service.unsaved()).toBe(1);
    expect(h.service.saveError()).toEqual({ kind: 'noSpace' });
    expect(h.updates[0]!.opId).toBe(OP1);
    expect(h.updates[0]!.changes).toEqual([{ id: a.id, op: 'approve', basis: T0 }]);
    // b. 他の窓で B が変わり、A は candidate のまま。
    const b2 = { ...wall(2, 'approved', '2026-11-03T00:00:00.000Z'), changedBy: 'approve' as const };
    h.setLoaded(loadedOf([a, b2], 'v2'));
    h.fireChanged({ handle: 1, version: 'v2' });
    await flush();
    const after = h.service.members();
    expect(after.find((m) => m.id === b.id)).toEqual(b2);
    expect(after.find((m) => m.id === a.id)!.state).toBe('approved');
    expect(h.service.unsaved()).toBe(1);
    // c. 保存し直して成功。
    h.setUpdate(async (r) => ok({ version: 'v3', members: [{ ...a, state: 'approved', changedAt: NOW, changedBy: 'approve' }] }));
    expect(await h.service.saveAgain()).toBe(true);
    expect(h.service.unsaved()).toBe(0);
    expect(h.updates.length).toBe(2);
    expect(h.updates[1]!.opId).toBe(OP1);
    expect(h.updates[1]!.version).toBe('v2');
    expect(h.service.members().find((m) => m.id === a.id)!.changedAt).toBe(NOW);
    expect(h.service.saveError()).toBeNull();
  });

  it('UT-2314 自分の版の bim:changed は読み直さない・別のサイトの知らせは捨てる', async () => {
    const h = harness([wall(1, 'candidate')]);
    await h.service.siteChanged(1);
    h.fireChanged({ handle: 1, version: 'v1' });
    h.fireChanged({ handle: 2, version: 'v5' });
    await flush();
    expect(h.bridge.bimLoad).toHaveBeenCalledTimes(1);
  });
});

describe('UT-2315 まとめての操作は受けない部材を先に除いて 1 回の bim:update にする', () => {
  it('UT-2315 candidate 2・edited 1・approved 1 をまとめて承認すると candidate の 2 件だけを送る', async () => {
    const ms = [wall(1, 'candidate', '2026-11-01T01:00:00.000Z'), wall(2, 'edited'), wall(3, 'candidate', '2026-11-01T03:00:00.000Z'), wall(4, 'approved')];
    const h = harness(ms);
    h.setUpdate(async (r) => ok({ version: 'v2', members: [] }));
    await h.service.siteChanged(1);
    const sent = await h.service.bulk(ms.map((m) => m.id), 'approve');
    expect(sent).toBe(2);
    expect(h.bridge.bimUpdate).toHaveBeenCalledTimes(1);
    expect(h.updates[0]!.changes).toEqual([
      { id: ms[0]!.id, op: 'approve', basis: '2026-11-01T01:00:00.000Z' },
      { id: ms[2]!.id, op: 'approve', basis: '2026-11-01T03:00:00.000Z' },
    ]);
  });

  it('UT-2315 受ける部材が無ければ送らない', async () => {
    const h = harness([wall(1, 'approved')]);
    await h.service.siteChanged(1);
    expect(await h.service.bulk([idOf(1)], 'approve')).toBe(0);
    expect(h.bridge.bimUpdate).not.toHaveBeenCalled();
  });
});

describe('UT-2316 未保存があるときの書き出しは renderer で止め、サイトを閉じる確かめに部材の未保存の件数を加える', () => {
  it('UT-2316 a 書き出しを止める b confirm の件数に 2 c 閉じた後は選びが空', async () => {
    const h = harness([wall(1, 'candidate'), wall(2, 'candidate'), wall(3, 'candidate')]);
    await h.service.siteChanged(1);
    await h.service.change(idOf(1), 'approve');
    await h.service.change(idOf(2), 'reject');
    expect(h.service.unsaved()).toBe(2);
    // a.
    expect(await h.service.export('ifc')).toBeNull();
    expect(h.bridge.bimExport).not.toHaveBeenCalled();
    expect(h.service.exportBlocked()).toBe('unsaved');
    expect(h.service.exportBlock()).toBe('unsaved');
    // b. 3D モデルの未保存 1 件と合わせて数える。
    const c = catalogHarness();
    await openWith(c, [record('x')]);
    c.scene.commit([{ id: 'x', transform: { position: { x: 1, y: 0, z: 0 } } }]);
    const closeBridge = { appClose: vi.fn(async () => ok(undefined)), onAppCloseRequested: vi.fn(() => () => undefined) } satisfies Pick<Model3dBridge, 'appClose' | 'onAppCloseRequested'>;
    const guard = new UnsavedGuardService({ scene: c.scene, busy: c.busy, catalog: c.catalog, bridge: closeBridge, bim: h.service });
    const asked = guard.confirm('site');
    expect(guard.request()).toEqual({ reason: 'site', count: 3, busy: false });
    guard.answer(true);
    expect(await asked).toBe(true);
    expect(h.service.unsaved()).toBe(0);
    // c. 選択・絞り込み・未保存・範囲とラベルの選びを持たせてからサイトを閉じる。
    await h.service.change(idOf(3), 'approve');
    h.service.select(idOf(1));
    h.service.setChecked(idOf(2), true);
    h.service.setFilter({ ...h.service.filter(), confidence: 'high' });
    h.service.setRange('crop');
    h.service.setLabelChoices([{ labelId: 'L', use: true, kind: 1 }]);
    await h.service.siteChanged(null);
    expect(h.service.selected()).toBeNull();
    expect(h.service.checked().size).toBe(0);
    expect(h.service.filter().confidence).toBe('all');
    expect(h.service.unsaved()).toBe(0);
    expect(h.service.rangeKind()).toBeNull();
    expect(h.service.labelChoices()).toEqual([]);
    expect(h.service.members()).toEqual([]);
  });
});
