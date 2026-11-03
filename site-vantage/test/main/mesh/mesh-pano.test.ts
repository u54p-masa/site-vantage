// 1 枚のパノラマの準備(詳細設計 §17.4.2。単体試験仕様 test-unit/mesh-pano.yml の UT-2043〜UT-2047・UT-W1111・UT-W1115)。
// 推論の口・パノラマの worker thread・.nvr の取得は偽物(mesh-pano-fakes.ts)、作業の置き場は一時のフォルダ。
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PanoSourcePort } from '../../../src/main/ai/pano-source.ts';
import { MASK_THRESHOLD, MASK_WORDS, MeshPanoPreparer, readGridFile, type MeshPanoDeps } from '../../../src/main/mesh/mesh-pano.ts';
import { FakeMeshProvider, FakePanoWorker, GRID_PIXELS, depthResult, fakeFetch, image, scriptOf, segmentOk, type WorkerMode } from './mesh-pano-fakes.ts';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sv-mesh-pano-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const caps = { requestKinds: ['segment', 'panoDepth'] as const, methods: ['word', 'sentence'] as const, limits: { faceSizeMax: 1008, facesPerJobMax: 6, wordMax: 64, sentenceMax: 500, readTextLongSideMax: 1600 } };

interface Harness {
  readonly preparer: MeshPanoPreparer;
  readonly provider: FakeMeshProvider;
  readonly workers: FakePanoWorker[];
  readonly calls: string[];
}

function harness(over: { plan?: MeshPanoDeps['plan']; provider?: FakeMeshProvider; mode?: (n: number) => WorkerMode; fetch?: Parameters<typeof fakeFetch>[1]; depthOut?: (d: Float32Array) => Float32Array } = {}): Harness {
  const provider = over.provider ?? new FakeMeshProvider(scriptOf());
  const workers: FakePanoWorker[] = [];
  const calls: string[] = [];
  let gridCalls = 0;
  const preparer = new MeshPanoPreparer({
    workDir: dir,
    provider,
    caps: { requestKinds: [...caps.requestKinds], methods: [...caps.methods], limits: caps.limits },
    tier: 2,
    source: {} as PanoSourcePort,
    createWorker: () => {
      const w = new FakePanoWorker(() => (over.mode ?? (() => 'ok'))(gridCalls++), over.depthOut);
      workers.push(w);
      return w;
    },
    plan: over.plan ?? { mask: true, depthEstimate: true },
    fetchNvr: fakeFetch(calls, over.fetch),
  });
  return { preparer, provider, workers, calls };
}

const signal = (): AbortSignal => new AbortController().signal;

describe('UT-2043 1 枚の準備は .nvr → meshGrid → マスク → 深度推定 → 格子と写真の順で、gpu の要求を 1 つずつ投入する', () => {
  it('UT-2043 語 6 つの segment と panoDepth を順に投入し、pano-<n>.grid と pano-<n>.jpg を書く', async () => {
    const h = harness();
    const r = await h.preparer.prepare(0, image(11, [0.5, 0.5, 0.5, 0.5]), signal());
    expect(r).toEqual({ ok: true, value: { index: 0, depthSource: null, mask: { state: 'ok' }, depthEstimate: { state: 'ok' } } });
    expect(h.calls).toEqual(['fetch:11']);
    const grids = h.workers.flatMap((w) => w.received).filter((m) => m.type === 'meshGrid');
    expect(grids).toHaveLength(1);
    expect(grids[0]!.type === 'meshGrid' && grids[0]!.quaternion).toEqual([0.5, 0.5, 0.5, 0.5]);
    expect(MASK_WORDS).toHaveLength(6);
    const kinds = h.provider.submitted.map((s) => s.kind);
    expect(kinds).toEqual([...Array(6).fill('segment'), 'panoDepth']);
    const texts = h.provider.submitted.filter((s) => s.kind === 'segment').map((s) => (s.kind === 'segment' ? [s.payload.text, s.payload.threshold, s.payload.faces.length] : null));
    expect(texts).toEqual(MASK_WORDS.map((w) => [w, MASK_THRESHOLD, 6]));
    expect(MASK_THRESHOLD).toBe(0.5);
    expect(h.provider.maxInFlight).toBe(1);
    const files = (await readdir(dir)).sort();
    expect(files).toEqual(['pano-0.grid', 'pano-0.jpg']);
    const g = await readGridFile(join(dir, 'pano-0.grid'));
    expect(g?.header).toMatchObject({ index: 0, imageId: 11, source: null, mask: true, estimate: true });
    expect(g?.estimate?.length).toBe(GRID_PIXELS);
    expect([...(await readFile(join(dir, 'pano-0.jpg')))].slice(0, 2)).toEqual([0xff, 0xd8]);
  });
});

describe('UT-2044 読めないパノラマは理由で飛ばし、同じ画像 ID の 2 回目は書いた格子を使い回す', () => {
  for (const [label, outcome, reason] of [
    ['a. 通信の失敗', 'network', 'panoNetwork'],
    ['b. 404', 'notFound', 'panoNotFound'],
    ['c. 壊れた .nvr', 'corrupt', 'panoCorrupt'],
  ] as const) {
    it(`UT-2044 ${label} は ${reason} で {index, skipped}`, async () => {
      const h = harness({ fetch: () => outcome });
      expect(await h.preparer.prepare(3, image(5), signal())).toEqual({ ok: true, value: { index: 3, skipped: reason } });
      expect(h.provider.submitted).toHaveLength(0);
      expect(h.preparer.state(3)).toEqual({ index: 3, imageId: 5, state: 'skipped', reason });
    });
  }

  it('UT-2044 d. 準備済みの画像 ID をもう一度は推論の口も pano-source も呼ばずに同じ答え', async () => {
    const h = harness();
    const first = await h.preparer.prepare(0, image(7), signal());
    const submitted = h.provider.submitted.length;
    const second = await h.preparer.prepare(0, image(7), signal());
    expect(second).toEqual(first);
    expect(h.provider.submitted).toHaveLength(submitted);
    expect(h.calls).toEqual(['fetch:7']);
  });
});

describe('UT-2045 マスクの失敗は 1 枚ならマスクなしで使い、GPU のメモリの不足なら以後のマスクを飛ばす', () => {
  it('UT-2045 a. 1 枚目の segment が faceTimeout ならマスクが全部 0 で skipped(faceTimeout)', async () => {
    const h = harness({ provider: new FakeMeshProvider(scriptOf({ segment: (r) => segmentOk(r, 'timeout') })) });
    const r = await h.preparer.prepare(0, image(1), signal());
    expect(r.ok && 'mask' in r.value && r.value.mask).toEqual({ state: 'skipped', reason: 'faceTimeout' });
    const g = await readGridFile(join(dir, 'pano-0.grid'));
    expect(g?.header.mask).toBe(false);
    expect(g?.mask.every((b) => b === 0)).toBe(true);
    expect(h.preparer.stages().mask).toEqual({ applied: true });
  });

  it('UT-2045 b. 2 枚目の segment が resource(gpuMemory)なら以後 segment を投入せず、3 枚目の mask が skipped', async () => {
    let n = 0;
    const provider = new FakeMeshProvider(scriptOf({ segment: (r) => (++n === 7 ? { ok: false, failure: 'resource', reason: 'gpuMemory' } : segmentOk(r)) }));
    const h = harness({ provider });
    await h.preparer.prepare(0, image(1), signal());
    const second = await h.preparer.prepare(1, image(2), signal());
    expect(second.ok && 'mask' in second.value && second.value.mask).toEqual({ state: 'skipped', reason: 'gpuMemory' });
    const before = provider.submitted.filter((s) => s.kind === 'segment').length;
    const third = await h.preparer.prepare(2, image(3), signal());
    expect(provider.submitted.filter((s) => s.kind === 'segment').length).toBe(before);
    expect(third.ok && 'mask' in third.value && third.value.mask).toEqual({ state: 'skipped', reason: 'gpuMemory' });
    expect(h.preparer.stages().mask).toEqual({ applied: false, reason: 'gpuMemory' });
  });
});

describe('UT-2046 深度推定の失敗は 1 枚ならそのパノラマを穴の補完に使わず、1 枚も成り立たなければ noDepthEstimate', () => {
  for (const [status, reason] of [
    ['badFormat', 'faceFormat'],
    ['timeout', 'faceTimeout'],
    ['modelFailed', 'faceModel'],
  ] as const) {
    it(`UT-2046 a. panoDepth の status ${status} は depthEstimate が skipped(${reason})で、格子に推定を書かない`, async () => {
      const h = harness({ provider: new FakeMeshProvider(scriptOf({ depth: () => depthResult(status) })) });
      const r = await h.preparer.prepare(0, image(1), signal());
      expect(r.ok && 'depthEstimate' in r.value && r.value.depthEstimate).toEqual({ state: 'skipped', reason });
      const g = await readGridFile(join(dir, 'pano-0.grid'));
      expect(g?.header.estimate).toBe(false);
      expect(g?.estimate).toBeNull();
    });
  }

  it('UT-2046 b. 全部のパノラマで modelFailed なら段階 5 が noDepthEstimate', async () => {
    const h = harness({ provider: new FakeMeshProvider(scriptOf({ depth: () => depthResult('modelFailed') })) });
    await h.preparer.prepare(0, image(1), signal());
    await h.preparer.prepare(1, image(2), signal());
    expect(h.preparer.stages().holes).toEqual({ state: 'skip', reason: 'noDepthEstimate' });
  });

  it('UT-2046 c. 返った奥行きを格子へ写し(meshDepth)、0 の画素は 0 のまま', async () => {
    const provider = new FakeMeshProvider(scriptOf({ depth: () => depthResult('ok', 3) }));
    const h = harness({
      provider,
      depthOut: (d) => {
        const out = d.slice();
        out[10] = 0;
        return out;
      },
    });
    await h.preparer.prepare(0, image(1), signal());
    expect(h.workers[0]!.received.some((m) => m.type === 'meshDepth')).toBe(true);
    const g = await readGridFile(join(dir, 'pano-0.grid'));
    expect(g?.estimate?.[10]).toBe(0);
    expect(g?.estimate?.[11]).toBe(3);
    expect(h.preparer.stages().holes).toEqual({ state: 'run' });
  });
});

describe('UT-2047 mesh:pano-depth は同じ格子のファイルへ足し、奥行きの画素が 1 つも無い格子は noDepthPixels で膜の判定から外す', () => {
  it('UT-2047 a. 奥行きが 10 画素だけ正の格子は pano-<n>.grid に入り、出どころが cloud', async () => {
    const h = harness();
    await h.preparer.prepare(0, image(1), signal());
    expect(h.preparer.state(0)?.state).toBe('pending');
    const depth = new Float32Array(GRID_PIXELS);
    const count = new Uint8Array(GRID_PIXELS);
    for (let i = 0; i < 10; i++) {
      depth[i * 1000] = 2.5;
      count[i * 1000] = 4;
    }
    expect(await h.preparer.addCloudDepth(0, depth, count)).toEqual({ ok: true, value: undefined });
    const g = await readGridFile(join(dir, 'pano-0.grid'));
    expect(g?.header.source).toBe('cloud');
    expect(g?.header.depthPixels).toBe(10);
    expect(g?.depth[1000]).toBe(2.5);
    expect(g?.count[1000]).toBe(4);
    expect(h.preparer.state(0)).toMatchObject({ state: 'ready', depthSource: 'cloud', hasDepth: true, membrane: { state: 'ok' } });
  });

  it('UT-2047 b. 全画素 0 の格子はそのパノラマの膜の判定が skipped(noDepthPixels)', async () => {
    const h = harness();
    await h.preparer.prepare(0, image(1), signal());
    await h.preparer.addCloudDepth(0, new Float32Array(GRID_PIXELS), new Uint8Array(GRID_PIXELS));
    expect(h.preparer.state(0)).toMatchObject({ state: 'ready', hasDepth: false, membrane: { state: 'skipped', reason: 'noDepthPixels' } });
  });

  it('UT-2047 c. 準備していない index は aborted', async () => {
    const h = harness();
    expect(await h.preparer.addCloudDepth(4, new Float32Array(GRID_PIXELS), new Uint8Array(GRID_PIXELS))).toEqual({ ok: false, error: { kind: 'aborted' } });
  });
});

describe('UT-W1111 mesh-pano の予定ごとの分岐', () => {
  it('UT-W1111 a. マスクだけなら panoDepth を投入せず depthEstimate が notPlanned', async () => {
    const h = harness({ plan: { mask: true, depthEstimate: false } });
    const r = await h.preparer.prepare(0, image(1), signal());
    expect(h.provider.submitted.some((s) => s.kind === 'panoDepth')).toBe(false);
    expect(r.ok && 'depthEstimate' in r.value && r.value.depthEstimate).toEqual({ state: 'notPlanned' });
    expect(h.preparer.stages().holes).toEqual({ state: 'notPlanned' });
  });

  it('UT-W1111 b. 深度推定だけなら segment を投入せず mask が notPlanned', async () => {
    const h = harness({ plan: { mask: false, depthEstimate: true } });
    const r = await h.preparer.prepare(0, image(1), signal());
    expect(h.provider.submitted.map((s) => s.kind)).toEqual(['panoDepth']);
    expect(r.ok && 'mask' in r.value && r.value.mask).toEqual({ state: 'notPlanned' });
  });

  it('UT-W1111 c. どちらも無ければ推論の口を呼ばず、写真の色の格子を作らない', async () => {
    const h = harness({ plan: { mask: false, depthEstimate: false } });
    await h.preparer.prepare(0, image(1), signal());
    expect(h.provider.submitted).toHaveLength(0);
    const grid = h.workers[0]!.received.find((m) => m.type === 'meshGrid');
    expect(grid?.type === 'meshGrid' && [grid.holes, grid.mask]).toEqual([false, false]);
    const g = await readGridFile(join(dir, 'pano-0.grid'));
    expect(g?.color).toBeNull();
  });
});

describe('UT-W1115 mesh-pano の worker thread の失敗の分岐', () => {
  for (const [label, mode, reason] of [
    ['a. failure panoCorrupt', 'panoCorrupt', 'panoCorrupt'],
    ['b. failure responseShape', 'responseShape', 'responseShape'],
    ['c. error', 'error', 'panoCorrupt'],
    ['d. exit', 'exit', 'panoCorrupt'],
  ] as const) {
    it(`UT-W1115 ${label} はそのパノラマを ${reason} で飛ばし、次のパノラマは通る`, async () => {
      const h = harness({ mode: (n) => (n === 0 ? mode : 'ok') });
      expect(await h.preparer.prepare(0, image(1), signal())).toEqual({ ok: true, value: { index: 0, skipped: reason } });
      expect(h.provider.submitted).toHaveLength(0);
      expect(await readdir(dir)).toEqual([]);
      const next = await h.preparer.prepare(1, image(2), signal());
      expect(next.ok && 'mask' in next.value).toBe(true);
      // error・exit の後は worker を作り直す。
      expect(h.workers).toHaveLength(mode === 'error' || mode === 'exit' ? 2 : 1);
    });
  }

  it('UT-W1115 e. meshGrid の待ちの間の取り消しは cancel で世代を進め、遅れた応答を捨てる', async () => {
    const h = harness({ mode: () => 'silent' });
    const p = h.preparer.prepare(0, image(1), signal());
    await new Promise((r) => setTimeout(r, 5));
    h.preparer.cancel();
    expect(await p).toEqual({ ok: false, error: { kind: 'aborted' } });
    const w = h.workers[0]!;
    const cancel = w.received.find((m) => m.type === 'cancel');
    const grid = w.received.find((m) => m.type === 'meshGrid');
    expect(cancel && grid && cancel.generation > grid.generation).toBe(true);
    // 遅れて届いた応答は待ち手が無いので捨てられ、ファイルを書かない。
    expect(await readdir(dir)).toEqual([]);
    expect(await h.preparer.prepare(1, image(2), signal())).toEqual({ ok: false, error: { kind: 'aborted' } });
  });
});
