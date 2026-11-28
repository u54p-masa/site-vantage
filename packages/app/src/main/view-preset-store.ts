// ビュープリセットの保存(詳細設計 §70.3.1)。userData/view-presets/<instanceId>/<siteId>.json をサイトごとに持ち、読んだ列はメモリに写す。
// 作法はプロジェクトの保存(project-store.ts)と計測の保存(measure-store.ts)と同じ: 書きはメモリへ当ててから全体を書き、書けなくてもメモリは新しいままにして saved を偽で返す。
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { VIEW_PRESET_LIMITS, type ViewPreset, type ViewPresetList, type ViewPresetSaved, putPreset, sanitizePresets } from '../shared/view-preset-api.ts';
import { writeJsonAtomic } from './json-file.ts';
import { safeLog } from './safe-log.ts';

export const VIEW_PRESET_DIR = 'view-presets';
export const VIEW_PRESET_VERSION = 1;

interface Entry {
  list: readonly ViewPreset[];
  /** 読めずに退避した。最初の list で 1 回だけ返す。 */
  loadFailed: boolean;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** パスに入れるのはメインが発番した UUID の形と整数だけ。 */
const SAFE_ID = /^[0-9A-Za-z-]{1,64}$/;

export class ViewPresetStore {
  readonly #root: string;
  readonly #entries = new Map<string, Entry>();

  constructor(userData: string) {
    this.#root = join(userData, VIEW_PRESET_DIR);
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
    if (!existsSync(path)) return { list: [], loadFailed: false };
    let parsed: unknown;
    try {
      if (statSync(path).size > VIEW_PRESET_LIMITS.fileBytes) return this.#quarantine(path);
      parsed = JSON.parse(readFileSync(path, 'utf8'));
    } catch {
      return this.#quarantine(path);
    }
    if (!isRecord(parsed) || parsed['version'] !== VIEW_PRESET_VERSION || !Array.isArray(parsed['presets'])) return this.#quarantine(path);
    return { list: sanitizePresets(parsed['presets']), loadFailed: false };
  }

  /** 読めないファイルは 1 世代だけ <siteId>.json.broken へ残し、空の列で始める。 */
  #quarantine(path: string): Entry {
    safeLog('viewPresetReset');
    try {
      rmSync(`${path}.broken`, { force: true });
      renameSync(path, `${path}.broken`);
    } catch {
      safeLog('viewPresetWriteFailed');
    }
    return { list: [], loadFailed: true };
  }

  #write(instanceId: string, siteId: number, list: readonly ViewPreset[]): boolean {
    try {
      mkdirSync(this.#dir(instanceId), { recursive: true });
      writeJsonAtomic(this.#path(instanceId, siteId), { version: VIEW_PRESET_VERSION, presets: list });
      return true;
    } catch {
      safeLog('viewPresetWriteFailed');
      return false;
    }
  }

  list(instanceId: string, siteId: number): ViewPresetList {
    const entry = this.#entry(instanceId, siteId);
    const loadFailed = entry.loadFailed;
    entry.loadFailed = false;
    return { presets: entry.list, loadFailed };
  }

  /** 検証済みの 1 件を入れるか置き換える。新しい ID で上限を超えるなら null。 */
  put(instanceId: string, siteId: number, preset: ViewPreset): ViewPresetSaved | null {
    const entry = this.#entry(instanceId, siteId);
    const next = putPreset(entry.list, preset);
    if (next === null) return null;
    entry.list = next;
    return { saved: this.#write(instanceId, siteId, next) };
  }

  /** 消す(無い ID は数えない。1 件も消えなければ書かない)。 */
  remove(instanceId: string, siteId: number, ids: readonly string[]): ViewPresetSaved {
    const entry = this.#entry(instanceId, siteId);
    const drop = new Set(ids);
    const next = entry.list.filter((p) => !drop.has(p.id));
    if (next.length === entry.list.length) return { saved: true };
    entry.list = next;
    return { saved: this.#write(instanceId, siteId, next) };
  }

  /** インスタンスの削除: view-presets/<instanceId>/ を消し、写しも捨てる。 */
  removeInstance(instanceId: string): void {
    for (const key of [...this.#entries.keys()]) if (key.startsWith(`${instanceId}/`)) this.#entries.delete(key);
    try {
      rmSync(this.#dir(instanceId), { recursive: true, force: true });
    } catch {
      safeLog('viewPresetWriteFailed');
    }
  }
}
