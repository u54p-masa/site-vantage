// グループの定義のファイルの読み書き・初めのグループとの合わせ・版の繰り上げ・書き出しと読み込み(詳細設計 §16.3、機能設計 §15.3.4)。
// 置き場は userData/plates/groups.json(json-file.ts で書く)。検証は shared/plate-group.ts。OS のダイアログはパスを選ぶ関数で受ける(試験で差し替える)。
import { randomUUID as nodeRandomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { PlateGroupReason, PlateStorageReason } from '../../shared/plate-api.ts';
import { GROUP_ID_RE, GROUP_LIMITS, type GroupDef, type GroupName, isBuiltinGroupId, parseGroup } from '../../shared/plate-group.ts';
import type { ErrorKind } from '../../shared/result.ts';
import { writeJsonAtomic } from '../json-file.ts';
import { safeLog } from '../safe-log.ts';
import { DEFAULT_GROUPS, defaultGroup } from './default-groups.ts';

export const GROUPS_DIR = 'plates';
export const GROUPS_FILE = 'groups.json';
export const GROUPS_BROKEN_FILE = 'groups.json.broken';
export const GROUPS_VERSION = 1;
export const EXPORT_FORMAT = 'sv-plate-groups';
export const EXPORT_VERSION = 1;
/** 読み込みの控えの寿命(ミリ秒)。 */
export const IMPORT_TTL_MS = 10 * 60 * 1000;

/**
 * グループの口の失敗。reason は §16.9.2 のグループ・storage の理由、index は読み込みのファイルの何番目(1 から)、key は崩れた欄の名前。
 * shared/result.ts の ResultError の reason がこの理由を受けるまでは、ipc.ts がこの形のまま写す。
 */
export interface GroupsError {
  readonly kind: ErrorKind;
  readonly reason?: PlateGroupReason | PlateStorageReason;
  readonly index?: number;
  readonly key?: string;
}

export type GroupsResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: GroupsError };

const ok = <T>(value: T): GroupsResult<T> => ({ ok: true, value });
const fail = (kind: ErrorKind, rest: Omit<GroupsError, 'kind'> = {}): GroupsResult<never> => ({ ok: false, error: { kind, ...rest } });

export type ImportChoice = 'replace' | 'add';

export interface ImportPreview {
  readonly token: string;
  readonly groups: readonly { readonly id: string; readonly name: GroupName }[];
  readonly duplicates: readonly string[];
}

export interface PlateGroupsOptions {
  readonly userData: string;
  /** 時計(ミリ秒)。 */
  readonly now?: () => number;
  readonly randomUUID?: () => string;
  /** 書き込み(試験で失敗を起こす)。既定は writeJsonAtomic。 */
  readonly writeJson?: (path: string, value: unknown) => void;
}

/** 保存のダイアログ(既定の名前を受け、選んだパスか取りやめの null)。 */
export type PickSavePath = (defaultName: string) => Promise<string | null>;
/** 開くダイアログ(選んだパスか取りやめの null)。 */
export type PickOpenPath = () => Promise<string | null>;

interface PendingImport {
  readonly token: string;
  readonly createdAt: number;
  readonly groups: readonly GroupDef[];
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** 書き出しの定義(rev と builtin を除く)。 */
function exportable(g: GroupDef): Omit<GroupDef, 'rev' | 'builtin'> {
  const { rev: _rev, builtin: _builtin, ...rest } = g;
  return rest;
}

/** 重ならない ID: 末尾に -2・-3 … のうち空いた最小のものを付ける(32 字に収まるよう元の ID を切る)。 */
export function nextFreeId(id: string, used: ReadonlySet<string>): string {
  for (let n = 2; ; n++) {
    const suffix = `-${n}`;
    const candidate = `${id.slice(0, GROUP_LIMITS.idMaxChars - suffix.length)}${suffix}`;
    if (!used.has(candidate)) return candidate;
  }
}

export class PlateGroups {
  readonly #path: string;
  readonly #brokenPath: string;
  readonly #now: () => number;
  readonly #uuid: () => string;
  readonly #writeJson: (path: string, value: unknown) => void;
  #groups: GroupDef[] | null = null;
  #loadFailed = false;
  #locked = new Set<string>();
  #pending: PendingImport | null = null;

  constructor(options: PlateGroupsOptions) {
    this.#path = join(options.userData, GROUPS_DIR, GROUPS_FILE);
    this.#brokenPath = join(options.userData, GROUPS_DIR, GROUPS_BROKEN_FILE);
    this.#now = options.now ?? Date.now;
    this.#uuid = options.randomUUID ?? nodeRandomUUID;
    this.#writeJson = options.writeJson ?? writeJsonAtomic;
  }

  /** グループの一覧と、読めずに初めの 5 つで始めたか。 */
  list(): { readonly groups: readonly GroupDef[]; readonly loadFailed: boolean } {
    return { groups: [...this.#load()], loadFailed: this.#loadFailed };
  }

  get(id: string): GroupDef | null {
    return this.#load().find((g) => g.id === id) ?? null;
  }

  /** 実行の写しに含まれるグループを、実行の間は保存・削除・戻しで busy にする(plates:prepare で印を付け、実行の終わりで外す)。 */
  lock(ids: readonly string[]): void {
    this.#locked = new Set(ids);
  }

  unlock(): void {
    this.#locked = new Set();
  }

  /** plates:groups-save(§16.3.2)。rev はファイルの値 + 1 か 1、builtin は ID で決める(引数の値を使わない)。 */
  save(def: unknown): GroupsResult<{ readonly rev: number }> {
    const parsed = parseGroup(def);
    if (!parsed.ok) return fail('invalidArgument', { key: parsed.issue.key });
    const groups = this.#load();
    const g = parsed.value;
    if (this.#locked.has(g.id)) return fail('busy');
    const i = groups.findIndex((x) => x.id === g.id);
    if (i < 0 && groups.length >= GROUP_LIMITS.groupsMax) return fail('invalidArgument', { reason: 'tooMany' });
    const rev = i < 0 ? 1 : groups[i]!.rev + 1;
    const next = [...groups];
    const saved: GroupDef = { ...g, rev, builtin: isBuiltinGroupId(g.id) };
    if (i < 0) next.push(saved);
    else next[i] = saved;
    const w = this.#write(next);
    return w.ok ? ok({ rev }) : w;
  }

  /** plates:groups-delete。初めのグループは拒む。 */
  remove(id: unknown): GroupsResult<null> {
    if (typeof id !== 'string' || !GROUP_ID_RE.test(id) || isBuiltinGroupId(id)) return fail('invalidArgument');
    const groups = this.#load();
    if (this.#locked.has(id)) return fail('busy');
    if (!groups.some((g) => g.id === id)) return fail('notFound');
    const w = this.#write(groups.filter((g) => g.id !== id));
    return w.ok ? ok(null) : w;
  }

  /** plates:groups-reset。初めのグループだけを受け、初めの定義に rev = 今 + 1・有効で書く。 */
  reset(id: unknown): GroupsResult<{ readonly rev: number }> {
    const def = typeof id === 'string' ? defaultGroup(id) : null;
    if (def === null) return fail('invalidArgument');
    const groups = this.#load();
    if (this.#locked.has(def.id)) return fail('busy');
    const i = groups.findIndex((g) => g.id === def.id);
    const rev = i < 0 ? 1 : groups[i]!.rev + 1;
    const saved: GroupDef = { ...def, rev, enabled: true };
    const next = [...groups];
    if (i < 0) next.push(saved);
    else next[i] = saved;
    const w = this.#write(next);
    return w.ok ? ok({ rev }) : w;
  }

  /** plates:groups-export(§16.3.3)。ids は 1〜64 個の在る ID か null(全部)。 */
  async exportTo(ids: unknown, pickPath: PickSavePath): Promise<GroupsResult<{ readonly written: number }>> {
    const groups = this.#load();
    let chosen: readonly GroupDef[];
    if (ids === null) {
      chosen = groups;
    } else {
      if (!Array.isArray(ids) || ids.length < 1 || ids.length > GROUP_LIMITS.groupsMax || new Set(ids).size !== ids.length) return fail('invalidArgument');
      const found = ids.map((id) => groups.find((g) => g.id === id));
      if (found.some((g) => g === undefined)) return fail('invalidArgument');
      chosen = found as GroupDef[];
    }
    const path = await pickPath('plate-groups.json');
    if (path === null) return fail('aborted');
    const body = { format: EXPORT_FORMAT, version: EXPORT_VERSION, exportedAt: new Date(this.#now()).toISOString(), groups: chosen.map(exportable) };
    try {
      writeFileSync(path, `${JSON.stringify(body, null, 2)}\n`, { encoding: 'utf8' });
    } catch {
      safeLog('storageFailed', { kind: 'storage' });
      return fail('storage', { reason: 'dbWrite' });
    }
    return ok({ written: chosen.length });
  }

  /**
   * 読み込みの 1 回目(§16.3.3)。256 KiB を超えるファイルは読まずに拒み、形・版・32 個まで・各定義・ID の重なりを確かめる。
   * 1 つでも通らなければ理由と何番目かを返して何も変えない。通れば控えを作り(前の控えは捨てる)、token と重なった ID を返す。
   */
  async importBegin(pickPath: PickOpenPath): Promise<GroupsResult<ImportPreview>> {
    const path = await pickPath();
    if (path === null) return fail('aborted');
    let raw: string;
    try {
      if (statSync(path).size > GROUP_LIMITS.importBytesMax) return fail('invalidArgument', { reason: 'importTooLarge' });
      raw = readFileSync(path, 'utf8');
    } catch {
      return fail('invalidArgument', { reason: 'importFormat' });
    }
    let doc: unknown;
    try {
      doc = JSON.parse(raw.replace(/^﻿/, ''));
    } catch {
      return fail('invalidArgument', { reason: 'importFormat' });
    }
    if (!isRecord(doc) || doc['format'] !== EXPORT_FORMAT || !Array.isArray(doc['groups'])) return fail('invalidArgument', { reason: 'importFormat' });
    if (doc['version'] !== EXPORT_VERSION) return fail('invalidArgument', { reason: 'importVersion' });
    const list = doc['groups'] as unknown[];
    if (list.length > GROUP_LIMITS.importGroupsMax) return fail('invalidArgument', { reason: 'importTooMany' });
    const parsed: GroupDef[] = [];
    for (let i = 0; i < list.length; i++) {
      const r = parseGroup(list[i]);
      if (!r.ok) return fail('invalidArgument', { reason: 'importInvalid', index: i + 1, key: r.issue.key });
      if (parsed.some((g) => g.id === r.value.id)) return fail('invalidArgument', { reason: 'importDuplicateId', index: i + 1, key: 'id' });
      parsed.push(r.value);
    }
    const token = this.#uuid();
    this.#pending = { token, createdAt: this.#now(), groups: parsed };
    const existing = new Set(this.#load().map((g) => g.id));
    return ok({ token, groups: parsed.map((g) => ({ id: g.id, name: g.name })), duplicates: parsed.filter((g) => existing.has(g.id)).map((g) => g.id) });
  }

  /**
   * 読み込みの 2 回目(§16.3.3)。choices は今の重なった ID ごとの replace・add で、過不足は invalidArgument。
   * replace は rev = 今 + 1 で置き換え(初めのグループの ID なら初めのグループのまま)、add は空いた -n を付けて足す。64 個を超えるなら何も変えずに tooMany。
   */
  importFinish(token: unknown, choices: unknown): GroupsResult<{ readonly added: number; readonly replaced: number }> {
    const pending = this.#pending;
    if (pending === null || typeof token !== 'string' || pending.token !== token) return fail('invalidArgument', { reason: 'importExpired' });
    if (this.#now() - pending.createdAt >= IMPORT_TTL_MS) {
      this.#pending = null;
      return fail('invalidArgument', { reason: 'importExpired' });
    }
    if (!isRecord(choices)) return fail('invalidArgument');
    const groups = this.#load();
    const existing = new Map(groups.map((g, i) => [g.id, i]));
    const duplicates = pending.groups.filter((g) => existing.has(g.id)).map((g) => g.id);
    const keys = Object.keys(choices);
    if (keys.length !== duplicates.length || !duplicates.every((id) => choices[id] === 'replace' || choices[id] === 'add')) return fail('invalidArgument');
    if (duplicates.some((id) => choices[id] === 'replace' && this.#locked.has(id))) return fail('busy');

    const next = [...groups];
    const used = new Set(groups.map((g) => g.id));
    let added = 0;
    let replaced = 0;
    for (const g of pending.groups) {
      const at = existing.get(g.id);
      if (at !== undefined && choices[g.id] === 'replace') {
        next[at] = { ...g, rev: next[at]!.rev + 1, builtin: isBuiltinGroupId(g.id) };
        replaced++;
        continue;
      }
      const id = at === undefined ? g.id : nextFreeId(g.id, used);
      used.add(id);
      next.push({ ...g, id, rev: 1, builtin: isBuiltinGroupId(id) });
      added++;
    }
    if (next.length > GROUP_LIMITS.groupsMax) return fail('invalidArgument', { reason: 'tooMany' });
    const w = this.#write(next);
    if (!w.ok) return w;
    this.#pending = null;
    return ok({ added, replaced });
  }

  /** 書いてからメモリを替える(書けなければメモリの定義を変えない)。 */
  #write(groups: GroupDef[]): GroupsResult<null> {
    try {
      mkdirSync(dirname(this.#path), { recursive: true });
      this.#writeJson(this.#path, { version: GROUPS_VERSION, groups });
    } catch {
      safeLog('storageFailed', { kind: 'storage' });
      return fail('storage', { reason: 'dbWrite' });
    }
    this.#groups = groups;
    return ok(null);
  }

  /** 初めの 1 回だけファイルを読む。読めない・形の違う・版の新しいファイルは退避して初めの 5 つで始める(§16.3.1)。 */
  #load(): GroupDef[] {
    if (this.#groups !== null) return this.#groups;
    if (!existsSync(this.#path)) {
      this.#groups = DEFAULT_GROUPS.map((g) => ({ ...g }));
      return this.#groups;
    }
    const parsed = this.#readFile();
    if (parsed === null) {
      this.#loadFailed = true;
      try {
        rmSync(this.#brokenPath, { force: true });
        renameSync(this.#path, this.#brokenPath);
      } catch {
        // 退避できなくても初めの 5 つで続ける(次の保存で上書きされる)。
        safeLog('storageFailed', { kind: 'storage' });
      }
      this.#groups = DEFAULT_GROUPS.map((g) => ({ ...g }));
      return this.#groups;
    }
    // 初めのグループは削除できないので、無いのは壊れか古い版。初めの定義を足す。
    for (const def of DEFAULT_GROUPS) if (!parsed.some((g) => g.id === def.id)) parsed.push({ ...def });
    this.#groups = parsed;
    return parsed;
  }

  #readFile(): GroupDef[] | null {
    let doc: unknown;
    try {
      doc = JSON.parse(readFileSync(this.#path, 'utf8'));
    } catch {
      return null;
    }
    if (!isRecord(doc) || doc['version'] !== GROUPS_VERSION || !Array.isArray(doc['groups']) || doc['groups'].length > GROUP_LIMITS.groupsMax) return null;
    const out: GroupDef[] = [];
    for (const v of doc['groups'] as unknown[]) {
      const r = parseGroup(v);
      if (!r.ok || out.some((g) => g.id === r.value.id)) return null;
      out.push(r.value);
    }
    return out;
  }
}
