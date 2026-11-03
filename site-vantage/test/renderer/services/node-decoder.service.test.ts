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
