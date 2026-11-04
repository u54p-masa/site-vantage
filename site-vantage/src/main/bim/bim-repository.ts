// 部材の記録の読み・書き・削除(詳細設計 §18.4.3、機能設計 §17.10.2・§17.10.4)。保存先の口のサイトの文書 bim だけに依り、保存先の種類を知らない。
// 書き込みは読んだ版を条件にし、conflict なら読み直して当て直す(回数は呼び手が決める: bim:update・bim:delete は 1 回、bim:commit は 3 回)。
// 記録に属するファイル(オブジェクトの GLB と印。§20.4.4)を書くときは、準備へ書いた操作 ID を putSiteDoc へ渡し、当て直しも同じ操作 ID で書く。
// 削除・名前の直し・承認と却下・部材の当てはめの保存は操作 ID を null で書く(参照されなくなったファイルは保存先が成立の後に消す)。
import {
  BIM_DOC_NAME,
  BIM_KINDS,
  BIM_LIMITS,
  applyChange,
  emptyBimRecord,
  encodeBimRecord,
  parseBimRecord,
  type BimChangeRequest,
  type BimLoaded,
  type BimNextSeq,
  type BimRecord,
  type BimRecordMember,
  type BimUnreadableReason,
} from '../../shared/bim-api.ts';
import type { BimObject } from '../../shared/bim-object-api.ts';
import { type BimFileStorage, type ObjectFilesLoaded, loadObjectFiles, writeObjectFiles } from './bim-object-files.ts';
import { err, ok, type Result } from '../../shared/result.ts';
import { InvalidArgumentError, StorageError, type OperationId, type PlacementScope, type StorageProvider, type Version } from '../model3d/storage-provider.ts';

export type BimStorage = Pick<StorageProvider, 'getSiteDoc' | 'putSiteDoc' | 'removeSiteDoc'> & BimFileStorage;

/** 読んだ記録。ok の version が null は文書がまだ無い(空の記録)。 */
export type BimDoc =
  | { readonly state: 'ok'; readonly record: BimRecord; readonly version: Version | null }
  | { readonly state: 'unreadable'; readonly reason: 'corrupt' | 'newerFormat'; readonly version: Version };

/** 保存先の失敗を Result の失敗へ(種別のまま。原文を載せない)。 */
function storageErr(e: unknown): Result<never> {
  if (e instanceof StorageError) return { ok: false, error: e.toResultError() };
  if (e instanceof InvalidArgumentError) return err('invalidArgument');
  return err('storageUnavailable');
}

const tooLarge = (): Result<never> => err('bim', { reason: 'tooLarge' });

/** bim:load の値(§18.3.1・§20.3.1)。files・unreadable は記録に属するファイルの読み(bim-object-files.ts)。 */
export function loadedOf(doc: BimDoc, files: Readonly<Record<string, Uint8Array>> = {}, unreadable: Readonly<Record<string, BimUnreadableReason>> = {}): BimLoaded {
  if (doc.state === 'unreadable') return { state: 'unreadable', reason: doc.reason, version: doc.version };
  if (doc.version === null) return { state: 'empty' };
  return { state: 'ok', version: doc.version, writable: true, members: doc.record.members, runs: doc.record.runs, files, unreadable };
}

/** 記録のオブジェクト(§20.2.1)。 */
export const objectsOf = (record: BimRecord): BimObject[] => record.members.filter((m): m is BimObject => m.kind === 'object');

/**
 * bim:update の変更を記録へ当てる(全部か無しか)。読んだ記録の同じ ID の部材の changedAt が basis と一致しない・部材が無いものが
 * 1 つでもあれば conflict、applyChange が拒めば invalidArgument。members は変えた部材の新しい値(変更の順)。
 */
export function applyChanges(record: BimRecord, changes: readonly BimChangeRequest[], now: string): Result<{ readonly record: BimRecord; readonly value: readonly BimRecordMember[] }> {
  const index = new Map(record.members.map((m, i) => [m.id, i]));
  const members = [...record.members];
  const changed: BimRecordMember[] = [];
  for (const c of changes) {
    const at = index.get(c.id);
    if (at === undefined || members[at]!.changedAt !== c.basis) return err('conflict');
    const applied = applyChange(members[at]!, c, now);
    if (!applied.ok) return err('invalidArgument');
    members[at] = applied.member;
    changed.push(applied.member);
  }
  return ok({ record: { ...record, members }, value: changed });
}

/** 部材を ID で除く(記録に無い ID は既に消えたものとして飛ばす)。通し番号は変えない。 */
export function removeMembers(record: BimRecord, ids: readonly string[]): BimRecord {
  const drop = new Set(ids);
  return { ...record, members: record.members.filter((m) => !drop.has(m.id)) };
}

/** 全部材を消した記録(部材を空、通し番号を 1 に戻し、実行の記録を残す)。 */
export function clearedRecord(record: BimRecord): BimRecord {
  const nextSeq = Object.fromEntries([...new Set([...BIM_KINDS, ...Object.keys(record.nextSeq)])].map((k) => [k, 1])) as unknown as BimNextSeq;
  return { ...record, members: [], nextSeq };
}

export class BimRepository {
  readonly #storage: () => BimStorage;

  constructor(storage: () => BimStorage) {
    this.#storage = storage;
  }

  /** 読む。notFound は空の記録(版 null)。読めない記録は unreadable(版を添える)。投げない。 */
  async read(scope: PlacementScope): Promise<Result<BimDoc>> {
    let doc: { readonly version: Version; readonly bytes: Uint8Array };
    try {
      doc = await this.#storage().getSiteDoc(scope, BIM_DOC_NAME);
    } catch (e) {
      if (e instanceof StorageError && e.kind === 'notFound') return ok({ state: 'ok', record: emptyBimRecord(), version: null });
      return storageErr(e);
    }
    const parsed = parseBimRecord(doc.bytes);
    if (parsed.ok) return ok({ state: 'ok', record: parsed.record, version: doc.version });
    return ok({ state: 'unreadable', reason: parsed.reason, version: doc.version });
  }

  /**
   * 読んで fn を当て、読んだ版を条件に書く。conflict なら読み直して retries 回まで当て直す。fn の失敗はそのまま返して書かない。
   * 読めない記録は corrupt、新しい版の記録は readOnly。部材とオブジェクトの 10,000 件か UTF-8 の 16 MiB を超えれば書かずに tooLarge。
   * op は準備へファイルを書いた操作 ID(当て直しも同じ op で書く)。putSiteDoc が outcomeUnknown なら queryOperation で成立を確かめる。
   */
  async update<T>(
    scope: PlacementScope,
    fn: (record: BimRecord, version: Version | null) => Result<{ readonly record: BimRecord; readonly value: T }>,
    retries: number,
    op: OperationId | null = null,
  ): Promise<Result<{ readonly version: Version; readonly value: T }>> {
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      const read = await this.read(scope);
      if (!read.ok) return read;
      const doc = read.value;
      if (doc.state === 'unreadable') return err(doc.reason === 'corrupt' ? 'corrupt' : 'readOnly');
      const applied = fn(doc.record, doc.version);
      if (!applied.ok) return applied;
      if (applied.value.record.members.length > BIM_LIMITS.members) return tooLarge();
      const bytes = encodeBimRecord(applied.value.record);
      if (bytes.byteLength > BIM_LIMITS.recordBytes) return tooLarge();
      try {
        const version = await this.#storage().putSiteDoc(scope, BIM_DOC_NAME, bytes, doc.version === null ? { kind: 'absent' } : { kind: 'match', version: doc.version }, op);
        return ok({ version, value: applied.value.value });
      } catch (e) {
        if (e instanceof StorageError && e.kind === 'conflict') continue;
        if (e instanceof StorageError && e.kind === 'outcomeUnknown' && op !== null) {
          // 成立したかを確かめてから結果に従う(§14.9.1)。
          try {
            const state = await this.#storage().queryOperation(op);
            if (state.state === 'done') return ok({ version: state.version as Version, value: applied.value.value });
          } catch {
            // 確かめられなければ元の失敗のまま。
          }
        }
        return storageErr(e);
      }
    }
    return err('conflict');
  }

  /** 記録に属するファイルを操作 op の準備へ書く(§20.4.4)。失敗は保存先の種別の Result。 */
  async writeFiles(scope: PlacementScope, op: OperationId, files: ReadonlyMap<string, Uint8Array>): Promise<Result<void>> {
    try {
      await writeObjectFiles(this.#storage(), scope, op, files);
      return ok(undefined);
    } catch (e) {
      return storageErr(e);
    }
  }

  /** オブジェクトのファイルを読んで照合する(§20.4.4)。投げない。 */
  loadFiles(scope: PlacementScope, objects: readonly BimObject[], known?: ReadonlySet<string>): Promise<ObjectFilesLoaded> {
    return loadObjectFiles(this.#storage(), scope, objects, known);
  }

  /** 準備を取りやめる(bim:discard)。失敗は回収に任せる。 */
  async abortOperation(op: OperationId): Promise<void> {
    await this.#storage().abortOperation(op).catch(() => undefined);
  }

  /**
   * 全部材を消す(bim:delete の all)。読める記録は部材と通し番号を空にして実行の記録を残して書き、壊れた記録は文書ごと消して版 null を返す。
   * 新しい版の記録は readOnly。文書が無ければ何もせずに版 null。
   */
  async clear(scope: PlacementScope, retries: number): Promise<Result<{ readonly version: Version | null }>> {
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      const read = await this.read(scope);
      if (!read.ok) return read;
      const doc = read.value;
      if (doc.state === 'ok') {
        if (doc.version === null) return ok({ version: null });
        // 当て直しは update が受け持つ(読み直した記録が壊れていれば corrupt で返る)。
        const r = await this.update(scope, (record) => ok({ record: clearedRecord(record), value: null }), retries - attempt);
        return r.ok ? ok({ version: r.value.version }) : r;
      }
      if (doc.reason === 'newerFormat') return err('readOnly');
      try {
        // 消し残したファイル(filesLeft)は回収に任せる。
        await this.#storage().removeSiteDoc(scope, BIM_DOC_NAME, doc.version);
        return ok({ version: null });
      } catch (e) {
        if (e instanceof StorageError && e.kind === 'conflict') continue;
        if (e instanceof StorageError && e.kind === 'notFound') return ok({ version: null });
        return storageErr(e);
      }
    }
    return err('conflict');
  }
}
