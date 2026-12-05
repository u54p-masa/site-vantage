// 手元の bundle の行の一覧と記録の鍵(詳細設計 §72.6.1・§72.6.2)。行は settings.json の bundles に持つ。
// Backend の状態に依らない処理(行の InstanceView を作る所など)もここに置き、ipc.ts には分岐と配線だけを置く。
import { createHash, randomUUID } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import { basename, extname } from 'node:path';
import type { InstanceView } from '../../shared/bridge-api.ts';
import type { BundleRecord, SettingsStore } from '../settings-store.ts';

/** 行の上限(§72.6.2)。越えたら一番古い行を落とす(記録は残る)。 */
export const MAX_BUNDLE_ROWS = 50;
/** 記録の鍵の頭(§72.6.1)。 */
export const BUNDLE_KEY_PREFIX = 'bundle-';

/** 記録の鍵: BUNDLE_KEY_PREFIX + sha256(serial) の 16 進の先頭 32 字。serial に記号があっても保存先のフォルダ名の決まり(英数字とハイフン、64 字まで)を満たす。 */
export function bundleRecordKey(serial: string): string {
  return BUNDLE_KEY_PREFIX + createHash('sha256').update(serial, 'utf8').digest('hex').slice(0, 32);
}

/**
 * bundle の置き場所の範囲の URL(詳細設計 §72.10)。3D モデル・AI のラベル・メッシュ・BIM の置き場所の鍵(PlacementScope の instanceUrl)にだけ使い、通信しない。
 * .invalid は名前の引けない予約の名前(RFC 2606)で、normalizeInstanceUrl を同じ値で通り、どの IVION のインスタンスの URL とも重ならない。
 */
export function bundleScopeUrl(recordKey: string): string {
  return `https://bundle.invalid/${recordKey}`;
}

const RECORD_KEY_RE = new RegExp(`^${BUNDLE_KEY_PREFIX}[0-9a-f]{32}$`);

/** bundleRecordKey の形か(頭は BUNDLE_KEY_PREFIX の 1 か所だけで持つ)。 */
export const isBundleRecordKey = (id: string): boolean => RECORD_KEY_RE.test(id);

/** 「bundle を開く」のダイアログの絞り込み(§75.1)。NVD も同じ入口で開く。中身の種類は拡張子でなく読み取りプロセスが決める。 */
export const BUNDLE_OPEN_FILTERS: readonly { readonly name: string; readonly extensions: readonly string[] }[] = [{ name: 'bundle / NVD', extensions: ['bundle', 'zip', 'nvd'] }];

/** 在るかの確かめの時間切れ(§72.6.4)。届かないネットワークの置き場(切れた NAS・応答しない NFS・SMB)でも、入口の一覧と開く道を止めない。 */
export const BUNDLE_STAT_TIMEOUT_MS = 2000;

/** 普通のファイルとしてあるか(bundleFileExists の既定の確かめ)。調べられなければ投げる。 */
export async function isRegularFile(path: string): Promise<boolean> {
  return (await fsp.stat(path)).isFile();
}

/**
 * 行のファイルがあるか(行の missing と siteOpen の notFound。§72.6.4)。check を timeoutMs の時間切れを付けて流す。
 * 時間切れ・例外(権限が無いなど)・偽は「無い」とし、投げない(一覧の口を落とさない)。
 */
export function bundleFileExists(path: string, check: (path: string) => Promise<boolean> = isRegularFile, timeoutMs = BUNDLE_STAT_TIMEOUT_MS): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), timeoutMs);
    const settle = (exists: boolean): void => {
      clearTimeout(timer);
      resolve(exists);
    };
    try {
      check(path).then(
        (exists) => settle(exists === true),
        () => settle(false),
      );
    } catch {
      settle(false);
    }
  });
}

/**
 * bundle の行の InstanceView(§72.6.1)。今の画面の「ログイン済みならサイトの一覧を読む」流れをそのまま通すため、
 * auth は loggedIn・connectivity は online にする。画面は kind を見てログインとオンラインの表示を出さない。
 */
export function bundleView(row: BundleRecord, exists: boolean): InstanceView {
  return { id: row.id, kind: 'bundle', url: '', name: row.name, path: row.path, missing: !exists, auth: 'loggedIn', connectivity: 'online', reason: null, lastOnlineAt: null };
}

export class BundleStore {
  readonly #settings: Pick<SettingsStore, 'bundles' | 'setBundles'>;
  readonly #newId: () => string;

  constructor(settings: Pick<SettingsStore, 'bundles' | 'setBundles'>, options: { readonly newId?: () => string } = {}) {
    this.#settings = settings;
    this.#newId = options.newId ?? randomUUID;
  }

  list(): readonly BundleRecord[] {
    return this.#settings.bundles;
  }

  get(id: string): BundleRecord | undefined {
    return this.#settings.bundles.find((r) => r.id === id);
  }

  /** 同じパスの行があればそれを返す。name は拡張子を除いたファイル名。MAX_BUNDLE_ROWS を越えたら一番古い行(先頭)を落とす。 */
  add(path: string): BundleRecord {
    const rows = this.#settings.bundles;
    const same = rows.find((r) => r.path === path);
    if (same !== undefined) return same;
    const file = basename(path);
    const row: BundleRecord = { id: this.#newId(), path, name: file.slice(0, file.length - extname(file).length) };
    const next = [...rows, row];
    this.#settings.setBundles(next.length > MAX_BUNDLE_ROWS ? next.slice(next.length - MAX_BUNDLE_ROWS) : next);
    return row;
  }

  /** 行だけを消す(記録と作業フォルダは消さない)。無ければ偽。 */
  remove(id: string): boolean {
    const rows = this.#settings.bundles;
    if (!rows.some((r) => r.id === id)) return false;
    this.#settings.setBundles(rows.filter((r) => r.id !== id));
    return true;
  }
}
