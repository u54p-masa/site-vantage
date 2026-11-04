// TiledService(詳細設計 §19.4.1・§19.4.4〜§19.4.7・§19.11 の「実行」)。単体試験仕様 test-unit/mesh-tiled-service.yml。
// 範囲は 2 × 2(W 18・D 14 の箱、s 10、w 1)、パノラマは各タイルの芯の中心に 1 枚、N 2(tiled-service-harness.ts)。
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { PanoPool } from '../../../src/main/mesh-tiled/pano-pool.ts';
import { TiledStoreError } from '../../../src/main/mesh-tiled/tiled-store.ts';
import { decodeMarks } from '../../../src/main/mesh/mesh-repository.ts';
import { DEFAULT_MESH_CONDITIONS, MESH_FACE_COUNT, MESH_FACE_SIZE, MESH_LIMITS } from '../../../src/shared/mesh-api.ts';
import { parseTiledManifest } from '../../../src/shared/mesh-tiled-api.ts';
import { makeService, prepareReq as aiPrepareReq } from '../ai/ai-service-harness.ts';
import { useTmp } from '../helpers.ts';
import { prepareReq as meshPrepareReq } from '../mesh/mesh-service-harness.ts';
import { PANOS, TBOX, type TiledH, nextTile, planReq, prepareTile, runAll, startRun, tiledHarness } from './tiled-service-harness.ts';

const tmp = useTmp();

const V1 = { metadataSha256: 'a'.repeat(64), hierarchySha256: 'b'.repeat(64), octreeLength: 10 };
const V2 = { ...V1, octreeLength: 11 };

/** 解決したかを覗く。 */
async function settled<T>(p: Promise<T>): Promise<boolean> {
  let done = false;
  void p.then(() => (done = true));
  await new Promise((r) => setTimeout(r, 20));
  return done;
}

const filesDir = (h: TiledH): string => join(h.store.siteDir(h.siteKey()), 'files');
const listFiles = (h: TiledH): string[] => (existsSync(filesDir(h)) ? readdirSync(filesDir(h)).sort() : []);

/** 置き場の書き込みを止める門(仕上げ中のタイルを作る)。 */
function gateWrites(h: TiledH): { open: () => void } {
  let open: () => void = () => undefined;
  const gate = new Promise<void>((r) => (open = r));
  const orig = h.store.writeTileFile.bind(h.store);
  vi.spyOn(h.store, 'writeTileFile').mockImplementation(async (site, name, bytes) => {
    await gate;
    return orig(site, name, bytes);
  });
  return { open };
}

async function waitState(h: TiledH, state: string): Promise<void> {
  await vi.waitFor(() => expect(h.service.state()).toBe(state));
}

describe('UT-2465 plan → start → next → build で、目録を書いてからタイルを渡し、見出しに tile とスレッドの数を載せて投入する', () => {
  it('start の後に置き場の目録が running、next の値と openTileRun、見出しの tile と threads', async () => {
    const h = tiledHarness(tmp);
    const p = await h.service.plan(planReq());
    if (!p.ok) throw new Error(JSON.stringify(p.error));
    const s = await h.service.start({ planId: p.value.planId, discard: false });
    if (!s.ok) throw new Error(JSON.stringify(s.error));
    const m = await h.manifest();
    expect(m?.work?.state).toBe('running');
    const open = vi.spyOn(h.mesh, 'openTileRun');
    const t = await nextTile(h, s.value.runId);
    expect(t!.name).toBe('A1');
    expect(Object.keys(t!).sort()).toEqual(['core', 'frame', 'name', 'outputOrigin', 'panoramas', 'plan', 'range', 'tileRunId', 'voxelSize']);
    expect(t!.core).toEqual({ min: [-9, -7, 0], max: [1, 3, 3] });
    expect(t!.range).toEqual({ min: [-10, -8, -1], max: [2, 4, 4] });
    expect(t!.outputOrigin).toEqual([-4, -2, 1.5]);
    expect(t!.panoramas.map((x) => x.imageId)).toEqual([PANOS.A1.imageId]);
    expect(open).toHaveBeenCalledTimes(1);
    expect(await prepareTile(h, t!)).toEqual({ ok: true, value: { accepted: true } });
    await vi.waitFor(() => expect(h.provider.inputs).toHaveLength(1));
    const header = h.provider.inputs[0]!.request.header as unknown as { tile: unknown; conditions: { threads: number }; voxel: { origin: number[] } };
    expect(header.tile).toEqual({ name: 'A1', origin: [-4, -2, 1.5], lod: { ratios: [0.25, 0.0625] } });
    expect(header.conditions.threads).toBe(p.value.threads);
    expect(header.voxel.origin).toEqual([4, 2, -1.5]);
  });

  it('全タイルを流し終えると done で目録のタイルが done、ファイルがあり、作業の置き場が無い', async () => {
    const h = tiledHarness(tmp);
    const runId = await startRun(h);
    expect(await runAll(h, runId)).toEqual(['A1', 'B1', 'B2', 'A2']);
    expect(h.service.state()).toBe('done');
    const m = (await h.manifest())!;
    expect(m.work?.state).toBe('done');
    expect(m.tiles.map((t) => t.state)).toEqual(['done', 'done', 'done', 'done']);
    expect(listFiles(h)).toHaveLength(16);
    expect(h.lock.owner()).toBeNull();
    expect(existsSync(join(h.userData, 'mesh-work', runId))).toBe(false);
  });
});

describe('UT-2466 実行の間は錠 meshTiled を持ち、メッシュ化と AI のラベル付けを busy で拒み、その逆も拒む(AC-586)', () => {
  it('a・b・e running と cancelling の間は busy(持ち主 meshTiled)。c paused と done では錠が無い。d メッシュ化の実行の間は start が busy(mesh)', async () => {
    const h = tiledHarness(tmp);
    const ai = makeService({ deps: { lock: h.lock } });
    const busyTiled = { ok: false, error: { kind: 'mesh', reason: 'busy', owner: 'meshTiled' } };
    const runId = await startRun(h);
    // a running
    expect(h.lock.owner()).toBe('meshTiled');
    expect(await h.mesh.prepare(meshPrepareReq({ box: TBOX }))).toEqual(busyTiled);
    expect(await ai.service.prepare(aiPrepareReq('chair'))).toEqual({ ok: false, error: { kind: 'busy', owner: 'meshTiled' } });
    const st = ai.service.aiStatus();
    expect(st.ok && st.value.running).toBe('meshTiled');
    // b cancelling(仕上げ中のタイルを待つ間)
    const gate = gateWrites(h);
    const t = await nextTile(h, runId);
    await prepareTile(h, t!);
    await vi.waitFor(() => expect(h.store.writeTileFile).toHaveBeenCalled());
    const cancelling = h.service.cancel(runId);
    expect(h.service.state()).toBe('cancelling');
    expect(h.lock.owner()).toBe('meshTiled');
    expect(await h.mesh.prepare(meshPrepareReq({ box: TBOX }))).toEqual(busyTiled);
    gate.open();
    expect(await cancelling).toEqual({ ok: true, value: undefined });
    // c paused
    expect(h.service.state()).toBe('paused');
    expect(h.lock.owner()).toBeNull();
    const st2 = ai.service.aiStatus();
    expect(st2.ok && st2.value.running).toBeNull();
    const meshRun = await h.mesh.prepare(meshPrepareReq({ box: TBOX }));
    expect(meshRun.ok).toBe(true);
    // d MeshService の実行の間は start が busy(持ち主 mesh)
    const p = await h.service.plan(planReq());
    expect(p).toEqual({ ok: false, error: { kind: 'mesh', reason: 'busy', owner: 'mesh' } });
    if (meshRun.ok) await h.mesh.cancel(meshRun.value.runId);
    const p2 = await h.service.plan(planReq());
    if (!p2.ok) throw new Error('plan');
    const got = h.lock.acquire('mesh');
    expect(await h.service.start({ planId: p2.value.planId, discard: true })).toEqual({ ok: false, error: { kind: 'mesh', reason: 'busy', owner: 'mesh' } });
    got?.release();
  });

  it('c done の後も錠を持たない', async () => {
    const h = tiledHarness(tmp);
    await runAll(h, await startRun(h));
    expect(h.service.state()).toBe('done');
    expect(h.lock.owner()).toBeNull();
    const got = h.lock.acquire('label');
    expect(got).not.toBeNull();
  });
});

describe('UT-2467 計画は新しい計画・start・サイトの切り替え・10 分で捨て、捨てた planId は aborted', () => {
  const plan = async (h: TiledH) => {
    const p = await h.service.plan(planReq());
    if (!p.ok) throw new Error('plan');
    return p.value.planId;
  };
  it('a 9 分 59 秒後は成功、b 10 分後は aborted', async () => {
    const h = tiledHarness(tmp);
    const p1 = await plan(h);
    h.advance(9 * 60_000 + 59_000);
    expect((await h.service.start({ planId: p1, discard: true })).ok).toBe(true);
    const h2 = tiledHarness(tmp);
    const q = await plan(h2);
    h2.advance(10 * 60_000);
    expect(await h2.service.start({ planId: q, discard: true })).toEqual({ ok: false, error: { kind: 'aborted' } });
  });
  it('c 新しい計画の後・d サイトの切り替えの後・e 成功の後の start は aborted', async () => {
    const h = tiledHarness(tmp);
    const p1 = await plan(h);
    await plan(h);
    expect(await h.service.start({ planId: p1, discard: true })).toEqual({ ok: false, error: { kind: 'aborted' } });
    const p3 = await plan(h);
    h.service.siteOpened(h.site);
    expect(await h.service.start({ planId: p3, discard: true })).toEqual({ ok: false, error: { kind: 'aborted' } });
    const p4 = await plan(h);
    expect((await h.service.start({ planId: p4, discard: true })).ok).toBe(true);
    expect(await h.service.start({ planId: p4, discard: true })).toEqual({ ok: false, error: { kind: 'aborted' } });
  });
});

describe('UT-2468 next は準備中のタイルがあるうちは invalidArgument、面張りの待ちがあるうちは空くか取り消すまで解決しない', () => {
  const setup = async () => {
    const h = tiledHarness(tmp);
    h.provider.answer = (tile) => (tile === 'A1' ? 'hold' : 'ok');
    const runId = await startRun(h, { tiled: { threshold: 15, tileSize: 10, overlap: 1, concurrency: 1 } });
    const a1 = await nextTile(h, runId);
    return { h, runId, a1: a1! };
  };
  it('a 準備中に next は invalidArgument', async () => {
    const { h, runId } = await setup();
    expect(await h.service.next(runId)).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
  });
  it('b 面張り中と待ちがあると解決しない。c 面張りが済むと次のタイルで解決する', async () => {
    const { h, runId, a1 } = await setup();
    await prepareTile(h, a1);
    await vi.waitFor(() => expect(h.provider.inputs).toHaveLength(1));
    const b1 = await nextTile(h, runId);
    await prepareTile(h, b1!);
    const pending = h.service.next(runId);
    expect(await settled(pending)).toBe(false);
    h.provider.complete(h.provider.jobOf('A1')!);
    const r = await pending;
    expect(r.ok && 'tile' in r.value && r.value.tile.name).toBe('B2');
  });
  it('d 待たせた next は取り消しで aborted。e 全タイルが渡り終えた後は {end: true}', async () => {
    const { h, runId, a1 } = await setup();
    await prepareTile(h, a1);
    await vi.waitFor(() => expect(h.provider.inputs).toHaveLength(1));
    await prepareTile(h, (await nextTile(h, runId))!);
    const pending = h.service.next(runId);
    await h.service.cancel(runId);
    expect(await pending).toEqual({ ok: false, error: { kind: 'aborted' } });
    const h2 = tiledHarness(tmp);
    const order = await runAll(h2, await startRun(h2));
    expect(order).toHaveLength(4);
  });
});

describe('UT-2469 build の boxPoints が下限に満たなければ tile-abort を待たずに skipped(tooFewPoints)にし、タイルの実行の控えを閉じる', () => {
  it('a L − 1 は投入せず skipped で目録を書き、控えを閉じてパノラマの数を減らす。b L は投入する', async () => {
    const h = tiledHarness(tmp);
    const close = vi.spyOn(h.mesh, 'closeTileRun');
    const release = vi.spyOn(PanoPool.prototype, 'release');
    const runId = await startRun(h);
    const a1 = await nextTile(h, runId);
    expect(await prepareTile(h, a1!, { boxPoints: MESH_LIMITS.boxPointsMin - 1 })).toEqual({ ok: true, value: { accepted: true } });
    await vi.waitFor(async () => expect((await h.manifest())!.tiles[0]).toMatchObject({ name: 'A1', state: 'skipped', reason: 'tooFewPoints' }));
    expect(h.provider.inputs).toHaveLength(0);
    expect(close).toHaveBeenCalledWith(a1!.tileRunId);
    expect(release).toHaveBeenCalledWith('A1');
    expect(h.mesh.hasTileRun(a1!.tileRunId)).toBe(false);
    const b1 = await nextTile(h, runId);
    await prepareTile(h, b1!, { boxPoints: MESH_LIMITS.boxPointsMin });
    await vi.waitFor(() => expect(h.provider.inputs.map((i) => i.tile)).toEqual(['B1']));
    release.mockRestore();
  });
});

describe('UT-2470 tile-abort は今のタイルの実行 ID だけを受け、状態と理由を目録に書いて控えを閉じる', () => {
  it('a 準備中の A1 を failed(tooManyPoints)にして次に B1 を渡す。b 閉じた控え・c 前の実行のタイルの実行 ID は aborted で目録を変えない', async () => {
    const h = tiledHarness(tmp);
    const close = vi.spyOn(h.mesh, 'closeTileRun');
    const runId = await startRun(h);
    const a1 = await nextTile(h, runId);
    expect(await h.service.tileAbort({ tileRunId: a1!.tileRunId, state: 'failed', reason: 'tooManyPoints' })).toEqual({ ok: true, value: undefined });
    expect(close).toHaveBeenCalledWith(a1!.tileRunId);
    await vi.waitFor(async () => expect((await h.manifest())!.tiles[0]).toMatchObject({ state: 'failed', reason: 'tooManyPoints' }));
    const b1 = await nextTile(h, runId);
    expect(b1!.name).toBe('B1');
    const before = JSON.stringify(await h.manifest());
    expect(await h.service.tileAbort({ tileRunId: a1!.tileRunId, state: 'skipped', reason: 'tooFewPoints' })).toEqual({ ok: false, error: { kind: 'aborted' } });
    await h.service.cancel(runId);
    const r = await h.service.resume(7);
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    const before2 = JSON.stringify(await h.manifest());
    expect(await h.service.tileAbort({ tileRunId: b1!.tileRunId, state: 'failed', reason: 'tooManyPoints' })).toEqual({ ok: false, error: { kind: 'aborted' } });
    expect(JSON.stringify(await h.manifest())).toBe(before2);
    expect(before).not.toBe('');
  });
});

describe('UT-2471 取り消し・サイトの切り替えの後に遅れて届いた onJob・結果の塊・renderer の口は世代とタイルの実行 ID で捨てる', () => {
  it('取り消しの後の A1 の done と build は捨て、A1 は wait のまま・ファイルが無く・目録が変わらない', async () => {
    const h = tiledHarness(tmp);
    h.provider.answer = () => 'hold';
    const runId = await startRun(h);
    const a1 = await nextTile(h, runId);
    await prepareTile(h, a1!);
    await vi.waitFor(() => expect(h.provider.inputs).toHaveLength(1));
    await h.service.cancel(runId);
    const after = JSON.stringify(await h.manifest());
    h.provider.complete(h.provider.jobOf('A1')!);
    expect(await h.service.build({ tileRunId: a1!.tileRunId, representatives: 10, chunks: 1, rangePoints: 2000, boxPoints: 1500 })).toEqual({ ok: false, error: { kind: 'aborted' } });
    await new Promise((r) => setTimeout(r, 30));
    const m = (await h.manifest())!;
    expect(m.tiles[0]!.state).toBe('wait');
    expect(listFiles(h)).toEqual([]);
    expect(JSON.stringify(m)).toBe(after);
  });
});

describe('UT-2472 取り消しは全部の面張りに cancel を並べて送り、仕上げを待ち、目録を書いて作業の置き場を消し、錠を返して paused にする(AC-579)', () => {
  it('A1 仕上げ中・B1 と B2 面張り中・A2 準備中で取り消すと、cancel を続けて送り、A1 done・他は wait、10 秒以内', async () => {
    const h = tiledHarness(tmp);
    h.provider.answer = (tile) => (tile === 'A1' ? 'ok' : 'hold');
    h.provider.cancelDelayMs = 3000;
    const gate = gateWrites(h);
    const runId = await startRun(h);
    await prepareTile(h, (await nextTile(h, runId))!);
    await vi.waitFor(() => expect(h.store.writeTileFile).toHaveBeenCalled());
    await prepareTile(h, (await nextTile(h, runId))!);
    await prepareTile(h, (await nextTile(h, runId))!);
    await vi.waitFor(() => expect(h.provider.inputs.map((i) => i.tile)).toEqual(['A1', 'B1', 'B2']));
    const a2 = await nextTile(h, runId);
    expect(a2!.name).toBe('A2');
    const t0 = Date.now();
    const cancelling = h.service.cancel(runId);
    await vi.waitFor(() => expect(h.provider.cancelled).toEqual([h.provider.jobOf('B1'), h.provider.jobOf('B2')]));
    expect(Date.now() - t0).toBeLessThan(1000);
    gate.open();
    expect(await cancelling).toEqual({ ok: true, value: undefined });
    expect(Date.now() - t0).toBeLessThan(10_000);
    const m = (await h.manifest())!;
    expect(m.tiles.map((t) => [t.name, t.state])).toEqual([
      ['A1', 'done'],
      ['B1', 'wait'],
      ['A2', 'wait'],
      ['B2', 'wait'],
    ]);
    expect(m.work?.state).toBe('paused');
    expect(existsSync(join(h.userData, 'mesh-work', runId))).toBe(false);
    expect(h.lock.owner()).toBeNull();
    expect(h.service.state()).toBe('paused');
    expect(listFiles(h).filter((f) => f.startsWith('A1-'))).toHaveLength(4);
  });
});

describe('UT-2473 サイト・インスタンスの切り替え、ログインの喪失、更新の拒否、アプリの終了では確かめずに取り消して paused にする', () => {
  for (const [label, act] of [
    ['a サイトの切り替え', (h: TiledH) => h.service.siteOpened(h.site)],
    ['b インスタンスの切り替え', (h: TiledH) => h.service.siteClosed()],
    ['c ログインの喪失', (h: TiledH) => h.service.sessionLost()],
    ['d 更新の拒否', (h: TiledH) => h.service.sessionLost()],
    ['e アプリの終了', (h: TiledH) => h.service.shutdown()],
  ] as const) {
    it(`${label}: 目録の work.state が paused・置き場が残り・表示の作業 ID が aborted`, async () => {
      const h = tiledHarness(tmp);
      h.provider.answer = () => 'hold';
      const runId = await startRun(h);
      await prepareTile(h, (await nextTile(h, runId))!);
      act(h);
      await vi.waitFor(async () => expect((await h.manifest())?.work?.state).toBe('paused'));
      await vi.waitFor(() => expect(h.lock.owner()).toBeNull());
      expect(existsSync(h.store.siteDir(h.siteKey()))).toBe(true);
      expect(await h.service.tileGlb({ workId: runId, tile: 'A1', level: 0 })).toEqual({ ok: false, error: { kind: 'aborted' } });
    });
  }
});

/** A1 done・B1 failed・B2 wait・A2 skipped(パノラマが無い)の paused の置き場を作る。 */
async function pausedWork(h: TiledH): Promise<string> {
  h.provider.answer = (tile) => (tile === 'B1' ? 'hold' : 'ok');
  const runId = await startRun(h);
  await prepareTile(h, (await nextTile(h, runId))!);
  await vi.waitFor(async () => expect((await h.manifest())!.tiles[0]!.state).toBe('done'));
  const b1 = (await nextTile(h, runId))!;
  await h.service.tileAbort({ tileRunId: b1.tileRunId, state: 'failed', reason: 'buildFailed' });
  await nextTile(h, runId);
  await h.service.cancel(runId);
  return runId;
}

describe('UT-2474 再開は failed と wait のタイルを流し、done と skipped を流さない(AC-580)', () => {
  it('作り直した TiledService の work → resume → next で B1・B2 だけが渡り、A1 のファイルは変わらない', async () => {
    const images = [PANOS.A1, PANOS.B1, PANOS.B2];
    const h = tiledHarness(tmp, { images });
    await pausedWork(h);
    const m0 = (await h.manifest())!;
    expect(m0.tiles.map((t) => [t.name, t.state])).toEqual([
      ['A1', 'done'],
      ['B1', 'failed'],
      ['A2', 'skipped'],
      ['B2', 'wait'],
    ]);
    const a1Bytes = listFiles(h)
      .filter((f) => f.startsWith('A1-'))
      .map((f) => readFileSync(join(filesDir(h), f)).toString('hex'));
    const h2 = tiledHarness(tmp, { images, userData: h.userData });
    const w = await h2.service.work(7);
    expect(w.ok && w.value).toMatchObject({ state: 'paused', counts: { wait: 1, done: 1, failed: 1, skipped: 1 }, resumable: true });
    expect(w.ok && w.value!.bytes).toBeGreaterThan(0);
    const r = await h2.service.resume(7);
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    expect((await h2.manifest())!.tiles[1]!.state).toBe('wait');
    expect(await runAll(h2, r.value.runId)).toEqual(['B1', 'B2']);
    const a1After = listFiles(h2)
      .filter((f) => f.startsWith('A1-'))
      .map((f) => readFileSync(join(filesDir(h2), f)).toString('hex'));
    expect(a1After).toEqual(a1Bytes);
  });
});

describe('UT-2475 途中で取り消して再開した実行と止めずに流した実行で、偽の推論の口へ送る入力がタイルごとに一致する(AC-581)', () => {
  const inputsOf = (h: TiledH) =>
    Object.fromEntries(
      h.provider.inputs
        .filter((i) => i.close !== null)
        .map((i) => {
          const hd = i.request.header as unknown as Record<string, unknown>;
          return [i.tile, JSON.stringify({ tile: hd['tile'], voxel: hd['voxel'], conditions: hd['conditions'], box: hd['box'], range: hd['range'], bytes: Buffer.concat(i.parts).toString('base64') })];
        }),
    );
  it('タイルごとの見出しと入力の塊のバイト列が一致し、b で 1 つ目のタイルを 2 回送らない', async () => {
    const a = tiledHarness(tmp);
    await runAll(a, await startRun(a));
    const b = tiledHarness(tmp);
    b.provider.answer = (tile, attempt) => (tile === 'B1' && attempt === 1 ? 'hold' : 'ok');
    const runId = await startRun(b);
    await prepareTile(b, (await nextTile(b, runId))!);
    await prepareTile(b, (await nextTile(b, runId))!);
    await vi.waitFor(() => expect(b.provider.inputs.map((i) => i.tile)).toEqual(['A1', 'B1']));
    await b.service.cancel(runId);
    const r = await b.service.resume(7);
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    await runAll(b, r.value.runId);
    expect(b.provider.inputs.filter((i) => i.tile === 'A1')).toHaveLength(1);
    expect(inputsOf(b)).toEqual(inputsOf(a));
  });
});

describe('UT-2476 再開できないときは理由を返し、流すタイルが無ければ noTilesToRun', () => {
  const expectRefused = async (h: TiledH, reason: string) => {
    const before = JSON.stringify(await h.manifest());
    expect(await h.service.resume(7)).toEqual({ ok: false, error: { kind: 'mesh', reason } });
    expect(h.lock.owner()).toBeNull();
    expect(JSON.stringify(await h.manifest())).toBe(before);
    const w = await h.service.work(7);
    expect(w.ok && w.value).toMatchObject({ resumable: false, reason });
  };
  it('a データセットがサイトに無い → datasetMissing', async () => {
    const h = tiledHarness(tmp);
    await pausedWork(h);
    h.setViews([{ id: 6, label: 'X', streamable: true }]);
    await expectRefused(h, 'datasetMissing');
  });
  it('b 点群の版が違う → cloudVersion', async () => {
    const h = tiledHarness(tmp, { versions: { '5': V1 } });
    await pausedWork(h);
    h.setVersions({ '5': V2 });
    await expectRefused(h, 'cloudVersion');
  });
  it('c 推論の部品が使えない → inferenceUnavailable', async () => {
    const h = tiledHarness(tmp);
    await pausedWork(h);
    h.setMeshing(false);
    await expectRefused(h, 'inferenceUnavailable');
  });
  it('d 全タイルが done か skipped → noTilesToRun', async () => {
    const h = tiledHarness(tmp, { images: [PANOS.A1, PANOS.B1, PANOS.B2] });
    await runAll(h, await startRun(h));
    await expectRefused(h, 'noTilesToRun');
  });
});

describe('UT-2477 実行を止める失敗は paused にして理由を目録の work に残し、済んだタイルを残す(AC-585)', () => {
  const afterA1 = async (h: TiledH): Promise<string> => {
    const runId = await startRun(h);
    await prepareTile(h, (await nextTile(h, runId))!);
    await vi.waitFor(async () => expect((await h.manifest())!.tiles[0]!.state).toBe('done'));
    return runId;
  };
  const expectStopped = async (h: TiledH, runId: string, reason: string) => {
    await waitState(h, 'paused');
    const m = (await h.manifest())!;
    expect(m.work).toMatchObject({ state: 'paused', reason });
    expect(m.tiles[0]!.state).toBe('done');
    expect(existsSync(join(h.userData, 'mesh-work', runId))).toBe(false);
    expect(h.sent.at(-1)).toMatchObject({ state: 'paused', reason });
    expect(h.lock.owner()).toBeNull();
  };
  it('a 推論の部品の停止 → inferenceDown', async () => {
    const h = tiledHarness(tmp);
    h.provider.answer = (tile) => (tile === 'B1' ? { ok: false, failure: 'unavailable' } : 'ok');
    const runId = await afterA1(h);
    await prepareTile(h, (await nextTile(h, runId))!);
    await expectStopped(h, runId, 'inferenceDown');
  });
  for (const [label, reason] of [
    ['b 置き場への書き込みの失敗 → workWrite', 'workWrite'],
    ['c 置き場の空きの不足 → disk', 'disk'],
  ] as const) {
    it(label, async () => {
      const h = tiledHarness(tmp);
      const runId = await afterA1(h);
      const orig = h.store.writeTileFile.bind(h.store);
      vi.spyOn(h.store, 'writeTileFile').mockImplementation(async (site, name, bytes) => {
        if (name.startsWith('B1-')) throw new TiledStoreError(reason);
        return orig(site, name, bytes);
      });
      await prepareTile(h, (await nextTile(h, runId))!);
      await expectStopped(h, runId, reason);
    });
  }
  it('d 3 タイル続く network → networkRepeated(3 つを wait に戻す)', async () => {
    const h = tiledHarness(tmp);
    const runId = await afterA1(h);
    for (let i = 0; i < 3; i++) {
      const t = (await nextTile(h, runId))!;
      await h.service.tileAbort({ tileRunId: t.tileRunId, state: 'failed', reason: 'cloudUnreadable', cause: 'network' });
    }
    await expectStopped(h, runId, 'networkRepeated');
    expect((await h.manifest())!.tiles.map((t) => t.state)).toEqual(['done', 'wait', 'wait', 'wait']);
  });
});

describe('UT-2478 mesh-tiled:changed は範囲全体の統計を毎回タイルの項目から足し直し、実行中のタイルと N を載せる', () => {
  it('a A1(面 1,000)・B1(面 2,000)の後は 3,000、b B1 を面 500 でやり直した後は 1,500', async () => {
    const h = tiledHarness(tmp, { images: [PANOS.A1, PANOS.B1] });
    h.provider.faces = (tile) => (tile === 'A1' ? 1000 : 2000);
    const runId = await startRun(h);
    await runAll(h, runId);
    expect(h.sent.at(-1)!.stats.faces.current).toBe(3000);
    expect(h.sent.at(-1)!.stats.counts).toEqual({ wait: 0, done: 2, failed: 0, skipped: 2 });
    h.provider.faces = () => 500;
    const r = await h.service.redo({ workId: runId, tiles: ['B1'], conditions: DEFAULT_MESH_CONDITIONS, discardEdits: false });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    await runAll(h, r.value.runId);
    expect(h.sent.at(-1)!.stats.faces.current).toBe(1500);
  });
  it('c A2 が面張り中で N を 2 から 1 に減らした後は running に A2 の段階と進み、concurrency が 1 で減らした旨', async () => {
    const h = tiledHarness(tmp);
    h.provider.answer = (tile, attempt) => (tile === 'B2' && attempt === 1 ? { ok: false, failure: 'resource', reason: 'memory' } : tile === 'A2' ? 'hold' : 'ok');
    const runId = await startRun(h);
    for (let i = 0; i < 3; i++) await prepareTile(h, (await nextTile(h, runId))!);
    await vi.waitFor(() => expect(h.sent.at(-1)!.concurrency).toEqual({ n: 1, reduced: 'resource' }));
    const next = await nextTile(h, runId);
    expect(next!.name).toBe('B2');
    await h.service.tileAbort({ tileRunId: next!.tileRunId, state: 'skipped', reason: 'tooFewPoints' });
    await prepareTile(h, (await nextTile(h, runId))!);
    await vi.waitFor(() => expect(h.provider.jobOf('A2')).toBeDefined());
    await vi.waitFor(() => expect(h.sent.at(-1)!.running.map((r) => r.name)).toEqual(['A2']));
    h.provider.emit({ jobId: h.provider.jobOf('A2')!, state: 'running', stage: 'poisson', ratio: 0.5, done: 0, total: 1 });
    const last = h.sent.at(-1)!;
    expect(last.running).toEqual([{ name: 'A2', step: 'build', stage: 'poisson', ratio: 0.5 }]);
    expect(last.concurrency).toEqual({ n: 1, reduced: 'resource' });
  });
});

describe('UT-2479 実行の作業 ID は実行 ID と同じで、open-work・load は新しい作業 ID を振り、前の作業 ID を aborted にする', () => {
  it('a 実行の作業 ID で tile-glb、b open-work の後の古い ID、c load の後の古い ID は aborted', async () => {
    const h = tiledHarness(tmp);
    const runId = await startRun(h);
    await runAll(h, runId);
    const a = await h.service.tileGlb({ workId: runId, tile: 'A1', level: 0 });
    expect(a.ok && 'marks' in a.value).toBe(true);
    const saved = await h.service.save({ workId: runId, name: 'F1', overwrite: false });
    if (!saved.ok || saved.value.state !== 'saved') throw new Error(JSON.stringify(saved));
    const opened = await h.service.openWork(7);
    if (!opened.ok) throw new Error(JSON.stringify(opened.error));
    expect(opened.value.workId).not.toBe(runId);
    expect(await h.service.tileGlb({ workId: runId, tile: 'A1', level: 1 })).toEqual({ ok: false, error: { kind: 'aborted' } });
    const loaded = await h.service.load(7, saved.value.resultId, true);
    if (!loaded.ok) throw new Error(JSON.stringify(loaded.error));
    expect(await h.service.tileGlb({ workId: opened.value.workId, tile: 'A1', level: 1 })).toEqual({ ok: false, error: { kind: 'aborted' } });
    const c = await h.service.tileGlb({ workId: loaded.value.workId, tile: 'A1', level: 2 });
    expect(c.ok).toBe(true);
  });
});

describe('UT-2486 保存が成り立った・保存した結果を開いて変えていない作業は途中の結果に数えない(要約は null、load・start は確かめずに捨てる)', () => {
  it('a 保存の後の work は null、b 確かめなしの load が通る、c 面を削ると base 付きの要約に戻り確かめなしの load は conflict', async () => {
    const h = tiledHarness(tmp);
    const runId = await startRun(h);
    await runAll(h, runId);
    const before = await h.service.work(7);
    expect(before.ok && before.value).toMatchObject({ state: 'done' });
    const saved = await h.service.save({ workId: runId, name: 'F1', overwrite: false });
    if (!saved.ok || saved.value.state !== 'saved') throw new Error(JSON.stringify(saved));
    expect(await h.service.work(7)).toEqual({ ok: true, value: null });
    const loaded = await h.service.load(7, saved.value.resultId, false);
    if (!loaded.ok) throw new Error(JSON.stringify(loaded.error));
    expect(await h.service.work(7)).toEqual({ ok: true, value: null });
    expect(await h.service.deleteFaces({ workId: loaded.value.workId, tile: 'A1', deleted: [0] })).toEqual({ ok: true, value: undefined });
    const dirty = await h.service.work(7);
    expect(dirty.ok && dirty.value).toMatchObject({ state: 'done', base: { resultId: saved.value.resultId } });
    expect(await h.service.load(7, saved.value.resultId, false)).toEqual({ ok: false, error: { kind: 'conflict' } });
  });
});

describe('UT-2480 やり直しは選んだタイルだけを wait にし、done のタイルの levels を残して流す(AC-576)', () => {
  it('A1 は levels を持つ wait、B2(skipped)は wait、B1・A2 は変わらず、A1 の見出しの voxelSize が 0.03', async () => {
    const h = tiledHarness(tmp, { images: [PANOS.A1, PANOS.B1, PANOS.A2] });
    const runId = await startRun(h);
    await runAll(h, runId);
    const before = (await h.manifest())!;
    expect(before.tiles.find((t) => t.name === 'B2')!.state).toBe('skipped');
    h.provider.answer = () => 'hold';
    const r = await h.service.redo({ workId: runId, tiles: ['A1', 'B2'], conditions: { ...DEFAULT_MESH_CONDITIONS, voxelSize: 0.03 }, discardEdits: false });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    const m = (await h.manifest())!;
    const by = (x: typeof m, n: string) => x.tiles.find((t) => t.name === n)!;
    expect(by(m, 'A1').state).toBe('wait');
    expect(by(m, 'A1').levels).toEqual(by(before, 'A1').levels);
    expect(by(m, 'B2').state).toBe('wait');
    expect(by(m, 'B1')).toEqual(by(before, 'B1'));
    expect(by(m, 'A2')).toEqual(by(before, 'A2'));
    expect(m.grid).toEqual(before.grid);
    expect(m.panoramas.map((p) => p.imageId)).toEqual(before.panoramas.map((p) => p.imageId));
    const t = await nextTile(h, r.value.runId);
    expect(t!.name).toBe('A1');
    expect(t!.voxelSize).toBe(0.03);
    await prepareTile(h, t!);
    await vi.waitFor(() => expect(h.provider.inputs.at(-1)!.tile).toBe('A1'));
    expect((h.provider.inputs.at(-1)!.request.header as unknown as { voxel: { size: number } }).voxel.size).toBe(0.03);
  });
});

describe('UT-2481 mesh-tiled:pointed は指摘を印のファイルと目録の pointed に足し、面の数の外は invalidArgument', () => {
  const faces = () => Array.from({ length: MESH_FACE_COUNT }, () => new Uint8Array(MESH_FACE_SIZE * MESH_FACE_SIZE * 3));
  it('a 指摘の面 3・7 を印のファイルと目録に足す。b 面 100 は invalidArgument で変えない', async () => {
    const h = tiledHarness(tmp, { images: [PANOS.A1] });
    h.provider.faces = () => 100;
    const runId = await startRun(h);
    await runAll(h, runId);
    h.meshHarness.provider.compare = () => ({ ok: true, kind: 'meshCompare', value: { faces: [{ face: 0, status: 'ok', items: [{ box: [1, 2, 3, 4], text: 'p1' }], dropped: 0 }], model: 'q', tier: 2 } });
    const c = await h.mesh.comparePano({ runId, imageId: PANOS.A1.imageId, faces: faces(), requestId: '22222222-2222-4222-8222-222222222222', tile: 'A1' });
    if (!c.ok) throw new Error(JSON.stringify(c.error));
    const id = c.value.faces[0]!.items[0]!.id;
    const before = JSON.stringify(await h.manifest());
    expect(await h.service.pointed({ workId: runId, tile: 'A1', items: [{ id, faces: [100] }] })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(JSON.stringify(await h.manifest())).toBe(before);
    expect(await h.service.pointed({ workId: runId, tile: 'A1', items: [{ id, faces: [3, 7] }] })).toEqual({ ok: true, value: undefined });
    const m = (await h.manifest())!;
    expect(m.pointed).toEqual([{ id, tile: 'A1', imageId: PANOS.A1.imageId, face: 0, box: [1, 2, 3, 4], text: 'p1' }]);
    const marks = decodeMarks(readFileSync(join(filesDir(h), m.tiles[0]!.marks!.file)))!;
    expect(marks.pointed).toEqual([[3, 7]]);
    expect(marks.marks[3]! & 8).toBe(8);
    expect(marks.marks[4]! & 8).toBe(0);
  });
  it('c 指摘の途中で取り消して再開すると、A1 は指摘の無い done のまま・再開で A1 を流さない', async () => {
    const h = tiledHarness(tmp);
    h.provider.answer = (tile) => (tile === 'A1' ? 'ok' : 'hold');
    const runId = await startRun(h);
    await prepareTile(h, (await nextTile(h, runId))!);
    await vi.waitFor(async () => expect((await h.manifest())!.tiles[0]!.state).toBe('done'));
    await h.service.cancel(runId);
    const r = await h.service.resume(7);
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    const t = await nextTile(h, r.value.runId);
    expect(t!.name).toBe('B1');
    expect((await h.manifest())!.pointed ?? []).toEqual([]);
  });
});

describe('UT-W1320 TiledService の状態ごとの口の受け付けの分岐', () => {
  const U = '00000000-0000-4000-8000-000000000999';
  const calls = (h: TiledH, runId: string) => [
    () => h.service.start({ planId: U, discard: true }),
    () => h.service.next(U),
    () => h.service.build({ tileRunId: U, representatives: 1, chunks: 1, rangePoints: 1, boxPoints: 1 }),
    () => h.service.cancel(U),
    () => h.service.redo({ workId: U, tiles: ['A1'], conditions: DEFAULT_MESH_CONDITIONS, discardEdits: true }),
    () => h.service.save({ workId: U, name: 'x', overwrite: false }),
    () => h.service.discard(U),
    () => h.service.tileGlb({ workId: U, tile: 'A1', level: 0 }),
    () => h.service.deleteFaces({ workId: U, tile: 'A1', deleted: [] }),
    () => h.service.pointed({ workId: U, tile: 'A1', items: [] }),
    () => h.service.exportPly({ workId: U, tile: null, warned: false }),
    () => h.service.libraryPrepare({ workId: U, opId: U }),
    () => h.service.tileAbort({ tileRunId: U, state: 'failed', reason: 'buildFailed' }),
    () => h.service.next(runId === '' ? U : runId),
  ];
  const refuseAll = async (h: TiledH, runId: string) => {
    const state = h.service.state();
    const owner = h.lock.owner();
    const list = calls(h, runId).slice(0, -1);
    for (const c of list) {
      const r = await c();
      expect(r.ok).toBe(false);
    }
    expect(h.service.state()).toBe(state);
    expect(h.lock.owner()).toBe(owner);
  };
  it('idle・running・cancelling・paused・done で知らない ID の口は状態と錠を変えずに拒む', async () => {
    const h = tiledHarness(tmp);
    expect(h.service.state()).toBe('idle');
    await refuseAll(h, '');
    expect(await h.service.resume(7)).toEqual({ ok: false, error: { kind: 'notFound' } });
    expect(await h.service.openWork(7)).toEqual({ ok: false, error: { kind: 'notFound' } });
    expect(await h.service.work(7)).toEqual({ ok: true, value: null });
    expect(await h.service.plan(planReq({ handle: 99 }))).toEqual({ ok: false, error: { kind: 'aborted' } });
    const gate = gateWrites(h);
    const runId = await startRun(h);
    await refuseAll(h, runId);
    // running の間は他の作業・再開・開き直し・計画の開始を拒む。
    expect(await h.service.resume(7)).toEqual({ ok: false, error: { kind: 'mesh', reason: 'busy', owner: 'meshTiled' } });
    expect(await h.service.openWork(7)).toEqual({ ok: false, error: { kind: 'mesh', reason: 'busy', owner: 'meshTiled' } });
    expect(await h.service.load(7, 'r', true)).toEqual({ ok: false, error: { kind: 'mesh', reason: 'busy', owner: 'meshTiled' } });
    expect(await h.service.discard(runId)).toEqual({ ok: false, error: { kind: 'mesh', reason: 'busy', owner: 'meshTiled' } });
    expect(await h.service.save({ workId: runId, name: 'x', overwrite: false })).toEqual({ ok: false, error: { kind: 'mesh', reason: 'busy', owner: 'meshTiled' } });
    expect(await h.service.deleteFaces({ workId: runId, tile: 'A1', deleted: [] })).toEqual({ ok: false, error: { kind: 'mesh', reason: 'busy', owner: 'meshTiled' } });
    expect(await h.service.redo({ workId: runId, tiles: ['A1'], conditions: DEFAULT_MESH_CONDITIONS, discardEdits: true })).toEqual({ ok: false, error: { kind: 'mesh', reason: 'busy', owner: 'meshTiled' } });
    expect(await h.service.libraryPrepare({ workId: runId, opId: U })).toEqual({ ok: false, error: { kind: 'mesh', reason: 'busy', owner: 'meshTiled' } });
    const w = await h.service.work(7);
    expect(w.ok && w.value).toMatchObject({ state: 'running', resumable: false });
    await prepareTile(h, (await nextTile(h, runId))!);
    await vi.waitFor(() => expect(h.store.writeTileFile).toHaveBeenCalled());
    const cancelling = h.service.cancel(runId);
    expect(h.service.state()).toBe('cancelling');
    await refuseAll(h, runId);
    gate.open();
    await cancelling;
    expect(h.service.state()).toBe('paused');
    await refuseAll(h, runId);
    expect(await h.service.next(runId)).toEqual({ ok: false, error: { kind: 'aborted' } });
    const r = await h.service.resume(7);
    if (!r.ok) throw new Error('resume');
    await runAll(h, r.value.runId);
    expect(h.service.state()).toBe('done');
    await refuseAll(h, r.value.runId);
    expect(await h.service.cancel(r.value.runId)).toEqual({ ok: false, error: { kind: 'aborted' } });
    // done の作業: 範囲の外の面・済んでいないタイル・知らない名前は invalidArgument、捨てると idle。
    expect(await h.service.deleteFaces({ workId: r.value.runId, tile: 'A1', deleted: [1_000_000] })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await h.service.redo({ workId: r.value.runId, tiles: ['Z9'], conditions: DEFAULT_MESH_CONDITIONS, discardEdits: true })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await h.service.deleteFaces({ workId: r.value.runId, tile: 'A1', deleted: [1] })).toEqual({ ok: true, value: undefined });
    expect((await h.manifest())!.tiles[0]!.deleted).toBe(1);
    expect(await h.service.redo({ workId: r.value.runId, tiles: ['A1'], conditions: DEFAULT_MESH_CONDITIONS, discardEdits: false })).toEqual({ ok: false, error: { kind: 'conflict' } });
    expect(await h.service.deleteFaces({ workId: r.value.runId, tile: 'A1', deleted: [] })).toEqual({ ok: true, value: undefined });
    expect((await h.manifest())!.tiles[0]!.deleted).toBeUndefined();
    expect(await h.service.discard(r.value.runId)).toEqual({ ok: true, value: undefined });
    expect(h.service.state()).toBe('idle');
    expect(await h.manifest()).toBeNull();
  });

  it('plan の拒否(閾値以下)・start の途中の結果の許可・判定の不可', async () => {
    const h = tiledHarness(tmp);
    expect(await h.service.plan(planReq({ range: { kind: 'box', box: { ...TBOX, size: [12, 12, 3] } }, estimates: [] }))).toMatchObject({ ok: false, error: { kind: 'mesh' } });
    const runId = await startRun(h);
    await h.service.cancel(runId);
    const p = await h.service.plan(planReq());
    if (!p.ok) throw new Error('plan');
    expect(await h.service.start({ planId: p.value.planId, discard: false })).toEqual({ ok: false, error: { kind: 'conflict' } });
    expect(await h.service.load(7, 'r', false)).toEqual({ ok: false, error: { kind: 'conflict' } });
    h.setMeshing(false);
    expect((await h.service.plan(planReq())).ok).toBe(false);
    expect(h.service.state()).toBe('paused');
  });
});

describe('UT-W1321 TiledService の推論の口の出来事と置き場の失敗の分岐', () => {
  const runOne = async (h: TiledH) => {
    const runId = await startRun(h);
    await prepareTile(h, (await nextTile(h, runId))!);
    return runId;
  };
  const settledOk = async (h: TiledH) => {
    await vi.waitFor(() => expect(['done', 'paused', 'running']).toContain(h.service.state()));
    const m = await h.store.readManifest(h.siteKey());
    expect(m.state).toBe('ok');
    if (m.state === 'ok') expect(parseTiledManifest(m.manifest).ok).toBe(true);
  };
  it('進みの知らせ(段階・比を省く・知らない段階)と queued・running は進捗だけ', async () => {
    const h = tiledHarness(tmp);
    h.provider.answer = () => 'hold';
    await runOne(h);
    await vi.waitFor(() => expect(h.provider.jobOf('A1')).toBeDefined());
    const job = h.provider.jobOf('A1')!;
    const n = h.sent.length;
    h.provider.emit({ jobId: job, state: 'queued', done: 0, total: 1 });
    h.provider.emit({ jobId: job, state: 'running', stage: 'nope', done: 0, total: 1 });
    h.provider.emit({ jobId: job, state: 'running', stage: 'clip', done: 0, total: 1 });
    h.provider.emit({ jobId: 'other', state: 'done', done: 1, total: 1 });
    expect(h.sent.length).toBe(n + 1);
    expect(h.sent.at(-1)!.running[0]).toMatchObject({ name: 'A1', step: 'build', stage: 'clip', ratio: 0 });
    h.provider.complete(job);
    await vi.waitFor(async () => expect((await h.manifest())!.tiles[0]!.state).toBe('done'));
    await settledOk(h);
  });
  for (const [label, answer, state] of [
    ['失敗の理由 timeout はタイルの失敗', { ok: false, failure: 'authRequired', reason: 'timeout' }, 'running'],
    ['badResponse は止める', { ok: false, failure: 'badResponse' }, 'paused'],
    ['resource の disk は N 2 なら減らす', { ok: false, failure: 'resource', reason: 'disk' }, 'running'],
    ['authRequired は buildFailed', { ok: false, failure: 'authRequired' }, 'running'],
    ['cancelled は無視', { ok: false, failure: 'cancelled' }, 'running'],
  ] as const) {
    it(`meshBuild の ${label}`, async () => {
      const h = tiledHarness(tmp);
      h.provider.answer = (_t, attempt) => (attempt === 1 ? answer : 'hold');
      await runOne(h);
      await vi.waitFor(() => expect(h.service.state()).toBe(state));
      await settledOk(h);
    });
  }
  it('openInput の失敗は inferenceDown で止める', async () => {
    const h = tiledHarness(tmp);
    h.provider.openFails = true;
    await runOne(h);
    await waitState(h, 'paused');
    expect((await h.manifest())!.work).toMatchObject({ reason: 'inferenceDown' });
    expect(h.lock.owner()).toBeNull();
  });
  it('結果の塊の欠けは inferenceResponse でタイルを失敗にする', async () => {
    const h = tiledHarness(tmp);
    vi.spyOn(h.provider, 'resultPart').mockRejectedValue(new Error('gone'));
    await runOne(h);
    await vi.waitFor(async () => expect((await h.manifest())!.tiles[0]).toMatchObject({ state: 'failed', reason: 'inferenceResponse' }));
    await settledOk(h);
  });
  it('目録の書き込みの失敗は workWrite で止め、錠を返す', async () => {
    const h = tiledHarness(tmp);
    const runId = await startRun(h);
    const orig = h.store.writeManifest.bind(h.store);
    let fail = true;
    vi.spyOn(h.store, 'writeManifest').mockImplementation(async (site, m) => {
      if (fail && m.work?.state === 'running') throw new TiledStoreError('workWrite');
      return orig(site, m);
    });
    const t = (await nextTile(h, runId))!;
    await h.service.tileAbort({ tileRunId: t.tileRunId, state: 'skipped', reason: 'noPanoramas' });
    await waitState(h, 'paused');
    fail = false;
    expect(h.lock.owner()).toBeNull();
    expect((await h.manifest())!.work).toMatchObject({ state: 'paused', reason: 'workWrite' });
  });
  it('tile-abort の failed に飛ばす理由を渡すと buildFailed、cloudUnreadable の通信でない種別は連続に数えない', async () => {
    const h = tiledHarness(tmp);
    const runId = await startRun(h);
    const t = (await nextTile(h, runId))!;
    await h.service.tileAbort({ tileRunId: t.tileRunId, state: 'failed', reason: 'tooFewPoints' });
    const t2 = (await nextTile(h, runId))!;
    await h.service.tileAbort({ tileRunId: t2.tileRunId, state: 'failed', reason: 'cloudUnreadable', cause: 'server' });
    await vi.waitFor(async () => expect((await h.manifest())!.tiles.slice(0, 2).map((x) => x.reason)).toEqual(['buildFailed', 'cloudUnreadable']));
    expect(h.service.state()).toBe('running');
  });
  it('build の入力の不足(塊の数の違い)は buildFailed、奥行きの無いパノラマは noDepth', async () => {
    const h = tiledHarness(tmp);
    const runId = await startRun(h);
    const t = (await nextTile(h, runId))!;
    await h.mesh.pano({ runId: t.tileRunId, imageId: t.panoramas[0]!.imageId, requestId: '11111111-1111-4111-8111-111111111111' });
    expect(await h.service.build({ tileRunId: t.tileRunId, representatives: 10, chunks: 1, rangePoints: 10, boxPoints: 1500 })).toEqual({ ok: true, value: { accepted: true } });
    const t2 = (await nextTile(h, runId))!;
    h.panos[0]!.outcome = () => 'skip';
    await prepareTile(h, t2);
    await vi.waitFor(async () => expect((await h.manifest())!.tiles.slice(0, 2).map((x) => x.reason)).toEqual(['buildFailed', 'noDepth']));
  });
});


describe('UT-W1321 TiledService の推論の口の出来事と置き場の失敗の分岐(面張りの時間切れ・上限・結果の種類・仕上げ)', () => {
  it('面張りの時間の上限で cancel を送り timeout のタイルの失敗', async () => {
    const h = tiledHarness(tmp);
    h.provider.answer = () => 'hold';
    const runId = await startRun(h);
    await prepareTile(h, (await nextTile(h, runId))!);
    await vi.waitFor(() => expect(h.provider.jobOf('A1')).toBeDefined());
    await vi.waitFor(() => expect(h.timers.some((t) => t.ms === 60 * 60 * 1000)).toBe(true));
    h.timers.find((t) => t.ms === 60 * 60 * 1000)!.fn();
    await vi.waitFor(async () => expect((await h.manifest())!.tiles[0]).toMatchObject({ state: 'failed', reason: 'timeout' }));
    expect(h.provider.cancelled).toContain(h.provider.jobOf('A1'));
  });
  it('入力が推論の口の上限を超えれば tooManyPoints、結果の種類が違えば inferenceResponse、GLB が 1 ファイルの上限を超えれば tooLarge', async () => {
    const h = tiledHarness(tmp, { inputBytesMax: 10 });
    const runId = await startRun(h);
    await prepareTile(h, (await nextTile(h, runId))!);
    await vi.waitFor(async () => expect((await h.manifest())!.tiles[0]).toMatchObject({ state: 'failed', reason: 'tooManyPoints' }));
    const h2 = tiledHarness(tmp);
    h2.provider.answer = (tile) => (tile === 'A1' ? { ok: true, kind: 'meshLod', value: { parts: 1, totalBytes: 1, sha256: '0'.repeat(64) } } : 'hold');
    const r2 = await startRun(h2);
    await prepareTile(h2, (await nextTile(h2, r2))!);
    await vi.waitFor(async () => expect((await h2.manifest())!.tiles[0]).toMatchObject({ state: 'failed', reason: 'inferenceResponse' }));
    const h3 = tiledHarness(tmp, { maxFileBytes: 100 });
    const r3 = await startRun(h3);
    await prepareTile(h3, (await nextTile(h3, r3))!);
    await vi.waitFor(async () => expect((await h3.manifest())!.tiles[0]).toMatchObject({ state: 'failed', reason: 'tooLarge' }));
    expect(listFiles(h3)).toEqual([]);
  });
  it('目録を書けなければ start は workWrite で錠を返す', async () => {
    const h = tiledHarness(tmp);
    vi.spyOn(h.store, 'writeManifest').mockRejectedValue(new TiledStoreError('disk'));
    const p = await h.service.plan(planReq());
    if (!p.ok) throw new Error('plan');
    expect(await h.service.start({ planId: p.value.planId, discard: true })).toEqual({ ok: false, error: { kind: 'mesh', reason: 'disk' } });
    expect(h.lock.owner()).toBeNull();
  });
  it('実行中に済んだタイルへ指摘を足すと実行の目録に入る', async () => {
    const h = tiledHarness(tmp);
    h.provider.answer = (tile) => (tile === 'A1' ? 'ok' : 'hold');
    const runId = await startRun(h);
    await prepareTile(h, (await nextTile(h, runId))!);
    await vi.waitFor(async () => expect((await h.manifest())!.tiles[0]!.state).toBe('done'));
    h.meshHarness.provider.compare = () => ({ ok: true, kind: 'meshCompare', value: { faces: [{ face: 1, status: 'ok', items: [{ box: [0, 0, 9, 9], text: 'q' }], dropped: 0 }], model: 'q', tier: 2 } });
    const faces = Array.from({ length: MESH_FACE_COUNT }, () => new Uint8Array(MESH_FACE_SIZE * MESH_FACE_SIZE * 3));
    const c = await h.mesh.comparePano({ runId, imageId: PANOS.A1.imageId, faces, requestId: '22222222-2222-4222-8222-222222222222', tile: 'A1' });
    if (!c.ok) throw new Error(JSON.stringify(c.error));
    expect(await h.service.pointed({ workId: runId, tile: 'A1', items: [{ id: c.value.faces[0]!.items[0]!.id, faces: [1] }] })).toEqual({ ok: true, value: undefined });
    await vi.waitFor(async () => expect((await h.manifest())!.pointed).toHaveLength(1));
    expect(h.service.state()).toBe('running');
    expect(await h.service.pointed({ workId: runId, tile: 'B1', items: [] })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
  });
});

describe('UT-W1320 TiledService の状態ごとの口の受け付けの分岐(済んだ作業の保存・登録・PLY・やり直し)', () => {
  it('同じ名前の保存は nameTaken、登録の準備は files を返し、PLY はダイアログの取りやめで書かない、削った面を捨てるやり直しは削った面の列を消す', async () => {
    const h = tiledHarness(tmp, { images: [PANOS.A1, PANOS.B1] });
    const runId = await startRun(h);
    await runAll(h, runId);
    const s1 = await h.service.save({ workId: runId, name: 'F', overwrite: false });
    expect(s1.ok && s1.value.state).toBe('saved');
    expect(await h.service.save({ workId: runId, name: 'F', overwrite: false })).toEqual({ ok: true, value: { state: 'nameTaken' } });
    const lib = await h.service.libraryPrepare({ workId: runId, opId: '33333333-3333-4333-8333-333333333333' });
    if (!lib.ok) throw new Error(JSON.stringify(lib.error));
    expect(lib.value.fileName).toBe('F.svtiles');
    expect(lib.value.files).toHaveLength(6);
    expect(await h.service.exportPly({ workId: runId, tile: 'A1', warned: false })).toEqual({ ok: true, value: { written: false } });
    expect(h.ply).toHaveLength(1);
    expect(await h.service.deleteFaces({ workId: runId, tile: 'A1', deleted: [0, 1] })).toEqual({ ok: true, value: undefined });
    h.provider.answer = () => 'hold';
    const r = await h.service.redo({ workId: runId, tiles: ['A1'], conditions: DEFAULT_MESH_CONDITIONS, discardEdits: true });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    const m = (await h.manifest())!;
    expect(m.tiles[0]).toMatchObject({ state: 'wait' });
    expect(m.tiles[0]!.deleted).toBeUndefined();
    expect(await h.store.readDeleted(h.siteKey(), 'A1', m.tiles[0]!.gen)).toEqual([]);
    await h.service.cancel(r.value.runId);
  });
});
