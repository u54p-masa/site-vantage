// plate-store.ts(詳細設計 §16.8.6・§16.8.1)。UT-1906 は plate-db-worker.ts を esbuild で一時のフォルダへ束ね、実際の worker thread で流す。
// 他は handleDbMessage を同じスレッドで流す偽の worker(DbWorkerPort の形だけを持つ)で確かめる。
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { build } from 'esbuild';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createDbState, handleDbMessage, type DbRequest } from '../../../src/main/plates/plate-db-core.ts';
import { PlateStore, type DbWorkerPort, type StoreFileSystem } from '../../../src/main/plates/plate-store.ts';
import { ALL_FILTER } from '../../../src/main/plates/plate-query.ts';
import { cluster, commitInput, dbFile, groupDef, INSTANCE_ID, INSTANCE_URL, simpleCluster, SITE_ID, useTmp } from './plate-fixture.ts';
import type { PlateQueried, RecordDetail } from '../../../src/shared/plate-api.ts';

const tmp = useTmp();
const ROOM = groupDef('room-sign');
const SITE = { instanceId: INSTANCE_ID, instanceUrl: INSTANCE_URL, siteId: SITE_ID };
const OTHER_INSTANCE = '99999999-2222-4333-8444-555555555555';
const query = { filter: ALL_FILTER, sort: 'updated' as const, offset: 0, limit: 500 };

/** 同じスレッドで handleDbMessage を流す偽の worker。drop に入れた op には応えない。 */
class InProcessWorker extends EventEmitter implements DbWorkerPort {
  readonly state = createDbState();
  readonly drop = new Set<string>();
  terminated = 0;
  postMessage(message: DbRequest): void {
    setImmediate(() => {
      if (this.drop.has(message.op)) return;
      handleDbMessage(this.state, structuredClone(message), (reply) => this.emit('message', structuredClone(reply)));
    });
  }
  async terminate(): Promise<number> {
    this.terminated++;
    return 0;
  }
}

describe('UT-1906 PlateStore は要求を受けた順に流し、worker の例外では待ちを全部 dbWrite にして作り直す', () => {
  let buildDir = '';
  let workerFile = '';
  const workers: Worker[] = [];
  beforeAll(async () => {
    buildDir = mkdtempSync(join(tmpdir(), 'sv-plate-worker-'));
    workerFile = join(buildDir, 'plate-db-worker.mjs');
    await build({ entryPoints: [join(process.cwd(), 'src/main/plates/plate-db-worker.ts')], outfile: workerFile, bundle: true, platform: 'node', target: 'node24', format: 'esm', external: ['node:sqlite'], logLevel: 'silent' });
  });
  afterAll(async () => {
    for (const w of workers) await w.terminate();
    rmSync(buildDir, { recursive: true, force: true });
  });

  it('実際の worker thread で順・落ちたときの待ち・作り直し・exportRows の塊', async () => {
    const d = tmp();
    const store = new PlateStore({
      userData: d,
      createWorker: () => {
        const w = new Worker(workerFile);
        workers.push(w);
        return w;
      },
    });
    expect(await store.openSite(SITE)).toEqual({ ok: true, value: { exists: false } });
    const seed = simpleCluster('room-sign', [0.5, 0.5, 1.5], ['SEED'], 's');
    expect(await store.commit(commitInput([seed.cluster], seed.crops, [ROOM]))).toMatchObject({ ok: true, value: { newRecords: 1 } });
    const first = (await store.query(query)) as { ok: true; value: PlateQueried };
    const id = first.value.rows[0]!.id;

    // 3 つを続けて送る。
    const order: string[] = [];
    const next = simpleCluster('room-sign', [10.5, 0.5, 1.5], ['NEXT'], 'n', { imageBase: 50 });
    const p1 = store.commit(commitInput([next.cluster], next.crops, [ROOM])).then((r) => (order.push('commit'), r));
    const p2 = store.update({ id, expectedUpdatedAt: first.value.rows[0]!.updatedAt, change: { op: 'confirm' } }).then((r) => (order.push('update'), r));
    const p3 = store.query(query).then((r) => (order.push('query'), r));
    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
    expect(order).toEqual(['commit', 'update', 'query']);
    expect(r1).toMatchObject({ ok: true, value: { newRecords: 1 } });
    expect((r2 as { ok: true; value: RecordDetail }).value.review).toBe('confirmed');
    expect((r3 as { ok: true; value: PlateQueried }).value.total).toBe(2);

    // worker を落とす通知を差し込む。
    const q1 = store.query(query);
    const q2 = store.get(id);
    workers[0]!.emit('error', new Error('boom'));
    expect(await q1).toEqual({ ok: false, error: { kind: 'storage', reason: 'dbWrite' } });
    expect(await q2).toEqual({ ok: false, error: { kind: 'storage', reason: 'dbWrite' } });

    // 次の要求は作り直した worker で、サイトを開き直してから通る。
    const again = await store.query(query);
    expect(workers).toHaveLength(2);
    expect(again).toMatchObject({ ok: true, value: { total: 2 } });

    // exportRows で 2,500 行。
    const many = Array.from({ length: 2500 }, (_, i) => cluster('room-sign', [i * 3 + 100.5, 0.5, 1.5], []));
    expect(await store.commit(commitInput(many, {}, [ROOM]))).toMatchObject({ ok: true, value: { newRecords: 2500 } });
    const chunks: number[] = [];
    const exported = await store.exportRows({ target: { ...ALL_FILTER, word: '' }, sort: 'updated' }, (rows) => chunks.push(rows.length));
    expect(chunks).toEqual([1000, 1000, 502]);
    expect(exported).toEqual({ ok: true, value: { rows: 2502 } });
    await store.shutdown();
  });
});

describe('UT-1907 サイトを閉じると接続を閉じ、インスタンスの削除はフォルダを消し、消せなければ次の起動で消す', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const storeOf = (d: string, fs?: StoreFileSystem): { store: PlateStore; worker: () => InProcessWorker } => {
    let w: InProcessWorker | null = null;
    const store = new PlateStore({ userData: d, createWorker: () => (w = new InProcessWorker()), ...(fs === undefined ? {} : { fs }) });
    return { store, worker: () => w! };
  };

  it('a 書いた後に閉じると -wal が空になり接続が無い', async () => {
    const d = tmp();
    const { store, worker } = storeOf(d);
    await store.openSite(SITE);
    const p = simpleCluster('room-sign', [0.5, 0.5, 1.5], ['A'], 'a');
    await store.commit(commitInput([p.cluster], p.crops, [ROOM]));
    expect(statSync(`${dbFile(d)}-wal`).size).toBeGreaterThan(0);
    expect(await store.closeSite()).toEqual({ ok: true, value: undefined });
    const wal = `${dbFile(d)}-wal`;
    expect(!existsSync(wal) || statSync(wal).size === 0).toBe(true);
    expect(worker().state.db).toBeNull();
    expect(await store.stats()).toEqual({ ok: true, value: null });
  });

  it('b インスタンスを削除するとそのフォルダが無く、他のインスタンスは残る', async () => {
    const d = tmp();
    const { store, worker } = storeOf(d);
    await store.openSite({ ...SITE, instanceId: OTHER_INSTANCE });
    const p = simpleCluster('room-sign', [0.5, 0.5, 1.5], ['A'], 'a');
    await store.commit(commitInput([p.cluster], p.crops, [ROOM]));
    await store.openSite(SITE);
    await store.commit(commitInput([p.cluster], p.crops, [ROOM]));
    expect(await store.removeInstance(INSTANCE_ID)).toEqual({ ok: true, value: undefined });
    expect(worker().state.site).toBeNull();
    expect(existsSync(join(d, 'plates', 'db', INSTANCE_ID))).toBe(false);
    expect(existsSync(join(d, 'plates', 'db', `${INSTANCE_ID}.removed`))).toBe(false);
    expect(existsSync(join(d, 'plates', 'db', OTHER_INSTANCE, '42.sqlite'))).toBe(true);
    expect(await store.removeInstance('../x')).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
  });

  it('c フォルダの rm を一度失敗させると印が残り、起動の片付けでフォルダと印が消える', async () => {
    const d = tmp();
    const real = await import('node:fs/promises');
    let failOnce = true;
    const fs: StoreFileSystem = {
      mkdir: (p) => real.mkdir(p, { recursive: true }),
      writeFile: (p, data) => real.writeFile(p, data),
      rm: async (p) => {
        if (failOnce) {
          failOnce = false;
          throw new Error('EBUSY');
        }
        await real.rm(p, { recursive: true, force: true });
      },
      readdir: (p) => real.readdir(p),
    };
    const { store } = storeOf(d, fs);
    await store.openSite(SITE);
    const p = simpleCluster('room-sign', [0.5, 0.5, 1.5], ['A'], 'a');
    await store.commit(commitInput([p.cluster], p.crops, [ROOM]));
    expect(await store.removeInstance(INSTANCE_ID)).toMatchObject({ ok: true });
    expect(existsSync(join(d, 'plates', 'db', `${INSTANCE_ID}.removed`))).toBe(true);
    expect(existsSync(join(d, 'plates', 'db', INSTANCE_ID))).toBe(true);
    const next = storeOf(d).store;
    await next.sweepRemoved();
    expect(existsSync(join(d, 'plates', 'db', INSTANCE_ID))).toBe(false);
    expect(existsSync(join(d, 'plates', 'db', `${INSTANCE_ID}.removed`))).toBe(false);
  });

  it('d アプリの終了で close の応答が無ければ 2 秒で terminate する', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const d = tmp();
    const { store, worker } = storeOf(d);
    await store.openSite(SITE);
    worker().drop.add('close');
    const done = store.shutdown();
    await vi.advanceTimersByTimeAsync(1999);
    expect(worker().terminated).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    await done;
    expect(worker().terminated).toBe(1);
  });

  it('close に応えれば待たずに terminate し、worker の無い終了は何もしない', async () => {
    const d = tmp();
    const { store, worker } = storeOf(d);
    await store.shutdown();
    await store.openSite(SITE);
    await store.shutdown();
    expect(worker().terminated).toBe(1);
  });
});

describe('UT-W1048 plate-store.ts の分岐', () => {
  it('worker の作成の失敗・送れない・知らない id の応答・exportRows の途中の失敗', async () => {
    const d = tmp();
    const failing = new PlateStore({
      userData: d,
      createWorker: () => {
        throw new Error('spawn');
      },
    });
    expect(await failing.query(query)).toEqual({ ok: false, error: { kind: 'storage', reason: 'dbWrite' } });

    class BrokenPost extends InProcessWorker {
      override postMessage(): void {
        throw new Error('DataCloneError');
      }
    }
    const broken = new PlateStore({ userData: d, createWorker: () => new BrokenPost() });
    expect(await broken.stats()).toEqual({ ok: false, error: { kind: 'storage', reason: 'dbWrite' } });

    let w: InProcessWorker | null = null;
    const store = new PlateStore({ userData: d, createWorker: () => (w = new InProcessWorker()) });
    await store.openSite(SITE);
    w!.emit('message', { id: 9999, ok: true, value: 1 });
    w!.emit('message', { id: 9999, chunk: [] });
    w!.emit('message', 'noise');
    expect(await store.stats()).toEqual({ ok: true, value: null });
    expect(await store.failNextDbWrite('dbFull')).toEqual({ ok: true, value: undefined });
    const p = simpleCluster('room-sign', [0.5, 0.5, 1.5], ['A'], 'a');
    expect(await store.commit(commitInput([p.cluster], p.crops, [ROOM]))).toEqual({ ok: false, error: { kind: 'storage', reason: 'dbFull' } });
    expect(await store.commit(commitInput([p.cluster], p.crops, [ROOM]))).toMatchObject({ ok: true });
    expect(await store.get('none')).toEqual({ ok: false, error: { kind: 'notFound' } });
    const q = (await store.query(query)) as { ok: true; value: PlateQueried };
    const detail = (await store.get(q.value.rows[0]!.id)) as { ok: true; value: RecordDetail };
    const image = await store.image(detail.value.readings[0]!.id, 'crop');
    expect(image.ok && [...image.value]).toEqual([0xff, 0xd8, 1, 100, 0xff, 0xd9]);
    expect(await store.delete({ groupId: 'none' })).toEqual({ ok: true, value: { deleted: 0 } });

    // exportRows の途中で worker が落ちる。
    const chunks: number[] = [];
    const exporting = store.exportRows({ target: 'all', sort: 'updated' }, (rows) => {
      chunks.push(rows.length);
      w!.emit('exit', 1);
    });
    expect(await exporting).toEqual({ ok: false, error: { kind: 'storage', reason: 'dbWrite' } });
    expect(chunks).toEqual([1]);
    // 落ちた後の古い worker の通知は捨てる。
    const old = w!;
    expect(await store.closeSite()).toEqual({ ok: true, value: undefined });
    old.emit('message', { id: 1, ok: true, value: null });
    old.emit('error', new Error('late'));
    // 開いていない worker の閉じは送らない。
    expect(await new PlateStore({ userData: d, createWorker: () => new InProcessWorker() }).closeSite()).toEqual({ ok: true, value: undefined });
  });

  it('置き場の作成の失敗・印が残っているのにフォルダが無い・印でないファイル', async () => {
    const d = tmp();
    const fail: StoreFileSystem = {
      mkdir: async () => {
        throw new Error('EACCES');
      },
      writeFile: async () => undefined,
      rm: async () => undefined,
      readdir: async () => [],
    };
    const store = new PlateStore({ userData: d, createWorker: () => new InProcessWorker(), fs: fail });
    expect(await store.removeInstance(INSTANCE_ID)).toEqual({ ok: false, error: { kind: 'storage', reason: 'dbWrite' } });

    const root = join(d, 'plates', 'db');
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, `${INSTANCE_ID}.removed`), '');
    writeFileSync(join(root, 'note.txt'), '');
    await new PlateStore({ userData: d, createWorker: () => new InProcessWorker() }).sweepRemoved();
    expect(existsSync(join(root, `${INSTANCE_ID}.removed`))).toBe(false);
    expect(existsSync(join(root, 'note.txt'))).toBe(true);

    // 片付けの失敗は次の起動に回す。
    writeFileSync(join(root, `${INSTANCE_ID}.removed`), '');
    const rmFails: StoreFileSystem = { ...fail, rm: async () => Promise.reject(new Error('EBUSY')), readdir: async () => [`${INSTANCE_ID}.removed`] };
    await new PlateStore({ userData: d, createWorker: () => new InProcessWorker(), fs: rmFails }).sweepRemoved();
    expect(existsSync(join(root, `${INSTANCE_ID}.removed`))).toBe(true);
    // 置き場の無い片付けは何もしない。
    await new PlateStore({ userData: tmp(), createWorker: () => new InProcessWorker() }).sweepRemoved();
  });
});
