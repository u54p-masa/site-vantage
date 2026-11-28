// ローカルの保存先の変更の知らせ(詳細設計 §14.3.6、機能設計 §13.3.6・§13.6.2)。
// 開いているサイトの records/<サイト ID>/ と library/ に再帰なしの fs.watch を掛け、加えて 5 秒ごとに版を前回と照合する。自分の書き込みの後の版は知らせない。
import type { FSWatcher } from 'node:fs';
import { join } from 'node:path';
import type { PowerMonitor } from 'electron';
import { itemVersionOf, parseCatalog, recordIdOfFileName } from './local-catalog.ts';
import { isErrno, sha256Hex, type LocalFs } from './local-files.ts';
import type { LocalPaths } from './local-paths.ts';
import { isSiteDocName, type PlacementScope, type RecordId, type SiteDocName, type StorageChange } from './storage-provider.ts';

/** サイトの文書のファイル名 site-<名前>.json から名前(SITE_DOCS のキーでなければ null。詳細設計 §18.2.3)。 */
const siteDocOfFileName = (name: string): SiteDocName | null => {
  const m = /^site-(.+)\.json$/.exec(name);
  return m !== null && isSiteDocName(m[1]) ? m[1] : null;
};

/** 照合の間隔(機能設計 §13.6.2 のローカルの期限)。 */
export const WATCH_INTERVAL_MS = 5000;
/** 自分の書き込みの版を鍵ごとに覚える数(続けて書いた途中の版を拾っても知らせない)。 */
const OWN_VERSIONS_KEPT = 4;

export type WatcherLike = Pick<FSWatcher, 'close' | 'on'>;
/** fs.watch の形(試験で差し替える)。 */
export type WatchFn = (path: string, options: { readonly recursive: false; readonly persistent: false }, listener: (event: string, filename: string | null) => void) => WatcherLike;
export type PowerMonitorLike = Pick<PowerMonitor, 'on' | 'removeListener'>;

interface FileSnap {
  readonly size: bigint;
  readonly mtimeNs: bigint;
  readonly version: string;
}

interface Subscription {
  readonly target: { readonly kind: 'placements'; readonly scope: PlacementScope; readonly dir: string } | { readonly kind: 'library'; readonly dir: string };
  readonly listener: (change: StorageChange) => void;
  watcher: WatcherLike | null;
  /** 配置: ID → 版。ライブラリ: 目録の 1 件(鍵 '')。 */
  snapshot: Map<string, FileSnap> | null;
  /** ライブラリ: アイテムの ID → アイテムの版。 */
  items: Map<string, string>;
  checking: Promise<void> | null;
  again: boolean;
  stopped: boolean;
}

export class LocalWatch {
  readonly #paths: LocalPaths;
  readonly #fs: Pick<LocalFs, 'readdir' | 'stat' | 'readFile' | 'mkdir'>;
  readonly #watch: WatchFn;
  readonly #powerMonitor: PowerMonitorLike | null;
  readonly #subs = new Set<Subscription>();
  /** 根からの相対パス → 自分が書いた版(消したなら null)。 */
  readonly #own = new Map<string, (string | null)[]>();
  readonly #starting = new Set<Promise<void>>();
  #timer: ReturnType<typeof setInterval> | null = null;
  readonly #onResume = (): void => {
    for (const sub of this.#subs) this.#emitAll(sub);
  };

  constructor(paths: LocalPaths, fs: Pick<LocalFs, 'readdir' | 'stat' | 'readFile' | 'mkdir'>, watch: WatchFn, powerMonitor: PowerMonitorLike | null) {
    this.#paths = paths;
    this.#fs = fs;
    this.#watch = watch;
    this.#powerMonitor = powerMonitor;
    powerMonitor?.on('resume', this.#onResume);
  }

  /** 見ている数(試験と storageStats が読む)。 */
  get size(): number {
    return this.#subs.size;
  }

  /** 自分の書き込みの後の版を覚える(§14.3.2)。path は記録か目録の絶対パス、version は消したなら null。 */
  noteOwn(path: string, version: string | null): void {
    const key = this.#paths.relativeOf(path);
    const list = this.#own.get(key) ?? [];
    list.push(version);
    if (list.length > OWN_VERSIONS_KEPT) list.shift();
    this.#own.set(key, list);
  }

  #isOwn(path: string, version: string | null): boolean {
    return this.#own.get(this.#paths.relativeOf(path))?.includes(version) ?? false;
  }

  watch(target: PlacementScope | 'library', listener: (change: StorageChange) => void): () => void {
    const dir = target === 'library' ? this.#paths.libraryDir : this.#paths.recordsDir(target);
    const sub: Subscription = {
      target: target === 'library' ? { kind: 'library', dir } : { kind: 'placements', scope: target, dir },
      listener,
      watcher: null,
      snapshot: null,
      items: new Map(),
      checking: null,
      again: false,
      stopped: false,
    };
    this.#subs.add(sub);
    const starting = this.#start(sub);
    this.#starting.add(starting);
    void starting.finally(() => this.#starting.delete(starting));
    this.#timer ??= setInterval(() => {
      for (const s of this.#subs) this.#requestCheck(s);
    }, WATCH_INTERVAL_MS);
    return () => this.#stop(sub);
  }

  /** 始めかけ・照合中のものがすべて終わるまで待つ(試験と dispose が使う)。 */
  async settled(): Promise<void> {
    for (;;) {
      const pending = [...this.#starting, ...[...this.#subs].map((s) => s.checking).filter((p): p is Promise<void> => p !== null)];
      if (pending.length === 0) return;
      await Promise.allSettled(pending);
    }
  }

  async dispose(): Promise<void> {
    for (const sub of [...this.#subs]) this.#stop(sub);
    this.#powerMonitor?.removeListener('resume', this.#onResume);
    await Promise.allSettled([...this.#starting]);
  }

  async #start(sub: Subscription): Promise<void> {
    try {
      await this.#paths.guard(sub.target.dir);
      await this.#fs.mkdir(sub.target.dir, { recursive: true });
    } catch {
      // 置き場の中のリンクなどで作れないときは監視を掛けず、照合だけで見る。
    }
    if (sub.stopped) return;
    this.#arm(sub);
    // 始めの版を覚える(知らせない)。
    this.#requestCheck(sub);
  }

  #arm(sub: Subscription): void {
    try {
      const watcher = this.#watch(sub.target.dir, { recursive: false, persistent: false }, () => this.#requestCheck(sub));
      watcher.on('error', () => this.#onWatchError(sub, watcher));
      sub.watcher = watcher;
    } catch {
      sub.watcher = null;
    }
  }

  /** 監視の error: 掛け直して全件の照合を知らせる。 */
  #onWatchError(sub: Subscription, watcher: WatcherLike): void {
    if (sub.stopped || sub.watcher !== watcher) return;
    try {
      watcher.close();
    } catch {
      // 閉じられなくても掛け直す。
    }
    sub.watcher = null;
    this.#arm(sub);
    this.#emitAll(sub);
  }

  #emitAll(sub: Subscription): void {
    if (sub.stopped) return;
    sub.listener(sub.target.kind === 'library' ? { area: 'library', ids: null } : { area: 'placements', scope: sub.target.scope, ids: null });
  }

  #stop(sub: Subscription): void {
    if (sub.stopped) return;
    sub.stopped = true;
    this.#subs.delete(sub);
    try {
      sub.watcher?.close();
    } catch {
      // 閉じる失敗は捨てる。
    }
    sub.watcher = null;
    if (this.#subs.size === 0 && this.#timer !== null) {
      clearInterval(this.#timer);
      this.#timer = null;
    }
  }

  /** 照合は 1 本に保ち、走っている間の要求は終わった後に 1 回だけ行う。 */
  #requestCheck(sub: Subscription): void {
    if (sub.stopped) return;
    if (sub.checking !== null) {
      sub.again = true;
      return;
    }
    sub.checking = (async () => {
      do {
        sub.again = false;
        try {
          if (sub.target.kind === 'library') await this.#checkLibrary(sub, sub.target.dir);
          else await this.#checkPlacements(sub, sub.target.scope, sub.target.dir);
        } catch {
          // 照合の失敗は次の照合でやり直す。
        }
      } while (sub.again && !sub.stopped);
      sub.checking = null;
    })();
  }

  async #snapOf(path: string, prev: FileSnap | undefined): Promise<FileSnap | null> {
    let st;
    try {
      st = await this.#fs.stat(path, { bigint: true });
    } catch (e) {
      if (isErrno(e, 'ENOENT', 'ENOTDIR')) return null;
      throw e;
    }
    if (!st.isFile()) return null;
    // 大きさと mtimeNs が同じなら読まない(§14.3.6)。
    if (prev !== undefined && prev.size === st.size && prev.mtimeNs === st.mtimeNs) return prev;
    const bytes = await this.#fs.readFile(path);
    return { size: st.size, mtimeNs: st.mtimeNs, version: sha256Hex(bytes) };
  }

  async #checkPlacements(sub: Subscription, scope: PlacementScope, dir: string): Promise<void> {
    let names: string[];
    try {
      names = await this.#fs.readdir(dir);
    } catch (e) {
      if (!isErrno(e, 'ENOENT', 'ENOTDIR')) throw e;
      names = [];
    }
    const prev = sub.snapshot;
    const next = new Map<string, FileSnap>();
    const changed: RecordId[] = [];
    const docs: SiteDocName[] = [];
    for (const name of names) {
      // サイトの文書は配置と同じ照合で版を覚え、{area: 'siteDoc'} で分けて知らせる。鍵はファイル名(配置の ID と重ならない)。
      const doc = siteDocOfFileName(name);
      if (doc !== null) {
        const path = join(dir, name);
        const before = prev?.get(name);
        const snap = await this.#snapOf(path, before);
        if (snap === null) continue;
        next.set(name, snap);
        if (prev !== null && before?.version !== snap.version && !this.#isOwn(path, snap.version)) docs.push(doc);
        continue;
      }
      const id = recordIdOfFileName(name);
      if (id === null) continue;
      const path = join(dir, name);
      const before = prev?.get(id);
      const snap = await this.#snapOf(path, before);
      if (snap === null) continue;
      next.set(id, snap);
      if (prev === null || before?.version === snap.version || this.#isOwn(path, snap.version)) continue;
      changed.push(id);
    }
    if (prev !== null) {
      for (const key of prev.keys()) {
        if (next.has(key)) continue;
        const doc = siteDocOfFileName(key);
        if (doc !== null) {
          if (!this.#isOwn(join(dir, key), null)) docs.push(doc);
        } else if (!this.#isOwn(join(dir, `${key}.json`), null)) changed.push(key as RecordId);
      }
    }
    if (sub.stopped) return;
    sub.snapshot = next;
    if (changed.length > 0) sub.listener({ area: 'placements', scope, ids: changed });
    for (const name of docs) sub.listener({ area: 'siteDoc', scope, name });
  }

  async #checkLibrary(sub: Subscription, _dir: string): Promise<void> {
    const path = this.#paths.catalogFile;
    const prev = sub.snapshot?.get('');
    const snap = await this.#snapOf(path, prev);
    const first = sub.snapshot === null;
    const changedVersion = (prev?.version ?? null) !== (snap?.version ?? null);
    if (sub.stopped) return;
    sub.snapshot = new Map(snap === null ? [] : [['', snap]]);
    if (!changedVersion && !first) return;
    // 目録のアイテムごとの版を求め、変わった ID を知らせる。目録が読めない・アイテムの違いが無いときは全件(ids: null)。
    const bytes = snap === null ? null : await this.#fs.readFile(path).catch(() => null);
    const parsed = parseCatalog(bytes);
    const items = new Map<string, string>();
    if (parsed.kind === 'ok') for (const e of parsed.catalog.entries) if (e.id !== null) items.set(e.id, itemVersionOf(e.raw));
    const before = sub.items;
    sub.items = items;
    if (first || this.#isOwn(path, snap?.version ?? null)) return;
    const ids: RecordId[] = [];
    for (const [id, v] of items) if (before.get(id) !== v) ids.push(id as RecordId);
    for (const id of before.keys()) if (!items.has(id)) ids.push(id as RecordId);
    sub.listener({ area: 'library', ids: parsed.kind === 'ok' && ids.length > 0 ? ids : null });
  }
}
