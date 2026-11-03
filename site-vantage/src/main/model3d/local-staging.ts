// 準備の置き場・操作の控え・移しの控え・回収(詳細設計 §14.3.5、機能設計 §13.3.5・§13.3.8)。
// .staging/<操作 ID>/ に準備したファイルと控え op.json を置く。控えの状態は preparing → publishing → (moving →) done。
import { randomUUID } from 'node:crypto';
import type { FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import { MODEL3D_LIMITS } from '../../shared/model3d-api.ts';
import { itemFileNames, itemVersionOf, parseCatalog, parseRecord, recordFileNames, recordIdOfFileName, findEntry } from './local-catalog.ts';
import { isErrno, readIfExists, sha256Hex, type LocalFiles } from './local-files.ts';
import { assertFileName, assertOperationId, convertedNameOf, isLocalRecordId, normalizeScopeUrl, type LocalPaths } from './local-paths.ts';
import {
  InvalidArgumentError,
  OPERATION_TTL_MS,
  StorageError,
  type Area,
  type FileRole,
  type FileWriter,
  type OperationState,
  type RecordId,
  SITE_DOCS,
  type SiteDocName,
} from './storage-provider.ts';

export const CONTROL_FILE = 'op.json';
/** 回収の走査で譲る間隔(項目の数)。 */
export const RECOVER_YIELD_EVERY = 1000;

export type AreaControl =
  | { readonly kind: 'placements'; readonly instanceUrl: string; readonly siteId: number }
  | { readonly kind: 'results'; readonly instanceUrl: string; readonly siteId: number }
  | { readonly kind: 'siteDoc'; readonly instanceUrl: string; readonly siteId: number; readonly name: SiteDocName }
  | { readonly kind: 'library' };
export interface StagedFile {
  readonly role: FileRole;
  readonly name: string;
}
/** 準備のファイル(控えの中の名前)から記録の置き場(根からの相対)への移し。 */
export interface Move {
  readonly from: string;
  readonly to: string;
}
export interface DoneResult {
  readonly id: string;
  readonly version: string;
  readonly catalogVersion?: string;
  readonly categoryCreated?: boolean;
}

export type Control =
  | { readonly state: 'preparing'; readonly at: number; readonly area: AreaControl | null; readonly files: readonly StagedFile[] }
  | {
      readonly state: 'publishing';
      readonly at: number;
      readonly area: AreaControl | null;
      readonly files: readonly StagedFile[];
      readonly id: string;
      readonly moves: readonly Move[];
      readonly removes: readonly string[];
      readonly recordVersion: string;
    }
  | {
      readonly state: 'moving';
      readonly at: number;
      readonly area: AreaControl | null;
      readonly files: readonly StagedFile[];
      readonly id: string;
      readonly moves: readonly Move[];
      readonly removes: readonly string[];
      readonly result: DoneResult;
    }
  | { readonly state: 'done'; readonly at: number; readonly id: string; readonly result: DoneResult };

const encoder = new TextEncoder();
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const yieldNow = (): Promise<void> => new Promise((r) => setImmediate(r));

/** 範囲 → 控えの形(URL は正規化の後)。 */
export function areaControlOf(area: Area): AreaControl {
  if (area.kind === 'library') return { kind: 'library' };
  if (area.kind === 'siteDoc') return { kind: 'siteDoc', instanceUrl: normalizeScopeUrl(area.scope.instanceUrl), siteId: area.scope.siteId, name: area.name };
  return { kind: area.kind, instanceUrl: normalizeScopeUrl(area.scope.instanceUrl), siteId: area.scope.siteId };
}

/** 準備へ写すだけの操作は公開まで範囲が決まらない(null)。null はどの範囲とも食い違わない。 */
const sameArea = (a: AreaControl | null, b: AreaControl | null): boolean =>
  a === null ||
  b === null ||
  (a.kind === b.kind &&
    (a.kind === 'library' ||
      (b.kind !== 'library' && a.instanceUrl === b.instanceUrl && a.siteId === b.siteId && (a.kind !== 'siteDoc' || (b.kind === 'siteDoc' && a.name === b.name)))));

/** 結果の記録のファイル(local-storage.ts が書く形)の参照するファイルの名前。読めなければ null。 */
export function resultRecordFiles(bytes: Uint8Array): string[] | null {
  try {
    const raw: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (!isObject(raw) || !Array.isArray(raw['files']) || !raw['files'].every((f) => typeof f === 'string') || !('content' in raw)) return null;
    return raw['files'] as string[];
  } catch {
    return null;
  }
}

/** 準備の中のファイル名。 */
export const stagedName = (f: StagedFile): string => `${f.role}-${f.name}`;

function parseControl(bytes: Uint8Array): Control | 'broken' {
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return 'broken';
  }
  if (!isObject(raw) || typeof raw['at'] !== 'number') return 'broken';
  switch (raw['state']) {
    case 'preparing':
    case 'publishing':
    case 'moving':
      if ((raw['area'] !== null && !isObject(raw['area'])) || !Array.isArray(raw['files'])) return 'broken';
      if (raw['state'] !== 'preparing' && (typeof raw['id'] !== 'string' || !Array.isArray(raw['moves']) || !Array.isArray(raw['removes']))) return 'broken';
      if (raw['state'] === 'publishing' && typeof raw['recordVersion'] !== 'string') return 'broken';
      if (raw['state'] === 'moving' && !isObject(raw['result'])) return 'broken';
      return raw as unknown as Control;
    case 'done':
      return typeof raw['id'] === 'string' && isObject(raw['result']) && typeof raw['result']['version'] === 'string' ? (raw as unknown as Control) : 'broken';
    default:
      return 'broken';
  }
}

/** 公開の相手(local-storage.ts が記録か目録の書き方を渡す)。 */
export interface PublishTarget {
  /** 更新なら ID、新規なら null(控えに ID があればそれを使い、無ければ採番する)。 */
  readonly id: RecordId | null;
  readonly area: AreaControl;
  /** 記録か目録の直列化の鍵。 */
  recordKey(id: RecordId): string;
  /** 準備のファイルの移し先(絶対)。 */
  destOf(id: RecordId, file: StagedFile): string;
  /** 直列化の中で呼ぶ。条件を確かめて書く中身を作る(誤りは投げる)。 */
  build(id: RecordId, files: readonly StagedFile[]): Promise<BuiltRecord>;
}
export interface BuiltRecord {
  /** 控えに残す記録の版(配置は記録の SHA-256、アイテムはアイテムの版)。 */
  readonly recordVersion: string;
  /** 公開の後に消すファイル(絶対。更新で参照されなくなった旧ファイルとその変換結果)。 */
  readonly removes: readonly string[];
  /** 記録か目録を書く。 */
  write(): Promise<DoneResult>;
}

export class LocalStaging {
  readonly #paths: LocalPaths;
  readonly #files: LocalFiles;
  readonly #now: () => number;
  readonly #ttlMs: number;

  constructor(paths: LocalPaths, files: LocalFiles, now: () => number, ttlMs = OPERATION_TTL_MS) {
    this.#paths = paths;
    this.#files = files;
    this.#now = now;
    this.#ttlMs = ttlMs;
  }

  #opKey(op: string): string {
    return `.staging/${assertOperationId(op)}`;
  }
  #controlPath(op: string): string {
    return join(this.#paths.stagingDir(op), CONTROL_FILE);
  }

  async readControl(op: string): Promise<Control | null | 'broken'> {
    const bytes = await readIfExists(this.#files.fs, this.#controlPath(op));
    return bytes === null ? null : parseControl(bytes);
  }

  async #writeControl(op: string, control: Control): Promise<void> {
    await this.#files.writeAtomic(this.#controlPath(op), encoder.encode(`${JSON.stringify(control)}\n`));
  }

  // ---- 準備 ----

  /**
   * 準備の開始。控えが無ければ preparing で作る。preparing でない控えへの準備は conflict。
   * area が null(準備へ写す。口が写し先の範囲を持たない)なら範囲を決めず、後の準備か公開で決める。
   */
  async begin(op: string, area: AreaControl | null, role: FileRole, rawName: string, totalBytes: number): Promise<FileWriter> {
    const name = assertFileName(rawName);
    const file: StagedFile = { role, name };
    const dir = this.#paths.stagingDir(op);
    await this.#files.serial(this.#opKey(op), async () => {
      await this.#paths.guard(dir);
      const control = await this.readControl(op);
      if (control === 'broken' || (control !== null && control.state !== 'preparing')) throw new StorageError('conflict');
      if (control !== null && !sameArea(control.area, area)) throw new InvalidArgumentError();
      await this.#files.fs.mkdir(dir, { recursive: true });
      if (control === null) await this.#writeControl(op, { state: 'preparing', at: this.#now(), area, files: [] });
      else if (control.area === null && area !== null) await this.#writeControl(op, { ...control, area });
    });
    const partPath = join(dir, `${stagedName(file)}.part`);
    const handle = await this.#files.fs.open(partPath, 'w', 0o600);
    return new StagingWriter(this, op, file, partPath, handle, totalBytes);
  }

  /** 書き終えた準備のファイルの .part を外し、控えの列に足す。アイコンは 1 つだけにする。 */
  async commitPart(op: string, file: StagedFile, partPath: string): Promise<void> {
    await this.#files.serial(this.#opKey(op), async () => {
      const control = await this.readControl(op);
      if (control === null || control === 'broken' || control.state !== 'preparing') {
        await this.#files.removeFile(partPath);
        throw new StorageError('conflict');
      }
      const dir = this.#paths.stagingDir(op);
      await this.#files.fs.rename(partPath, join(dir, stagedName(file)));
      const replaced = control.files.filter((f) => (f.role === 'icon' ? file.role === 'icon' : f.role === file.role && f.name === file.name));
      for (const f of replaced) if (f.name !== file.name) await this.#files.removeFile(join(dir, stagedName(f)));
      const files = [...control.files.filter((f) => !replaced.includes(f)), file];
      await this.#writeControl(op, { ...control, at: this.#now(), files });
    });
  }

  /** 書きかけの .part を消す(手の abort)。 */
  async removePart(partPath: string): Promise<void> {
    await this.#files.removeFile(partPath);
  }

  /** 準備を消す(途中の ENOSPC など)。 */
  async discard(op: string): Promise<void> {
    await this.#files.serial(this.#opKey(op), () => this.#files.removeTree(this.#paths.stagingDir(op)));
  }

  /** 保存先の中の写し。進みを知らせ、取り消しで書きかけを消して aborted。 */
  async copyIn(
    op: string,
    source: string,
    size: number,
    role: FileRole,
    name: string,
    onProgress: (done: number, total: number) => void,
    signal: AbortSignal,
  ): Promise<void> {
    if (signal.aborted) throw new StorageError('aborted');
    const writer = await this.begin(op, null, role, name, size);
    let src: FileHandle | null = null;
    try {
      src = await this.#files.fs.open(source, 'r');
      const buffer = new Uint8Array(Math.min(MODEL3D_LIMITS.chunkBytes, Math.max(size, 1)));
      let done = 0;
      while (done < size) {
        if (signal.aborted) throw new StorageError('aborted');
        const { bytesRead } = await src.read(buffer, 0, Math.min(buffer.length, size - done), done);
        if (bytesRead === 0) throw new StorageError('conflict');
        await writer.write(done, buffer.subarray(0, bytesRead));
        done += bytesRead;
        onProgress(done, size);
      }
      if (signal.aborted) throw new StorageError('aborted');
      await writer.finish();
    } catch (error) {
      await writer.abort();
      throw error;
    } finally {
      await src?.close();
    }
  }

  // ---- 照会・取りやめ ----

  /** done と moving は結果、preparing・publishing は prepared、無い・読めない控えは none。 */
  async query(op: string): Promise<OperationState> {
    const control = await this.readControl(op).catch(() => 'broken' as const);
    if (control === null || control === 'broken') return { state: 'none' };
    if (control.state === 'done' || control.state === 'moving') return { state: 'done', id: control.result.id, version: control.result.version };
    return { state: 'prepared' };
  }

  /** preparing・publishing・読めない控えの準備を消す。done と moving は消さない。 */
  async abort(op: string): Promise<void> {
    await this.#files.serial(this.#opKey(op), async () => {
      const control = await this.readControl(op).catch(() => 'broken' as const);
      if (control === null) return;
      if (control !== 'broken' && (control.state === 'done' || control.state === 'moving')) return;
      await this.#files.removeTree(this.#paths.stagingDir(op));
    });
  }

  // ---- 公開 ----

  /**
   * 公開(§14.3.5 の表)。新規は publishing → 移し → 記録 → done、更新は publishing → 記録 → moving → 移しと旧ファイルの消去 → done。
   * done・moving の控えには前の結果を返す(冪等)。
   */
  async publish(op: string, target: PublishTarget): Promise<DoneResult> {
    return this.#files.serial(this.#opKey(op), async () => {
      const control = await this.readControl(op);
      if (control === 'broken') throw new StorageError('corrupt');
      if (control !== null && control.state === 'done') return control.result;
      if (control !== null && control.state === 'moving') return this.#completeMoving(op, control);
      if (control !== null && !sameArea(control.area, target.area)) throw new InvalidArgumentError();
      if (control !== null && control.state === 'publishing' && (await this.recordWritten(control))) return this.#completePublishing(op, control);
      const files = control?.files ?? [];
      const isNew = target.id === null;
      const id = (control !== null && control.state === 'publishing' ? control.id : (target.id ?? randomUUID())) as RecordId;
      if (target.id !== null && id !== target.id) throw new StorageError('conflict');
      const moves: Move[] = files.map((f) => ({ from: stagedName(f), to: this.#paths.relativeOf(target.destOf(id, f)) }));
      return this.#files.serial(target.recordKey(id), async () => {
        const built = await target.build(id, files);
        const removes = built.removes.map((p) => this.#paths.relativeOf(p));
        const publishing: Control = { state: 'publishing', at: this.#now(), area: target.area, files, id, moves, removes, recordVersion: built.recordVersion };
        await this.#files.fs.mkdir(this.#paths.stagingDir(op), { recursive: true });
        await this.#writeControl(op, publishing);
        if (isNew) await this.#runMoves(op, moves);
        const result = await built.write();
        if (isNew) {
          await this.#writeControl(op, { state: 'done', at: this.#now(), id, result });
          await this.#cleanStaging(op);
          return result;
        }
        const moving: Control = { state: 'moving', at: this.#now(), area: target.area, files, id, moves, removes, result };
        await this.#writeControl(op, moving);
        return this.#completeMoving(op, moving);
      });
    });
  }

  async #completeMoving(op: string, control: Extract<Control, { state: 'moving' }>): Promise<DoneResult> {
    await this.#runMoves(op, control.moves);
    await this.#runRemoves(control.removes);
    await this.#writeControl(op, { state: 'done', at: this.#now(), id: control.id, result: control.result });
    await this.#cleanStaging(op);
    return control.result;
  }

  async #completePublishing(op: string, control: Extract<Control, { state: 'publishing' }>): Promise<DoneResult> {
    let result: DoneResult = { id: control.id, version: control.recordVersion };
    if (control.area?.kind === 'library') {
      // 目録の版は控えに無いので今の目録から求める(カテゴリを作ったかは分からないので偽)。
      const bytes = await readIfExists(this.#files.fs, this.#paths.catalogFile);
      result = { ...result, catalogVersion: bytes === null ? '' : sha256Hex(bytes), categoryCreated: false };
    }
    return this.#completeMoving(op, { state: 'moving', at: control.at, area: control.area, files: control.files, id: control.id, moves: control.moves, removes: control.removes, result });
  }

  /** 移しは冪等(移し済みの元は飛ばす)。 */
  async #runMoves(op: string, moves: readonly Move[]): Promise<void> {
    const dir = this.#paths.stagingDir(op);
    for (const move of moves) {
      const to = this.#paths.fromRelative(move.to);
      await this.#paths.guard(to);
      await this.#files.fs.mkdir(join(to, '..'), { recursive: true });
      try {
        await this.#files.fs.rename(join(dir, assertFileName(move.from)), to);
      } catch (e) {
        if (!isErrno(e, 'ENOENT')) throw e;
      }
    }
  }

  async #runRemoves(removes: readonly string[]): Promise<void> {
    for (const rel of removes) {
      const path = this.#paths.fromRelative(rel);
      await this.#paths.guard(path);
      await this.#files.removeFile(path);
    }
  }

  /** done の控えだけを残し、準備のファイルの残りを消す。 */
  async #cleanStaging(op: string): Promise<void> {
    const dir = this.#paths.stagingDir(op);
    const names = await this.#files.fs.readdir(dir).catch(() => [] as string[]);
    for (const name of names) if (name !== CONTROL_FILE) await this.#files.removeFile(join(dir, name));
  }

  /** 控えの記録が書かれているか(記録の版が控えの版と一致するか)。 */
  async recordWritten(control: Extract<Control, { state: 'publishing' }>): Promise<boolean> {
    if (control.area === null || (control.area.kind !== 'siteDoc' && !isLocalRecordId(control.id))) return false;
    if (control.area.kind === 'siteDoc') {
      const bytes = await readIfExists(this.#files.fs, this.#paths.siteDocFile({ instanceUrl: control.area.instanceUrl, siteId: control.area.siteId }, control.area.name));
      return bytes !== null && sha256Hex(bytes) === control.recordVersion;
    }
    if (control.area.kind === 'placements' || control.area.kind === 'results') {
      const scope = { instanceUrl: control.area.instanceUrl, siteId: control.area.siteId };
      const path = control.area.kind === 'placements' ? this.#paths.recordFile(scope, control.id) : this.#paths.resultRecordFile(scope, control.id);
      const bytes = await readIfExists(this.#files.fs, path);
      return bytes !== null && sha256Hex(bytes) === control.recordVersion;
    }
    const parsed = parseCatalog(await readIfExists(this.#files.fs, this.#paths.catalogFile));
    if (parsed.kind !== 'ok') return false;
    const entry = findEntry(parsed.catalog, control.id);
    return entry !== undefined && itemVersionOf(entry.raw) === control.recordVersion;
  }

  // ---- 回収 ----

  /** 回収(§14.3.5 の 1〜4)。1,000 項目ごとに setImmediate で譲る。控えの失敗は外へ出さない。 */
  async recover(): Promise<{ readonly removed: number; readonly completed: number }> {
    const counter = new YieldCounter();
    let removed = 0;
    let completed = 0;
    const now = this.#now();
    const old = (at: number): boolean => now - at > this.#ttlMs;
    const ops = await this.#files.fs.readdir(this.#paths.stagingRoot).catch(() => [] as string[]);
    for (const op of ops) {
      await counter.tick();
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(op)) continue;
      try {
        await this.#files.serial(this.#opKey(op), async () => {
          const control = await this.readControl(op).catch(() => 'broken' as const);
          if (control === null || control === 'broken') {
            const st = await this.#files.fs.stat(this.#paths.stagingDir(op));
            if (old(st.mtimeMs)) {
              await this.#files.removeTree(this.#paths.stagingDir(op));
              removed += 1;
            }
            return;
          }
          if (control.state === 'moving') {
            await this.#completeMoving(op, control);
            completed += 1;
            return;
          }
          if (!old(control.at)) return;
          if (control.state === 'publishing' && (await this.recordWritten(control))) {
            await this.#completePublishing(op, control);
            completed += 1;
            return;
          }
          await this.#files.removeTree(this.#paths.stagingDir(op));
          removed += 1;
        });
      } catch {
        // 1 つの控えの失敗で回収を止めない(次の回収でやり直す)。
      }
    }
    removed += await this.#recoverPlacements(old, counter);
    removed += await this.#recoverResults(old, counter);
    removed += await this.#recoverSiteDocs(old, counter);
    removed += await this.#recoverLibrary(old, counter);
    return { removed, completed };
  }

  /** 古いか: フォルダとその中のファイルの時刻がすべて猶予より前。 */
  async #allOld(dir: string, old: (at: number) => boolean): Promise<boolean> {
    const st = await this.#files.fs.lstat(dir);
    if (!old(st.mtimeMs)) return false;
    for (const name of await this.#files.fs.readdir(dir)) {
      const f = await this.#files.fs.lstat(join(dir, name));
      if (!old(f.mtimeMs)) return false;
    }
    return true;
  }

  /** 参照の名前の集合(ファイル名とその変換結果)。 */
  static #refs(names: readonly string[]): Set<string> {
    const refs = new Set<string>();
    for (const n of names) {
      refs.add(n);
      refs.add(convertedNameOf(n));
    }
    return refs;
  }

  /** 参照されない置き場は丸ごと、参照される置き場の中の参照されないファイルは 1 つずつ消す。refs が null は全部参照(読めない記録)。 */
  async #sweepDir(dir: string, refs: Set<string> | null | undefined, old: (at: number) => boolean, counter: YieldCounter): Promise<number> {
    if (refs === null) return 0;
    const st = await this.#files.fs.lstat(dir).catch(() => null);
    if (st === null || !st.isDirectory()) return 0;
    if (refs === undefined) {
      if (!(await this.#allOld(dir, old))) return 0;
      await this.#files.removeTree(dir);
      return 1;
    }
    let removed = 0;
    for (const name of await this.#files.fs.readdir(dir)) {
      await counter.tick();
      if (refs.has(name.normalize('NFC'))) continue;
      const f = await this.#files.fs.lstat(join(dir, name));
      if (!f.isFile() || !old(f.mtimeMs)) continue;
      if (await this.#files.removeFile(join(dir, name))) removed += 1;
    }
    return removed;
  }

  async #recoverPlacements(old: (at: number) => boolean, counter: YieldCounter): Promise<number> {
    let removed = 0;
    const keys = await this.#files.fs.readdir(this.#paths.placementsRoot).catch(() => [] as string[]);
    for (const key of keys) {
      if (!/^[0-9a-f]{32}$/.test(key)) continue;
      for (const kind of ['models', 'icons'] as const) {
        const kindDir = this.#paths.resolve('placements', key, kind);
        const sites = await this.#files.fs.readdir(kindDir).catch(() => [] as string[]);
        for (const site of sites) {
          if (!/^\d+$/.test(site)) continue;
          const siteDir = this.#paths.resolve('placements', key, kind, site);
          const names = await this.#files.fs.readdir(siteDir).catch(() => [] as string[]);
          for (const name of names) {
            await counter.tick();
            try {
              const id = kind === 'models' ? name : recordIdOfFileName(name.replace(/\.png$/, '.json'));
              if (id === null || !isLocalRecordId(id) || (kind === 'icons' && !name.endsWith('.png'))) continue;
              const recordPath = this.#paths.resolve('placements', key, 'records', site, `${id}.json`);
              const bytes = await readIfExists(this.#files.fs, recordPath);
              const target = this.#paths.resolve('placements', key, kind, site, name);
              await this.#paths.guard(target);
              if (kind === 'icons') {
                if (bytes !== null) continue;
                const st = await this.#files.fs.lstat(target);
                if (st.isFile() && old(st.mtimeMs) && (await this.#files.removeFile(target))) removed += 1;
                continue;
              }
              let refs: Set<string> | null | undefined;
              if (bytes === null) refs = undefined;
              else {
                const parsed = parseRecord(bytes, id, Number(site));
                refs = parsed.kind === 'ok' ? LocalStaging.#refs(recordFileNames(parsed.versioned.content)) : null;
              }
              removed += await this.#sweepDir(target, refs, old, counter);
            } catch {
              // 1 つの置き場の失敗で回収を止めない。
            }
          }
        }
      }
    }
    return removed;
  }

  /** 結果の置き場の回収(参照は記録の files で数える。詳細設計 §17.2.4)。 */
  async #recoverResults(old: (at: number) => boolean, counter: YieldCounter): Promise<number> {
    let removed = 0;
    const keys = await this.#files.fs.readdir(this.#paths.resultsRoot).catch(() => [] as string[]);
    for (const key of keys) {
      if (!/^[0-9a-f]{32}$/.test(key)) continue;
      const sites = await this.#files.fs.readdir(this.#paths.resolve('results', key, 'files')).catch(() => [] as string[]);
      for (const site of sites) {
        if (!/^\d+$/.test(site)) continue;
        const ids = await this.#files.fs.readdir(this.#paths.resolve('results', key, 'files', site)).catch(() => [] as string[]);
        for (const id of ids) {
          await counter.tick();
          if (!isLocalRecordId(id)) continue;
          try {
            const target = this.#paths.resolve('results', key, 'files', site, id);
            await this.#paths.guard(target);
            const bytes = await readIfExists(this.#files.fs, this.#paths.resolve('results', key, 'records', site, `${id}.json`));
            let refs: Set<string> | null | undefined;
            if (bytes === null) refs = undefined;
            else {
              const names = resultRecordFiles(bytes);
              refs = names === null ? null : new Set(names.map((n) => n.normalize('NFC')));
            }
            removed += await this.#sweepDir(target, refs, old, counter);
          } catch {
            // 1 つの置き場の失敗で回収を止めない。
          }
        }
      }
    }
    return removed;
  }

  /**
   * サイトの文書のファイルの置き場の回収(詳細設計 §18.2.3)。models/<サイト ID>/site-<名前>/ の 24 時間より古いファイルのうち、
   * 今の文書の SITE_DOCS の関数が返す列に無いものを消す(文書が無ければ全部、関数が null なら何も消さない)。
   */
  async #recoverSiteDocs(old: (at: number) => boolean, counter: YieldCounter): Promise<number> {
    let removed = 0;
    const keys = await this.#files.fs.readdir(this.#paths.placementsRoot).catch(() => [] as string[]);
    for (const key of keys) {
      if (!/^[0-9a-f]{32}$/.test(key)) continue;
      const sites = await this.#files.fs.readdir(this.#paths.resolve('placements', key, 'models')).catch(() => [] as string[]);
      for (const site of sites) {
        if (!/^\d+$/.test(site)) continue;
        for (const [name, filesOf] of Object.entries(SITE_DOCS)) {
          await counter.tick();
          try {
            const target = this.#paths.resolve('placements', key, 'models', site, `site-${name}`);
            await this.#paths.guard(target);
            const bytes = await readIfExists(this.#files.fs, this.#paths.resolve('placements', key, 'records', site, `site-${name}.json`));
            let refs: Set<string> | null | undefined;
            if (bytes === null) refs = undefined;
            else {
              const names = filesOf(bytes);
              refs = names === null ? null : new Set(names.map((n) => n.normalize('NFC')));
            }
            // 文書の無い置き場は、古いファイルを 1 つずつ消す(置き場ごとは消さない。新しい準備の移し先になりうるため)。
            removed += await this.#sweepDir(target, refs === undefined ? new Set<string>() : refs, old, counter);
          } catch {
            // 1 つの置き場の失敗で回収を止めない。
          }
        }
      }
    }
    return removed;
  }

  async #recoverLibrary(old: (at: number) => boolean, counter: YieldCounter): Promise<number> {
    const parsed = parseCatalog(await readIfExists(this.#files.fs, this.#paths.catalogFile).catch(() => null));
    // 目録が読めないときは何も消さない。
    if (parsed.kind === 'corrupt') return 0;
    let removed = 0;
    const ids = await this.#files.fs.readdir(this.#paths.cadlibDir).catch(() => [] as string[]);
    for (const id of ids) {
      await counter.tick();
      if (!isLocalRecordId(id)) continue;
      try {
        const target = this.#paths.itemDir(id);
        await this.#paths.guard(target);
        let refs: Set<string> | null | undefined;
        const entry = parsed.kind === 'ok' ? findEntry(parsed.catalog, id) : undefined;
        if (entry === undefined) refs = undefined;
        else refs = entry.item === null ? null : LocalStaging.#refs(itemFileNames(entry.item));
        removed += await this.#sweepDir(target, refs, old, counter);
      } catch {
        // 1 つの置き場の失敗で回収を止めない。
      }
    }
    return removed;
  }
}

/** 1,000 項目ごとに setImmediate で譲る。 */
class YieldCounter {
  #count = 0;
  async tick(): Promise<void> {
    this.#count += 1;
    if (this.#count % RECOVER_YIELD_EVERY === 0) await yieldNow();
  }
}

/** 準備の書き込みの手(§14.2 の FileWriter)。 */
class StagingWriter implements FileWriter {
  readonly #staging: LocalStaging;
  readonly #op: string;
  readonly #file: StagedFile;
  readonly #partPath: string;
  readonly #handle: FileHandle;
  readonly #total: number;
  #written = 0;
  #last: { readonly offset: number; readonly length: number } | null = null;
  #closed = false;

  constructor(staging: LocalStaging, op: string, file: StagedFile, partPath: string, handle: FileHandle, total: number) {
    this.#staging = staging;
    this.#op = op;
    this.#file = file;
    this.#partPath = partPath;
    this.#handle = handle;
    this.#total = total;
  }

  async write(offset: number, chunk: Uint8Array): Promise<void> {
    if (this.#closed) throw new StorageError('aborted');
    const resend = this.#last !== null && this.#last.offset === offset && this.#last.length === chunk.length;
    if (!resend && offset !== this.#written) throw new InvalidArgumentError();
    if (offset + chunk.length > this.#total) throw new InvalidArgumentError();
    try {
      let done = 0;
      while (done < chunk.length) {
        const { bytesWritten } = await this.#handle.write(chunk, done, chunk.length - done, offset + done);
        done += bytesWritten;
      }
    } catch (e) {
      if (isErrno(e, 'ENOSPC', 'EDQUOT')) {
        await this.#close();
        await this.#staging.discard(this.#op);
        throw new StorageError('noSpace');
      }
      throw e;
    }
    if (!resend) {
      this.#written += chunk.length;
      this.#last = { offset, length: chunk.length };
    }
  }

  async finish(): Promise<null> {
    if (this.#closed) throw new StorageError('aborted');
    if (this.#written !== this.#total) throw new InvalidArgumentError();
    try {
      await this.#handle.sync();
    } catch (e) {
      await this.abort();
      if (isErrno(e, 'ENOSPC', 'EDQUOT')) {
        await this.#staging.discard(this.#op);
        throw new StorageError('noSpace');
      }
      throw e;
    }
    await this.#close();
    await this.#staging.commitPart(this.#op, this.#file, this.#partPath);
    return null;
  }

  async abort(): Promise<void> {
    await this.#close();
    await this.#staging.removePart(this.#partPath);
  }

  async #close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    await this.#handle.close().catch(() => undefined);
  }
}
