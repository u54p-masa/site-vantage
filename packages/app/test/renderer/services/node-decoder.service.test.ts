// node-decoder.service.ts(詳細設計 §4.1・§5.7)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { err, ok } from '../../../src/shared/result.ts';
import { NodeDecoderService, decoderPoolSize, transferList } from '../../../src/renderer/services/node-decoder.service.ts';
import { handleWorkerRequest, type WorkerGeneration } from '../../../src/renderer/view/node-decode.ts';
import { DECODE_INPUT, NODE, fakeWorker } from './service-fakes.ts';

describe('node-decoder.service', () => {
  it('プールの本数は min(4, max(1, n − 2))', () => {
    expect(decoderPoolSize(2)).toBe(1);
    expect(decoderPoolSize(5)).toBe(3);
    expect(decoderPoolSize(32)).toBe(4);
  });

  it('同じバッファを 2 回転送しない', () => {
    const b = new Uint8Array(4);
    expect(transferList([b.subarray(0, 2), b.subarray(2), null]).length).toBe(1);
  });

  it('上限まで worker を作り、空いたら次を渡す', async () => {
    const workers: ReturnType<typeof fakeWorker>[] = [];
    const s = new NodeDecoderService(() => {
      const w = fakeWorker();
      workers.push(w);
      return w.worker;
    }, 1);
    const signal = new AbortController().signal;
    const a = s.decode(DECODE_INPUT(), signal);
    const b = s.parseHierarchy(new Uint8Array(0), 'r', false, signal);
    expect(workers.length).toBe(1);
    expect(workers[0]!.requests().length).toBe(1);
    workers[0]!.reply({ id: workers[0]!.requests()[0]!.id, ok: true, value: NODE });
    expect(await a).toEqual(ok(NODE));
    const second = workers[0]!.requests()[1]!;
    expect(second.task.type).toBe('hierarchy');
    workers[0]!.reply({ id: second.id, ok: false });
    expect(await b).toEqual(err('invalid'));
  });

  it('取り消しは渡す前と受けた時点で捨てる', async () => {
    const w = fakeWorker();
    const s = new NodeDecoderService(() => w.worker, 1);
    expect(await s.decode(DECODE_INPUT(), AbortSignal.abort())).toEqual(err('aborted'));
    const c1 = new AbortController();
    const c2 = new AbortController();
    const a = s.decode(DECODE_INPUT(), c1.signal);
    const b = s.decode(DECODE_INPUT(), c2.signal);
    c1.abort();
    c2.abort();
    w.reply({ id: w.requests()[0]!.id, ok: true, value: NODE });
    expect(await a).toEqual(err('aborted'));
    expect(await b).toEqual(err('aborted'));
    expect(w.requests().length).toBe(1);
  });

  it('サイトを閉じると待ち行列を空にし、世代を worker へ伝え、古い要求は処理を始めない', async () => {
    const w = fakeWorker();
    const s = new NodeDecoderService(() => w.worker, 1);
    const signal = new AbortController().signal;
    const a = s.decode(DECODE_INPUT(), signal);
    const b = s.decode(DECODE_INPUT(), signal);
    const firstRequest = w.requests()[0]!;
    s.clearQueue();
    expect(await b).toEqual(err('aborted'));
    expect(w.posted.some((p) => (p.message as WorkerGeneration).setGeneration === 1)).toBe(true);
    const handled = handleWorkerRequest(firstRequest, 1);
    expect(handled.response).toEqual({ id: firstRequest.id, ok: false, stale: true });
    w.reply(handled.response);
    expect(await a).toEqual(err('aborted'));
  });

  it('worker が落ちたら invalid で返して作り直す', async () => {
    const workers: ReturnType<typeof fakeWorker>[] = [];
    const s = new NodeDecoderService(() => {
      const w = fakeWorker();
      workers.push(w);
      return w.worker;
    }, 1);
    const a = s.decode(DECODE_INPUT(), new AbortController().signal);
    workers[0]!.crash();
    expect(await a).toEqual(err('invalid'));
    expect(workers.length).toBe(2);
    expect(workers[0]!.worker.terminate).toHaveBeenCalled();
    s.dispose();
    expect(workers[1]!.worker.terminate).toHaveBeenCalled();
  });
});

describe('UT-298 worker の数は min(4, max(1, hardwareConcurrency − 2))', () => {
  it('順に 1・1・2・4・4・4', () => {
    expect([1, 3, 4, 6, 7, 16].map(decoderPoolSize)).toEqual([1, 1, 2, 4, 4, 4]);
  });
});

describe('UT-299 復号の入力は ArrayBuffer を transfer し、結果を要求に対応づける', () => {
  it('逆の順の応答でも自分の結果で解決し、階層の塊も同じ列で worker へ渡る', async () => {
    const workers: ReturnType<typeof fakeWorker>[] = [];
    const s = new NodeDecoderService(() => {
      const w = fakeWorker();
      workers.push(w);
      return w.worker;
    }, 2);
    const signal = new AbortController().signal;
    const bytes = new Uint8Array(4);
    const mask = new Uint8Array(1);
    const a = s.decode({ ...DECODE_INPUT(), bytes, mask }, signal);
    const b = s.decode(DECODE_INPUT(), signal);
    const c = s.parseHierarchy(new Uint8Array(22), 'r', false, signal);
    const firstPost = workers[0]!.posted.find((p) => 'task' in p.message)!;
    expect(firstPost.transfer).toEqual([bytes.buffer, mask.buffer]);
    const nodeA = { ...NODE, points: 1 };
    const nodeB = { ...NODE, points: 2 };
    workers[1]!.reply({ id: workers[1]!.requests()[0]!.id, ok: true, value: nodeB });
    expect(await b).toEqual(ok(nodeB));
    workers[0]!.reply({ id: workers[0]!.requests()[0]!.id, ok: true, value: nodeA });
    expect(await a).toEqual(ok(nodeA));
    const third = [...workers[0]!.requests(), ...workers[1]!.requests()].find((r) => r.task.type === 'hierarchy')!;
    expect(third.task).toMatchObject({ type: 'hierarchy', rootName: 'r' });
    const chunk = { nodes: [], proxies: [] };
    (workers[0]!.requests().includes(third) ? workers[0]! : workers[1]!).reply({ id: third.id, ok: true, value: chunk });
    expect(await c).toEqual(ok(chunk));
  });
});

describe('UT-300 取り消した復号は worker へ渡らず、worker の失敗で列が止まらない', () => {
  it('取り消した要求は postMessage されず aborted。error の要求は失敗で返り、次の要求が処理される', async () => {
    const workers: ReturnType<typeof fakeWorker>[] = [];
    const s = new NodeDecoderService(() => {
      const w = fakeWorker();
      workers.push(w);
      return w.worker;
    }, 1);
    const live = new AbortController().signal;
    const cancelled = new AbortController();
    const running = s.decode(DECODE_INPUT(), live);
    const dropped = s.decode(DECODE_INPUT(), cancelled.signal);
    const next = s.decode(DECODE_INPUT(), live);
    cancelled.abort();
    workers[0]!.reply({ id: workers[0]!.requests()[0]!.id, ok: true, value: NODE });
    expect(await running).toEqual(ok(NODE));
    expect(await dropped).toEqual(err('aborted'));
    expect(workers[0]!.requests().length).toBe(2);
    workers[0]!.crash();
    expect(await next).toEqual(err('invalid'));
    const after = s.decode(DECODE_INPUT(), live);
    const replacement = workers[1]!;
    expect(replacement.requests().length).toBe(1);
    replacement.reply({ id: replacement.requests()[0]!.id, ok: true, value: NODE });
    expect(await after).toEqual(ok(NODE));
  });
});

describe('UT-W81 hardwareConcurrency が無いときの既定', () => {
  it('入口は無いとき 2 で求め、worker が 1 個以上 4 個以下', () => {
    const config = readFileSync(join(process.cwd(), 'src/renderer/app.config.ts'), 'utf8');
    expect(config).toContain('decoderPoolSize(navigator.hardwareConcurrency || 2)');
    const absent = undefined as number | undefined;
    const n = decoderPoolSize(absent || 2);
    expect(n).toBeGreaterThanOrEqual(1);
    expect(n).toBeLessThanOrEqual(4);
  });
});

describe('UT-1792 NodeDecoderService.decode は色を作らずに位置・nodeMin・indices を返せる', () => {
  /** 下位 16 ビットだけの位置(上位の語は 0)と色の 0 の点を並べる(rgb は読まない)。 */
  const bytesOf = (points: readonly (readonly [number, number, number])[]): Uint8Array => {
    const n = points.length;
    const buf = new Uint8Array(n * 24);
    const view = new DataView(buf.buffer);
    points.forEach(([x, y, z], i) => {
      let word = 0n;
      for (let b = 0n; b < 16n; b++) {
        word |= BigInt((x >>> Number(b)) & 1) << (3n * b);
        word |= BigInt((y >>> Number(b)) & 1) << (3n * b + 1n);
        word |= BigInt((z >>> Number(b)) & 1) << (3n * b + 2n);
      }
      view.setBigUint64(i * 16 + 8, word, true);
    });
    return buf;
  };

  it('マスク [0, 1, 0] の 3 点は位置 2 点・indices [0, 2]・色の配列なしで、位置は倍精度の nodeMin からの相対', async () => {
    const w = fakeWorker();
    const s = new NodeDecoderService(() => w.worker, 1);
    // nodeMin(倍精度の大きな座標)。位置は nodeMin からの単精度の相対になり、桁を落とさない。
    const origin = [1_234_567.25, 7_654_321.5, 12.125] as const;
    const offset = [1_234_567, 7_654_321, 12] as const;
    const pending = s.decode(
      { points: 3, bytes: bytesOf([[1, 2, 3], [4, 5, 6], [7, 8, 9]]), mask: Uint8Array.from([0, 1, 0]), attributes: [{ name: 'position', size: 12 }, { name: 'rgb', size: 6 }], scale: [1, 1, 1], offset, origin, colorDivisor: 1, colors: false },
      new AbortController().signal,
    );
    const request = w.requests()[0]!;
    const { response, transfer } = handleWorkerRequest(request, 0);
    w.reply(response);
    const result = await pending;
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const node = result.value;
    expect(node.points).toBe(2);
    expect([...node.positions]).toEqual([1 - 0.25, 2 - 0.5, 3 - 0.125, 7 - 0.25, 8 - 0.5, 9 - 0.125]);
    expect(node.indices).toEqual(Uint32Array.from([0, 2]));
    expect(node.colors.length).toBe(0);
    // 位置と番号のバッファを転送する(同じバッファを 2 回挙げない)。
    expect(transfer).toContain(node.positions.buffer);
    expect(transfer).toContain(node.indices!.buffer);
  });

  it('マスクが無ければ indices は null', () => {
    const { response } = handleWorkerRequest({ id: 1, generation: 0, task: { type: 'decode', input: { ...DECODE_INPUT(), points: 1, bytes: bytesOf([[1, 1, 1]]), attributes: [{ name: 'position', size: 12 }, { name: 'rgb', size: 6 }], colors: false } } }, 0);
    expect(response.ok && 'positions' in response.value ? response.value.indices : 'x').toBeNull();
  });
});
