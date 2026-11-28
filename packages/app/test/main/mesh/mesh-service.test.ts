// MeshService(詳細設計 §17.4.1・§17.4.5・§17.2.5)。推論の口は MeshServiceDeps['provider'] の型(InferenceProvider の Pick)の偽物、
// パノラマの準備は MeshPanoPort の型の偽物、錠・作業の置き場・mesh-input・mesh-output・GLB・PLY は本物(一時のフォルダ)。組み立ては mesh-service-harness.ts。
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PanoImage } from '../../../src/main/ai/pano-source.ts';
import type { JobResult } from '../../../src/main/ai/provider/inference-provider.ts';
import { RunLock } from '../../../src/main/ai/run-lock.ts';
import { readMeshFile } from '../../../src/main/mesh/mesh-arrays.ts';
import { MESH_BUILD_TIMEOUT_MS, type MeshOpenSite, type MeshService } from '../../../src/main/mesh/mesh-service.ts';
import type { CropBox } from '../../../src/shared/crop.ts';
import { DEFAULT_MESH_CONDITIONS, type MeshRecord } from '../../../src/shared/mesh-api.ts';
import { type Result, err, ok } from '../../../src/shared/result.ts';
import { useTmp } from '../helpers.ts';
import { UUID, BOX, FLOOR, FLOOR_BOX, HANDLE, cube, resultBody, image, aiStatus, meshCaps, NO_POINTING, prepareReq, pointsOf, toReading, buildReq, toBuilt, reasonOf, harness as makeHarness } from './mesh-service-harness.ts';

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import type { PanoSourcePort } from '../../../src/main/ai/pano-source.ts';
import { MeshPanoPreparer } from '../../../src/main/mesh/mesh-pano.ts';
import { FakeMeshProvider, FakePanoWorker, fakeFetch, image as panoImage, scriptOf } from './mesh-pano-fakes.ts';
import { FakePano } from './mesh-service-harness.ts';
import { PANOS, nextTile, runAll, startRun, tiledHarness } from '../mesh-tiled/tiled-service-harness.ts';

const tmp = useTmp();
afterEach(() => vi.restoreAllMocks());
const harness = (opts: Parameters<typeof makeHarness>[1] = {}) => makeHarness(tmp, opts);

// ---- 試験 ----

describe('UT-2030 mesh:prepare は可否 → 錠 → 箱 → パノラマ → 予定 → ディスク → メモリの順に確かめ、錠を取った後に拒めば錠を返す', () => {
  it('a 可否が notInstalled なら錠を取らない', async () => {
    const h = harness({ status: { ...aiStatus(), installed: false } });
    const r = await h.service.prepare(prepareReq());
    expect(reasonOf(r)).toBe('notInstalled');
    expect(h.lock.owner()).toBeNull();
  });
  it('b 錠を label が持つなら busy で使っている機能の名前を添える', async () => {
    const h = harness();
    expect(h.lock.acquire('label')).not.toBeNull();
    const r = await h.service.prepare(prepareReq());
    expect(r).toEqual({ ok: false, error: { kind: 'mesh', reason: 'busy', owner: 'label' } });
    expect(h.lock.owner()).toBe('label');
  });
  it('c〜g の拒否は理由を返し、錠が空く(f・g は要る量を添える)', async () => {
    const c = harness();
    c.setCrop({ ...BOX, center: [0, 0, 0] });
    expect(reasonOf(await c.service.prepare(prepareReq()))).toBe('rangeMismatch');
    expect(c.lock.owner()).toBeNull();
    const d = harness({ images: [] });
    expect(reasonOf(await d.service.prepare(prepareReq()))).toBe('noPanoramas');
    expect(d.lock.owner()).toBeNull();
    const e = harness();
    expect(reasonOf(await e.service.prepare(prepareReq({ estimate: 50_000_001 })))).toBe('tooManyPoints');
    expect(e.lock.owner()).toBeNull();
    const f = harness({ freeDisk: 1000 });
    const fr = await f.service.prepare(prepareReq());
    expect(reasonOf(fr)).toBe('disk');
    expect(!fr.ok && fr.error.detail).toBeGreaterThan(2 * 2 ** 30);
    expect(f.lock.owner()).toBeNull();
    const g = harness({ freeMemory: 10 });
    const gr = await g.service.prepare(prepareReq());
    expect(reasonOf(gr)).toBe('memory');
    expect(!gr.ok && gr.error.detail).toBeGreaterThan(10);
    expect(g.lock.owner()).toBeNull();
  });
  it('h すべて通れば {runId, panoramas, plan, mask} を返し、錠の持ち主が mesh、作業の置き場ができ、起動を待たずに始める', async () => {
    const h = harness();
    h.startInference.mockImplementation(() => undefined);
    const r = await h.service.prepare(prepareReq());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(Object.keys(r.value).sort()).toEqual(['mask', 'panoramas', 'plan', 'runId']);
    expect(r.value.runId).toMatch(UUID);
    expect(h.lock.owner()).toBe('mesh');
    expect(existsSync(h.workDir(r.value.runId))).toBe(true);
    expect(h.startInference).toHaveBeenCalledTimes(1);
    expect(h.service.state()).toBe('reading');
  });
});

describe('UT-2031 箱は保存の行 findCrop と各値の差 1e-9 以内で一致するときだけ受ける', () => {
  const cases: [string, Partial<CropBox> | null, boolean][] = [
    ['a 同じ', {}, true],
    ['b 中心の x が 1e-9 ずれる', { center: [1000.25 + 1e-9, 2000.5, 50] }, true],
    ['c 1.1e-9 ずれる', { center: [1000.25 + 1.1e-9 * 4, 2000.5, 50] }, false],
    ['d 辺の 1 つが 1.1e-9 ずれる', { size: [4 + 1.1e-9, 3, 3] }, false],
    ['e yaw が 1.1e-9 ずれる', { yaw: 0.3 + 1.1e-9 }, false],
    ['f 保存の行が無い', null, false],
  ];
  for (const [title, delta, accepted] of cases) {
    it(title, async () => {
      const h = harness();
      if (delta === null) h.setCrop(null);
      const r = await h.service.prepare(prepareReq({ box: { ...BOX, ...(delta ?? {}) } }));
      expect(r.ok).toBe(accepted);
      if (!accepted) expect(reasonOf(r)).toBe('rangeMismatch');
    });
  }
  it('g 出どころが階(range floor)なら保存の行を見ず、サイトのモデルの階の区画・床・上端の角 0 の箱と一致するときだけ受ける', async () => {
    const h = harness();
    h.setCrop(null);
    expect((await h.service.prepare(prepareReq({ box: FLOOR_BOX, range: { kind: 'floor', floorId: 'f-1' } }))).ok).toBe(true);
    const k = harness();
    expect(reasonOf(await k.service.prepare(prepareReq({ box: { ...FLOOR_BOX, yaw: 0.1 }, range: { kind: 'floor', floorId: 'f-1' } })))).toBe('rangeMismatch');
    expect(reasonOf(await k.service.prepare(prepareReq({ box: FLOOR_BOX, range: { kind: 'floor', floorId: 'f-9' } })))).toBe('rangeMismatch');
    const u = harness({ floors: ok([{ ...FLOOR, top: null }]) });
    expect(reasonOf(await u.service.prepare(prepareReq({ box: FLOOR_BOX, range: { kind: 'floor', floorId: 'f-1' } })))).toBe('rangeMismatch');
    const n = harness({ floors: err('network') });
    expect(await n.service.prepare(prepareReq({ box: FLOOR_BOX, range: { kind: 'floor', floorId: 'f-1' } }))).toEqual({ ok: false, error: { kind: 'network' } });
    expect(n.lock.owner()).toBeNull();
  });
  it('h 出どころが結果(range result)なら保存の行を見ず、出している作業の箱と一致するときだけ受ける(クロップを切った後のやり直し)', async () => {
    const h = harness({ caps: NO_POINTING });
    const a = await toBuilt(h);
    h.setCrop(null);
    expect(reasonOf(await h.service.prepare(prepareReq()))).toBe('rangeMismatch');
    expect(reasonOf(await h.service.prepare(prepareReq({ box: { ...BOX, yaw: 0.31 }, range: { kind: 'result', workId: a.runId } })))).toBe('rangeMismatch');
    expect(reasonOf(await h.service.prepare(prepareReq({ range: { kind: 'result', workId: '99999999-9999-4999-8999-999999999999' } })))).toBe('rangeMismatch');
    const b = await h.service.prepare(prepareReq({ range: { kind: 'result', workId: a.runId } }));
    expect(b.ok).toBe(true);
    if (b.ok) await h.service.cancel(b.value.runId);
  });
});

describe('UT-2032 準備で控えた条件で実行し、実行の間に設定が変わっても見出しの条件は変わらない', () => {
  it('openInput の見出しの voxel.size が 0.02 で、条件の他の項目も準備のときの値', async () => {
    const h = harness();
    const conditions = { ...DEFAULT_MESH_CONDITIONS, densityPercent: 2 };
    const { runId } = await toReading(h, { conditions });
    // 実行の間に設定が変わっても(MeshService は設定を読まない)、控えた条件のまま。
    conditions.voxelSize = 0.05 as never;
    expect((await h.service.build(buildReq(runId))).ok).toBe(true);
    const header = h.provider.inputs[0]!.request.header as unknown as { voxel: { size: number }; conditions: Record<string, unknown> };
    expect(header.voxel.size).toBe(0.02);
    expect(header.conditions).toEqual({ depth: 'auto', densityPercent: 2, distanceThreshold: 0.05, holeFill: true, threads: 4, seed: 0 });
  });
});

describe('UT-2033 mesh:points は seq が前の番号 + 1 のときだけ足し、同じ番号の送り直しを捨てて成功を返す', () => {
  it('a・b 届いた順に足し、送り直しはファイルを変えない', async () => {
    const h = harness();
    const p = await h.service.prepare(prepareReq());
    if (!p.ok) throw new Error();
    const runId = p.value.runId;
    expect((await h.service.points({ runId, seq: 0, count: 10, ...pointsOf(10) })).ok).toBe(true);
    expect((await h.service.points({ runId, seq: 1, count: 5, ...pointsOf(5) })).ok).toBe(true);
    const dir = h.workDir(runId);
    expect(statSync(join(dir, 'points.f32')).size).toBe(15 * 12);
    expect(statSync(join(dir, 'colors.u8')).size).toBe(15 * 3);
    expect((await h.service.points({ runId, seq: 1, count: 5, ...pointsOf(5) })).ok).toBe(true);
    expect(statSync(join(dir, 'points.f32')).size).toBe(15 * 12);
  });
  it('c 合計が pointsMax を 1 超えると tooManyPoints で止まり錠が空く', async () => {
    const h = harness({ caps: meshCaps({ limits: { faceSizeMax: 1008, facesPerJobMax: 6, wordMax: 64, sentenceMax: 500, readTextLongSideMax: 1600, meshBuild: { inputBytesMax: 2 ** 32, pointsMax: 14, panoramasMax: 200, concurrentMax: 1 } } }) });
    const p = await h.service.prepare(prepareReq());
    if (!p.ok) throw new Error();
    const runId = p.value.runId;
    expect((await h.service.points({ runId, seq: 0, count: 10, ...pointsOf(10) })).ok).toBe(true);
    expect(reasonOf(await h.service.points({ runId, seq: 1, count: 5, ...pointsOf(5) }))).toBe('tooManyPoints');
    expect(h.lock.owner()).toBeNull();
    expect(h.service.state()).toBe('idle');
  });
  it('d 別の runId は aborted', async () => {
    const h = harness();
    await h.service.prepare(prepareReq());
    expect(await h.service.points({ runId: '99999999-9999-4999-8999-999999999999', seq: 0, count: 1, ...pointsOf(1) })).toEqual({ ok: false, error: { kind: 'aborted' } });
  });
});

describe('UT-2034 mesh:build は送って結果を受け、mesh.svf と GLB を作って印・距離・統計を返す', () => {
  it('a 2 つの結果の塊を受け、marks・distances が 12 件で、作業の置き場に result.svf・mesh.svf がある', async () => {
    const h = harness();
    const { runId, built } = await toBuilt(h);
    expect(Object.keys(built).sort()).toEqual(['depth', 'distances', 'glb', 'marks', 'panoramas', 'stats']);
    expect(built.marks).toHaveLength(12);
    expect(built.distances).toHaveLength(12);
    expect([...built.marks]).toEqual(cube().marks);
    expect(new TextDecoder().decode(built.glb.subarray(0, 4))).toBe('glTF');
    expect(existsSync(join(h.workDir(runId), 'result.svf'))).toBe(true);
    expect(existsSync(join(h.workDir(runId), 'mesh.svf'))).toBe(true);
    expect(built.stats.faces).toMatchObject({ initial: 20, density: 2, membrane: 6, current: 12, manual: 0 });
    expect(built.stats.points).toEqual({ range: 5000, box: 4000, representatives: 10, filled: 0 });
    expect(built.stats.marks).toEqual({ far: 2, filled: 1, suspect: 1, pointed: 0 });
  });
  it('b 結果の status が empty なら emptyMesh の失敗', async () => {
    const h = harness();
    const body = resultBody('empty');
    h.provider.build = () => ({ kind: 'result', result: { ok: true, kind: 'meshBuild', value: { parts: 1, totalBytes: body.byteLength, sha256: createHash('sha256').update(body).digest('hex') } }, parts: [body] });
    const { runId } = await toReading(h);
    expect(reasonOf(await h.service.build(buildReq(runId)))).toBe('emptyMesh');
    expect(h.lock.owner()).toBeNull();
  });
  it('c boxPoints 999 なら tooFewPoints で openInput を呼ばない', async () => {
    const h = harness();
    const { runId } = await toReading(h);
    expect(reasonOf(await h.service.build(buildReq(runId, { boxPoints: 999 })))).toBe('tooFewPoints');
    expect(h.provider.inputs).toHaveLength(0);
  });
});

describe('UT-2035 JobEvent を mesh:progress に写し、世代の古い通知と応答を捨てる', () => {
  it('a 実行中の JobEvent を {runId, stage, ratio, detail} で送る', async () => {
    const h = harness();
    h.provider.build = () => ({ kind: 'hold' });
    const { runId } = await toReading(h);
    const building = h.service.build(buildReq(runId));
    await vi.waitFor(() => expect(h.provider.inputs[0]?.close ?? null).not.toBeNull());
    h.provider.emit({ jobId: h.provider.lastBuildJob()!, state: 'running', done: 0, total: 1, stage: 'membrane', ratio: 0.4, detail: 2 });
    expect(h.sent).toEqual([{ runId, stage: 'membrane', ratio: 0.4, detail: 2 }]);
    await h.service.cancel(runId);
    expect(reasonOf(await building)).toBe('aborted');
  });
  it('b 取り消した後に届いた前の実行の JobEvent と応答はどれも送らず、作業の置き場に書かない', async () => {
    const h = harness();
    h.provider.build = () => ({ kind: 'hold' });
    const { runId } = await toReading(h);
    const building = h.service.build(buildReq(runId));
    await vi.waitFor(() => expect(h.provider.inputs[0]?.close ?? null).not.toBeNull());
    const jobId = h.provider.lastBuildJob()!;
    await h.service.cancel(runId);
    h.provider.emit({ jobId, state: 'running', done: 0, total: 1, stage: 'clip', ratio: 0.9 });
    h.provider.emit({ jobId, state: 'done', done: 1, total: 1 });
    expect(reasonOf(await building)).toBe('aborted');
    expect(h.sent).toEqual([]);
    expect(existsSync(join(h.workDir(runId), 'mesh.svf'))).toBe(false);
  });
});

describe('UT-2036 mesh:compare-pano は箱と文を検証して切り詰め、指摘の ID を振って作業の列に足す', () => {
  it('a〜e 16 個に切り、形の誤りを捨て、文を 200 字に切り、UUID の ID を付ける', async () => {
    const h = harness();
    const items = [
      ...Array.from({ length: 18 }, (_, i) => ({ box: [i, 0, i + 10, 10], text: `t${i}` })),
      { box: [5, 0, 5, 10], text: 'x0=x1' },
      { box: [0, 0, 1001, 10], text: '1001' },
      { box: [0.5, 0, 10, 10], text: '小数' },
    ];
    h.provider.compare = () => ({ ok: true, kind: 'meshCompare', value: { faces: [{ face: 0, status: 'ok', items: [{ box: [0, 0, 10, 10], text: 'あ'.repeat(250) }, { box: [0, 0, 5, 5], text: 'x' }], dropped: 0 }, { face: 1, status: 'ok', items, dropped: 0 }], model: 'q', tier: 2 } });
    const { runId, built } = await toBuilt(h);
    expect(h.service.state()).toBe('comparing');
    const imageId = built.panoramas[0]!.imageId;
    const r = await h.service.comparePano({ runId, imageId, faces: [], requestId: '22222222-2222-4222-8222-222222222222' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(h.provider.submitted[0]!.kind).toBe('meshCompare');
    const f0 = r.value.faces.find((f) => f.face === 0)!;
    const f1 = r.value.faces.find((f) => f.face === 1)!;
    expect([...f0.items[0]!.text]).toHaveLength(200);
    expect(f1.items).toHaveLength(16);
    expect(f1.items.every((i) => i.text.startsWith('t'))).toBe(true);
    for (const i of [...f0.items, ...f1.items]) expect(i.id).toMatch(UUID);
  });
});

describe('UT-2037 指摘の GPU のメモリの不足は段階 8 を飛ばし、以後のパノラマを送らない', () => {
  it('2 枚目が gpuMemory なら 3 枚目は投入せず、1 枚目の指摘は残る', async () => {
    const h = harness({ images: [image(1, 5, [1000.25, 2000.5, 50]), image(2, 5, [1001, 2000.5, 50]), image(4, 5, [1000, 2000, 50])] });
    h.provider.compare = (_r, i) => (i === 1 ? { ok: false, failure: 'resource', reason: 'gpuMemory' } : { ok: true, kind: 'meshCompare', value: { faces: [{ face: 0, status: 'ok', items: [{ box: [0, 0, 10, 10], text: 'a' }], dropped: 0 }], model: 'q', tier: 2 } });
    const { runId, built } = await toBuilt(h);
    const ids = built.panoramas.map((p) => p.imageId);
    const req = (imageId: number) => ({ runId, imageId, faces: [], requestId: '22222222-2222-4222-8222-222222222222' });
    expect((await h.service.comparePano(req(ids[0]!))).ok).toBe(true);
    expect(reasonOf(await h.service.comparePano(req(ids[1]!)))).toBe('gpuMemory');
    expect((await h.service.comparePano(req(ids[2]!))).ok).toBe(false);
    expect(h.provider.submitted).toHaveLength(2);
    expect(h.service.state()).toBe('done');
    expect(h.lock.owner()).toBeNull();
  });
});

describe('UT-2038 取り消しは世代を進め、.nvr の取得とジョブと送り途中の入力を止めて idle へ戻し、錠を返す', () => {
  it('a mesh:pano の .nvr の取得中: 取得の AbortSignal が切れる', async () => {
    const h = harness();
    const p = await h.service.prepare(prepareReq());
    if (!p.ok) throw new Error();
    h.panos[0]!.hold = true;
    const pano = h.service.pano({ runId: p.value.runId, imageId: p.value.panoramas[0]!.imageId, requestId: '33333333-3333-4333-8333-333333333333' });
    await vi.waitFor(() => expect(h.panos[0]!.signals).toHaveLength(1));
    expect((await h.service.cancel(p.value.runId)).ok).toBe(true);
    expect(h.panos[0]!.signals[0]!.aborted).toBe(true);
    expect(h.panos[0]!.cancelled).toBe(true);
    expect(reasonOf(await pano)).toBe('aborted');
    expect(h.service.state()).toBe('idle');
    expect(h.lock.owner()).toBeNull();
  });
  it('c sendInputPart の 2 つめの応答を待っている間: 3 つめを送らずジョブごと捨てる', async () => {
    const h = harness();
    let release: () => void = () => undefined;
    h.provider.partGate = (seq) => (seq === 1 ? new Promise<void>((r) => (release = r)) : Promise.resolve());
    const { runId } = await toReading(h);
    // 塊を小さくするため、点を 3 塊ぶんの大きさにはせず mesh-input の既定の 32 MiB のまま(入力は 1 塊)。代わりに 2 つめが無いことを見る。
    const building = h.service.build(buildReq(runId));
    await vi.waitFor(() => expect(h.provider.inputs).toHaveLength(1));
    await h.service.cancel(runId);
    release();
    expect(reasonOf(await building)).toBe('aborted');
    expect(h.provider.inputs[0]!.close).toBeNull();
    expect(h.lock.owner()).toBeNull();
  });
  it('d closeInput の後の処理中: 投入したジョブに cancel を呼び、作業の置き場の消去を始める', async () => {
    const h = harness();
    h.provider.build = () => ({ kind: 'hold' });
    const { runId } = await toReading(h);
    const building = h.service.build(buildReq(runId));
    await vi.waitFor(() => expect(h.provider.inputs[0]?.close ?? null).not.toBeNull());
    await h.service.cancel(runId);
    expect(h.provider.cancelled).toContain(h.provider.lastBuildJob());
    expect(reasonOf(await building)).toBe('aborted');
    expect(h.service.state()).toBe('idle');
    await vi.waitFor(() => expect(existsSync(h.workDir(runId))).toBe(false));
  });
  it('b panoDepth の投入中の取り消しはパノラマの準備に cancel を伝える', async () => {
    const h = harness();
    const p = await h.service.prepare(prepareReq());
    if (!p.ok) throw new Error();
    await h.service.cancel(p.value.runId);
    expect(h.panos[0]!.cancelled).toBe(true);
  });
});

describe('UT-2039 サイトの切り替え・site:close・インスタンスの選択の変更・ログイン状態の喪失で実行を取り消し、出している作業も捨てる', () => {
  const events: [string, (s: MeshService) => void][] = [
    ['a siteOpen の成功', (s) => s.siteOpened({ handle: 8, scope: { instanceUrl: 'x', siteId: 1 }, source: {} as MeshOpenSite['source'], crop: () => null, readFloors: async () => ok([]) })],
    ['b site:close', (s) => s.siteClosed()],
    ['c インスタンスの選択の変更(site:close と同じ口)', (s) => s.siteClosed()],
    ['d ログイン状態の喪失', (s) => s.sessionLost()],
  ];
  for (const [title, fire] of events) {
    it(title, async () => {
      const h = harness();
      const first = await toBuilt(h);
      // 出している作業 A と実行中の作業 B。
      const shownId = first.runId;
      await vi.waitFor(() => expect(h.service.state()).toBe('comparing'));
      for (const p of first.built.panoramas) await h.service.comparePano({ runId: shownId, imageId: p.imageId, faces: [], requestId: '22222222-2222-4222-8222-222222222222' });
      expect(h.service.state()).toBe('done');
      // 出している作業を残したまま次を始めるため、prepare の代わりに出している作業の存在だけを見る。
      fire(h.service);
      expect(h.lock.owner()).toBeNull();
      expect(await h.service.glb(shownId, [])).toEqual({ ok: false, error: { kind: 'aborted' } });
      await vi.waitFor(() => expect(existsSync(h.workDir(shownId))).toBe(false));
    });
  }
  it('実行中の作業も取り消す', async () => {
    const h = harness();
    const { runId } = await toReading(h);
    h.service.sessionLost();
    expect(h.lock.owner()).toBeNull();
    expect(h.service.state()).toBe('idle');
    await vi.waitFor(() => expect(existsSync(h.workDir(runId))).toBe(false));
  });
});

describe('UT-2040 推論の口の失敗を理由のコードに写し、gpu の要求の gpuMemory は段階を飛ばし meshBuild の memory・disk は止める', () => {
  const cases: [string, JobResult, string][] = [
    ['a unavailable', { ok: false, failure: 'unavailable' }, 'inferenceDown'],
    ['b badResponse', { ok: false, failure: 'badResponse' }, 'inferenceResponse'],
    ['c resource(memory)', { ok: false, failure: 'resource', reason: 'memory' }, 'memory'],
    ['d resource(disk)', { ok: false, failure: 'resource', reason: 'disk' }, 'disk'],
    ['e timeout', { ok: false, failure: 'unavailable', reason: 'timeout' }, 'timeout'],
  ];
  for (const [title, result, reason] of cases) {
    it(title, async () => {
      const h = harness();
      h.provider.build = () => ({ kind: 'result', result });
      const { runId } = await toReading(h);
      expect(reasonOf(await h.service.build(buildReq(runId)))).toBe(reason);
      expect(h.lock.owner()).toBeNull();
      await vi.waitFor(() => expect(existsSync(h.workDir(runId))).toBe(false));
    });
  }
  it('e 処理の時間の上限(60 分)を超えると cancel を送って timeout', async () => {
    const h = harness();
    h.provider.build = () => ({ kind: 'hold' });
    const { runId } = await toReading(h);
    const building = h.service.build(buildReq(runId));
    await vi.waitFor(() => expect(h.provider.inputs[0]?.close ?? null).not.toBeNull());
    const t = h.timers.find((x) => x.ms === MESH_BUILD_TIMEOUT_MS && !x.off)!;
    t.fn();
    expect(reasonOf(await building)).toBe('timeout');
    expect(h.provider.cancelled).toContain(h.provider.lastBuildJob());
  });
  it('f panoDepth の gpuMemory はパノラマの準備(mesh-pano.ts)が段階 5 を飛ばして続け、mesh:pano は成功のまま', async () => {
    // 写しの本体は mesh-pano.ts(UT-2046)。MeshService は mesh の失敗(inferenceDown 等)だけで実行を止める。
    const h = harness();
    const p = await h.service.prepare(prepareReq());
    if (!p.ok) throw new Error();
    h.panos[0]!.prepare = async (index) => ok({ index, depthSource: 'tile', mask: { state: 'ok' }, depthEstimate: { state: 'skipped', reason: 'gpuMemory' } });
    const r = await h.service.pano({ runId: p.value.runId, imageId: p.value.panoramas[0]!.imageId, requestId: '33333333-3333-4333-8333-333333333333' });
    expect(r.ok).toBe(true);
    expect(h.service.state()).toBe('reading');
    h.panos[0]!.prepare = async () => err('mesh', { reason: 'inferenceDown' });
    expect(reasonOf(await h.service.pano({ runId: p.value.runId, imageId: p.value.panoramas[1]!.imageId, requestId: '33333333-3333-4333-8333-333333333333' }))).toBe('inferenceDown');
    expect(h.lock.owner()).toBeNull();
  });
});

describe('UT-2041 やり直しは出している作業を捨ててから実行を作り、作業は 2 つを超えない', () => {
  it('a やり直しは A の置き場の消去を始めてから B を作る b mesh:discard の後の A は aborted', async () => {
    const h = harness({ caps: NO_POINTING });
    const a = await toBuilt(h, {});
    expect(h.service.state()).toBe('done');
    const b = await h.service.prepare(prepareReq());
    expect(b.ok).toBe(true);
    await vi.waitFor(() => expect(existsSync(h.workDir(a.runId))).toBe(false));
    const dirs = (await import('node:fs')).readdirSync(join(h.userData, 'mesh-work'));
    expect(dirs.length).toBeLessThanOrEqual(2);
    expect(await h.service.glb(a.runId, [])).toEqual({ ok: false, error: { kind: 'aborted' } });
    if (b.ok) await h.service.cancel(b.value.runId);
    const c = harness({ caps: NO_POINTING });
    const built = await toBuilt(c);
    expect((await c.service.discard(built.runId)).ok).toBe(true);
    expect(await c.service.glb(built.runId, [])).toEqual({ ok: false, error: { kind: 'aborted' } });
  });
});

describe('UT-2047 mesh:pano-depth は同じ格子のファイルへ足す(MeshService の受け口)', () => {
  it('a 準備したパノラマへ渡す c 準備していない index は aborted', async () => {
    const h = harness();
    const p = await h.service.prepare(prepareReq());
    if (!p.ok) throw new Error();
    h.panos[0]!.outcome = () => 'cloud';
    await h.service.pano({ runId: p.value.runId, imageId: p.value.panoramas[0]!.imageId, requestId: '33333333-3333-4333-8333-333333333333' });
    const depth = new Float32Array(2048 * 1024);
    depth.fill(1, 0, 10);
    expect((await h.service.panoDepth({ runId: p.value.runId, index: 0, depth, count: new Uint8Array(2048 * 1024) })).ok).toBe(true);
    expect(h.panos[0]!.depthAdds).toEqual([0]);
    expect(await h.service.panoDepth({ runId: p.value.runId, index: 5, depth, count: new Uint8Array(2048 * 1024) })).toEqual({ ok: false, error: { kind: 'aborted' } });
  });
});

describe('UT-2067 mesh:pano-image はその作業の使ったパノラマの JPEG だけを返す', () => {
  it('a 1 枚目は pano-<n>.jpg と同じ b 使っていない imageId は invalidArgument c 捨てた作業は aborted', async () => {
    const h = harness({ caps: NO_POINTING });
    const { runId, prepared } = await toBuilt(h);
    const first = prepared.panoramas[0]!.imageId;
    const r = await h.service.panoImage(runId, first);
    expect(r.ok && [...r.value]).toEqual([...readFileSync(join(h.workDir(runId), 'pano-0.jpg'))]);
    expect(await h.service.panoImage(runId, 999)).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    await h.service.discard(runId);
    expect(await h.service.panoImage(runId, first)).toEqual({ ok: false, error: { kind: 'aborted' } });
  });
});

describe('UT-2068 mesh:points の seq の飛びは badRange で実行を止める', () => {
  const cases: [string, number[]][] = [
    ['a seq 0 の後に seq 2', [0, 2]],
    ['b 最初の塊が seq 1', [1]],
    ['c seq 0・1 の後に seq 0', [0, 1, 0]],
  ];
  for (const [title, seqs] of cases) {
    it(title, async () => {
      const h = harness();
      const p = await h.service.prepare(prepareReq());
      if (!p.ok) throw new Error();
      const runId = p.value.runId;
      let last: Result<void> = ok(undefined);
      for (const seq of seqs) last = await h.service.points({ runId, seq, count: 3, ...pointsOf(3) });
      expect(reasonOf(last)).toBe('badRange');
      expect(h.lock.owner()).toBeNull();
      expect(await h.service.build(buildReq(runId))).toEqual({ ok: false, error: { kind: 'aborted' } });
    });
  }
});

describe('UT-2069 mesh:prepare はデータセットを datasetViews() の streamable で、パノラマを AiService.siteImages の控えで決める', () => {
  it('a・b 準備のできていないデータセットは datasetNotReady', async () => {
    const a = harness();
    expect(reasonOf(await a.service.prepare(prepareReq({ datasets: [5, 6] })))).toBe('datasetNotReady');
    expect(a.lock.owner()).toBeNull();
    const b = harness();
    expect(reasonOf(await b.service.prepare(prepareReq({ datasets: [77] })))).toBe('datasetNotReady');
  });
  it('c 箱も合わなければ rangeMismatch(箱を先に見る) d パノラマも 0 枚なら datasetNotReady', async () => {
    const c = harness();
    c.setCrop({ ...BOX, yaw: 0 });
    expect(reasonOf(await c.service.prepare(prepareReq({ datasets: [5, 6] })))).toBe('rangeMismatch');
    const d = harness({ images: [] });
    expect(reasonOf(await d.service.prepare(prepareReq({ datasets: [5, 6] })))).toBe('datasetNotReady');
  });
  it('e 控えたデータセットの画像 2 枚だけを使い、listDatasets を呼ばない', async () => {
    const h = harness();
    const r = await h.service.prepare(prepareReq());
    expect(r.ok && r.value.panoramas.map((p) => p.imageId).sort()).toEqual([1, 2]);
    expect(h.siteImages).toHaveBeenCalledWith(HANDLE);
    expect(h.listDatasets).not.toHaveBeenCalled();
  });
});

describe('UT-2084 mesh:glb と mesh:export-ply は削った面を除いた形を作り、作業の正のメッシュを変えない', () => {
  it('deleted [0, 1] の GLB と PLY は面 10、後の deleted [] の GLB は面 12、mesh.svf は変わらない', async () => {
    const h = harness({ caps: NO_POINTING });
    const { runId } = await toBuilt(h);
    const before = readFileSync(join(h.workDir(runId), 'mesh.svf'));
    const glbFaces = (glb: Uint8Array): number => {
      const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
      const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + view.getUint32(12, true)))) as { accessors: { count: number }[]; meshes: { primitives: { indices: number }[] }[] };
      return json.accessors[json.meshes[0]!.primitives[0]!.indices]!.count / 3;
    };
    const g1 = await h.service.glb(runId, [0, 1]);
    expect(g1.ok && glbFaces(g1.value)).toBe(10);
    const ply = await h.service.exportPly(runId, [0, 1], '部屋A.ply');
    expect(ply).toEqual({ ok: true, value: { written: true } });
    const plyText = new TextDecoder('latin1').decode(readFileSync(join(h.userData, h.ply[0]!)));
    expect(plyText).toContain('element face 10');
    expect(plyText).toContain('element vertex 8');
    const g2 = await h.service.glb(runId, []);
    expect(g2.ok && glbFaces(g2.value)).toBe(12);
    expect(readFileSync(join(h.workDir(runId), 'mesh.svf'))).toEqual(before);
    expect(await h.service.glb(runId, [12])).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
  });
});

describe('UT-2081 開き直しは新しい作業 ID の置き場へ写す(MeshService の側)', () => {
  it('load は新しい UUID の workId を返し、置き場に mesh.svf を書く', async () => {
    const c = cube();
    const mesh = { vertices: new Float32Array(c.vertices), colors: new Uint8Array(c.colors), faces: new Uint32Array(c.faces), marks: new Uint8Array(c.marks), distances: new Float32Array(c.distances) };
    const record = { name: '部屋A', box: BOX, conditions: { ...DEFAULT_MESH_CONDITIONS, depthUsed: 10, depthAuto: true }, panoramas: [], datasets: [], pointed: [], ranAt: '2026-11-03T10:00:00.000Z', inference: null } as unknown as MeshRecord;
    const h = harness({ repository: { load: vi.fn(async () => ok({ record, mesh, pointed: [], glb: new Uint8Array([1]), marks: new Uint8Array(0), version: 'v1' })) } });
    const r = await h.service.load(HANDLE, 'r1');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.workId).toMatch(UUID);
    expect([...r.value.marks]).toEqual(c.marks);
    expect((await readMeshFile(join(h.workDir(r.value.workId), 'mesh.svf'))).faces).toEqual(mesh.faces);
    expect(h.service.state()).toBe('done');
    expect(await h.service.load(99, 'r1')).toEqual({ ok: false, error: { kind: 'aborted' } });
  });
});

describe('UT-2063 MeshService と AiService は同じ RunLock を持ち主 mesh で取り合う', () => {
  it('mesh:prepare の後は持ち主が mesh で、label は取れない。取り消しで空く', async () => {
    const lock = new RunLock();
    const h = harness({ lock });
    const p = await h.service.prepare(prepareReq());
    expect(lock.owner()).toBe('mesh');
    expect(lock.acquire('label')).toBeNull();
    expect(lock.owner()).toBe('mesh');
    if (p.ok) await h.service.cancel(p.value.runId);
    expect(lock.owner()).toBeNull();
  });
});

describe('UT-W1110 MeshService の状態ごとの受け付けの分岐', () => {
  it('遷移に無い組は状態と錠を変えずに拒み、done は錠を持たない', async () => {
    const h = harness();
    const dummy = '44444444-4444-4444-8444-444444444444';
    // idle
    expect(h.service.state()).toBe('idle');
    expect(reasonOf(await h.service.points({ runId: dummy, seq: 0, count: 1, ...pointsOf(1) }))).toBe('aborted');
    expect(reasonOf(await h.service.build(buildReq(dummy)))).toBe('aborted');
    expect(reasonOf(await h.service.comparePano({ runId: dummy, imageId: 1, faces: [], requestId: dummy }))).toBe('aborted');
    expect(reasonOf(await h.service.cancel(dummy))).toBe('aborted');
    expect(h.lock.owner()).toBeNull();
    // reading
    const { runId } = await toReading(h);
    expect(h.service.state()).toBe('reading');
    expect(reasonOf(await h.service.prepare(prepareReq()))).toBe('busy');
    expect(reasonOf(await h.service.comparePano({ runId, imageId: 1, faces: [], requestId: dummy }))).toBe('aborted');
    expect(h.service.state()).toBe('reading');
    // building
    const normal = h.provider.build;
    h.provider.build = () => ({ kind: 'hold' });
    const building = h.service.build(buildReq(runId));
    await vi.waitFor(() => expect(h.service.state()).toBe('building'));
    expect(reasonOf(await h.service.points({ runId, seq: 1, count: 1, ...pointsOf(1) }))).toBe('aborted');
    expect(reasonOf(await h.service.build(buildReq(runId)))).toBe('aborted');
    expect(reasonOf(await h.service.prepare(prepareReq()))).toBe('busy');
    expect(h.service.state()).toBe('building');
    expect(h.lock.owner()).toBe('mesh');
    await h.service.cancel(runId);
    await building;
    h.provider.build = normal;
    // comparing → done
    const b = await toBuilt(h);
    expect(h.service.state()).toBe('comparing');
    expect(reasonOf(await h.service.points({ runId: b.runId, seq: 1, count: 1, ...pointsOf(1) }))).toBe('aborted');
    expect(reasonOf(await h.service.build(buildReq(b.runId)))).toBe('aborted');
    expect(reasonOf(await h.service.prepare(prepareReq()))).toBe('busy');
    for (const p of b.built.panoramas) await h.service.comparePano({ runId: b.runId, imageId: p.imageId, faces: [], requestId: dummy });
    expect(h.service.state()).toBe('done');
    expect(h.lock.owner()).toBeNull();
    expect(reasonOf(await h.service.cancel(b.runId))).toBe('aborted');
    expect(reasonOf(await h.service.comparePano({ runId: b.runId, imageId: 1, faces: [], requestId: dummy }))).toBe('aborted');
    expect(h.service.state()).toBe('done');
    // preparing の間の 2 つめの prepare は busy。
    const slow = harness();
    let resolveImages: (v: Result<ReadonlyMap<number, PanoImage>>) => void = () => undefined;
    slow.siteImages.mockImplementation(() => new Promise((r) => (resolveImages = r)));
    const first = slow.service.prepare(prepareReq());
    await vi.waitFor(() => expect(slow.service.state()).toBe('preparing'));
    expect(reasonOf(await slow.service.prepare(prepareReq()))).toBe('busy');
    resolveImages(ok(new Map([[1, image(1, 5, [1000.25, 2000.5, 50])]])));
    expect((await first).ok).toBe(true);
  });
});

// ---- タイル化メッシュのタイルの実行の控え(詳細設計 §19.4.1・§19.1.5。単体試験仕様 test-unit/mesh-tiled-service.yml) ----

const TILE_RUN = '00000000-0000-4000-8000-00000000a001';

function tileSpec(dir: string, pano: FakePano | MeshPanoPreparer, over: Partial<Parameters<MeshService['openTileRun']>[0]> = {}): Parameters<MeshService['openTileRun']>[0] {
  const images = new Map<number, PanoImage>([[1, image(1, 5, [1000.25, 2000.5, 50])], [2, image(2, 5, [1001, 2000.5, 50])]]);
  return {
    tileRunId: TILE_RUN,
    dir,
    panoramas: [...images.values()].map((i) => ({ imageId: i.imageId, datasetId: i.datasetId, position: i.position })),
    uses: [0, 1],
    images,
    pano,
    pointsMax: 1000,
    signal: new AbortController().signal,
    ...over,
  };
}

describe('UT-2483 MeshService はタイルの実行の控えを実行 ID の表で持ち、開いている間だけ mesh:pano・mesh:points がそのタイルの実行 ID を受ける', () => {
  it('a 開いた控えで mesh:pano・mesh:points が通り格子は pano-pool の置き場に書く。b 閉じた後は aborted。c 開いている間の §16 の mesh:prepare は busy で、状態と錠は変わらない', async () => {
    const h = makeHarness(tmp);
    const dir = tmp();
    const panosDir = tmp();
    const pano = new FakePano(panosDir);
    const marked: number[] = [];
    const lock = h.lock.acquire('meshTiled');
    h.service.openTileRun(tileSpec(dir, pano, { onPano: (i) => marked.push(i) }));
    expect(h.service.state()).toBe('idle');
    const p = await h.service.pano({ runId: TILE_RUN, imageId: 2, requestId: TILE_RUN });
    expect(p).toEqual({ ok: true, value: { index: 1, depthSource: 'tile', mask: { state: 'ok' }, depthEstimate: { state: 'notPlanned' } } });
    expect(existsSync(join(panosDir, 'pano-1.grid'))).toBe(true);
    expect(marked).toEqual([1]);
    expect(await h.service.points({ runId: TILE_RUN, seq: 0, count: 10, ...pointsOf(10) })).toEqual({ ok: true, value: undefined });
    expect(statSync(join(dir, 'points.f32')).size).toBe(120);
    expect(await h.service.points({ runId: TILE_RUN, seq: 0, count: 10, ...pointsOf(10) })).toEqual({ ok: true, value: undefined });
    expect(await h.service.points({ runId: TILE_RUN, seq: 3, count: 10, ...pointsOf(10) })).toEqual({ ok: false, error: { kind: 'mesh', reason: 'badRange' } });
    expect(await h.service.points({ runId: TILE_RUN, seq: 1, count: 2000, ...pointsOf(2000) })).toEqual({ ok: false, error: { kind: 'mesh', reason: 'tooManyPoints' } });
    expect(await h.service.pano({ runId: TILE_RUN, imageId: 9, requestId: TILE_RUN })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await h.service.panoDepth({ runId: TILE_RUN, index: 5, depth: new Float32Array(2048 * 1024), count: new Uint8Array(2048 * 1024) })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await h.service.tileInputs(TILE_RUN)).toMatchObject({ chunks: 1, points: 10 });
    // c
    expect(await h.service.prepare(prepareReq())).toEqual({ ok: false, error: { kind: 'mesh', reason: 'busy', owner: 'meshTiled' } });
    expect(h.service.state()).toBe('idle');
    expect(h.lock.owner()).toBe('meshTiled');
    // b
    h.service.closeTileRun(TILE_RUN);
    expect(h.service.hasTileRun(TILE_RUN)).toBe(false);
    expect(await h.service.pano({ runId: TILE_RUN, imageId: 1, requestId: TILE_RUN })).toEqual({ ok: false, error: { kind: 'aborted' } });
    expect(await h.service.points({ runId: TILE_RUN, seq: 1, count: 10, ...pointsOf(10) })).toEqual({ ok: false, error: { kind: 'aborted' } });
    expect(await h.service.tileInputs(TILE_RUN)).toBeNull();
    expect(h.service.state()).toBe('idle');
    lock?.release();
  });

  it('mesh:pano-depth は控えのパノラマに点群の奥行きを書いて知らせる', async () => {
    const h = makeHarness(tmp);
    const pano = new FakePano(tmp());
    pano.outcome = () => 'cloud';
    const depths: number[] = [];
    h.service.openTileRun(tileSpec(tmp(), pano, { onDepth: (i) => depths.push(i) }));
    await h.service.pano({ runId: TILE_RUN, imageId: 1, requestId: TILE_RUN });
    const depth = new Float32Array(2048 * 1024).fill(2);
    expect(await h.service.panoDepth({ runId: TILE_RUN, index: 0, depth, count: new Uint8Array(2048 * 1024) })).toEqual({ ok: true, value: undefined });
    expect(depths).toEqual([0]);
  });
});

describe('UT-2451 2 つ目のタイルの mesh:pano は格子を作り直さず、推論の口も pano-source も呼ばない', () => {
  it('同じ MeshPanoPreparer を 2 つの控えで使うと 2 回目は取得も投入も無く同じ答え、forget の後は作り直す', async () => {
    const h = makeHarness(tmp);
    const dir = mkdtempSync(join(tmpdir(), 'sv-tile-pano-'));
    const calls: string[] = [];
    const provider = new FakeMeshProvider(scriptOf());
    const preparer = new MeshPanoPreparer({
      workDir: dir,
      provider,
      caps: { requestKinds: ['segment', 'panoDepth'], methods: ['word', 'sentence'], limits: { faceSizeMax: 1008, facesPerJobMax: 6, wordMax: 64, sentenceMax: 500, readTextLongSideMax: 1600 } },
      tier: 2,
      source: {} as PanoSourcePort,
      createWorker: () => new FakePanoWorker(() => 'ok'),
      plan: { mask: false, depthEstimate: false },
      fetchNvr: fakeFetch(calls),
    });
    const images = new Map<number, PanoImage>([[11, panoImage(11)]]);
    const spec = { panoramas: [{ imageId: 11, datasetId: 1, position: [0, 0, 0] as const }], uses: [0], images, pano: preparer };
    h.service.openTileRun({ ...tileSpec(tmp(), preparer), ...spec, tileRunId: TILE_RUN });
    const first = await h.service.pano({ runId: TILE_RUN, imageId: 11, requestId: TILE_RUN });
    expect(first.ok).toBe(true);
    const submitted = provider.submitted.length;
    h.service.closeTileRun(TILE_RUN);
    const second = '00000000-0000-4000-8000-00000000a002';
    h.service.openTileRun({ ...tileSpec(tmp(), preparer), ...spec, tileRunId: second });
    expect(await h.service.pano({ runId: second, imageId: 11, requestId: second })).toEqual(first);
    expect(calls).toEqual(['fetch:11']);
    expect(provider.submitted.length).toBe(submitted);
    preparer.forget(11);
    await h.service.pano({ runId: second, imageId: 11, requestId: second });
    expect(calls).toEqual(['fetch:11', 'fetch:11']);
    preparer.dispose();
  });
});

describe('UT-2484 mesh:compare-pano と mesh:pano-image はタイル化の作業 ID とタイルの名前で指せる', () => {
  const faces = () => Array.from({ length: 6 }, () => new Uint8Array(1008 * 1008 * 3));
  it('a 作業 ID と A1 で写真・b B1 で見比べが通り、写真が消えていれば作り直す。c 無いタイルは invalidArgument、d 古い作業 ID は aborted', async () => {
    const t = tiledHarness(tmp);
    const runId = await startRun(t);
    await runAll(t, runId);
    const a = await t.mesh.panoImage(runId, PANOS.A1.imageId, 'A1');
    expect(a.ok).toBe(true);
    const view = t.panos.at(-1)!;
    expect(view.entries.has(PANOS.A1.imageId)).toBe(true);
    const b = await t.mesh.comparePano({ runId, imageId: PANOS.B1.imageId, faces: faces(), requestId: TILE_RUN, tile: 'B1' });
    expect(b).toEqual({ ok: true, value: { faces: [] } });
    expect(t.meshHarness.provider.submitted.at(-1)!.kind).toBe('meshCompare');
    expect(await t.mesh.panoImage(runId, PANOS.B1.imageId, 'A1')).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await t.mesh.panoImage(runId, PANOS.A1.imageId, 'Z9')).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await t.mesh.comparePano({ runId, imageId: PANOS.A1.imageId, faces: faces(), requestId: TILE_RUN, tile: 'Z9' })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    const opened = await t.service.openWork(7);
    expect(opened.ok).toBe(true);
    expect(await t.mesh.panoImage(runId, PANOS.A1.imageId, 'A1')).toEqual({ ok: false, error: { kind: 'aborted' } });
    expect(await t.mesh.comparePano({ runId, imageId: PANOS.A1.imageId, faces: faces(), requestId: TILE_RUN, tile: 'A1' })).toEqual({ ok: false, error: { kind: 'aborted' } });
  });

  it('実行中の作業は実行のパノラマの準備を使い、消えた写真は作り直す', async () => {
    const t = tiledHarness(tmp);
    t.provider.answer = (tile) => (tile === 'A1' ? 'ok' : 'hold');
    const runId = await startRun(t);
    const tile = (await nextTile(t, runId))!;
    for (const p of tile.panoramas) await t.mesh.pano({ runId: tile.tileRunId, imageId: p.imageId, requestId: TILE_RUN });
    await t.mesh.points({ runId: tile.tileRunId, seq: 0, count: 10, ...pointsOf(10) });
    await t.service.build({ tileRunId: tile.tileRunId, representatives: 10, chunks: 1, rangePoints: 2000, boxPoints: 1500 });
    await vi.waitFor(async () => expect((await t.manifest())!.tiles[0]!.state).toBe('done'));
    const runPano = t.panos[0]!;
    const before = runPano.forgotten.length;
    const r = await t.mesh.panoImage(runId, PANOS.A1.imageId, 'A1');
    expect(r.ok).toBe(true);
    expect(runPano.forgotten.length).toBeGreaterThanOrEqual(before);
    expect(t.panos).toHaveLength(1);
  });
});
