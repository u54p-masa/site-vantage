// POIツールの口(詳細設計 §26.2)。POI の作成・更新・削除、サイトの利用者グループ、表のファイルの読み書き。main と preload と renderer が使う。
// shared は Node も electron も import しない。
import type { Vec3 } from './node-box.ts';
import type { Result } from './result.ts';

export const POI_CHANNELS = {
  create: 'pois:create',
  update: 'pois:update',
  remove: 'pois:delete',
  groups: 'pois:groups',
  fileOpen: 'poi-file:open',
  fileSave: 'poi-file:save',
} as const;

export const POI_LIMITS = {
  /** 1 回の作成・更新の件数。 */
  writeMax: 200,
  /** 1 回の削除の件数。 */
  deleteMax: 500,
  /** IVION へ 1 回に送る件数(詳細設計 §26.8)。 */
  batch: 50,
  /** 同時に送る削除の数。 */
  deleteConcurrency: 4,
  textMax: 64 * 1024,
  attributeKeyMax: 256,
  attributeValueMax: 4096,
  attributesMax: 200,
  /** 読むファイルの上限(32 MiB)と書くファイルの上限(64 MiB)。 */
  openBytesMax: 32 * 1024 * 1024,
  saveBytesMax: 64 * 1024 * 1024,
  fileNameMax: 200,
} as const;

/** 位置未登録の POI の位置(mmview2 と同じ。詳細設計 §26.2)。 */
export const UNREGISTERED_LOCATION: Vec3 = [0, 0, -3776];
/** 新しい POI の姿勢(x, y, z, w。mmview2・mkr2poi と同じ)。 */
export const NEW_POI_ORIENTATION: readonly [number, number, number, number] = [1, 0, 0, 0];

/** z が -3776 m 以下なら位置未登録。 */
export const isUnregistered = (location: Vec3): boolean => location[2] <= UNREGISTERED_LOCATION[2];

export type LocalizedTexts = Readonly<Record<string, string>>;
export type PoiAttributes = Readonly<Record<string, string>>;

/** 作る POI。 */
export interface PoiCreate {
  readonly location: Vec3;
  readonly orientation: readonly [number, number, number, number];
  readonly typeId: number | null;
  readonly titles: LocalizedTexts;
  readonly descriptions: LocalizedTexts;
  readonly attributes: PoiAttributes;
}

/** 変える POI(渡した項目だけを変える)。 */
export interface PoiUpdate {
  readonly id: number;
  readonly location?: Vec3;
  readonly typeId?: number | null;
  readonly titles?: LocalizedTexts;
  readonly descriptions?: LocalizedTexts;
  readonly attributes?: PoiAttributes;
  readonly groupRead?: number;
  readonly groupWrite?: number;
}

/** 作成・更新の値。count は IVION の応答の配列の長さ(読めなければ null)。 */
export interface PoiWriteResult {
  readonly count: number | null;
}

export interface PoiDeleteResult {
  readonly deleted: readonly number[];
  readonly failed: readonly { readonly id: number; readonly error: string }[];
}

export interface PoiGroupNode {
  readonly id: number;
  readonly name: string;
  readonly children: readonly PoiGroupNode[];
}

export interface PoiGroupTree {
  readonly groups: readonly PoiGroupNode[];
  /** 利用者がこのサイトで公開(グループ 0)にできるか。 */
  readonly canMakePublic: boolean;
}

export const POI_FILE_EXTENSIONS = ['xlsx', 'csv'] as const;
export type PoiFileExtension = (typeof POI_FILE_EXTENSIONS)[number];

export interface PoiFile {
  readonly name: string;
  readonly bytes: Uint8Array;
}

export interface PoiFileSave {
  readonly name: string;
  readonly extension: PoiFileExtension;
  readonly bytes: Uint8Array;
}

export interface PoiBridge {
  poisCreate(handle: number, creates: readonly PoiCreate[]): Promise<Result<PoiWriteResult>>;
  poisUpdate(handle: number, updates: readonly PoiUpdate[]): Promise<Result<PoiWriteResult>>;
  poisDelete(handle: number, ids: readonly number[]): Promise<Result<PoiDeleteResult>>;
  poisGroups(handle: number): Promise<Result<PoiGroupTree>>;
  poiFileOpen(): Promise<Result<PoiFile | null>>;
  poiFileSave(request: PoiFileSave): Promise<Result<string | null>>;
}

// ---- 検証 ----

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isId = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);
const isGroupId = (v: unknown): v is number => isId(v) && v >= 0;
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const LANG_KEY = /^[A-Za-z][A-Za-z_-]{0,15}$/;

function vec(v: unknown, n: number): number[] | null {
  return Array.isArray(v) && v.length === n && v.every(finite) ? [...(v as number[])] : null;
}

function texts(v: unknown): Record<string, string> | null {
  if (!isRecord(v)) return null;
  const out: Record<string, string> = {};
  for (const [k, value] of Object.entries(v)) {
    if (!LANG_KEY.test(k) || typeof value !== 'string' || value.length > POI_LIMITS.textMax) return null;
    out[k] = value;
  }
  return out;
}

function attributes(v: unknown): Record<string, string> | null {
  if (!isRecord(v)) return null;
  const entries = Object.entries(v);
  if (entries.length > POI_LIMITS.attributesMax) return null;
  const out: Record<string, string> = {};
  for (const [k, value] of entries) {
    if (k === '' || k.length > POI_LIMITS.attributeKeyMax || typeof value !== 'string' || value.length > POI_LIMITS.attributeValueMax) return null;
    out[k] = value;
  }
  return out;
}

function list(v: unknown, max: number): unknown[] | null {
  return Array.isArray(v) && v.length >= 1 && v.length <= max ? v : null;
}

/** pois:create の引数。1 件でも形が違えば null。 */
export function parsePoiCreates(v: unknown): PoiCreate[] | null {
  const rows = list(v, POI_LIMITS.writeMax);
  if (rows === null) return null;
  const out: PoiCreate[] = [];
  for (const row of rows) {
    if (!isRecord(row)) return null;
    const location = vec(row['location'], 3);
    const orientation = vec(row['orientation'], 4);
    const typeId = row['typeId'];
    const titles = texts(row['titles']);
    const descriptions = texts(row['descriptions']);
    const attrs = attributes(row['attributes']);
    if (location === null || orientation === null || !(typeId === null || isId(typeId)) || titles === null || descriptions === null || attrs === null) return null;
    out.push({ location: location as unknown as Vec3, orientation: orientation as unknown as PoiCreate['orientation'], typeId, titles, descriptions, attributes: attrs });
  }
  return out;
}

/** pois:update の引数。ID が重なる・変える項目の無い行があれば null。 */
export function parsePoiUpdates(v: unknown): PoiUpdate[] | null {
  const rows = list(v, POI_LIMITS.writeMax);
  if (rows === null) return null;
  const seen = new Set<number>();
  const out: PoiUpdate[] = [];
  for (const row of rows) {
    if (!isRecord(row) || !isId(row['id']) || seen.has(row['id'])) return null;
    seen.add(row['id']);
    const u: { -readonly [K in keyof PoiUpdate]: PoiUpdate[K] } = { id: row['id'] };
    if ('location' in row) {
      const location = vec(row['location'], 3);
      if (location === null) return null;
      u.location = location as unknown as Vec3;
    }
    if ('typeId' in row) {
      const t = row['typeId'];
      if (!(t === null || isId(t))) return null;
      u.typeId = t;
    }
    for (const key of ['titles', 'descriptions'] as const) {
      if (key in row) {
        const value = texts(row[key]);
        if (value === null) return null;
        u[key] = value;
      }
    }
    if ('attributes' in row) {
      const value = attributes(row['attributes']);
      if (value === null) return null;
      u.attributes = value;
    }
    for (const key of ['groupRead', 'groupWrite'] as const) {
      if (key in row) {
        const value = row[key];
        if (!isGroupId(value)) return null;
        u[key] = value;
      }
    }
    if (Object.keys(u).length === 1) return null;
    out.push(u);
  }
  return out;
}

/** pois:delete の引数(重ならない ID の 1〜500 件)。 */
export function parsePoiIds(v: unknown): number[] | null {
  const rows = list(v, POI_LIMITS.deleteMax);
  if (rows === null || !rows.every(isId) || new Set(rows).size !== rows.length) return null;
  return [...(rows as number[])];
}

/** poi-file:save の引数。 */
export function parsePoiFileSave(v: unknown): PoiFileSave | null {
  if (!isRecord(v)) return null;
  const { name, extension, bytes } = v;
  if (typeof name !== 'string' || name.length === 0 || name.length > POI_LIMITS.fileNameMax || /[\\/]/.test(name)) return null;
  if (!(POI_FILE_EXTENSIONS as readonly unknown[]).includes(extension)) return null;
  if (!(bytes instanceof Uint8Array) || bytes.byteLength > POI_LIMITS.saveBytesMax) return null;
  return { name, extension: extension as PoiFileExtension, bytes };
}
