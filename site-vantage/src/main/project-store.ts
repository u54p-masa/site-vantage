// プロジェクトエクスプローラーの保存(詳細設計 §63.3.1)。userData/projects/<instanceId>/<siteId>.json をサイトごとに持ち、読んだ文書はメモリに写す。
// 作法は計測の保存(measure-store.ts)と同じ: 書きはメモリへ当ててから全体を書き、書けなくてもメモリは新しいままにして saved を偽で返す。
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { EMPTY_PROJECT_DOC, PROJECT_LIMITS, type ProjectDoc, type ProjectLoaded, type ProjectSaved, type ProjectSummary, parseProjectDoc, projectSummaries } from '../shared/project-api.ts';
import { writeJsonAtomic } from './json-file.ts';
import { safeLog } from './safe-log.ts';

export const PROJECT_DIR = 'projects';
export const PROJECT_VERSION = 1;

interface Entry {
  doc: ProjectDoc;
  /** 読めずに退避した。最初の get で 1 回だけ返す。 */
  loadFailed: boolean;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** パスに入れるのはメインが発番した UUID の形と整数だけ。 */
const SAFE_ID = /^[0-9A-Za-z-]{1,64}$/;

export class ProjectStore {
  readonly #root: string;
  readonly #entries = new Map<string, Entry>();

  constructor(userData: string) {
    this.#root = join(userData, PROJECT_DIR);
  }

  #dir(instanceId: string): string {
    if (!SAFE_ID.test(instanceId)) throw new Error('instanceId の形が違う');
    return join(this.#root, instanceId);
  }

  #path(instanceId: string, siteId: number): string {
    if (!Number.isSafeInteger(siteId) || siteId < 0) throw new Error('siteId の形が違う');
    return join(this.#dir(instanceId), `${siteId}.json`);
  }

  #entry(instanceId: string, siteId: number): Entry {
    const key = `${instanceId}/${siteId}`;
    let entry = this.#entries.get(key);
    if (entry === undefined) {
      entry = this.#read(this.#path(instanceId, siteId));
      this.#entries.set(key, entry);
    }
    return entry;
  }

  #read(path: string): Entry {
    if (!existsSync(path)) return { doc: EMPTY_PROJECT_DOC, loadFailed: false };
    let parsed: unknown;
    try {
      if (statSync(path).size > PROJECT_LIMITS.fileBytes) return this.#quarantine(path);
      parsed = JSON.parse(readFileSync(path, 'utf8'));
    } catch {
      return this.#quarantine(path);
    }
    if (!isRecord(parsed) || parsed['version'] !== PROJECT_VERSION) return this.#quarantine(path);
    const doc = parseProjectDoc(parsed);
    return doc === null ? this.#quarantine(path) : { doc, loadFailed: false };
  }

  /** 読めないファイルは 1 世代だけ <siteId>.json.broken へ残し、空の文書で始める。 */
  #quarantine(path: string): Entry {
    safeLog('projectReset');
    try {
      rmSync(`${path}.broken`, { force: true });
      renameSync(path, `${path}.broken`);
    } catch {
      safeLog('projectWriteFailed');
    }
    return { doc: EMPTY_PROJECT_DOC, loadFailed: true };
  }

  get(instanceId: string, siteId: number): ProjectLoaded {
    const entry = this.#entry(instanceId, siteId);
    const loadFailed = entry.loadFailed;
    entry.loadFailed = false;
    return { doc: entry.doc, loadFailed };
  }

  /** 検証済みの文書で置き換えて全体を書く。 */
  put(instanceId: string, siteId: number, doc: ProjectDoc): ProjectSaved {
    const entry = this.#entry(instanceId, siteId);
    entry.doc = doc;
    try {
      mkdirSync(this.#dir(instanceId), { recursive: true });
      writeJsonAtomic(this.#path(instanceId, siteId), { version: PROJECT_VERSION, ...doc });
      return { saved: true };
    } catch {
      safeLog('projectWriteFailed');
      return { saved: false };
    }
  }

  /** そのサイトのプロジェクトの要約(退避の印は消費しない)。 */
  peek(instanceId: string, siteId: number): ProjectSummary[] {
    return projectSummaries(this.#entry(instanceId, siteId).doc);
  }

  /** インスタンスの削除: projects/<instanceId>/ を消し、写しも捨てる。 */
  removeInstance(instanceId: string): void {
    for (const key of [...this.#entries.keys()]) if (key.startsWith(`${instanceId}/`)) this.#entries.delete(key);
    try {
      rmSync(this.#dir(instanceId), { recursive: true, force: true });
    } catch {
      safeLog('projectWriteFailed');
    }
  }
}
