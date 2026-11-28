// BimService の実行・取り消し・操作ごとの保存・知らせ(詳細設計 §18.4.1・§18.4.3・§18.3.1)。偽の推論の口・本物の錠・一時のフォルダの userData・
// メモリの保存先(差し込みの前段つき)で組む(bim-service-harness.ts)。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { BIM_WORK_DIR } from '../../../src/main/bim/bim-input.ts';
import { BIM_FIT_DEFAULTS, BIM_EVENTS, type BimMember, type BimRecord, emptyBimRecord, parseBimRecord } from '../../../src/shared/bim-api.ts';
import { BIM_OBJECTS_CONSTANTS, BIM_OBJECTS_DEFAULTS, type BimObject } from '../../../src/shared/bim-object-api.ts';
import { objectReadBox } from '../../../src/shared/bim-object-geometry.ts';
import type { CropBox } from '../../../src/shared/crop.ts';
import { makeGlb, makeMarks } from './bim-object-bytes.ts';
import type { FloorView } from '../../../src/shared/bridge-api.ts';
import { err, ok } from '../../../src/shared/result.ts';
import {
  BOX,
  HANDLE,
  SCOPE,
  SECRET_MARKS,
  StorageError,
  UUID_RE,
  V1,
  V2,
  bimCaps,
  chunk,
  chunk16,
  objEntry,
  objectsBody,
  prepareObjects,
  putObjects,
  readyObjects,
  record,
  storedObject,
  wallIn,
  type ObjectsPrepare,
  fitRange,
  harness,
  member,
  readyRun,
  relPipe,
  relWall,
  resultBody,
  type Harness,
} from './bim-service-harness.ts';

const workDir = (h: Harness, runId: string): string => join(h.userData, BIM_WORK_DIR, runId);
type FitPrepare = Extract<Parameters<Harness['svc']['prepare']>[0], { kind: 'fit' }>;
const prepare = (h: Harness, over: Partial<FitPrepare> = {}) => h.svc.prepare({ handle: HANDLE, kind: 'fit', range: fitRange, labels: [], estimate: 20_000, ...over });
const reasonOf = (r: { ok: boolean; error?: { kind: string; reason?: string } }): unknown => (r.ok ? 'ok' : (r.error!.reason ?? r.error!.kind));
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
/** 戻りと知らせの直列化に偽の口が返すパス・鍵・ポートの目印が無い。 */
const noSecrets = (...values: unknown[]): void => {
  const text = JSON.stringify(values);
  for (const m of SECRET_MARKS) expect(text).not.toContain(m);
};
const REQ = '11111111-1111-4111-8111-111111111111';

describe('UT-2233 bim:prepare は可否 → 錠 → 範囲の順に確かめ、錠を取った後に拒めば錠を返す', () => {
  it('a. 可否が notInstalled は錠を取らない', async () => {
    const h = harness();
    h.installed = false;
    const spy = vi.spyOn(h.lock, 'acquire');
    expect(reasonOf(await prepare(h))).toBe('notInstalled');
    expect(spy).not.toHaveBeenCalled();
  });
  it('b. 錠を ai が持つと busy に持ち主を添える', async () => {
    const h = harness();
    h.lock.acquire('label');
    const r = await prepare(h);
    expect(r.ok ? null : r.error).toMatchObject({ kind: 'bim', reason: 'busy', owner: 'label' });
  });
  it('c. 範囲が合わないと rangeMismatch で錠が空く', async () => {
    const h = harness();
    h.crop = { ...BOX, yaw: 0.1 };
    expect(reasonOf(await prepare(h))).toBe('rangeMismatch');
    expect(h.lock.owner()).toBeNull();
  });
  it('d. すべて通ると {runId, origin} を返し、錠の持ち主が bim で置き場がある', async () => {
    const h = harness();
    const r = await prepare(h);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.runId).toMatch(UUID_RE);
    expect(r.value.origin).toEqual(BOX.center);
    expect(h.lock.owner()).toBe('bim');
    expect(existsSync(workDir(h, r.value.runId))).toBe(true);
    noSecrets(r);
  });
});

describe('UT-2234 bim:prepare の見積もりの上限 3,000 万点・下限 1 万点', () => {
  it('10,000・30,000,000 は通り、9,999 は tooFewPoints、30,000,001 は tooManyPoints で錠が空く', async () => {
    for (const [estimate, want] of [[10_000, 'ok'], [30_000_000, 'ok'], [9_999, 'tooFewPoints'], [30_000_001, 'tooManyPoints']] as const) {
      const h = harness();
      expect(reasonOf(await prepare(h, { estimate }))).toBe(want);
      expect(h.lock.owner()).toBe(want === 'ok' ? 'bim' : null);
    }
  });
});

describe('UT-2235 ディスクは見積もり × 39 + 2 GiB の空きを userData の空きと workFreeBytes の小さいほうに要する', () => {
  const NEED = 390_000_000 + 2 ** 31;
  it.each([
    ['a', NEED, NEED + 1, 'ok'],
    ['b', NEED + 1, NEED - 1, 'disk'],
    ['c', NEED - 1, NEED + 1, 'disk'],
    ['d', NEED, null, 'ok'],
    ['e', NEED - 1, null, 'disk'],
  ] as const)('%s', async (_, free, work, want) => {
    const h = harness();
    h.free = free;
    h.caps = { ...h.caps!, limits: { ...h.caps!.limits, ...(work === null ? {} : { workFreeBytes: work }) } };
    const r = await prepare(h, { estimate: 10_000_000 });
    expect(reasonOf(r)).toBe(want);
    if (want === 'disk') {
      expect(r.ok ? null : r.error.detail).toBe(2_537_483_648);
      expect(h.lock.owner()).toBeNull();
    }
  });
});

describe('UT-2236 記録が newerFormat なら recordReadOnly、ラベルの版が合わなければ labelVersion', () => {
  const L1 = 'label-1';
  const L2 = 'label-2';
  const rows = (d2: Record<string, typeof V1 | null>) => [
    { id: L1, name: 'wall', readable: true, datasets: { '1': V1 } },
    { id: L2, name: 'pipe', readable: true, datasets: d2 },
  ];
  const two = [{ labelId: L1, kind: 1 }, { labelId: L2, kind: 5 }];
  it('a. 保存先の記録が version 2 は recordReadOnly で錠が空く', async () => {
    const h = harness();
    await h.put(new TextEncoder().encode(JSON.stringify({ format: 'sv-bim', version: 2 })));
    expect(reasonOf(await prepare(h))).toBe('recordReadOnly');
    expect(h.lock.owner()).toBeNull();
  });
  it.each([
    ['b 版が違う', { '1': V1, '2': V2 }, { '1': V1, '2': V1 }, 'labelVersion'],
    ['e 記録の版が null', { '1': V1, '2': null }, { '1': V1, '2': V1 }, 'labelVersion'],
    ['f 今の版を求められない', { '1': V1, '2': V1 }, { '1': V1, '2': null }, 'labelVersion'],
    ['c 2 つとも一致', { '1': V1, '2': V1 }, { '1': V1, '2': V1 }, 'ok'],
  ] as const)('%s', async (_, d2, now, want) => {
    const h = harness();
    h.labels = rows(d2);
    h.versions = now;
    const r = await prepare(h, { labels: two });
    expect(reasonOf(r)).toBe(want);
    if (want === 'labelVersion') {
      expect(r.ok ? null : r.error.ids).toEqual([L2]);
      expect(h.lock.owner()).toBeNull();
    }
  });
  it('d. ラベルを選ばないは通る', async () => {
    const h = harness();
    expect(reasonOf(await prepare(h))).toBe('ok');
  });
});

describe('UT-2237 条件は prepare の時点の BIM_FIT_DEFAULTS と設定の既定の厚みで固め、後の設定の変更で変えない', () => {
  it('見出しと実行の記録の conditions が prepare の時点の値', async () => {
    const h = harness();
    h.settings = { ...h.settings, wallThickness: 0.12, slabThickness: 0.25 };
    const runId = await readyRun(h);
    h.settings = { ...h.settings, wallThickness: 0.3, slabThickness: 0.3 };
    expect((await h.svc.fit({ runId, requestId: REQ })).ok).toBe(true);
    const want = { ...BIM_FIT_DEFAULTS, wallThickness: 0.12, slabThickness: 0.25 };
    expect(h.provider.lastHeader().conditions).toEqual(want);
    expect((await h.svc.commit(runId)).ok).toBe(true);
    const rec = parseBimRecord((await h.memory.getSiteDoc(SCOPE, 'bim')).bytes);
    expect(rec.ok && rec.record.runs[0]!.kind === 'fit' && rec.record.runs[0]!.conditions).toEqual(want);
  });
});

describe('UT-2238 bim:points は今の runId・次の番号・合った長さだけを points.f32・kinds.u8 へ足し、同じ番号は書かずに成功', () => {
  it('送った順の値で 10,000 点。外れは badRange で状態を変えない', async () => {
    const h = harness();
    const p = await prepare(h);
    if (!p.ok) throw new Error();
    const runId = p.value.runId;
    const c0 = chunk(6000, 0);
    const c1 = chunk(4000, 50_000);
    expect((await h.svc.points({ runId, seq: 0, count: 6000, bytes: c0 })).ok).toBe(true);
    expect((await h.svc.points({ runId, seq: 1, count: 4000, bytes: c1 })).ok).toBe(true);
    const dir = workDir(h, runId);
    const before = readFileSync(join(dir, 'points.f32'));
    expect((await h.svc.points({ runId, seq: 1, count: 4000, bytes: c1 })).ok).toBe(true);
    expect(readFileSync(join(dir, 'points.f32')).equals(before)).toBe(true);
    for (const r of [
      await h.svc.points({ runId, seq: 3, count: 10, bytes: chunk(10) }),
      await h.svc.points({ runId: '22222222-2222-4222-8222-222222222222', seq: 2, count: 10, bytes: chunk(10) }),
      await h.svc.points({ runId, seq: 2, count: 10, bytes: chunk(10).subarray(1) }),
    ]) expect(reasonOf(r)).toBe('badRange');
    expect(h.svc.state()).toBe('reading');
    const pts = readFileSync(join(dir, 'points.f32'));
    const kinds = readFileSync(join(dir, 'kinds.u8'));
    expect(pts.byteLength).toBe(10_000 * 12);
    expect(kinds.byteLength).toBe(10_000);
    expect(pts.subarray(0, 6000 * 12).equals(Buffer.from(c0.subarray(0, 6000 * 12)))).toBe(true);
    expect(pts.subarray(6000 * 12).equals(Buffer.from(c1.subarray(0, 4000 * 12)))).toBe(true);
    expect(kinds.subarray(6000).equals(Buffer.from(c1.subarray(4000 * 12)))).toBe(true);
    expect(h.svc.probe().points).toBe(10_000);
    expect(h.provider.inputs).toHaveLength(0);
  });
});

describe('UT-2239 bim:fit は送った点 1 万未満で tooFewPoints、パノラマは範囲を水平に 15 m・上下に 1 m 広げた中の非表示でないもの', () => {
  /** 範囲の箱の局所の (x, y, z) をサイトへ。 */
  const at = (lx: number, ly: number, lz: number): [number, number, number] => {
    const c = Math.cos(BOX.yaw);
    const s = Math.sin(BOX.yaw);
    return [BOX.center[0] + lx * c - ly * s, BOX.center[1] + lx * s + ly * c, BOX.center[2] + lz];
  };
  const half = BOX.size[0] / 2;
  const top = BOX.size[2] / 2;
  it('a. 送った点 9,999 は openInput を呼ばず tooFewPoints', async () => {
    const h = harness();
    const runId = await readyRun(h, 9_999);
    expect(reasonOf(await h.svc.fit({ runId, requestId: REQ }))).toBe('tooFewPoints');
    expect(h.provider.inputs).toHaveLength(0);
    expect(h.lock.owner()).toBeNull();
  });
  it('b. 水平の 15 m の境と非表示', async () => {
    const h = harness();
    h.panoramas = ok([
      { imageId: 1, position: at(half + 15, 0, 0), hidden: false },
      { imageId: 2, position: at(half + 15.01, 0, 0), hidden: false },
      { imageId: 3, position: at(0, 0, 0), hidden: true },
    ]);
    const runId = await readyRun(h);
    expect((await h.svc.fit({ runId, requestId: REQ })).ok).toBe(true);
    expect(h.provider.inputs).toHaveLength(1);
    const header = h.provider.lastHeader();
    expect(header.panoramas.map((p) => p.imageId)).toEqual([1]);
    const p = at(half + 15, 0, 0);
    header.panoramas[0]!.position.forEach((v, i) => expect(v).toBeCloseTo(p[i]! - BOX.center[i]!, 9));
    expect(header.range.center).toEqual([0, 0, 0]);
  });
  it('c. 上下の 1 m の境', async () => {
    const h = harness();
    h.panoramas = ok([
      { imageId: 1, position: at(0, 0, top + 1), hidden: false },
      { imageId: 2, position: at(0, 0, top + 1.01), hidden: false },
      { imageId: 3, position: at(0, 0, -top - 1), hidden: false },
      { imageId: 4, position: at(0, 0, -top - 1.01), hidden: false },
    ]);
    const runId = await readyRun(h);
    await h.svc.fit({ runId, requestId: REQ });
    expect(h.provider.lastHeader().panoramas.map((p) => p.imageId)).toEqual([1, 3]);
  });
  it('d. listPanoramas の失敗は 0 件で投入する', async () => {
    const h = harness();
    h.panoramas = err('network');
    const runId = await readyRun(h);
    expect((await h.svc.fit({ runId, requestId: REQ })).ok).toBe(true);
    expect(h.provider.inputs).toHaveLength(1);
    expect(h.provider.lastHeader().panoramas).toEqual([]);
  });
});

describe('UT-2240 当てはめの進みを bim:progress に写し、結果は形を確かめて原点を倍精度で足し戻す', () => {
  const ORIGIN = [1000.123456789, 2000.987654321, 50.5] as const;
  const box = { center: ORIGIN, size: [10, 8, 3] as const, yaw: 0.3 };
  it('進みが 2 回、部材の座標は相対 + 原点、状態は fitted', async () => {
    const h = harness();
    h.crop = box;
    h.provider.events = [
      { state: 'running', done: 0, total: 1, stage: 'segment', ratio: 0.5 },
      { state: 'running', done: 0, total: 1, stage: 'fit', ratio: 0.2 },
    ];
    h.provider.fit = () => ({ kind: 'result', body: resultBody({ status: 'ok', members: [relWall, relPipe], stats: { points: 10000, planes: 3 }, libs: { open3d: '0.19.0' } }) });
    const p = await h.svc.prepare({ handle: HANDLE, kind: 'fit', range: { kind: 'crop', box }, labels: [], estimate: 20_000 });
    if (!p.ok) throw new Error();
    await h.svc.points({ runId: p.value.runId, seq: 0, count: 10_000, bytes: chunk(10_000) });
    const r = await h.svc.fit({ runId: p.value.runId, requestId: REQ });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.stats).toMatchObject({ points: 10000, planes: 3, members: 2 });
    const progress = h.sent.filter((s) => s.channel === BIM_EVENTS.progress).map((s) => s.payload);
    expect(progress).toEqual([
      { runId: p.value.runId, stage: 'segment', ratio: 0.5 },
      { runId: p.value.runId, stage: 'fit', ratio: 0.2 },
    ]);
    expect(h.svc.state()).toBe('fitted');
    // 持っている部材は commit した記録で見る。
    expect((await h.svc.commit(p.value.runId)).ok).toBe(true);
    const rec = parseBimRecord((await h.memory.getSiteDoc(SCOPE, 'bim')).bytes);
    if (!rec.ok) throw new Error();
    const wall = rec.record.members.find((m) => m.kind === 'wall')!;
    const pipe = rec.record.members.find((m) => m.kind === 'pipe')!;
    if (wall.kind !== 'wall' || pipe.kind !== 'pipe') throw new Error();
    expect(Math.abs(wall.params.start[0] - (ORIGIN[0] - 1))).toBeLessThanOrEqual(1e-9);
    // 推論の部品は libs を名前 → 版の表で返す。表の形も記録へ写す。
    const run = rec.record.runs.at(-1)!;
    if (!('inference' in run)) throw new Error();
    expect(run.inference.libs).toContainEqual({ name: 'open3d', version: '0.19.0' });
    expect(Math.abs(wall.params.start[1] - ORIGIN[1])).toBeLessThanOrEqual(1e-9);
    expect(Math.abs(wall.params.bottom - (ORIGIN[2] - 1))).toBeLessThanOrEqual(1e-9);
    expect(Math.abs(pipe.params.axis[1]![2] - (ORIGIN[2] + 1))).toBeLessThanOrEqual(1e-9);
    noSecrets(r, h.sent);
  });
  it('部材 0 の ok は成功で stats.members 0', async () => {
    const h = harness();
    h.provider.fit = () => ({ kind: 'result', body: resultBody({ status: 'ok', members: [], stats: {}, libs: [] }) });
    const runId = await readyRun(h);
    const r = await h.svc.fit({ runId, requestId: REQ });
    expect(r.ok && r.value.stats.members).toBe(0);
  });
});

describe('UT-2241 当てはめの結果の形が悪ければ inferenceResponse', () => {
  const nan = { ...relWall, params: { ...relWall.params, start: [Number.NaN, 0] } };
  const thin = { ...relWall, params: { ...relWall.params, thickness: 0.005 } };
  it.each([
    ['a 座標が NaN', () => resultBody({ status: 'ok', members: [nan], stats: {}, libs: [] }), 'inferenceResponse'],
    ['b 厚み 0.005', () => resultBody({ status: 'ok', members: [thin], stats: {}, libs: [] }), 'inferenceResponse'],
    ['c 部材 10,001 件', () => resultBody({ status: 'ok', members: Array.from({ length: 10_001 }, () => relPipe), stats: {}, libs: [] }), 'inferenceResponse'],
    ['d status tooFewPoints', () => resultBody({ status: 'tooFewPoints', members: [], stats: {}, libs: [] }), 'tooFewPoints'],
  ] as const)('%s', async (_, body, want) => {
    const h = harness();
    h.provider.fit = () => ({ kind: 'result', body: body() });
    const runId = await readyRun(h);
    expect(reasonOf(await h.svc.fit({ runId, requestId: REQ }))).toBe(want);
    expect(h.svc.state()).toBe('idle');
    expect(h.lock.owner()).toBeNull();
  });
});

describe('UT-2242 commit の成功で結果を捨てて錠を返し、失敗で saveFailed のまま錠を持つ', () => {
  const fitted = async (h: Harness): Promise<string> => {
    const runId = await readyRun(h);
    if (!(await h.svc.fit({ runId, requestId: REQ })).ok) throw new Error();
    return runId;
  };
  it('a. 成功は件数を返して idle、錠が空く', async () => {
    const h = harness();
    const runId = await fitted(h);
    const r = await h.svc.commit(runId);
    expect(r.ok && r.value).toMatchObject({ added: 1, replaced: 0, skipped: 0 });
    expect(r.ok && typeof r.value.version).toBe('string');
    expect(h.svc.state()).toBe('idle');
    expect(h.lock.owner()).toBeNull();
  });
  it('b. put が 4 回続けて conflict は saveFailed で錠を持ち、次の commit で成功', async () => {
    const h = harness();
    const runId = await fitted(h);
    h.storage.putFailures = [1, 2, 3, 4].map(() => new StorageError('conflict'));
    const r1 = await h.svc.commit(runId);
    expect(r1.ok ? null : r1.error.kind).toBe('conflict');
    expect(h.svc.state()).toBe('saveFailed');
    expect(h.lock.owner()).toBe('bim');
    const r2 = await h.svc.commit(runId);
    expect(r2.ok && 'added' in r2.value && r2.value.added).toBe(1);
    expect(h.lock.owner()).toBeNull();
  });
  it('c. saveFailed で discard は idle で錠が空き、記録は実行の前のまま', async () => {
    const h = harness();
    await h.put({ ...emptyBimRecord(), members: [member({ id: '00000000-0000-4000-8000-0000000000f1' })] });
    const before = (await h.memory.getSiteDoc(SCOPE, 'bim')).bytes;
    const runId = await fitted(h);
    h.storage.putFailures = [1, 2, 3, 4].map(() => new StorageError('conflict'));
    await h.svc.commit(runId);
    expect((await h.svc.discard(runId)).ok).toBe(true);
    expect(h.svc.state()).toBe('idle');
    expect(h.lock.owner()).toBeNull();
    expect((await h.memory.getSiteDoc(SCOPE, 'bim')).bytes).toEqual(before);
  });
});

describe('UT-2243 取り消しは世代を進め、開いたジョブの cancel を呼んで作業の置き場を消し、止まりを待たずに錠を返す', () => {
  it('a. reading の取り消しはジョブを開いておらず cancel を呼ばない', async () => {
    const h = harness();
    const runId = await readyRun(h);
    await h.svc.cancel(runId);
    expect(h.provider.cancelled).toEqual([]);
    expect(h.svc.state()).toBe('idle');
    expect(h.lock.owner()).toBeNull();
    await vi.waitFor(() => expect(existsSync(workDir(h, runId))).toBe(false));
  });
  it('b. 送りの途中の取り消しは開いたジョブの cancel を呼ぶ', async () => {
    const h = harness();
    let release: () => void = () => undefined;
    h.provider.partGate = () => new Promise<void>((r) => (release = r));
    const runId = await readyRun(h);
    const fit = h.svc.fit({ runId, requestId: REQ });
    await vi.waitFor(() => expect(h.provider.inputs).toHaveLength(1));
    await h.svc.cancel(runId);
    expect(h.provider.cancelled).toEqual([h.provider.lastJob()]);
    expect(h.svc.state()).toBe('idle');
    expect(h.lock.owner()).toBeNull();
    release();
    expect(reasonOf(await fit)).toBe('aborted');
    await vi.waitFor(() => expect(existsSync(workDir(h, runId))).toBe(false));
  });
  it('c. 閉じた後の取り消しは偽の口の cancel が解ける前に idle で錠が空く。d. 古い通知と結果は捨てる', async () => {
    const h = harness();
    h.provider.fit = () => ({ kind: 'hold' });
    h.provider.cancelGate = new Promise(() => undefined);
    const runId = await readyRun(h);
    const fit = h.svc.fit({ runId, requestId: REQ });
    await vi.waitFor(() => expect(h.provider.inputs[0]?.close ?? null).not.toBeNull());
    const job = h.provider.lastJob()!;
    await h.svc.cancel(runId);
    expect(h.provider.cancelled).toEqual([job]);
    expect(h.svc.state()).toBe('idle');
    expect(h.lock.owner()).toBeNull();
    expect(reasonOf(await fit)).toBe('aborted');
    // d. 古い runId の塊と、遅れて届く古いジョブの進みと結果。
    expect((await h.svc.points({ runId, seq: 1, count: 10, bytes: chunk(10) })).ok).toBe(false);
    h.provider.emit({ jobId: job, state: 'running', done: 0, total: 1, stage: 'fit', ratio: 0.9 });
    h.provider.emit({ jobId: job, state: 'done', done: 1, total: 1 });
    expect(h.sent.filter((s) => s.channel === BIM_EVENTS.progress)).toEqual([]);
    expect(h.svc.state()).toBe('idle');
    await vi.waitFor(() => expect(existsSync(workDir(h, runId))).toBe(false));
  });
});

describe('UT-2244 サイトの切り替え・閉じる・インスタンスの選択の変更・ログイン状態の喪失で実行と書き出しを捨てる', () => {
  const events: [string, (h: Harness) => void][] = [
    ['切り替え', (h) => h.reopen()],
    ['閉じる', (h) => h.svc.siteClosed()],
    ['選択の変更', (h) => h.svc.siteClosed()],
    ['ログイン状態の喪失', (h) => h.svc.sessionLost()],
  ];
  const states: [string, (h: Harness) => Promise<{ runId: string | null; settle: Promise<unknown> | null }>][] = [
    ['a reading', async (h) => ({ runId: await readyRun(h), settle: null })],
    ['b fitted', async (h) => {
      const runId = await readyRun(h);
      await h.svc.fit({ runId, requestId: REQ });
      return { runId, settle: null };
    }],
    ['c saveFailed', async (h) => {
      const runId = await readyRun(h);
      await h.svc.fit({ runId, requestId: REQ });
      h.storage.putFailures = [1, 2, 3, 4].map(() => new StorageError('conflict'));
      await h.svc.commit(runId);
      return { runId, settle: null };
    }],
    ['d exporting', async (h) => {
      await h.put({ ...emptyBimRecord(), members: [member({ id: '00000000-0000-4000-8000-0000000000e1' })] });
      h.provider.exportResult = () => 'hold';
      const settle = h.svc.export({ handle: HANDLE, format: 'ifc', requestId: REQ, kindNames: { wall: '壁', floor: '床', ceiling: '天井', column: '柱', pipe: '配管', object: 'オブジェクト' } });
      await vi.waitFor(() => expect(h.provider.submitted).toHaveLength(1));
      return { runId: null, settle };
    }],
  ];
  for (const [sName, setup] of states) {
    for (const [eName, fire] of events) {
      it(`${sName} × ${eName}`, async () => {
        const h = harness();
        const { runId, settle } = await setup(h);
        const record = await h.memory.getSiteDoc(SCOPE, 'bim').catch(() => null);
        fire(h);
        expect(h.svc.state()).toBe('idle');
        expect(h.lock.owner()).toBeNull();
        if (settle !== null) {
          expect(h.provider.cancelled).toEqual(['job-1']);
          expect(reasonOf((await settle) as never)).toBe('aborted');
        }
        if (runId !== null) {
          await vi.waitFor(() => expect(existsSync(workDir(h, runId))).toBe(false));
          expect((await h.svc.commit(runId)).ok).toBe(false);
        }
        const after = await h.memory.getSiteDoc(SCOPE, 'bim').catch(() => null);
        expect(after?.version ?? null).toBe(record?.version ?? null);
      });
    }
  }
});

describe('UT-2245 bim:update の opId は 256 件まで覚え、同じ opId の 2 回目は書かずに前の結果を返す', () => {
  const ID = '00000000-0000-4000-8000-0000000000c1';
  const base = (): BimRecord => ({ ...emptyBimRecord(), members: [member({ id: ID, state: 'candidate' })] });
  const op = (n: number): string => `33333333-3333-4333-8333-${String(n).padStart(12, '0')}`;
  const approve = (h: Harness, opId: string, basis = '2026-11-01T00:00:00.000Z') => h.svc.update({ handle: HANDLE, changes: [{ id: ID, op: 'approve', basis }], version: null, opId });
  it('a. 同じ opId の 2 回目は putSiteDoc を呼ばず同じ値', async () => {
    const h = harness();
    await h.put(base());
    const r1 = await approve(h, op(0));
    const puts = h.storage.puts;
    const r2 = await approve(h, op(0));
    expect(h.storage.puts).toBe(puts);
    expect(r2).toEqual(r1);
    expect(r1.ok && r1.value.members[0]!.state).toBe('approved');
  });
  it('b. 257 回の後の 1 回目の opId は新しい変更として当てる(版が合わず conflict)', async () => {
    const h = harness();
    await h.put(base());
    const first = await approve(h, op(0));
    let basis = first.ok ? first.value.members[0]!.changedAt : '';
    for (let i = 1; i <= 257; i++) {
      h.now = new Date(Date.UTC(2026, 10, 3, 0, 0, i));
      const r = await h.svc.update({ handle: HANDLE, changes: [{ id: ID, op: i % 2 === 1 ? 'revert' : 'approve', basis }], version: null, opId: op(i) });
      if (!r.ok) throw new Error('update failed');
      basis = r.value.members[0]!.changedAt;
    }
    const puts = h.storage.puts;
    const r = await approve(h, op(0));
    expect(reasonOf(r)).toBe('conflict');
    expect(h.storage.gets).toBeGreaterThan(0);
    expect(h.storage.puts).toBe(puts);
  });
  it('c. サイトを開き直した後は新しい変更として当てる', async () => {
    const h = harness();
    await h.put(base());
    await approve(h, op(0));
    h.reopen();
    expect(reasonOf(await approve(h, op(0)))).toBe('conflict');
  });
});

describe('UT-2246 開いているサイトでない取り回し番号は aborted、他の端末の書き込みは bim:changed、自分の書き込みは知らせない', () => {
  it('a. 閉じたサイトの番号は全部 aborted', async () => {
    const h = harness();
    h.svc.siteClosed();
    const kindNames = { wall: '壁', floor: '床', ceiling: '天井', column: '柱', pipe: '配管', object: 'オブジェクト' };
    for (const r of [
      await h.svc.load({ handle: HANDLE, known: [] }),
      await prepare(h),
      await h.svc.update({ handle: HANDLE, changes: [], version: null, opId: REQ }),
      await h.svc.delete({ handle: HANDLE, all: true, version: null }),
      await h.svc.export({ handle: HANDLE, format: 'ifc', requestId: REQ, kindNames }),
    ]) expect(r.ok ? null : r.error.kind).toBe('aborted');
  });
  it('b. 外からの bim の変更は {handle, version} で 1 回。c. 他のサイトと他の範囲は出さない。d. 自分の update は出さない', async () => {
    const h = harness();
    await h.memory.external().writeSiteDoc(SCOPE, 'bim', new TextEncoder().encode(JSON.stringify(emptyBimRecord())));
    await vi.waitFor(() => expect(h.sent).toHaveLength(1));
    const v = (await h.memory.getSiteDoc(SCOPE, 'bim')).version;
    expect(h.sent[0]).toEqual({ channel: BIM_EVENTS.changed, payload: { handle: HANDLE, version: v } });
    await h.memory.external().writeSiteDoc({ ...SCOPE, siteId: 43 }, 'bim', new TextEncoder().encode('{}'));
    await h.put({ ...emptyBimRecord(), members: [member({ id: '00000000-0000-4000-8000-0000000000d1', state: 'candidate' })] });
    await h.svc.update({ handle: HANDLE, changes: [{ id: '00000000-0000-4000-8000-0000000000d1', op: 'approve', basis: '2026-11-01T00:00:00.000Z' }], version: null, opId: REQ });
    await tick();
    expect(h.sent).toEqual([]);
  });
});

describe('UT-W1210 BimService の各チャネルの状態の守り', () => {
  const RUN = '44444444-4444-4444-8444-444444444444';
  it('a. idle で points・fit・commit・discard を拒む', async () => {
    const h = harness();
    expect((await h.svc.points({ runId: RUN, seq: 0, count: 1, bytes: chunk(1) })).ok).toBe(false);
    expect((await h.svc.fit({ runId: RUN, requestId: REQ })).ok).toBe(false);
    expect((await h.svc.commit(RUN)).ok).toBe(false);
    expect((await h.svc.discard(RUN)).ok).toBe(false);
    expect(h.svc.state()).toBe('idle');
  });
  it('b. reading で commit を拒む', async () => {
    const h = harness();
    const runId = await readyRun(h);
    expect((await h.svc.commit(runId)).ok).toBe(false);
    expect(h.svc.state()).toBe('reading');
  });
  it('c. fitted で points・fit を拒む', async () => {
    const h = harness();
    const runId = await readyRun(h);
    await h.svc.fit({ runId, requestId: REQ });
    expect((await h.svc.points({ runId, seq: 1, count: 1, bytes: chunk(1) })).ok).toBe(false);
    expect((await h.svc.fit({ runId, requestId: REQ })).ok).toBe(false);
    expect(h.svc.state()).toBe('fitted');
  });
  it('d. preparing のうちの 2 回目の prepare・e. exporting の prepare は busy', async () => {
    const h = harness();
    let release: () => void = () => undefined;
    h.free = 0;
    const slow = harness({ freeDiskBytes: () => new Promise<number>((r) => (release = () => r(100 * 1024 ** 3))) });
    const first = prepare(slow);
    await vi.waitFor(() => expect(slow.svc.state()).toBe('preparing'));
    expect(reasonOf(await prepare(slow))).toBe('busy');
    release();
    expect((await first).ok).toBe(true);
    await h.put({ ...emptyBimRecord(), members: [member({ id: '00000000-0000-4000-8000-0000000000e2' })] });
    h.provider.exportResult = () => 'hold';
    void h.svc.export({ handle: HANDLE, format: 'glb', requestId: REQ, kindNames: { wall: '壁', floor: '床', ceiling: '天井', column: '柱', pipe: '配管', object: 'オブジェクト' } });
    await vi.waitFor(() => expect(h.svc.state()).toBe('exporting'));
    expect(reasonOf(await prepare(h))).toBe('busy');
  });
});

describe('UT-W1211 bim:prepare の各段で拒んだときに錠を返す分岐と、錠を取る前に拒む分岐', () => {
  const floorsBad: FloorView[] = [];
  const cases: [string, (h: Harness) => Promise<void> | void, Partial<FitPrepare>, boolean][] = [
    ['可否', (h) => void (h.installed = false), {}, false],
    ['錠', (h) => void h.lock.acquire('mesh'), {}, false],
    ['範囲', (h) => void (h.crop = null), {}, true],
    ['見積もりの上', () => undefined, { estimate: 30_000_001 }, true],
    ['見積もりの下', () => undefined, { estimate: 1 }, true],
    ['ディスク', (h) => void (h.free = 0), {}, true],
    ['newerFormat', (h) => h.put(new TextEncoder().encode(JSON.stringify({ format: 'sv-bim', version: 9 }))), {}, true],
    ['ラベルの版', (h) => void (h.labels = [{ id: 'L', name: 'wall', readable: true, datasets: { '1': V1 } }]), { labels: [{ labelId: 'L', kind: 1 }] }, true],
    ['記録の読みの失敗', (h) => void (h.storage.getFailure = new StorageError('network')), {}, true],
  ];
  it.each(cases)('%s', async (_, setup, over, releases) => {
    const h = harness();
    h.floors = floorsBad;
    await setup(h);
    let released = 0;
    const real = h.lock.acquire.bind(h.lock);
    vi.spyOn(h.lock, 'acquire').mockImplementation((owner) => {
      const lease = real(owner);
      if (lease === null) return null;
      return {
        owner: lease.owner,
        get held() {
          return lease.held;
        },
        release: () => {
          released++;
          lease.release();
        },
      };
    });
    const r = await prepare(h, over);
    expect(r.ok).toBe(false);
    expect(released).toBe(releases ? 1 : 0);
  });
});

void ok;

// ---- 部材の残りの点群のオブジェクト化(詳細設計 §20.4.1・§20.3.1)----

const ID = (n: number): string => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, '0')}`;
/** 範囲 [0,10]×[0,10]×[0,3] の軸にそろえたクロップの箱。 */
const AXIS: CropBox = { center: [5, 5, 1.5], size: [10, 10, 3], yaw: 0 };
const wallAt = (id: string, x: number, y: number, state: BimMember['state'] = 'approved'): BimMember =>
  member({ id, state, params: { start: [x, y], end: [x + 2, y], thickness: 0.2, bottom: 0, top: 3, openings: [] } } as Partial<BimMember> & { id: string });
const columnAt = (id: string, x: number, y: number): BimMember =>
  member({ id, kind: 'column', params: { position: [x, y], section: { shape: 'circle', diameter: 0.4 }, bottom: 0, top: 3 }, fitted: { position: [x, y], section: { shape: 'circle', diameter: 0.4 }, bottom: 0, top: 3 } } as unknown as Partial<BimMember> & { id: string });
const objPrepare = (h: Harness, over: Partial<Extract<ObjectsPrepare, { kind: 'objects' }>> = {}) => h.svc.prepare({ handle: HANDLE, kind: 'objects', range: fitRange, estimate: 20_000, ...over });
/** 結果の GLB と印(面 1)。 */
const GLB = makeGlb();
const MARKS = makeMarks([0]);
const okObjects = (n: number, stats: Record<string, unknown> = { points: 20000 }) => () => ({ kind: 'result' as const, body: objectsBody(Array.from({ length: n }, () => objEntry()), [GLB, MARKS], stats) });
const timerHarness = () => {
  const timers: { ms: number; fn: () => void }[] = [];
  const h = harness({ setTimer: (fn, ms) => (timers.push({ fn, ms }), () => undefined) });
  return { h, timers };
};
const lockSpy = (h: Harness) => {
  let released = 0;
  const real = h.lock.acquire.bind(h.lock);
  const acquire = vi.spyOn(h.lock, 'acquire').mockImplementation((owner) => {
    const lease = real(owner);
    if (lease === null) return null;
    return {
      owner: lease.owner,
      get held() {
        return lease.held;
      },
      release: () => {
        released++;
        lease.release();
      },
    };
  });
  return { acquire, released: () => released };
};
const stored = async (h: Harness, items: ReturnType<typeof storedObject>[], members: BimMember[] = []) => putObjects(h, items, members);
const readBoxOf = (items: ReturnType<typeof storedObject>[]) => objectReadBox(items.map((i) => i.object));

describe('UT-2641 bim:prepare(objects)は使う部材・ラベルの表を固めて {runId, origin, labels} を返す', () => {
  it('部材の箱が範囲を 0.1 広げた箱と交わる候補・承認・人が直した部材だけを固め、ラベルは版の合うものを一覧の順に番号を振る', async () => {
    const h = harness();
    h.crop = AXIS;
    const keep = [wallAt(ID(1), 2, 2, 'candidate'), wallAt(ID(2), 4, 4, 'approved'), wallAt(ID(3), 6, 6, 'edited')];
    // b 却下、c 0.1 + 0.001 離れた部材(丸柱の端が x = 10.101)、d 範囲の中のオブジェクト。
    const far = columnAt(ID(5), 10.301, 5);
    const obj = storedObject(ID(6), { box: { center: [5, 5, 1], size: [1, 1, 1], yaw: 0 } });
    await stored(h, [obj], [...keep, wallAt(ID(4), 3, 3, 'rejected'), far]);
    h.labels = [
      { id: 'L1', name: 'cabinet', readable: true, datasets: { '1': V1 } },
      { id: 'L2', name: 'old', readable: true, datasets: { '1': V2 } },
      { id: 'L3', name: 'desk', readable: true, datasets: { '1': V1 } },
    ];
    h.versions = { '1': V1 };
    const r = await objPrepare(h, { range: { kind: 'crop', box: AXIS } });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(Object.keys(r.value).sort()).toEqual(['labels', 'origin', 'runId']);
    expect(r.value.labels).toEqual([{ no: 1, labelId: 'L1', name: 'cabinet' }, { no: 2, labelId: 'L3', name: 'desk' }]);
    expect(h.lock.owner()).toBe('bim');
    await h.svc.points({ runId: r.value.runId, seq: 0, count: 10_000, bytes: chunk16(10_000) });
    h.provider.fit = () => ({ kind: 'hold' });
    void h.svc.objectify({ runId: r.value.runId, requestId: REQ });
    await vi.waitFor(() => expect(h.provider.inputs).toHaveLength(1));
    expect(h.provider.lastObjectsHeader().members.map((m) => m.id)).toEqual([ID(1), ID(2), ID(3)]);
    await h.svc.cancel(r.value.runId);
  });
});

describe('UT-2642 bim:prepare(objects)の拒み: 能力・使う部材なし・ディスク(見積もり × 48 + 2 GiB)', () => {
  const NEED = 2_627_483_648;
  it('a requestKinds に bimObjects が無ければ錠を取らずに objectsUnsupported', async () => {
    const h = harness();
    h.caps = bimCaps({ requestKinds: ['bimFit', 'ifcExport', 'glbExport'] });
    const spy = vi.spyOn(h.lock, 'acquire');
    expect(reasonOf(await prepareObjects(h))).toBe('objectsUnsupported');
    expect(spy).not.toHaveBeenCalled();
  });
  it('b 範囲の部材が rejected だけは noMembers で錠が空く', async () => {
    const h = harness();
    await h.put(record([wallIn({ state: 'rejected' })]));
    expect(reasonOf(await objPrepare(h))).toBe('noMembers');
    expect(h.lock.owner()).toBeNull();
  });
  it.each([
    ['c ちょうど', 100 * 1024 ** 3, NEED, 'ok'],
    ['c 1 少ない', 100 * 1024 ** 3, NEED - 1, 'disk'],
    ['d userData が 1 少ない', NEED - 1, 100 * 1024 ** 3, 'disk'],
    ['e ちょうど(workFreeBytes null)', NEED, null, 'ok'],
    ['e 1 少ない(workFreeBytes null)', NEED - 1, null, 'disk'],
  ] as const)('%s', async (_, free, work, want) => {
    const h = harness();
    h.free = free;
    h.caps = { ...h.caps!, limits: { ...h.caps!.limits, workFreeBytes: work ?? undefined } };
    const r = await prepareObjects(h, { estimate: 10_000_000 });
    expect(reasonOf(r)).toBe(want);
    if (want === 'disk') {
      expect(r.ok ? null : r.error.detail).toBe(NEED);
      expect(h.lock.owner()).toBeNull();
    }
  });
});

describe('UT-2643 ラベルの表は版の合うラベルを一覧の順に 255 件までで、版の合わないものは拒まずに外す', () => {
  it.each([
    ['a 版の合う 256 件', 256, V1, 255],
    ['b 全部の版が合わない 3 件', 3, V2, 0],
    ['c 0 件', 0, V1, 0],
  ] as const)('%s', async (_, n, v, want) => {
    const h = harness();
    h.labels = Array.from({ length: n }, (_, i) => ({ id: `L${i}`, name: `n${i}`, readable: true, datasets: { '1': v } }));
    h.versions = { '1': V1 };
    const r = await prepareObjects(h);
    expect(r.ok).toBe(true);
    const labels = r.ok ? r.value.labels! : [];
    expect(labels).toHaveLength(want);
    expect(labels.map((l) => l.no)).toEqual(Array.from({ length: want }, (_, i) => i + 1));
    if (want > 0) expect(labels.at(-1)!.labelId).toBe(`L${want - 1}`);
  });
});

describe('UT-2644 条件は prepare の時点の設定の bim.objects と BIM_OBJECTS_CONSTANTS で固め、実行の記録にも写す', () => {
  it('ボクセル 0.08 で prepare し、0.1 に変えてから objectify と commit', async () => {
    const h = harness();
    h.settings = { ...h.settings, objects: { ...BIM_OBJECTS_DEFAULTS, voxel: 0.08 } };
    const runId = await readyObjects(h);
    h.settings = { ...h.settings, objects: { ...BIM_OBJECTS_DEFAULTS, voxel: 0.1 } };
    h.provider.fit = okObjects(1);
    expect((await h.svc.objectify({ runId, requestId: REQ })).ok).toBe(true);
    const want = { ...BIM_OBJECTS_DEFAULTS, voxel: 0.08, ...BIM_OBJECTS_CONSTANTS };
    expect(h.provider.lastObjectsHeader().conditions).toEqual(want);
    expect((await h.svc.commit(runId)).ok).toBe(true);
    const rec = parseBimRecord((await h.memory.getSiteDoc(SCOPE, 'bim')).bytes);
    const run = rec.ok ? rec.record.runs[0]! : null;
    expect(run?.kind).toBe('objects');
    expect(run?.kind === 'objects' && run.conditions).toEqual(want);
  });
});

describe('UT-2645 bim:prepare(join・split)は対象・形・大きさ・読み取りの箱を確かめ、対象の GLB を持つ', () => {
  const A = (over: Partial<BimObject> = {}) => storedObject(ID(11), { box: { center: [1000.25, 2000.5, 50], size: [1, 1, 1], yaw: 0 }, ...over }, makeGlb({ positions: [0, 0, 0, 1, 0, 0, 0, 1, 0] }));
  const B = (dx = 2) => storedObject(ID(12), { box: { center: [1000.25 + dx, 2000.5, 50], size: [1, 1, 1], yaw: 0 } }, makeGlb({ positions: [0, 0, 0, 2, 0, 0, 0, 2, 0], index: 32 }));
  const join = (h: Harness, items: ReturnType<typeof storedObject>[], ids = items.map((i) => i.object.id), box = readBoxOf(items)) =>
    h.svc.prepare({ handle: HANDLE, kind: 'join', ids, box, estimate: 20_000 });
  it('a 記録に無い ID・b 却下の対象は objectMissing、c GLB が無い対象は objectUnreadable で錠が空く', async () => {
    for (const [name, setup, want] of [
      ['a', async (h: Harness) => stored(h, [A()]), 'objectMissing'],
      ['b', async (h: Harness) => stored(h, [A(), B()].map((x, i) => (i === 1 ? { ...x, object: { ...x.object, state: 'rejected' as const } } : x))), 'objectMissing'],
      ['c', async (h: Harness) => {
        const b = B();
        await stored(h, [A(), { ...b, files: b.files.filter(([f]) => !f.endsWith('.glb')) }]);
      }, 'objectUnreadable'],
    ] as const) {
      const h = harness();
      await setup(h);
      const r = await join(h, [A(), B()]);
      expect(reasonOf(r), name).toBe(want);
      expect(h.lock.owner(), name).toBeNull();
    }
  });
  it('d 合わせた外接箱の長い辺 20.0 は通り、20.01 は joinTooLarge', async () => {
    for (const [dx, want] of [[19, 'ok'], [19.01, 'joinTooLarge']] as const) {
      const h = harness();
      const items = [A(), B(dx)];
      await stored(h, items);
      expect(reasonOf(await join(h, items)), String(dx)).toBe(want);
      expect(h.lock.owner()).toBe(want === 'ok' ? 'bim' : null);
    }
  });
  it('e box が objectReadBox と 1e-6 違えば rangeMismatch', async () => {
    const h = harness();
    const items = [A(), B()];
    await stored(h, items);
    const box = readBoxOf(items);
    expect(reasonOf(await join(h, items, undefined, { ...box, center: [box.center[0] + 1e-6, box.center[1], box.center[2]] }))).toBe('rangeMismatch');
    expect(h.lock.owner()).toBeNull();
  });
  it('f 正しい 2 つの join は通り、見出しの targets が対象ごとの blob を指し、その塊が対象の GLB のバイト列', async () => {
    const h = harness();
    const items = [A(), B()];
    await stored(h, items, [wallIn()]);
    const p = await join(h, items);
    if (!p.ok) throw new Error(JSON.stringify(p.error));
    await h.svc.points({ runId: p.value.runId, seq: 0, count: 5, bytes: chunk16(5) });
    h.provider.fit = () => ({ kind: 'hold' });
    void h.svc.objectify({ runId: p.value.runId, requestId: REQ });
    await vi.waitFor(() => expect(h.provider.inputs[0]?.close ?? null).not.toBeNull());
    const header = h.provider.lastObjectsHeader();
    expect(header.mode).toBe('join');
    expect(header.targets!.map((t) => [t.id, t.blob])).toEqual([[ID(11), 'glb-0'], [ID(12), 'glb-1']]);
    const body = h.provider.lastBody();
    for (const [i, t] of header.targets!.entries()) {
      const b = header.blobs.find((x) => x.name === t.blob)!;
      const glb = items[i]!.files.find(([f]) => f.endsWith('.glb'))![1];
      expect(body.subarray(b.offset, b.offset + glb.byteLength)).toEqual(glb);
    }
    await h.svc.cancel(p.value.runId);
  });
});

describe('UT-2646 bim:points の長さは実行の種類で決め、objects・join・split は × 16、fit は × 13', () => {
  it('a objects の × 16 は 3 つのファイルへ足し、送り直しは書かずに成功、× 13 は badRange で状態を変えない', async () => {
    const h = harness();
    const p = await prepareObjects(h);
    if (!p.ok) throw new Error();
    const runId = p.value.runId;
    const dir = workDir(h, runId);
    expect(await h.svc.points({ runId, seq: 0, count: 10, bytes: chunk16(10) })).toEqual(ok(undefined));
    expect(await h.svc.points({ runId, seq: 0, count: 10, bytes: chunk16(10) })).toEqual(ok(undefined));
    expect(readFileSync(join(dir, 'points.f32')).byteLength).toBe(120);
    expect(readFileSync(join(dir, 'colors.u8')).byteLength).toBe(30);
    expect(readFileSync(join(dir, 'labels.u8'))).toEqual(Buffer.from(chunk16(10).subarray(150)));
    expect(reasonOf(await h.svc.points({ runId, seq: 1, count: 10, bytes: chunk(10) }))).toBe('badRange');
    expect(h.svc.state()).toBe('reading');
    expect(h.svc.probe().points).toBe(10);
    expect(h.provider.inputs).toEqual([]);
  });
  it('b fit の × 13 は points.f32・kinds.u8 へ足し、× 16 は badRange', async () => {
    const h = harness();
    const p = await prepare(h);
    if (!p.ok) throw new Error();
    const runId = p.value.runId;
    expect(await h.svc.points({ runId, seq: 0, count: 10, bytes: chunk(10) })).toEqual(ok(undefined));
    expect(reasonOf(await h.svc.points({ runId, seq: 1, count: 10, bytes: chunk16(10) }))).toBe('badRange');
    expect(readFileSync(join(workDir(h, runId), 'kinds.u8')).byteLength).toBe(10);
    expect(h.svc.state()).toBe('reading');
    expect(h.provider.inputs).toEqual([]);
  });
});

describe('UT-2647 bim:objectify は送った点の下限を種類で分け、パノラマを固めて投入し、時間の上限を種類で分ける', () => {
  it('a objects の 9,999 は tooFewPoints で投入せず、10,000 は openInput を 1 回', async () => {
    for (const [count, want] of [[9_999, 'tooFewPoints'], [10_000, 'ok']] as const) {
      const h = harness();
      const runId = await readyObjects(h, count);
      h.provider.fit = okObjects(1);
      expect(reasonOf(await h.svc.objectify({ runId, requestId: REQ })), String(count)).toBe(want);
      expect(h.provider.inputs.filter((i) => i.request.kind === 'bimObjects')).toHaveLength(want === 'ok' ? 1 : 0);
    }
  });
  it('b split の 0 点は tooFewPoints、1 点は投入する', async () => {
    for (const count of [0, 1]) {
      const h = harness();
      const a = storedObject(ID(21));
      await stored(h, [a], [wallIn()]);
      const p = await h.svc.prepare({ handle: HANDLE, kind: 'split', id: ID(21), plane: { point: [1000.25, 2000.5, 50], normal: [1, 0, 0] }, box: readBoxOf([a]), estimate: 100 });
      if (!p.ok) throw new Error(JSON.stringify(p.error));
      if (count > 0) await h.svc.points({ runId: p.value.runId, seq: 0, count, bytes: chunk16(count) });
      h.provider.fit = () => ({ kind: 'hold' });
      const r = h.svc.objectify({ runId: p.value.runId, requestId: REQ });
      if (count === 0) {
        expect(reasonOf(await r)).toBe('tooFewPoints');
        expect(h.provider.inputs).toHaveLength(0);
      } else {
        await vi.waitFor(() => expect(h.provider.inputs).toHaveLength(1));
        expect(h.provider.lastObjectsHeader().plane).toEqual({ point: [0, 0, 0], normal: [1, 0, 0] });
        await h.svc.cancel(p.value.runId);
      }
    }
  });
  it('c 範囲を水平 15 m・上下 1 m 広げた中のパノラマだけが相対で載る', async () => {
    const h = harness();
    h.panoramas = ok([
      { imageId: 1, position: [BOX.center[0], BOX.center[1], BOX.center[2] + 2.4], hidden: false },
      { imageId: 2, position: [BOX.center[0], BOX.center[1], BOX.center[2] + 2.6], hidden: false },
      { imageId: 3, position: [BOX.center[0] + 100, BOX.center[1], BOX.center[2]], hidden: false },
    ]);
    const runId = await readyObjects(h);
    h.provider.fit = okObjects(1);
    await h.svc.objectify({ runId, requestId: REQ });
    const pos = h.provider.lastObjectsHeader().panoramas.map((p) => p.position);
    expect(pos).toHaveLength(1);
    expect(pos[0]![2]).toBeCloseTo(2.4, 9);
  });
  it('d run は 45 分、join は 5 分の上限で timeout にし、錠が空く', async () => {
    {
      const { h, timers } = timerHarness();
      const runId = await readyObjects(h);
      h.provider.fit = () => ({ kind: 'hold' });
      const r = h.svc.objectify({ runId, requestId: REQ });
      await vi.waitFor(() => expect(timers).toHaveLength(1));
      expect(timers[0]!.ms).toBe(45 * 60 * 1000);
      timers[0]!.fn();
      expect(reasonOf(await r)).toBe('timeout');
      expect(h.lock.owner()).toBeNull();
    }
    {
      const { h, timers } = timerHarness();
      const items = [storedObject(ID(31)), storedObject(ID(32), { box: { center: [1001.25, 2000.5, 50], size: [1, 0.6, 0.8], yaw: 0 } })];
      await stored(h, items, [wallIn()]);
      const p = await h.svc.prepare({ handle: HANDLE, kind: 'join', ids: [ID(31), ID(32)], box: readBoxOf(items), estimate: 100 });
      if (!p.ok) throw new Error(JSON.stringify(p.error));
      await h.svc.points({ runId: p.value.runId, seq: 0, count: 3, bytes: chunk16(3) });
      h.provider.fit = () => ({ kind: 'hold' });
      const r = h.svc.objectify({ runId: p.value.runId, requestId: REQ });
      await vi.waitFor(() => expect(timers).toHaveLength(1));
      expect(timers[0]!.ms).toBe(5 * 60 * 1000);
      timers[0]!.fn();
      expect(reasonOf(await r)).toBe('timeout');
      expect(h.lock.owner()).toBeNull();
    }
  });
});

describe('UT-2648 進みは remove・cluster・mesh(done / total)を bim:progress に写し、塊が 0 なら noClusters', () => {
  it('a 進みが 3 回で mesh に done 3・total 10、戻りが {stats}、状態 fitted', async () => {
    const h = harness();
    const runId = await readyObjects(h);
    h.provider.events = [
      { state: 'running', done: 0, total: 1, stage: 'remove', ratio: 0.5 },
      { state: 'running', done: 0, total: 1, stage: 'cluster', ratio: 1 },
      { state: 'running', done: 0, total: 1, stage: 'mesh', ratio: 0.3, detail: 10 },
    ];
    h.provider.fit = okObjects(2, { points: 20000, clusters: 2 });
    const r = await h.svc.objectify({ runId, requestId: REQ });
    expect(r.ok && r.value.stats).toMatchObject({ points: 20000, clusters: 2 });
    const progress = h.sent.filter((s) => s.channel === BIM_EVENTS.progress).map((s) => s.payload);
    expect(progress).toEqual([
      { runId, stage: 'remove', ratio: 0.5 },
      { runId, stage: 'cluster', ratio: 1 },
      { runId, stage: 'mesh', ratio: 0.3, done: 3, total: 10 },
    ]);
    expect(h.svc.state()).toBe('fitted');
    noSecrets(r, progress);
  });
  it('b ok で objects 空は noClusters で統計を添え、記録を変えず錠が空く', async () => {
    const h = harness();
    const runId = await readyObjects(h);
    const before = (await h.memory.getSiteDoc(SCOPE, 'bim')).version;
    h.provider.fit = okObjects(0, { points: 20000, removed: { wall: 12000 } });
    const r = await h.svc.objectify({ runId, requestId: REQ });
    expect(r.ok ? null : r.error).toEqual({ kind: 'bim', reason: 'noClusters', stats: { points: 20000, removed: { wall: 12000 } } });
    expect((await h.memory.getSiteDoc(SCOPE, 'bim')).version).toBe(before);
    expect(h.lock.owner()).toBeNull();
  });
});

describe('UT-2649 bim:commit は objects で {version, added, replaced, skipped}、join・split で {version, changed}', () => {
  const editRun = async (h: Harness, kind: 'join' | 'split') => {
    const items = [storedObject(ID(41), { name: '棚' }), storedObject(ID(42), { box: { center: [1001.25, 2000.5, 50], size: [1, 0.6, 0.8], yaw: 0 } })];
    await stored(h, items, [wallIn()]);
    const p =
      kind === 'join'
        ? await h.svc.prepare({ handle: HANDLE, kind, ids: [ID(41), ID(42)], box: readBoxOf(items), estimate: 100 })
        : await h.svc.prepare({ handle: HANDLE, kind, id: ID(41), plane: { point: [1000.25, 2000.5, 50], normal: [1, 0, 0] }, box: readBoxOf([items[0]!]), estimate: 100 });
    if (!p.ok) throw new Error(JSON.stringify(p.error));
    await h.svc.points({ runId: p.value.runId, seq: 0, count: 3, bytes: chunk16(3) });
    h.provider.fit = () => ({
      kind: 'result',
      body: kind === 'join' ? objectsBody([objEntry()], [GLB, MARKS]) : objectsBody([objEntry({ role: 'keep' }), objEntry({ role: 'new' })], [GLB, MARKS]),
    });
    const f = await h.svc.objectify({ runId: p.value.runId, requestId: REQ });
    if (!f.ok) throw new Error(JSON.stringify(f.error));
    return p.value.runId;
  };
  it('a objects の 3 件は件数と版', async () => {
    const h = harness();
    const runId = await readyObjects(h);
    h.provider.fit = okObjects(3);
    await h.svc.objectify({ runId, requestId: REQ });
    const r = await h.svc.commit(runId);
    expect(r.ok && r.value).toEqual({ version: (await h.memory.getSiteDoc(SCOPE, 'bim')).version, added: 3, replaced: 0, skipped: 0 });
    expect(h.lock.owner()).toBeNull();
  });
  it('b join は changed が残した ID', async () => {
    const h = harness();
    const runId = await editRun(h, 'join');
    const r = await h.svc.commit(runId);
    expect(r.ok && r.value).toEqual({ version: (await h.memory.getSiteDoc(SCOPE, 'bim')).version, changed: [ID(41)] });
  });
  it('c split は元の ID と新しい ID', async () => {
    const h = harness();
    const runId = await editRun(h, 'split');
    const r = await h.svc.commit(runId);
    const changed = r.ok && 'changed' in r.value ? r.value.changed : [];
    expect(changed).toHaveLength(2);
    expect(changed[0]).toBe(ID(41));
    expect(changed[1]).toMatch(UUID_RE);
    expect(changed[1]).not.toBe(ID(41));
  });
  it('d split の commit の前に対象を他の書き手が消すと objectMissing で saveFailed、記録はそのまま', async () => {
    const h = harness();
    const runId = await editRun(h, 'split');
    await h.put(record([wallIn()]));
    const before = (await h.memory.getSiteDoc(SCOPE, 'bim')).version;
    const r = await h.svc.commit(runId);
    expect(reasonOf(r)).toBe('objectMissing');
    expect(h.svc.state()).toBe('saveFailed');
    expect((await h.memory.getSiteDoc(SCOPE, 'bim')).version).toBe(before);
  });
});

describe('UT-2655 objects の取り消しと破棄は fit と同じく開いたジョブの cancel を呼んで作業の置き場を消し、錠を返す', () => {
  it('a reading で cancel は cancel を呼ばず、idle で錠が空き置き場が消える', async () => {
    const h = harness();
    const runId = await readyObjects(h);
    await h.svc.cancel(runId);
    expect(h.provider.cancelled).toEqual([]);
    expect(h.svc.state()).toBe('idle');
    expect(h.lock.owner()).toBeNull();
    expect(h.removed).toContain(runId);
  });
  it('b 送りの途中・c mesh の途中で cancel は開いたジョブの cancel を呼ぶ', async () => {
    for (const where of ['send', 'mesh'] as const) {
      const h = harness({ inputPartBytes: 16 * 1024 });
      const runId = await readyObjects(h);
      let gate: () => void = () => undefined;
      if (where === 'send') h.provider.partGate = (seq) => (seq === 1 ? new Promise<void>((r) => (gate = r)) : Promise.resolve());
      else h.provider.fit = () => ({ kind: 'hold' });
      const r = h.svc.objectify({ runId, requestId: REQ });
      if (where === 'send') await vi.waitFor(() => expect(h.provider.inputs[0]?.parts ?? []).toEqual([0]));
      else {
        await vi.waitFor(() => expect(h.provider.inputs[0]?.close ?? null).not.toBeNull());
        await tick();
        h.provider.emit({ jobId: h.provider.lastJob()!, state: 'running', done: 0, total: 1, stage: 'mesh', ratio: 0.5, detail: 4 });
        expect(h.svc.probe()).toMatchObject({ kind: 'objects', stage: 'mesh', meshDone: 2, meshTotal: 4 });
      }
      await h.svc.cancel(runId);
      gate();
      expect(reasonOf(await r), where).toBe('aborted');
      expect([...new Set(h.provider.cancelled)], where).toEqual([h.provider.lastJob()]);
      expect(h.svc.state()).toBe('idle');
      expect(h.lock.owner()).toBeNull();
      expect(h.removed).toContain(runId);
    }
  });
  it('d split の fitted でサイトを閉じると結果を捨て記録が変わらない', async () => {
    const h = harness();
    const a = storedObject(ID(51));
    await stored(h, [a], [wallIn()]);
    const p = await h.svc.prepare({ handle: HANDLE, kind: 'split', id: ID(51), plane: { point: [1000.25, 2000.5, 50], normal: [1, 0, 0] }, box: readBoxOf([a]), estimate: 100 });
    if (!p.ok) throw new Error();
    await h.svc.points({ runId: p.value.runId, seq: 0, count: 3, bytes: chunk16(3) });
    h.provider.fit = () => ({ kind: 'result', body: objectsBody([objEntry({ role: 'keep' }), objEntry({ role: 'new' })], [GLB, MARKS]) });
    expect((await h.svc.objectify({ runId: p.value.runId, requestId: REQ })).ok).toBe(true);
    expect(h.svc.state()).toBe('fitted');
    const before = (await h.memory.getSiteDoc(SCOPE, 'bim')).version;
    h.svc.siteClosed();
    expect(h.svc.state()).toBe('idle');
    expect(h.lock.owner()).toBeNull();
    expect((await h.memory.getSiteDoc(SCOPE, 'bim')).version).toBe(before);
  });
});

describe('UT-W1412 BimService の実行の種類と口の組の守り', () => {
  it('a objects の reading で bim:fit、b fit の reading で bim:objectify、c objects の fitted で bim:objectify、d idle で bim:objectify は状態を変えずに拒む', async () => {
    const a = harness();
    const ra = await readyObjects(a);
    expect((await a.svc.fit({ runId: ra, requestId: REQ })).ok).toBe(false);
    expect(a.svc.state()).toBe('reading');
    const b = harness();
    const rb = await readyRun(b);
    expect((await b.svc.objectify({ runId: rb, requestId: REQ })).ok).toBe(false);
    expect(b.svc.state()).toBe('reading');
    const c = harness();
    const rc = await readyObjects(c);
    c.provider.fit = okObjects(1);
    expect((await c.svc.objectify({ runId: rc, requestId: REQ })).ok).toBe(true);
    expect((await c.svc.objectify({ runId: rc, requestId: REQ })).ok).toBe(false);
    expect(c.svc.state()).toBe('fitted');
    const d = harness();
    expect((await d.svc.objectify({ runId: REQ, requestId: REQ })).ok).toBe(false);
    expect(d.svc.state()).toBe('idle');
    for (const x of [a, b, c, d]) expect(x.provider.inputs.filter((i) => i.request.kind === 'bimObjects').length).toBeLessThanOrEqual(1);
  });
});

describe('UT-W1413 bim:prepare(objects・join・split)の各段で拒んだときに錠を返す分岐', () => {
  const two = () => [storedObject(ID(61)), storedObject(ID(62), { box: { center: [1001.25, 2000.5, 50], size: [1, 0.6, 0.8], yaw: 0 } })];
  const join = (h: Harness, items: ReturnType<typeof storedObject>[], box = readBoxOf(items)) => h.svc.prepare({ handle: HANDLE, kind: 'join', ids: items.map((i) => i.object.id), box, estimate: 100 });
  const cases: [string, (h: Harness) => Promise<unknown>, boolean][] = [
    ['能力', async (h) => ((h.caps = bimCaps({ requestKinds: ['bimFit', 'ifcExport', 'glbExport'] })), prepareObjects(h)), false],
    ['錠', async (h) => (h.lock.acquire('mesh'), prepareObjects(h)), false],
    ['範囲', async (h) => ((h.crop = null), prepareObjects(h)), true],
    ['見積もり', async (h) => prepareObjects(h, { estimate: 30_000_001 }), true],
    ['ディスク', async (h) => ((h.free = 0), prepareObjects(h)), true],
    ['newerFormat', async (h) => (await h.put(new TextEncoder().encode(JSON.stringify({ format: 'sv-bim', version: 9 }))), prepareObjects(h, {}, false)), true],
    ['使う部材なし', async (h) => prepareObjects(h, {}, false), true],
    ['objectMissing', async (h) => {
      const items = two();
      await stored(h, [items[0]!]);
      return join(h, items);
    }, true],
    ['objectUnreadable', async (h) => {
      const items = two();
      await stored(h, [items[0]!, { ...items[1]!, files: [] }]);
      return join(h, items);
    }, true],
    ['joinTooLarge', async (h) => {
      const items = [storedObject(ID(61)), storedObject(ID(62), { box: { center: [1030.25, 2000.5, 50], size: [1, 0.6, 0.8], yaw: 0 } })];
      await stored(h, items);
      return join(h, items);
    }, true],
    ['rangeMismatch', async (h) => {
      const items = two();
      await stored(h, items);
      return join(h, items, { ...readBoxOf(items), yaw: 0.1 });
    }, true],
  ];
  it.each(cases)('%s', async (_, run, releases) => {
    const h = harness();
    const spy = lockSpy(h);
    const r = (await run(h)) as { ok: boolean };
    expect(r.ok).toBe(false);
    expect(spy.released()).toBe(releases ? 1 : 0);
  });
});
