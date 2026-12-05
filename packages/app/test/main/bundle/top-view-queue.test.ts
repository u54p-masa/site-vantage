// 上面図を作る順と結果の持ち方(詳細設計 §76.2.1)。host と prepare は代役。test-unit/top-view.yml の UT-9836〜UT-9838。
import { describe, expect, it } from 'vitest';
import type { TopViewFromWorker, TopViewWorkerData } from '../../../src/main/bundle/reader/top-view-host.ts';
import { TopViewQueue } from '../../../src/main/bundle/reader/top-view-queue.ts';
import { topViewYaml } from '../../../src/main/bundle/reader/top-view.ts';

const data = (position: number): TopViewWorkerData => ({ metadataText: `m${position}`, hierarchyBytes: new Uint8Array([position]), octreePath: `/w/d${position}-octree.bin`, floorZ: position });
const DONE: TopViewFromWorker = { t: 'done', png: new Uint8Array([0x89, 1, 2]), resolution: 0.05, origin: [-1.5, 2, 0] };

/** 外から結果を決める build の代役。 */
class FakeHost {
  readonly built: TopViewWorkerData[] = [];
  readonly #waiting: ((outcome: TopViewFromWorker) => void)[] = [];
  stopped = false;
  shutdowns = 0;
  #release: (() => void) | null = null;
  /** shutdown を外から終えるまで待たせる。 */
  holdShutdown = false;

  build(d: TopViewWorkerData): Promise<TopViewFromWorker> {
    if (this.stopped) return Promise.resolve({ t: 'failed' });
    this.built.push(d);
    return new Promise((resolve) => this.#waiting.push(resolve));
  }

  /** 最も古い build を終える。 */
  answer(outcome: TopViewFromWorker): void {
    this.#waiting.shift()!(outcome);
  }

  shutdown(): Promise<void> {
    this.stopped = true;
    this.shutdowns++;
    // 走っている build は止めた worker の exit で failed になる(TopViewHost と同じ)。
    for (const w of this.#waiting.splice(0)) w({ t: 'failed' });
    if (!this.holdShutdown) return Promise.resolve();
    return new Promise((resolve) => (this.#release = resolve));
  }

  releaseShutdown(): void {
    this.#release?.();
  }
}

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

function make(positions: readonly number[], prepare: (position: number) => Promise<TopViewWorkerData | null> = async (p) => data(p)) {
  const host = new FakeHost();
  const failed: [number, string][] = [];
  const prepared: number[] = [];
  const queue = new TopViewQueue({
    positions,
    prepare: (p) => {
      prepared.push(p);
      return prepare(p);
    },
    host,
    failed: (p, reason) => failed.push([p, reason]),
  });
  return { host, failed, prepared, queue };
}

describe('UT-9836 TopViewQueue は位置の順に 1 つずつ作り、start を 2 度呼んでも 1 度だけ作る', () => {
  it('UT-9836 0 が終わるまで 2 の build を呼ばない', async () => {
    const { host, queue, prepared } = make([0, 2]);
    expect(prepared).toEqual([]);
    queue.start();
    queue.start();
    await tick();
    expect(host.built).toEqual([data(0)]);
    expect(prepared).toEqual([0]);
    host.answer(DONE);
    await tick();
    expect(host.built).toEqual([data(0), data(2)]);
    host.answer({ t: 'empty' });
    await tick();
    expect(prepared).toEqual([0, 2]);
    expect(host.built).toHaveLength(2);
    expect(await queue.get(0)).not.toBeNull();
    expect(await queue.get(2)).toBeNull();
  });

  it('UT-9836 start の前に頼んだ get も、作り終えてから答える。列に無い位置は null', async () => {
    const { host, queue } = make([0]);
    const early = queue.get(0);
    expect(await queue.get(1)).toBeNull();
    queue.start();
    await tick();
    host.answer(DONE);
    expect(await early).not.toBeNull();
  });
});

describe('UT-9837 get は done なら PNG と topViewYaml の UTF-8、empty・failed・prepare の失敗は null で記録の理由を渡し、prepare の null は記録しない', () => {
  it('UT-9837 a done', async () => {
    const { host, queue, failed } = make([0]);
    queue.start();
    await tick();
    host.answer(DONE);
    const files = await queue.get(0);
    expect(files).toEqual({ png: DONE.t === 'done' ? DONE.png : null, yaml: new TextEncoder().encode(topViewYaml(0.05, [-1.5, 2, 0])) });
    expect(new TextDecoder().decode(files!.yaml)).toBe('resolution: 0.05\norigin: [-1.5, 2, 0]\n');
    // 同じ位置は何度頼んでも同じ結果(作り直さない)。
    expect(await queue.get(0)).toBe(files);
    expect(host.built).toHaveLength(1);
    expect(failed).toEqual([]);
  });

  it.each<[TopViewFromWorker, string]>([
    [{ t: 'empty' }, 'empty'],
    [{ t: 'failed' }, 'failed'],
  ])('UT-9837 b %j は null で failed(0, %s)', async (outcome, reason) => {
    const { host, queue, failed } = make([0]);
    queue.start();
    await tick();
    host.answer(outcome);
    expect(await queue.get(0)).toBeNull();
    expect(failed).toEqual([[0, reason]]);
  });

  it('UT-9837 c prepare が投げたら cloud。次の位置は作る', async () => {
    const { host, queue, failed } = make([0, 2], async (p) => {
      if (p === 0) throw new Error('解凍の失敗');
      return data(p);
    });
    queue.start();
    expect(await queue.get(0)).toBeNull();
    expect(failed).toEqual([[0, 'cloud']]);
    await tick();
    expect(host.built).toEqual([data(2)]);
  });

  it('UT-9837 d prepare が null なら記録せず null で、build を呼ばない', async () => {
    const { host, queue, failed } = make([0], async () => null);
    queue.start();
    expect(await queue.get(0)).toBeNull();
    expect(failed).toEqual([]);
    expect(host.built).toEqual([]);
  });
});

describe('UT-9838 shutdown の後は残りを作らず get が null で、failed を呼ばない。作っている途中の prepare を待たず、host の shutdown だけを待つ', () => {
  it('UT-9838 a 作っている途中で止める', async () => {
    const { host, queue, failed, prepared } = make([0, 2]);
    queue.start();
    await tick();
    const pending = queue.get(0);
    const later = queue.get(2);
    await queue.shutdown();
    expect(host.shutdowns).toBe(1);
    expect(await pending).toBeNull();
    expect(await later).toBeNull();
    await tick();
    expect(prepared).toEqual([0]);
    expect(host.built).toHaveLength(1);
    expect(failed).toEqual([]);
    expect(await queue.get(2)).toBeNull();
  });

  it('UT-9838 b 解凍を待っている prepare を待たずに終え、後で prepare が投げても記録しない', async () => {
    let reject!: (error: unknown) => void;
    const { host, queue, failed } = make([0], () => new Promise((_resolve, rej) => (reject = rej)));
    queue.start();
    await tick();
    const pending = queue.get(0);
    await queue.shutdown();
    expect(await pending).toBeNull();
    reject(new Error('閉じた'));
    await tick();
    expect(failed).toEqual([]);
    expect(host.built).toEqual([]);
  });

  it('UT-9838 c host の shutdown が終わるまで返らない。start の前に止めたら何も作らない', async () => {
    const { host, queue, prepared } = make([0]);
    host.holdShutdown = true;
    let done = false;
    const stopping = queue.shutdown().then(() => (done = true));
    await tick();
    expect(done).toBe(false);
    host.releaseShutdown();
    await stopping;
    queue.start();
    await tick();
    expect(prepared).toEqual([]);
    expect(await queue.get(0)).toBeNull();
  });
});

describe('UT-9972 failed が投げても処理されない拒否にせず、次の位置へ進む(詳細設計 §76.2.1)', () => {
  it('UT-9972 empty と cloud の知らせで投げる', async () => {
    const rejections: unknown[] = [];
    const onRejection = (reason: unknown): void => void rejections.push(reason);
    process.on('unhandledRejection', onRejection);
    try {
      const host = new FakeHost();
      const calls: [number, string][] = [];
      const queue = new TopViewQueue({
        positions: [0, 1, 2],
        prepare: async (p) => {
          if (p === 1) throw new Error('解凍の失敗');
          return data(p);
        },
        host,
        failed: (p, reason) => {
          calls.push([p, reason]);
          throw new Error('知らせの失敗');
        },
      });
      queue.start();
      await tick();
      host.answer({ t: 'empty' });
      await tick();
      await tick();
      host.answer(DONE);
      expect(await queue.get(0)).toBeNull();
      expect(await queue.get(1)).toBeNull();
      expect(await queue.get(2)).not.toBeNull();
      await tick();
      await tick();
      expect(calls).toEqual([[0, 'empty'], [1, 'cloud']]);
      expect(rejections).toEqual([]);
    } finally {
      process.off('unhandledRejection', onRejection);
    }
  });
});
