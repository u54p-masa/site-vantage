// cache-service.ts(詳細設計 §8.1・§8.4・§8.5・§8.6.2)。仕事は偽の runJob で差し替え、記録は実物の DiskCache(一時フォルダ)に書く。
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cloudKey, panoKey } from '../../../src/main/cache/cache-key.ts';
import { CacheService, type CacheHost } from '../../../src/main/cache/cache-service.ts';
import type { PinJobContext } from '../../../src/main/cache/pin-job.ts';
import { LEDGER_BROKEN_FILE, LEDGER_FILE, newPin, type PinRecord, serializeLedger } from '../../../src/main/cache/pin-ledger.ts';
import { SettingsStore } from '../../../src/main/settings-store.ts';
import type { PinSource } from '../../../src/main/site-session.ts';
import type { CacheView } from '../../../src/shared/cache-api.ts';
import type { PinState } from '../../../src/shared/cache-api.ts';
import { useTmp } from '../helpers.ts';

const tmp = useTmp();
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const GB = 1_000_000_000;
const INSTANCE = 'inst-a';

/** 呼ばれるたびに止まる偽の仕事。 */
function heldJobs() {
  const runs: { ctx: PinJobContext; release: () => void; aborted: () => boolean }[] = [];
  const runJob = (ctx: PinJobContext): Promise<void> =>
    new Promise<void>((resolve, reject) => {
      runs.push({ ctx, release: resolve, aborted: () => ctx.signal.aborted });
      ctx.signal.addEventListener('abort', () => reject(new Error('aborted')));
    });
  return { runs, runJob };
}

const flush = async (): Promise<void> => {
  // 実ファイルの読み書きを待つ。
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 5));
};

interface HostState {
  loggedIn: boolean;
  offline: boolean;
}

/** 仕事のセッションは close だけを使う(仕事は偽物)。 */
const source = (): PinSource => ({ close: () => undefined }) as unknown as PinSource;

function makeService(dir: string, over: { runJob?: (ctx: PinJobContext) => Promise<void>; pins?: PinRecord[]; host?: Partial<HostState> } = {}) {
  if (over.pins !== undefined) {
    mkdirSync(join(dir, 'cache'), { recursive: true });
    writeFileSync(join(dir, 'cache', LEDGER_FILE), serializeLedger(over.pins));
  }
  const settings = new SettingsStore(dir);
  const sent: CacheView[] = [];
  const state: HostState = { loggedIn: true, offline: false, ...over.host };
  const svc = new CacheService({ dir: join(dir, 'cache'), settings, now: () => Date.now(), send: (v) => void sent.push(v), ...(over.runJob === undefined ? {} : { runJob: over.runJob }) });
  const host: CacheHost = {
    instanceName: () => 'Inst',
    loggedIn: () => state.loggedIn,
    offline: () => state.offline,
    openSource: () => source(),
    siteBody: () => new Uint8Array(0),
  };
  svc.bind(host);
  return { svc, settings, sent, state };
}

const pinOf = (id: string, siteId: number, state: PinState, over: Partial<PinRecord> = {}): PinRecord => ({ ...newPin(id, INSTANCE, siteId, `site${siteId}`, false), state, ...over });

/** 仕事の中で両側へ記録を 1 つずつ書く。 */
async function writeRecords(ctx: PinJobContext, size = 10): Promise<void> {
  const bytes = new Uint8Array(size).fill(7);
  const sha = createHash('sha256').update(bytes).digest('hex');
  const ck = cloudKey({ instanceId: ctx.pin.instanceId, siteId: ctx.pin.siteId, datasetId: 1, version: 'v', layer: 'cloud', file: 'octree', offset: 0, size });
  const pk = panoKey({ instanceId: ctx.pin.instanceId, siteId: ctx.pin.siteId, datasetId: 1, path: 'pano/1.nvr', etag: null, size });
  for (const [cache, key] of [[ctx.caches.cloud, ck], [ctx.caches.pano, pk]] as const) {
    const w = await cache.beginWrite(key, ctx.pin.id);
    await w.write(bytes);
    await w.commit({ length: size, sha256: sha });
  }
}

describe('UT-540 仕事はアプリ全体で 1 件ずつ、受けた順に行う', () => {
  it('A・B・C の順で、走るのは常に 1 件', async () => {
    const jobs = heldJobs();
    const { svc } = makeService(tmp(), { runJob: jobs.runJob, pins: [pinOf('c', 3, 'done')] });
    await svc.ready;
    const a = await svc.createPin(INSTANCE, 1, 's1', false);
    const b = await svc.createPin(INSTANCE, 2, 's2', false);
    await svc.check('c');
    await flush();
    expect(jobs.runs.map((r) => r.ctx.pin.id)).toEqual([a]);
    expect(svc.pin(b)!.state).toBe('queued');
    expect(svc.pin('c')!.state).toBe('done');
    jobs.runs[0]!.release();
    await flush();
    expect(jobs.runs.map((r) => r.ctx.pin.id)).toEqual([a, b]);
    jobs.runs[1]!.release();
    await flush();
    expect(jobs.runs.map((r) => [r.ctx.pin.id, r.ctx.mode])).toEqual([
      [a, 'fetch'],
      [b, 'fetch'],
      ['c', 'check'],
    ]);
    expect(svc.pin('c')!.state).toBe('checking');
  });
});

describe('UT-541 cache:changed は 250 ms より短い間隔では送らず、最後の値を送る', () => {
  it('0 ms に 1 回、250 ms に 1 回', async () => {
    const { svc, sent } = makeService(tmp());
    await svc.ready;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    await svc.clear('cloud');
    expect(sent).toHaveLength(1);
    vi.advanceTimersByTime(100);
    await svc.clear('cloud');
    vi.advanceTimersByTime(100);
    await svc.clear('pano');
    vi.advanceTimersByTime(49);
    expect(sent).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sent).toHaveLength(2);
    vi.advanceTimersByTime(1000);
    expect(sent).toHaveLength(2);
  });
});

describe('UT-542 CacheView の形', () => {
  it('側ごとのキーと行の項目', async () => {
    const short = { neededBytes: 1, availableBytes: 0, recommendedBytes: 2, recommendedGb: 1 };
    const diff = { added: { count: 1, bytes: 1 }, changed: { count: 0, bytes: 0, oldBytes: 0 }, removed: { count: 0, bytes: 0 }, refetchBytes: 1, removeBytes: 0 };
    const pins = [
      pinOf('s', 2, 'shortage', { shortage: { cloud: short, pano: short } }),
      pinOf('d', 3, 'diff', { diff: { cloud: diff, pano: diff }, datasets: [{ datasetId: 9, version: 'V', hierarchyDigest: 'H', transformSha: 'a'.repeat(64), metadataSha: 'b'.repeat(64), visibilityMetadataSha: null, gridmap: null, bytes: 1, complete: true }] }),
    ];
    const jobs = heldJobs();
    const { svc } = makeService(tmp(), { runJob: jobs.runJob, pins });
    await svc.ready;
    await svc.createPin(INSTANCE, 1, 's1', true);
    await flush();
    jobs.runs[0]!.ctx.pin.state = 'fetching';
    const view = svc.view();
    for (const side of [view.cloud, view.pano]) expect(Object.keys(side).sort()).toEqual(['indexReset', 'limitGb', 'pinnedEstimateBytes', 'pinnedUsedBytes', 'usedBytes', 'writeFailure']);
    expect(view.pins).toHaveLength(3);
    for (const row of view.pins) {
      for (const k of ['id', 'siteName', 'instanceName', 'loggedIn', 'includePois', 'state', 'estimateBytes', 'progress', 'diff', 'reason']) expect(row).toHaveProperty(k);
      expect(Object.keys(row.estimateBytes).sort()).toEqual(['cloud', 'pano']);
      expect(Object.keys(row.progress).sort()).toEqual(['cloud', 'doneBytes', 'doneCount', 'pano', 'totalCount']);
      for (const side of [row.progress.cloud, row.progress.pano]) expect(Object.keys(side).sort()).toEqual(['doneBytes', 'doneCount', 'estimateBytes', 'totalCount']);
      expect(row.progress.cloud.estimateBytes).toBe(row.estimateBytes.cloud);
      expect(row.progress.pano.estimateBytes).toBe(row.estimateBytes.pano);
      const text = JSON.stringify(row);
      for (const bad of ['datasetId', 'version', 'hierarchyDigest', 'storage_file_path', 'etag', '"kind"']) expect(text).not.toContain(bad);
    }
    expect(view.pins.find((p) => p.id === 's')!.shortage).toEqual({ cloud: short, pano: short });
    expect(view.pins.find((p) => p.state === 'fetching')!).toMatchObject({ includePois: true, instanceName: 'Inst', loggedIn: true });
  });
});

describe('UT-543 起動時に上限がその側の PIN の合計より小さければ合計以上で最小の選択肢へ上げて保存する', () => {
  it.each<[string, { cloud: number; pano: number }, { cloud: number; pano: number }, boolean]>([
    ['a. 点群 12×10^9', { cloud: 12 * GB, pano: 0 }, { cloud: 20, pano: 1 }, true],
    ['b. 点群 600×10^9', { cloud: 600 * GB, pano: 0 }, { cloud: 500, pano: 1 }, true],
    ['c. パノラマ写真 1×10^9', { cloud: 0, pano: GB }, { cloud: 10, pano: 1 }, false],
    ['d. パノラマ写真 1.2×10^9', { cloud: 0, pano: 1.2 * GB }, { cloud: 10, pano: 2 }, true],
  ])('%s', async (_n, estimateBytes, limits, written) => {
    const dir = tmp();
    const { svc, settings } = makeService(dir, { pins: [pinOf('p', 1, 'done', { estimateBytes })] });
    await svc.ready;
    expect(settings.settings.cacheLimits).toEqual(limits);
    expect(existsSync(join(dir, 'settings.json'))).toBe(written);
    if (written) expect(new SettingsStore(dir).settings.cacheLimits).toEqual(limits);
  });
});

describe('UT-582 読めない台帳は退避して PIN 無しで始め、記録は PIN していない記録として残す', () => {
  it.each([
    ['a. 壊れた JSON', '{bad'],
    ['b. version 2', JSON.stringify({ version: 2, pins: [] })],
  ])('%s', async (_n, broken) => {
    const dir = tmp();
    const first = makeService(dir, { runJob: async (ctx) => writeRecords(ctx) });
    await first.svc.ready;
    await first.svc.createPin(INSTANCE, 1, 's1', false);
    await flush();
    expect(first.svc.view().cloud.pinnedUsedBytes).toBe(10);
    await first.svc.close();
    const ledger = join(dir, 'cache', LEDGER_FILE);
    writeFileSync(ledger, broken);
    const second = makeService(dir);
    await second.svc.ready;
    expect(existsSync(ledger)).toBe(false);
    expect(readFileSync(join(dir, 'cache', LEDGER_BROKEN_FILE), 'utf8')).toBe(broken);
    const view = second.svc.view();
    expect(view.pins).toEqual([]);
    expect([view.cloud.usedBytes, view.pano.usedBytes]).toEqual([10, 10]);
    expect([view.cloud.pinnedUsedBytes, view.pano.pinnedUsedBytes]).toEqual([0, 0]);
    // もう一度壊すと退避は新しい中身に置き換わり、1 つだけ。
    await second.svc.close();
    writeFileSync(ledger, '{again');
    const third = makeService(dir);
    await third.svc.ready;
    expect(readFileSync(join(dir, 'cache', LEDGER_BROKEN_FILE), 'utf8')).toBe('{again');
  });
});

describe('UT-526 cache:cancel-pin と cache:unpin', () => {
  it('a. 待機中・見積もり中・取得中の取り消しは中断', async () => {
    const pins = [pinOf('q', 1, 'done'), pinOf('e', 2, 'done'), pinOf('f', 3, 'done')];
    const { svc } = makeService(tmp(), { pins });
    await svc.ready;
    const states: PinState[] = ['queued', 'estimating', 'fetching'];
    for (const [i, id] of ['q', 'e', 'f'].entries()) {
      svc.pin(id)!.state = states[i]!;
      await svc.cancel(id);
      expect(svc.pin(id)!.state).toBe('stopped');
    }
  });
  it('b. 確認中の取り消しは確認の前の状態へ戻る', async () => {
    const jobs = heldJobs();
    const { svc } = makeService(tmp(), { runJob: jobs.runJob, pins: [pinOf('d', 1, 'done'), pinOf('x', 2, 'diff')] });
    await svc.ready;
    await svc.check('d');
    await flush();
    expect(svc.pin('d')!.state).toBe('checking');
    await svc.cancel('d');
    expect(jobs.runs[0]!.aborted()).toBe(true);
    expect(svc.pin('d')!.state).toBe('done');
    await flush();
    await svc.check('x');
    await flush();
    expect(svc.pin('x')!.state).toBe('checking');
    await svc.cancel('x');
    expect(svc.pin('x')!.state).toBe('diff');
  });
  it('c. 解除は行を消し、記録を両側で PIN していない記録に戻し、仕事を止めて追い出す', async () => {
    const dir = tmp();
    let ctxOf: PinJobContext | null = null;
    const { svc, settings } = makeService(dir, {
      runJob: (ctx) => {
        ctxOf = ctx;
        return writeRecords(ctx).then(() => new Promise<void>((_r, reject) => ctx.signal.addEventListener('abort', () => reject(new Error('aborted')))));
      },
      pins: [pinOf('done', 2, 'done'), pinOf('short', 3, 'shortage')],
    });
    await svc.ready;
    const fetching = await svc.createPin(INSTANCE, 1, 's1', false);
    await flush();
    expect(svc.view().cloud.pinnedUsedBytes).toBe(10);
    await svc.unpin(fetching);
    expect(ctxOf!.signal.aborted).toBe(true);
    expect(svc.pin(fetching)).toBeUndefined();
    const view = svc.view();
    expect([view.cloud.usedBytes, view.pano.usedBytes]).toEqual([10, 10]);
    expect([view.cloud.pinnedUsedBytes, view.pano.pinnedUsedBytes]).toEqual([0, 0]);
    await svc.unpin('done');
    await svc.unpin('short');
    expect(svc.view().pins).toEqual([]);
    // 上限 0 の側は解除の後の追い出しで PIN していない記録が消える。
    settings.patch({ cacheLimits: { pano: 0 } });
    await svc.applyLimits();
    expect(svc.view().pano.usedBytes).toBe(0);
    expect(svc.view().cloud.usedBytes).toBe(10);
  });
});

describe('UT-544 キャッシュが無効の種類は読まず書かず、残っている記録を消す', () => {
  it('上限 0 で記録が消え、表示へ渡す DiskCache が null', async () => {
    const { svc, settings } = makeService(tmp());
    await svc.ready;
    const cache = svc.cloudCache()!;
    const bytes = new Uint8Array(5);
    expect(await cache.put(cloudKey({ instanceId: INSTANCE, siteId: 1, datasetId: 1, version: 'v', layer: 'cloud', file: 'octree', offset: 0, size: 5 }), bytes)).toBe(true);
    expect(svc.view().cloud.usedBytes).toBe(5);
    settings.patch({ cacheLimits: { cloud: 0 } });
    await svc.applyLimits();
    expect(svc.view().cloud.usedBytes).toBe(0);
    expect(svc.cloudCache()).toBeNull();
    expect(await cache.put(cloudKey({ instanceId: INSTANCE, siteId: 1, datasetId: 1, version: 'v', layer: 'cloud', file: 'octree', offset: 5, size: 5 }), bytes)).toBe(false);
  });
});

describe('UT-545 インスタンスの削除はそのインスタンスの仕事を止めて列から外し、両側の記録と台帳の行を消す', () => {
  it('A の仕事を止め、B が次に走る', async () => {
    const runs: PinJobContext[] = [];
    const { svc } = makeService(tmp(), {
      runJob: (ctx) => {
        runs.push(ctx);
        return writeRecords(ctx).then(() => new Promise<void>((resolve, reject) => ctx.signal.addEventListener('abort', () => reject(new Error('aborted')))));
      },
    });
    await svc.ready;
    const a1 = await svc.createPin(INSTANCE, 1, 's1', false);
    const b = await svc.createPin('inst-b', 2, 's2', false);
    const a2 = await svc.createPin(INSTANCE, 3, 's3', false);
    await flush();
    expect(runs.map((r) => r.pin.id)).toEqual([a1]);
    await svc.removeInstance(INSTANCE);
    await flush();
    expect(runs[0]!.signal.aborted).toBe(true);
    expect(runs.map((r) => r.pin.id)).toEqual([a1, b]);
    expect(svc.pin(a1)).toBeUndefined();
    expect(svc.pin(a2)).toBeUndefined();
    expect(svc.pins.map((p) => p.id)).toEqual([b]);
    // A の記録は両側から消え、B の記録だけが残る。
    const view = svc.view();
    expect([view.cloud.usedBytes, view.pano.usedBytes]).toEqual([10, 10]);
  });
});

describe('UT-546 終了の時に仕事を止めて索引と台帳を書き切り、次の起動で中断になる', () => {
  it('作り直すと中断で、書き終えた記録が残る', async () => {
    const dir = tmp();
    let ctxOf: PinJobContext | null = null;
    const first = makeService(dir, {
      runJob: (ctx) => {
        ctxOf = ctx;
        ctx.pin.state = 'fetching';
        return writeRecords(ctx).then(() => new Promise<void>((_r, reject) => ctx.signal.addEventListener('abort', () => reject(new Error('aborted')))));
      },
    });
    await first.svc.ready;
    const id = await first.svc.createPin(INSTANCE, 1, 's1', false);
    await flush();
    await first.svc.close();
    expect(ctxOf!.signal.aborted).toBe(true);
    expect(existsSync(join(dir, 'cache', LEDGER_FILE))).toBe(true);
    expect(existsSync(join(dir, 'cache', 'cloud', 'index.json'))).toBe(true);
    const second = makeService(dir);
    await second.svc.ready;
    expect(second.svc.pin(id)!.state).toBe('stopped');
    expect(second.svc.view().cloud.pinnedUsedBytes).toBe(10);
    expect(second.svc.view().pano.pinnedUsedBytes).toBe(10);
  });
});

describe('UT-W205 仕事の状態遷移で受けない操作の組の分岐', () => {
  const STATES: PinState[] = ['queued', 'estimating', 'fetching', 'done', 'checking', 'diff', 'stopped', 'shortage'];
  const accepts = {
    resume: ['stopped', 'shortage', 'diff'],
    check: ['done', 'diff'],
    cancel: ['queued', 'estimating', 'fetching', 'checking'],
  } as const;
  const after = {
    resume: () => 'queued',
    check: () => 'checking',
    cancel: (s: PinState) => (s === 'checking' ? 'diff' : 'stopped'),
  } as const;
  for (const op of ['resume', 'check', 'cancel', 'unpin'] as const) {
    it.each(STATES)(`${op} を %s に呼ぶ`, async (state) => {
      const jobs = heldJobs();
      const { svc } = makeService(tmp(), { runJob: jobs.runJob, pins: [pinOf('p', 1, 'done')] });
      await svc.ready;
      const pin = svc.pin('p')!;
      pin.state = state;
      pin.checkFrom = state === 'checking' ? 'diff' : null;
      const call = op === 'resume' ? svc.resume('p') : op === 'check' ? svc.check('p') : op === 'cancel' ? svc.cancel('p') : svc.unpin('p');
      if (op === 'unpin') {
        await call;
        expect(svc.pin('p')).toBeUndefined();
        return;
      }
      if (!(accepts[op] as readonly PinState[]).includes(state)) {
        await expect(call).rejects.toMatchObject({ kind: 'invalidArgument' });
        expect(pin.state).toBe(state);
        return;
      }
      await call;
      expect(pin.state).toBe(after[op](state));
    });
  }
  it.each<PinState>(['done', 'diff'])('%s の行のファイルの欠けは中断', async (state) => {
    const { svc } = makeService(tmp(), { pins: [pinOf('p', 1, state)] });
    await svc.ready;
    const store = svc.offlineStore(svc.pin('p')!);
    expect(await store.read(cloudKey({ instanceId: INSTANCE, siteId: 1, datasetId: 1, version: 'v', layer: 'cloud', file: 'octree', offset: 0, size: 1 }))).toBeNull();
    expect(svc.pin('p')).toMatchObject({ state: 'stopped', reason: 'fileMissing' });
  });
});

describe('UT-7015 サイト単位のキャッシュの削除で、そのサイトの簡易物理の索引も消す(詳細設計 §65.5.3)', () => {
  it('removeSite が (i1, 7) で 1 回呼ばれる', async () => {
    const dir = tmp();
    const physicsIndex = { removeSite: vi.fn(), removeInstance: vi.fn() };
    const svc = new CacheService({ dir: join(dir, 'cache'), settings: new SettingsStore(dir), send: () => undefined, physicsIndex });
    await svc.ready;
    await svc.deleteScope({ instanceId: 'i1', siteId: 7, keepPins: true });
    expect(physicsIndex.removeSite).toHaveBeenCalledTimes(1);
    expect(physicsIndex.removeSite).toHaveBeenCalledWith('i1', 7);
    expect(physicsIndex.removeInstance).not.toHaveBeenCalled();
  });
});
