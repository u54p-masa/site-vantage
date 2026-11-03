// BimService の実行・取り消し・操作ごとの保存・知らせ(詳細設計 §18.4.1・§18.4.3・§18.3.1)。偽の推論の口・本物の錠・一時のフォルダの userData・
// メモリの保存先(差し込みの前段つき)で組む(bim-service-harness.ts)。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { BIM_WORK_DIR } from '../../../src/main/bim/bim-input.ts';
import { BIM_FIT_DEFAULTS, BIM_EVENTS, type BimRecord, emptyBimRecord, parseBimRecord } from '../../../src/shared/bim-api.ts';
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
  chunk,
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
const prepare = (h: Harness, over: Partial<Parameters<Harness['svc']['prepare']>[0]> = {}) => h.svc.prepare({ handle: HANDLE, range: fitRange, labels: [], estimate: 20_000, ...over });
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
    h.settings = { wallThickness: 0.12, slabThickness: 0.25 };
    const runId = await readyRun(h);
    h.settings = { wallThickness: 0.3, slabThickness: 0.3 };
    expect((await h.svc.fit({ runId, requestId: REQ })).ok).toBe(true);
    const want = { ...BIM_FIT_DEFAULTS, wallThickness: 0.12, slabThickness: 0.25 };
    expect(h.provider.lastHeader().conditions).toEqual(want);
    expect((await h.svc.commit(runId)).ok).toBe(true);
    const rec = parseBimRecord((await h.memory.getSiteDoc(SCOPE, 'bim')).bytes);
    expect(rec.ok && rec.record.runs[0]!.conditions).toEqual(want);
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
    const p = await h.svc.prepare({ handle: HANDLE, range: { kind: 'crop', box }, labels: [], estimate: 20_000 });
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
    expect(r2.ok && r2.value.added).toBe(1);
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
      await h.svc.load(HANDLE),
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
  const cases: [string, (h: Harness) => Promise<void> | void, Partial<Parameters<Harness['svc']['prepare']>[0]>, boolean][] = [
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
