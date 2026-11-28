// services/bim.service.ts の BimService(詳細設計 §18.5.1)と unsaved-guard.service.ts の部材の未保存。
// bridge は BimBridge の型から Pick した偽物、BimRun は BimRunPort の偽物、未保存の確かめの他の依存は model3d-fakes の偽物。
import { describe, expect, it, vi } from 'vitest';
import type { AiStatus } from '../../../src/shared/ai-api.ts';
import type { BimChanged, BimLoaded, BimLoadRequest, BimMember, BimRecordMember, BimState, BimUnreadableReason, BimUpdateRequest, BimUpdated, BimKindNameKey } from '../../../src/shared/bim-api.ts';
import type { BimObject } from '../../../src/shared/bim-object-api.ts';
import type { ObjectGeometry } from '../../../src/renderer/bim/bim-object-mesh.ts';
import type { BimRunInput, BimRunOutcome } from '../../../src/renderer/bim/bim-run.ts';
import { makeMarks } from '../../main/bim/bim-object-bytes.ts';
import { objectOf } from '../bim/bim-object-fixtures.ts';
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

const loadedOf = (members: readonly BimRecordMember[], version = 'v1', files: Record<string, Uint8Array> = {}, unreadable: Record<string, BimUnreadableReason> = {}): BimLoaded => ({
  state: 'ok',
  version,
  writable: true,
  members,
  runs: [],
  files,
  unreadable,
});

const KIND_NAMES: Record<BimKindNameKey, string> = { wall: '壁', floor: '床', ceiling: '天井', column: '柱', pipe: '配管', object: 'オブジェクト' };

function harness(initial: readonly BimRecordMember[], extra: { createRun?: (input: BimRunInput) => BimRunPort; confirmReplace?: (count: number) => Promise<boolean> } = {}) {
  let loaded: BimLoaded = loadedOf(initial);
  const loads: BimLoadRequest[] = [];
  let changed: (c: BimChanged) => void = () => undefined;
  const updates: BimUpdateRequest[] = [];
  let updateImpl: (r: BimUpdateRequest) => Promise<Result<BimUpdated>> = async () => err('noSpace');
  const bridge = {
    bimLoad: vi.fn<BimServiceBridge['bimLoad']>(async (r) => {
      loads.push(r);
      return ok(loaded);
    }),
    bimUpdate: vi.fn<BimServiceBridge['bimUpdate']>(async (r) => {
      updates.push(r);
      return updateImpl(r);
    }),
    bimDelete: vi.fn<BimServiceBridge['bimDelete']>(async () => ok({ version: 'v9' })),
    bimExport: vi.fn<BimServiceBridge['bimExport']>(async () => ok({ count: 1, skipped: 0 })),
    onBimProgress: vi.fn<BimServiceBridge['onBimProgress']>(() => () => undefined),
    onBimChanged: vi.fn<BimServiceBridge['onBimChanged']>((l) => {
      changed = l;
      return () => undefined;
    }),
  } satisfies BimServiceBridge;
  const ids = [OP1, OP2, '10000000-0000-4000-8000-000000000003'];
  let next = 0;
  const status = { bim: { usable: true, reasons: [], objects: { available: true, reasons: [] } }, running: null } as unknown as AiStatus;
  const decoded: number[] = [];
  const service = new BimService({
    bridge,
    status: () => status,
    site: { handle: () => 1, volumeSources: () => [] },
    crop: () => ({ center: [0, 0, 1], size: [10, 10, 4], yaw: 0 }),
    floors: () => null,
    siteBox: () => null,
    createRun: (input) => extra.createRun?.(input) ?? ({} as BimRunPort),
    // GLB の代わりに先頭のバイトを面の数として返す偽物(GLTFLoader を通さない)。
    decodeGlb: async (bytes) => {
      decoded.push(bytes[0]!);
      return { positions: new Float32Array([-0.5, 0, 0, 0.5, 0, 0, 0.6, 0, 0]), colors: new Uint8Array(9), indices: new Uint32Array(3 * bytes[0]!), faces: bytes[0]! } satisfies ObjectGeometry;
    },
    newId: () => ids[next++]!,
    now: () => NOW,
    kindNames: () => KIND_NAMES,
    ...(extra.confirmReplace !== undefined ? { confirmReplace: extra.confirmReplace } : {}),
  });
  return {
    service,
    bridge,
    updates,
    loads,
    decoded,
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
  it('UT-2316 d サイトを開く前に読んだ止める理由も、開いた後は noSite でなくなる', async () => {
    const h = harness([wall(1, 'candidate')]);
    // 画面がサイトを開く前に描かれると、computed はこの時点で一度読まれる。
    expect(h.service.runBlock()).toBe('noSite');
    expect(h.service.objectRunBlock()).toBe('noSite');
    expect(h.service.editBlock()).toBe('noSite');
    expect(h.service.exportBlock()).toBe('noSite');
    await h.service.siteChanged(1);
    expect(h.service.runBlock()).not.toBe('noSite');
    expect(h.service.objectRunBlock()).not.toBe('noSite');
    expect(h.service.editBlock()).not.toBe('noSite');
    expect(h.service.exportBlock()).not.toBe('noSite');
    await h.service.siteChanged(null);
    expect(h.service.runBlock()).toBe('noSite');
  });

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

// ---- オブジェクト(詳細設計 §20.5.1・§20.5.6) ----

/** オブジェクトのファイル(GLB の偽物は先頭の 1 バイトが面の数、印は面 1)。 */
const filesOf = (o: BimObject, faces = 1): Record<string, Uint8Array> => ({ [o.mesh.file]: new Uint8Array([faces]), [o.marks.file]: makeMarks(new Array<number>(faces).fill(0)) });

describe('UT-2704 つなぐはチェックしたものがオブジェクトだけで 2〜20 個、却下と形を読めないものを含まないときだけ押せる', () => {
  const objs = Array.from({ length: 21 }, (_, i) => objectOf(i + 1));
  async function withChecked(members: readonly BimRecordMember[], ids: readonly string[], unreadable: Record<string, BimUnreadableReason> = {}) {
    const h = harness(members);
    h.setLoaded(loadedOf(members, 'v1', {}, unreadable));
    await h.service.siteChanged(1);
    for (const id of ids) h.service.setChecked(id, true);
    return h.service;
  }
  it('UT-2704 a オブジェクト 1・2・20・21 個は 2・20 個だけ押せる', async () => {
    for (const [n, can] of [[1, false], [2, true], [20, true], [21, false]] as const) {
      const svc = await withChecked(objs, objs.slice(0, n).map((o) => o.id));
      expect(svc.canJoin(), `${n}`).toBe(can);
    }
  });
  it('UT-2704 b オブジェクト 2 と壁 1 は押せない', async () => {
    const svc = await withChecked([...objs.slice(0, 2), wall(1, 'candidate')], [objs[0]!.id, objs[1]!.id, idOf(1)]);
    expect(svc.canJoin()).toBe(false);
  });
  it('UT-2704 c 2 つのうち 1 つが却下は押せない', async () => {
    const r = objectOf(30, { state: 'rejected' });
    const svc = await withChecked([objs[0]!, r], [objs[0]!.id, r.id]);
    expect(svc.canJoin()).toBe(false);
  });
  it('UT-2704 d 1 つが形を読めないと押せない。チェックの順が B・A ならつなぐの対象も B・A', async () => {
    const [a, b] = [objs[0]!, objs[1]!];
    const bad = await withChecked([a, b], [b.id, a.id], { [a.id]: 'fileMissing' });
    expect(bad.canJoin()).toBe(false);
    const svc = await withChecked([a, b], [b.id, a.id]);
    expect(svc.canJoin()).toBe(true);
    expect(svc.joinTargets().map((o) => o.id)).toEqual([b.id, a.id]);
  });
  it('UT-2704 つなぐは objectReadBox を範囲の箱にして join の実行を始める', async () => {
    const [a, b] = [objs[0]!, objectOf(2, { center: [3, 0, 0.5] })];
    const inputs: BimRunInput[] = [];
    const h = harness([a, b], { createRun: (input) => (inputs.push(input), fakeRun()) });
    await h.service.siteChanged(1);
    h.service.setChecked(b.id, true);
    h.service.setChecked(a.id, true);
    await h.service.runJoin();
    expect(inputs[0]!.job).toEqual({ kind: 'join', ids: [b.id, a.id] });
    expect(inputs[0]!.range.box.size[0]).toBeCloseTo(4.2, 12);
  });
});

describe('UT-2718 オブジェクト化の再実行の確かめは区画の 1 回だけで、runObjects は部材の当てはめの確かめ confirmReplace を呼ばない', () => {
  it('UT-2718 範囲に承認と却下のオブジェクトがあっても confirmReplace を呼ばずに objects の実行を始め、当てはめの run は呼ぶ', async () => {
    const members = [wall(1, 'approved'), objectOf(1, { state: 'approved' }), objectOf(2, { state: 'rejected' }), objectOf(3)];
    const inputs: BimRunInput[] = [];
    const confirmReplace = vi.fn(async () => true);
    const h = harness(members, { createRun: (input) => (inputs.push(input), fakeRun()), confirmReplace });
    await h.service.siteChanged(1);
    h.service.setObjectRange('crop');
    expect(h.service.confirmedObjectsInRange()).toBe(2);
    await h.service.runObjects();
    expect(confirmReplace).not.toHaveBeenCalled();
    expect(inputs.map((i) => i.job?.kind)).toEqual(['objects']);
    h.service.setRange('crop');
    await h.service.run();
    expect(confirmReplace).toHaveBeenCalledTimes(1);
    expect(confirmReplace).toHaveBeenCalledWith(1);
  });
});

/** 始めると直ちに取り消しで終わる偽の BimRun。 */
function fakeRun(start: () => Promise<BimRunOutcome> = async () => ({ kind: 'cancelled' })): BimRunPort {
  return {
    start,
    cancel: async () => undefined,
    retrySave: async () => ({ kind: 'cancelled' }),
    discard: async () => undefined,
    state: () => 'reading',
    progress: () => ({ stage: 'read', ratio: 0, overall: 0, sentPoints: 0, estimate: 0 }),
    onProgress: () => undefined,
    runId: () => null,
    probe: () => ({ state: 'reading', stage: 'read', sentPoints: 0, chunks: 0, estimate: 0 }),
  };
}

describe('UT-2705 bim.service はファイルの写しを名前で持ち、known に渡し、参照されなくなった名前とサイトを閉じた時に捨てる', () => {
  it('UT-2705 a・b・c', async () => {
    const [a, b] = [objectOf(1), objectOf(2)];
    const h = harness([]);
    h.setLoaded(loadedOf([a, b], 'v1', { ...filesOf(a), ...filesOf(b) }));
    await h.service.siteChanged(1);
    expect(h.loads[0]!.known).toEqual([]);
    expect(h.service.fileNames().sort()).toEqual([a.mesh.file, a.marks.file, b.mesh.file, b.marks.file].sort());
    expect(h.service.decodedNames().sort()).toEqual([a.mesh.file, b.mesh.file].sort());
    // a: 2 回目の bim:load の known が 4 つの名前(返すファイルは無い)。
    h.setLoaded(loadedOf([a, b], 'v2'));
    await h.service.reload();
    expect([...h.loads[1]!.known].sort()).toEqual([a.mesh.file, a.marks.file, b.mesh.file, b.marks.file].sort());
    // 名前が同じなら解き直さない。
    expect(h.decoded.length).toBe(2);
    // b: オブジェクト 1 つが消えた記録の読み直しで、その 2 つの名前の写しと解いたメッシュを捨てる。
    h.setLoaded(loadedOf([a], 'v3'));
    await h.service.reload();
    expect(h.service.fileNames().sort()).toEqual([a.mesh.file, a.marks.file].sort());
    expect(h.service.decodedNames()).toEqual([a.mesh.file]);
    await h.service.reload();
    expect([...h.loads[3]!.known].sort()).toEqual([a.mesh.file, a.marks.file].sort());
    // c: サイトを閉じると写しが空。
    await h.service.siteChanged(null);
    expect(h.service.fileNames()).toEqual([]);
    expect(h.service.decodedNames()).toEqual([]);
  });
});

describe('UT-2706 印の入切は選び直すと全部切に戻り、分ける平面は実行の間に変えられず、形を読めないものに理由を持つ', () => {
  it('UT-2706 a A で補完の印を入にして B を選ぶと B の印は全部切で、設定に保存されない', async () => {
    const [a, b] = [objectOf(1), objectOf(2)];
    const h = harness([]);
    h.setLoaded(loadedOf([a, b], 'v1', { ...filesOf(a), ...filesOf(b) }));
    await h.service.siteChanged(1);
    h.service.select(a.id);
    h.service.setMark('filled', true);
    expect(h.service.markSwitch()).toEqual({ far: false, filled: true, suspect: false });
    h.service.select(b.id);
    expect(h.service.markSwitch()).toEqual({ far: false, filled: false, suspect: false });
    expect(h.bridge.bimUpdate).not.toHaveBeenCalled();
  });
  it('UT-2706 b 分ける平面を置いて split を始めると、実行中は offset が変わらない', async () => {
    const a = objectOf(1, { size: [2, 1, 1] });
    let finish!: (o: BimRunOutcome) => void;
    const inputs: BimRunInput[] = [];
    const h = harness([], { createRun: (input) => (inputs.push(input), fakeRun(() => new Promise((r) => (finish = r)))) });
    h.setLoaded(loadedOf([a], 'v1', filesOf(a)));
    await h.service.siteChanged(1);
    h.service.select(a.id);
    expect(h.service.startSplit()).toBe(true);
    expect(h.service.setSplitPlane({ offset: 0.1 })).toBe(true);
    expect(h.service.splitSides()).toEqual({ front: 2, back: 1, splittable: true });
    const p = h.service.runSplit();
    await flush();
    expect(h.service.running()).toBe(true);
    expect(inputs[0]!.job?.kind).toBe('split');
    expect(h.service.setSplitPlane({ offset: 0.3 })).toBe(false);
    expect(h.service.split()?.offset).toBe(0.1);
    finish({ kind: 'cancelled' });
    await p;
  });
  it('UT-2706 c bim:load の unreadable が {X: fileMismatch} なら X の理由が fileMismatch', async () => {
    const x = objectOf(9);
    const h = harness([]);
    h.setLoaded(loadedOf([x], 'v1', {}, { [x.id]: 'fileMismatch' }));
    await h.service.siteChanged(1);
    expect(h.service.unreadable().get(x.id)).toBe('fileMismatch');
    // 形を読めないものは分ける平面を出さない。
    h.service.select(x.id);
    expect(h.service.startSplit()).toBe(false);
  });
});
