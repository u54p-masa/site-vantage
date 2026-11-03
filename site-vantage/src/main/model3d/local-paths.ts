// ローカルの保存先の置き場の中のパス(詳細設計 §14.3.4、機能設計 §13.5.1・§13.5.4)。
// このモジュールの関数を通さずにパスを組まない。拒んだときの例外はパスを持たない。
import { createHash } from 'node:crypto';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { normalizeFileName } from '../../shared/model3d-api.ts';
import { normalizeInstanceUrl } from '../instance-store.ts';
import type { LocalFs } from './local-files.ts';
import { InvalidArgumentError, StorageError, isSiteDocName, type PlacementScope, type RecordId, type SiteDocName } from './storage-provider.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** ローカルの保存先の ID の形(小文字の UUID)。 */
export const isLocalRecordId = (value: unknown): value is RecordId => typeof value === 'string' && UUID.test(value);

export function assertRecordId(value: unknown): RecordId {
  if (!isLocalRecordId(value)) throw new InvalidArgumentError();
  return value;
}

/** サイト ID: 0 以上の安全な整数。 */
export function assertSiteId(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new InvalidArgumentError();
  return value;
}

/** 操作 ID: 小文字の UUID。 */
export function assertOperationId(value: unknown): string {
  if (typeof value !== 'string' || !UUID.test(value)) throw new InvalidArgumentError();
  return value;
}

/** ファイル名を NFC にそろえて規則で確かめる(shared の normalizeFileName と同じ規則)。そろえた名前を返す。 */
export function assertFileName(value: unknown): string {
  const name = normalizeFileName(value);
  if (name === null) throw new InvalidArgumentError();
  return name;
}

/** サイトの文書の名前: SITE_DOCS のキーだけ(パスに直接入れない。詳細設計 §18.2.3)。 */
export function assertSiteDocName(value: unknown): SiteDocName {
  if (!isSiteDocName(value)) throw new InvalidArgumentError();
  return value;
}

/** 範囲の URL を正規化する(機能設計 §2.4.1)。正規化できなければ形の誤り。 */
export function normalizeScopeUrl(instanceUrl: unknown): string {
  if (typeof instanceUrl !== 'string') throw new InvalidArgumentError();
  const normalized = normalizeInstanceUrl(instanceUrl, true);
  if (!normalized.ok) throw new InvalidArgumentError();
  return normalized.url;
}

/** インスタンスの鍵: 正規化の後の URL の SHA-256 の先頭 32 桁。 */
export function instanceKey(instanceUrl: string): string {
  return createHash('sha256').update(normalizeScopeUrl(instanceUrl), 'utf8').digest('hex').slice(0, 32);
}

/** 変換結果の名前(拡張子を .json に替える。拡張子が無ければ足す。mmview2 と同じ)。 */
export function convertedNameOf(name: string): string {
  return `${name.replace(/\.[^.]+$/, '')}.json`;
}

const isErrno = (e: unknown, code: string): boolean => typeof e === 'object' && e !== null && (e as { code?: unknown }).code === code;

/** 置き場の根と、その中のパスの組み立て。根の実体は作るときの realpath で決め、以後は変えない。 */
export class LocalPaths {
  readonly root: string;
  readonly #fs: Pick<LocalFs, 'lstat'>;

  private constructor(root: string, fs: Pick<LocalFs, 'lstat'>) {
    this.root = root;
    this.#fs = fs;
  }

  static async create(root: string, fs: Pick<LocalFs, 'lstat' | 'mkdir' | 'realpath'>): Promise<LocalPaths> {
    await fs.mkdir(root, { recursive: true });
    return new LocalPaths(await fs.realpath(root), fs);
  }

  /**
   * 根からの段を組み立てて resolve し、根の中にあることを確かめる。段は検証を通した値を渡す。
   * 根の外・絶対・根そのものは形の誤り(パスを例外に載せない)。
   */
  resolve(...segments: readonly string[]): string {
    for (const s of segments) if (typeof s !== 'string' || s === '' || s.includes('\0')) throw new InvalidArgumentError();
    const target = resolve(this.root, ...segments);
    const rel = relative(this.root, target);
    if (rel === '' || isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`)) throw new InvalidArgumentError();
    return target;
  }

  /** 根からの相対(直列化の表の鍵と控えに使う。区切りは / にそろえる)。 */
  relativeOf(abs: string): string {
    return relative(this.root, abs).split(sep).join('/');
  }

  /** 控えに残した相対から戻す。根の外なら形の誤り。 */
  fromRelative(rel: string): string {
    return this.resolve(...rel.split('/'));
  }

  /**
   * 開く前に、根の直下から目的までの各段を lstat し、シンボリックリンク・ジャンクションがあれば readOnly。
   * まだ無い段(ENOENT)から先は作るものとして通す。
   */
  async guard(abs: string): Promise<void> {
    const rel = relative(this.root, abs);
    if (rel === '' || isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`)) throw new InvalidArgumentError();
    let current = this.root;
    for (const part of rel.split(sep)) {
      current = join(current, part);
      let st;
      try {
        st = await this.#fs.lstat(current);
      } catch (e) {
        if (isErrno(e, 'ENOENT') || isErrno(e, 'ENOTDIR')) return;
        throw e;
      }
      if (st.isSymbolicLink()) throw new StorageError('readOnly');
    }
  }

  // ---- 並び(機能設計 §13.5.1) ----

  get tmpDir(): string {
    return this.resolve('.tmp');
  }
  get stagingRoot(): string {
    return this.resolve('.staging');
  }
  stagingDir(op: string): string {
    return this.resolve('.staging', assertOperationId(op));
  }
  get placementsRoot(): string {
    return this.resolve('placements');
  }
  placementDir(scope: PlacementScope): string {
    return this.resolve('placements', instanceKey(scope.instanceUrl));
  }
  instanceFile(scope: PlacementScope): string {
    return this.resolve('placements', instanceKey(scope.instanceUrl), 'instance.json');
  }
  recordsDir(scope: PlacementScope): string {
    return this.resolve('placements', instanceKey(scope.instanceUrl), 'records', String(assertSiteId(scope.siteId)));
  }
  recordFile(scope: PlacementScope, id: string): string {
    return this.resolve('placements', instanceKey(scope.instanceUrl), 'records', String(assertSiteId(scope.siteId)), `${assertRecordId(id)}.json`);
  }
  iconFile(scope: PlacementScope, id: string): string {
    return this.resolve('placements', instanceKey(scope.instanceUrl), 'icons', String(assertSiteId(scope.siteId)), `${assertRecordId(id)}.png`);
  }
  modelDir(scope: PlacementScope, id: string): string {
    return this.resolve('placements', instanceKey(scope.instanceUrl), 'models', String(assertSiteId(scope.siteId)), assertRecordId(id));
  }
  modelFile(scope: PlacementScope, id: string, name: string): string {
    return this.resolve('placements', instanceKey(scope.instanceUrl), 'models', String(assertSiteId(scope.siteId)), assertRecordId(id), assertFileName(name));
  }
  // サイトの文書(詳細設計 §18.2.3): records/<サイト ID>/site-<名前>.json と models/<サイト ID>/site-<名前>/<ファイル名>。
  // 配置の一覧は <UUID>.json の名前だけを読むので、文書は一覧に出ない。
  siteDocFile(scope: PlacementScope, name: string): string {
    return this.resolve('placements', instanceKey(scope.instanceUrl), 'records', String(assertSiteId(scope.siteId)), `site-${assertSiteDocName(name)}.json`);
  }
  siteDocFilesDir(scope: PlacementScope, name: string): string {
    return this.resolve('placements', instanceKey(scope.instanceUrl), 'models', String(assertSiteId(scope.siteId)), `site-${assertSiteDocName(name)}`);
  }
  siteDocFilePath(scope: PlacementScope, name: string, file: string): string {
    return this.resolve('placements', instanceKey(scope.instanceUrl), 'models', String(assertSiteId(scope.siteId)), `site-${assertSiteDocName(name)}`, assertFileName(file));
  }
  // ラベル(AI のラベル付け。詳細設計 §15.8.1): labels/<インスタンスの鍵>/records/<サイト ID>/<ID>.json と files/<サイト ID>/<ID>/<名前>。
  labelInstanceDir(instanceUrl: string): string {
    return this.resolve('labels', instanceKey(instanceUrl));
  }
  labelRecordsDir(scope: PlacementScope): string {
    return this.resolve('labels', instanceKey(scope.instanceUrl), 'records', String(assertSiteId(scope.siteId)));
  }
  labelRecordFile(scope: PlacementScope, id: string): string {
    return this.resolve('labels', instanceKey(scope.instanceUrl), 'records', String(assertSiteId(scope.siteId)), `${assertRecordId(id)}.json`);
  }
  labelFilesDir(scope: PlacementScope, id: string): string {
    return this.resolve('labels', instanceKey(scope.instanceUrl), 'files', String(assertSiteId(scope.siteId)), assertRecordId(id));
  }
  labelFile(scope: PlacementScope, id: string, name: string): string {
    return this.resolve('labels', instanceKey(scope.instanceUrl), 'files', String(assertSiteId(scope.siteId)), assertRecordId(id), assertFileName(name));
  }
  // 結果の置き場(メッシュ化の結果。詳細設計 §17.2.4): results/<インスタンスの鍵>/records/<サイト ID>/<ID>.json と files/<サイト ID>/<ID>/<名前>。
  get resultsRoot(): string {
    return this.resolve('results');
  }
  resultRecordsDir(scope: PlacementScope): string {
    return this.resolve('results', instanceKey(scope.instanceUrl), 'records', String(assertSiteId(scope.siteId)));
  }
  resultRecordFile(scope: PlacementScope, id: string): string {
    return this.resolve('results', instanceKey(scope.instanceUrl), 'records', String(assertSiteId(scope.siteId)), `${assertRecordId(id)}.json`);
  }
  resultFilesDir(scope: PlacementScope, id: string): string {
    return this.resolve('results', instanceKey(scope.instanceUrl), 'files', String(assertSiteId(scope.siteId)), assertRecordId(id));
  }
  resultFile(scope: PlacementScope, id: string, name: string): string {
    return this.resolve('results', instanceKey(scope.instanceUrl), 'files', String(assertSiteId(scope.siteId)), assertRecordId(id), assertFileName(name));
  }
  get libraryDir(): string {
    return this.resolve('library');
  }
  get catalogFile(): string {
    return this.resolve('library', 'catalog.json');
  }
  get cadlibDir(): string {
    return this.resolve('library', 'cadlib');
  }
  itemDir(id: string): string {
    return this.resolve('library', 'cadlib', assertRecordId(id));
  }
  itemFile(id: string, name: string): string {
    return this.resolve('library', 'cadlib', assertRecordId(id), assertFileName(name));
  }
}
