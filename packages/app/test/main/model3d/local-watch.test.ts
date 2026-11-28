// local-watch.ts(詳細設計 §14.3.2・§14.3.6、機能設計 §13.3.6・§13.6.2)。
import { EventEmitter } from 'node:events';
import { mkdirSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import * as fsp from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { realFs, type LocalFs } from '../../../src/main/model3d/local-files.ts';
import { instanceKey } from '../../../src/main/model3d/local-paths.ts';
import type { LocalStorageProvider } from '../../../src/main/model3d/local-storage.ts';
import type { PowerMonitorLike, WatchFn, WatcherLike } from '../../../src/main/model3d/local-watch.ts';
import type { PlacementScope, StorageChange } from '../../../src/main/model3d/storage-provider.ts';
import { SCOPE, itemInput, makeStorage, placementInput, useTmp, uuid } from './local-helpers.ts';

const tmp = useTmp();
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const recordPath = (root: string, siteId: number, id: string): string => join(root, 'placements', instanceKey(SCOPE.instanceUrl), 'records', String(siteId), `${id}.json`);
const catalogPath = (root: string): string => join(root, 'library', 'catalog.json');

/** fs.watch の偽: 事象を出さず、試験が error を出せる。close を数える。 */
class FakeWatcher extends EventEmitter {
  closed = false;
  close(): void {
    this.closed = true;
  }
}
function fakeWatch(): { readonly watch: WatchFn; readonly calls: { path: string; recursive: boolean; watcher: FakeWatcher }[] } {
  const calls: { path: string; recursive: boolean; watcher: FakeWatcher }[] = [];
  const watch: WatchFn = (path, options) => {
    const watcher = new FakeWatcher();
    calls.push({ path, recursive: options.recursive, watcher });
    return watcher as unknown as WatcherLike;
  };
  return { watch, calls };
}
/** powerMonitor の偽(on と removeListener だけを使う)。 */
const fakePowerMonitor = (): { readonly pm: PowerMonitorLike; readonly emitter: EventEmitter } => {
  const emitter = new EventEmitter();
  const pm = {
    on: (event: string, listener: () => void) => {
      emitter.on(event, listener);
      return pm;
    },
    removeListener: (event: string, listener: () => void) => {
      emitter.removeListener(event, listener);
      return pm;
    },
  } as unknown as PowerMonitorLike;
  return { pm, emitter };
};

function collect(): { readonly changes: StorageChange[]; readonly listener: (c: StorageChange) => void } {
  const changes: StorageChange[] = [];
  return { changes, listener: (c) => void changes.push(c) };
}

const byArea = (cs: StorageChange[]): StorageChange[] => [...cs].sort((a, b) => a.area.localeCompare(b.area));
const settle = (s: LocalStorageProvider): Promise<void> => s.watcher.settled();
const useInterval = (): void => void vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
const realWait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe('local-watch', () => {
  it('UT-1266 外の書き手の変更は監視が止まっていても 5 秒以内に知らせる', async () => {
    useInterval();
    const root = join(tmp(), 'model3d');
    const fw = fakeWatch();
    const s = await makeStorage(root, { watch: fw.watch });
    const rec = await s.putPlacement(SCOPE, null, placementInput(), null, null);
    const item = await s.putItem(null, itemInput(), null, 'C', null);
    const c = collect();
    s.watch(SCOPE, c.listener);
    s.watch('library', c.listener);
    await settle(s);
    // 外の書き手
    writeFileSync(recordPath(root, 7, rec.id), readFileSync(recordPath(root, 7, rec.id), 'utf8').replace('"T"', '"external"'));
    writeFileSync(catalogPath(root), readFileSync(catalogPath(root), 'utf8').replace('"I"', '"external"'));
    await vi.advanceTimersByTimeAsync(4999);
    await settle(s);
    expect(c.changes).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await settle(s);
    expect(c.changes).toContainEqual({ area: 'placements', scope: SCOPE, ids: [rec.id] });
    expect(c.changes).toContainEqual({ area: 'library', ids: [item.id] });
    await s.dispose();
  });

  it('UT-1267 自分の書き込みの後の版は監視と照合のどちらからも知らせない', async () => {
    useInterval();
    const root = join(tmp(), 'model3d');
    const s = await makeStorage(root);
    const c = collect();
    s.watch(SCOPE, c.listener);
    s.watch('library', c.listener);
    await settle(s);
    const rec = await s.putPlacement(SCOPE, null, placementInput(), null, null);
    await s.putItem(null, itemInput(), null, 'C', null);
    const updated = await s.putPlacement(SCOPE, rec.id, placementInput({ title: 'T2' }), rec.version, null);
    await realWait(200);
    await settle(s);
    await vi.advanceTimersByTimeAsync(10_000);
    await settle(s);
    await realWait(100);
    await settle(s);
    expect(c.changes).toEqual([]);
    // 外から同じ記録を書き換える
    const path = recordPath(root, 7, rec.id);
    writeFileSync(path, readFileSync(path, 'utf8').replace('"T2"', '"outside"'));
    for (let i = 0; i < 50 && c.changes.length === 0; i += 1) {
      await realWait(20);
      await settle(s);
    }
    await vi.advanceTimersByTimeAsync(5000);
    await settle(s);
    expect(c.changes.length).toBeGreaterThan(0);
    expect(c.changes.every((x) => x.area === 'placements' && x.ids !== null && x.ids.length === 1 && x.ids[0] === updated.id)).toBe(true);
    await s.dispose();
  });

  it('UT-1268 監視の失敗とスリープからの復帰で掛け直して全件の照合を知らせる', async () => {
    useInterval();
    const root = join(tmp(), 'model3d');
    const fw = fakeWatch();
    const power = fakePowerMonitor();
    const s = await makeStorage(root, { watch: fw.watch, powerMonitor: power.pm });
    const c = collect();
    s.watch(SCOPE, c.listener);
    s.watch('library', c.listener);
    await settle(s);
    expect(fw.calls).toHaveLength(2);
    // a. 監視の error
    for (const call of [...fw.calls]) call.watcher.emit('error', new Error('gone'));
    expect(fw.calls).toHaveLength(4);
    expect(fw.calls.slice(0, 2).every((x) => x.watcher.closed)).toBe(true);
    expect(fw.calls.slice(2).map((x) => x.path)).toEqual(fw.calls.slice(0, 2).map((x) => x.path));
    expect(byArea(c.changes)).toEqual([
      { area: 'library', ids: null },
      { area: 'placements', scope: SCOPE, ids: null },
    ]);
    // b. スリープからの復帰
    c.changes.length = 0;
    power.emitter.emit('resume');
    expect(byArea(c.changes)).toEqual([
      { area: 'library', ids: null },
      { area: 'placements', scope: SCOPE, ids: null },
    ]);
    await s.dispose();
    expect(power.emitter.listenerCount('resume')).toBe(0);
  });

  it('UT-1269 監視は開いているサイトの records と library だけに再帰なしで掛け、止めると外れる', async () => {
    useInterval();
    const root = join(tmp(), 'model3d');
    const fw = fakeWatch();
    const s = await makeStorage(root, { watch: fw.watch });
    const s1: PlacementScope = { ...SCOPE, siteId: 1 };
    const s2: PlacementScope = { ...SCOPE, siteId: 2 };
    const other = await s.putPlacement(s2, null, placementInput(), null, null);
    const c = collect();
    const stopA = s.watch(s1, c.listener);
    const stopB = s.watch('library', c.listener);
    await settle(s);
    expect(fw.calls.map((x) => [x.path, x.recursive]).sort()).toEqual([
      [join(realpathSync(root), 'placements', instanceKey(SCOPE.instanceUrl), 'records', '1'), false],
      [join(realpathSync(root), 'library'), false],
    ].sort());
    const path = recordPath(root, 2, other.id);
    writeFileSync(path, readFileSync(path, 'utf8').replace('"T"', '"x"'));
    await vi.advanceTimersByTimeAsync(5000);
    await settle(s);
    expect(c.changes).toEqual([]);
    stopA();
    stopB();
    expect(fw.calls.every((x) => x.watcher.closed)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(5000);
    expect(c.changes).toEqual([]);
    expect(s.watcher.size).toBe(0);
  });

  it('UT-W820 local-watch の照合の絞りと抑止の分岐', async () => {
    useInterval();
    const root = join(tmp(), 'model3d');
    const reads: string[] = [];
    const fs: LocalFs = {
      ...realFs,
      readFile: (async (p: string, o?: unknown) => {
        reads.push(String(p));
        return fsp.readFile(p, o as never);
      }) as LocalFs['readFile'],
    };
    const fw = fakeWatch();
    const s = await makeStorage(root, { watch: fw.watch, fs });
    const a = await s.putPlacement(SCOPE, null, placementInput(), null, null);
    const b = await s.putPlacement(SCOPE, null, placementInput(), null, null);
    const c = collect();
    s.watch(SCOPE, c.listener);
    await settle(s);
    const tick = async (): Promise<void> => {
      reads.length = 0;
      await vi.advanceTimersByTimeAsync(5000);
      await settle(s);
    };
    // 1. 大きさも mtimeNs も同じなら読まない
    await tick();
    expect(reads.filter((p) => p.includes('/records/'))).toEqual([]);
    expect(c.changes).toEqual([]);
    // mtimeNs だけ違う: 読むが版が同じなので知らせない
    const pa = recordPath(root, 7, a.id);
    const st = statSync(pa);
    utimesSync(pa, st.atime, new Date(st.mtimeMs + 3000));
    await tick();
    expect(reads).toEqual([pa]);
    expect(c.changes).toEqual([]);
    // 2. ファイルが増えた・消えた
    const added = uuid();
    writeFileSync(recordPath(root, 7, added), readFileSync(pa));
    await tick();
    expect(c.changes).toEqual([{ area: 'placements', scope: SCOPE, ids: [added] }]);
    c.changes.length = 0;
    rmSync(recordPath(root, 7, b.id));
    await tick();
    expect(c.changes).toEqual([{ area: 'placements', scope: SCOPE, ids: [b.id] }]);
    c.changes.length = 0;
    // 自分の削除は知らせない
    const list = await s.listPlacements(SCOPE);
    await s.removePlacement(SCOPE, added as never, list.records.find((r) => r.id === added)!.version);
    await tick();
    expect(c.changes).toEqual([]);
    // 3. 自分の版と同じなら知らせず、その後に外が書いた違う版は知らせる
    const mine = await s.putPlacement(SCOPE, a.id, placementInput({ title: 'mine' }), (await s.getPlacement(SCOPE, a.id)).version, null);
    await tick();
    expect(c.changes).toEqual([]);
    writeFileSync(pa, readFileSync(pa, 'utf8').replace('"mine"', '"theirs"'));
    await tick();
    expect(c.changes).toEqual([{ area: 'placements', scope: SCOPE, ids: [mine.id] }]);
    // ライブラリ: 自分の書き込みは知らせず、読めない目録は全件
    const lc = collect();
    s.watch('library', lc.listener);
    await settle(s);
    await s.putItem(null, itemInput(), null, 'C', null);
    await tick();
    expect(lc.changes).toEqual([]);
    mkdirSync(join(root, 'library'), { recursive: true });
    writeFileSync(catalogPath(root), '{broken');
    await tick();
    expect(lc.changes).toEqual([{ area: 'library', ids: null }]);
    await s.dispose();
  });
});
