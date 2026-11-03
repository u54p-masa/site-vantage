// 3D モデルの IPC のチャネル名・DTO・上限・引数の検証(詳細設計 §14.4)。main・preload・renderer が使う。
// shared は Node も electron も import しない。ID の形は見ず(保存先の isRecordId が見る)、長さと文字だけを見る。
import type { Result } from './result.ts';

export const MODEL3D_CHANNELS = {
  status: 'model3d:status',
  authStart: 'model3d:auth-start',
  placementsList: 'model3d:placements-list',
  placementGet: 'model3d:placement-get',
  placementPut: 'model3d:placement-put',
  placementRemove: 'model3d:placement-remove',
  libraryList: 'model3d:library-list',
  libraryPut: 'model3d:library-put',
  libraryRemove: 'model3d:library-remove',
  categoryAdd: 'model3d:category-add',
  categoryRename: 'model3d:category-rename',
  categoryRemove: 'model3d:category-remove',
  fileStat: 'model3d:file-stat',
  fileRead: 'model3d:file-read',
  prepareBegin: 'model3d:prepare-begin',
  convertedBegin: 'model3d:converted-begin',
  writeChunk: 'model3d:write-chunk',
  writeFinish: 'model3d:write-finish',
  writeAbort: 'model3d:write-abort',
  prepareCopy: 'model3d:prepare-copy',
  opQuery: 'model3d:op-query',
  opAbort: 'model3d:op-abort',
  cancel: 'model3d:cancel',
} as const;

/** アプリの終了の確認(詳細設計 §14.8.4)。 */
export const APP_CLOSE_CHANNELS = {
  close: 'app:close',
  closeRequested: 'app:close-requested',
} as const;

/** メイン → レンダラの知らせ。 */
export const MODEL3D_EVENTS = {
  changed: 'model3d:changed',
  progress: 'model3d:progress',
} as const;

// ---- 上限(詳細設計 §14.4.2) ----

export const MODEL3D_LIMITS = {
  idLength: 200,
  chunkBytes: 16 * 1024 * 1024,
  fileBytes: 1024 * 1024 * 1024,
  openWriters: 8,
  titleLength: 200,
  descriptionLength: 2000,
  positionAbs: 1e8,
  quaternionTolerance: 1e-3,
  attributes: 512,
  attributeNameLength: 100,
  attributeValueLength: 65536,
  heldJsonBytes: 256 * 1024,
  placementJsonBytes: 1024 * 1024,
  categoryLength: 200,
  fileNameBytes: 200,
  /** アイテムと配置の記録の files の数(タイル化したモデルの GLB。詳細設計 §19.3.4)。 */
  filesMax: 2048,
} as const;

// ---- DTO ----

export type OriginCorrection = 'none' | 'center' | 'min' | 'bottom-center';
export const ORIGIN_CORRECTIONS: readonly OriginCorrection[] = ['none', 'center', 'min', 'bottom-center'];
export type FileRole = 'model' | 'icon' | 'thumbnail';
export const FILE_ROLES: readonly FileRole[] = ['model', 'icon', 'thumbnail'];

export interface Point3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}
export interface Quaternion4 extends Point3 {
  readonly w: number;
}
export interface PlacementAttribute {
  readonly name: string;
  readonly value: string;
}

/** レンダラが送る配置の記録の中身(機能設計 §13.5.2)。ID・サイト ID・時刻・アイコンの有無はメインが決める。 */
export interface PlacementInput {
  readonly title: string;
  readonly description: string;
  /** サイト座標(m)。 */
  readonly position: Point3;
  readonly quaternion: Quaternion4;
  /** 名前と文字列の値の対(RvcPoiModel・mmview*・ref*・JN_*・INIT_*・mimic_*・meta_valuesInMeter・mnmx_*・rszeScale* と知らない名前)。 */
  readonly attributes: readonly PlacementAttribute[];
  /** 預かりの欄(POI タイプ・表示グループ・編集グループ・知らない項目)。読んだ値のまま返す。 */
  readonly held: Readonly<Record<string, unknown>>;
  /** アイテムから写したファイルの名前の列(タイル化したモデルの GLB。詳細設計 §19.3.4)。回収・削除・写しはこれも参照に数える。 */
  readonly files?: readonly string[];
  /** 位置を固定した配置(ギズモ・数値入力・再配置の対象から外す。§19.3.4)。 */
  readonly pinned?: boolean;
}

/** 保存先にある配置の記録。 */
export interface PlacementRecord extends PlacementInput {
  readonly formatVersion: number;
  readonly id: string;
  readonly siteId: number;
  readonly hasIcon: boolean;
  /** ISO 8601。 */
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** ライブラリのアイテムの中身(/cadlib/* と同じ項目。itemId は Versioned の id)。 */
export interface LibraryItem {
  readonly categoryName: string;
  readonly title: string;
  readonly fileName: string;
  readonly thumbnailFileName: string | null;
  readonly yUpToZUp?: boolean;
  readonly boundingBoxOriginCorrectionType: OriginCorrection;
  /** 同じアイテムの置き場に並べたファイルの名前の列(.svtiles のタイルの GLB。詳細設計 §19.3.4)。 */
  readonly files?: readonly string[];
}
export type LibraryItemInput = LibraryItem;

export interface VersionedDto<T> {
  readonly id: string;
  readonly version: string;
  readonly content: T;
  readonly writable: boolean;
}
export interface UnreadableDto {
  readonly id: string;
  readonly kind: 'corrupt' | 'newerFormat';
}

export interface PlacementListing {
  readonly records: VersionedDto<PlacementRecord>[];
  readonly unreadable: UnreadableDto[];
}

export interface LibraryListing {
  readonly categories: string[];
  readonly items: VersionedDto<LibraryItem>[];
  readonly unreadable: UnreadableDto[];
  /** 一覧に出さないグループのアイテムの数(REQ-121)。 */
  readonly hiddenCount: number;
  /** 目録が無ければ null。 */
  readonly catalogVersion: string | null;
}

/** 保存先の状態(機能設計 §13.3.2)。 */
export interface StorageStatusDto {
  readonly type: string;
  readonly state: 'ready' | 'authRequired' | 'unavailable';
  readonly placementsWritable: boolean;
  readonly libraryWritable: boolean;
  readonly maxFileBytes: number;
  readonly freeBytes: number | null;
  readonly cachesLocally: boolean;
  readonly guarantee: 'A' | 'B';
}

export type OperationStateDto =
  | { readonly state: 'done'; readonly id: string; readonly version: string }
  | { readonly state: 'prepared' }
  | { readonly state: 'none' };

export type FileRefDto =
  | { readonly area: 'placementModel'; readonly handle: number; readonly id: string; readonly name: string }
  | { readonly area: 'placementIcon'; readonly handle: number; readonly id: string }
  | { readonly area: 'library'; readonly itemId: string; readonly name: string };

export type AreaDto = { readonly kind: 'placements'; readonly handle: number } | { readonly kind: 'library' };

export type WriteConditionDto = { readonly kind: 'absent' } | { readonly kind: 'match'; readonly version: string };

export type Model3dChanged =
  | { readonly area: 'placements'; readonly handle: number; readonly ids: readonly string[] | null }
  | { readonly area: 'library'; readonly ids: readonly string[] | null };

export interface Model3dProgress {
  readonly opId: string;
  readonly done: number;
  readonly total: number;
}

export interface PlacementPutResult {
  readonly id: string;
  readonly version: string;
}
export interface LibraryPutResult {
  readonly id: string;
  readonly version: string;
  readonly catalogVersion: string;
  readonly categoryCreated: boolean;
}
export interface RemoveResult {
  readonly filesLeft: boolean;
}

// ---- 口(SiteVantageBridge が継ぐ) ----

export interface Model3dBridge {
  model3dStatus(): Promise<Result<StorageStatusDto>>;
  model3dAuthStart(): Promise<Result<void>>;
  placementsList(handle: number): Promise<Result<PlacementListing>>;
  placementGet(handle: number, id: string): Promise<Result<VersionedDto<PlacementRecord>>>;
  placementPut(handle: number, id: string | null, input: PlacementInput, version: string | null, opId: string | null): Promise<Result<PlacementPutResult>>;
  placementRemove(handle: number, id: string, version: string): Promise<Result<RemoveResult>>;
  libraryList(): Promise<Result<LibraryListing>>;
  libraryPut(id: string | null, input: LibraryItemInput, version: string | null, createCategory: string | null, opId: string | null): Promise<Result<LibraryPutResult>>;
  libraryRemove(itemId: string, version: string): Promise<Result<RemoveResult>>;
  categoryAdd(name: string): Promise<Result<string>>;
  categoryRename(from: string, to: string): Promise<Result<string>>;
  categoryRemove(name: string): Promise<Result<string>>;
  fileStat(ref: FileRefDto): Promise<Result<{ readonly size: number; readonly version: string }>>;
  fileRead(ref: FileRefDto, offset: number, size: number, version: string): Promise<Result<Uint8Array>>;
  prepareBegin(opId: string, area: AreaDto, role: FileRole, name: string, totalBytes: number): Promise<Result<string>>;
  convertedBegin(ref: FileRefDto, totalBytes: number, condition: WriteConditionDto): Promise<Result<string>>;
  writeChunk(writeId: string, offset: number, chunk: Uint8Array): Promise<Result<void>>;
  writeFinish(writeId: string): Promise<Result<string | null>>;
  writeAbort(writeId: string): Promise<Result<void>>;
  prepareCopy(opId: string, from: FileRefDto, role: FileRole, name: string): Promise<Result<void>>;
  opQuery(opId: string): Promise<Result<OperationStateDto>>;
  opAbort(opId: string): Promise<Result<void>>;
  model3dCancel(opId: string): Promise<Result<void>>;
  appClose(): Promise<Result<void>>;
  /** 戻りの関数で解除する。 */
  onModel3dChanged(listener: (event: Model3dChanged) => void): () => void;
  onModel3dProgress(listener: (event: Model3dProgress) => void): () => void;
  onAppCloseRequested(listener: () => void): () => void;
}

// ---- 検証 ----

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const hasOnlyKeys = (v: Record<string, unknown>, keys: readonly string[]): boolean => Object.keys(v).every((k) => keys.includes(k));
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const encoder = new TextEncoder();
export const utf8Bytes = (s: string): number => encoder.encode(s).length;

/** 記録・アイテムの ID: 1〜200 字で制御文字を含まない文字列(形は保存先の isRecordId)。 */
export const isIdString = (v: unknown): v is string => typeof v === 'string' && v.length >= 1 && v.length <= MODEL3D_LIMITS.idLength && !CONTROL.test(v);
/** 操作 ID: 小文字の UUID。 */
export const isOperationId = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);
/** 書き込みの手(メインが発番する UUID)。 */
export const isWriteId = isOperationId;
/** 取り回し番号: 正の安全な整数。 */
export const isHandle = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
export const isOffset = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
export const isReadSize = (v: unknown): v is number => isOffset(v) && v >= 1 && v <= MODEL3D_LIMITS.chunkBytes;
/** 全体の大きさ: 1 バイト〜1 GiB(0 バイトは CAD のファイルとして成り立たない)。 */
export const isTotalBytes = (v: unknown): v is number => isOffset(v) && v >= 1 && v <= MODEL3D_LIMITS.fileBytes;
export const isVersionString = (v: unknown): v is string => typeof v === 'string' && v.length >= 1 && v.length <= 1024 && !CONTROL.test(v);
export const isFileRole = (v: unknown): v is FileRole => (FILE_ROLES as readonly unknown[]).includes(v);

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/**
 * ファイル名を NFC にそろえて規則(機能設計 §13.5.4)で確かめる。拒むなら null、受けるならそろえた名前。
 * `/`・`\`・制御文字・`:`、`.` と `..`、末尾の `.` と空白、Windows の予約名(拡張子付き・大小を問わない)、UTF-8 で 200 バイト超を拒む。
 */
export function normalizeFileName(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const name = v.normalize('NFC');
  if (name === '' || name === '.' || name === '..') return null;
  if (/[/\\:]/.test(name) || CONTROL.test(name)) return null;
  if (name.endsWith('.') || name.endsWith(' ')) return null;
  const base = name.split('.')[0] ?? '';
  if (WINDOWS_RESERVED.test(base)) return null;
  if (utf8Bytes(name) > MODEL3D_LIMITS.fileNameBytes) return null;
  return name;
}

/** カテゴリ名: 前後の空白を除いて 1〜200 字で制御文字を含まない。受けるなら除いた名前。 */
export function normalizeCategoryName(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const name = v.trim();
  if (name.length < 1 || name.length > MODEL3D_LIMITS.categoryLength || CONTROL.test(name)) return null;
  return name;
}

function parsePoint(v: unknown): Point3 | null {
  if (!isRecord(v) || !hasOnlyKeys(v, ['x', 'y', 'z'])) return null;
  const { x, y, z } = v;
  const ok = (n: unknown): n is number => finite(n) && Math.abs(n) <= MODEL3D_LIMITS.positionAbs;
  return ok(x) && ok(y) && ok(z) ? { x, y, z } : null;
}

/** クォータニオン: 有限で長さが 1 ± 10⁻³。正規化して返す。 */
function parseQuaternion(v: unknown): Quaternion4 | null {
  if (!isRecord(v) || !hasOnlyKeys(v, ['x', 'y', 'z', 'w'])) return null;
  const { x, y, z, w } = v;
  if (!finite(x) || !finite(y) || !finite(z) || !finite(w)) return null;
  const len = Math.hypot(x, y, z, w);
  // 境界(0.999・1.001)を浮動小数の丸めで落とさないよう 10⁻¹² だけ許す。
  if (!(Math.abs(len - 1) <= MODEL3D_LIMITS.quaternionTolerance + 1e-12)) return null;
  return { x: x / len, y: y / len, z: z / len, w: w / len };
}

function parseAttributes(v: unknown): PlacementAttribute[] | null {
  if (!Array.isArray(v) || v.length > MODEL3D_LIMITS.attributes) return null;
  const names = new Set<string>();
  const out: PlacementAttribute[] = [];
  for (const a of v) {
    if (!isRecord(a) || !hasOnlyKeys(a, ['name', 'value'])) return null;
    const { name, value } = a;
    if (typeof name !== 'string' || name.length < 1 || name.length > MODEL3D_LIMITS.attributeNameLength || names.has(name)) return null;
    if (typeof value !== 'string' || value.length > MODEL3D_LIMITS.attributeValueLength) return null;
    names.add(name);
    out.push({ name, value });
  }
  return out;
}

function jsonBytes(v: unknown): number | null {
  try {
    const text = JSON.stringify(v);
    return text === undefined ? null : utf8Bytes(text);
  } catch {
    return null;
  }
}

/** 配置の記録の中身の形と上限(詳細設計 §14.4.2)。クォータニオンは正規化した値を返す。違反なら null。 */
/** files の形(ファイル名の規則・重なりなし・上限の数)。NFC にそろえた列を返す。違反なら null。 */
export function parseFileNames(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.length > MODEL3D_LIMITS.filesMax) return null;
  const out: string[] = [];
  for (const n of v) {
    const name = normalizeFileName(n);
    if (name === null || out.includes(name)) return null;
    out.push(name);
  }
  return out;
}

export function parsePlacementInput(v: unknown): PlacementInput | null {
  if (!isRecord(v) || !hasOnlyKeys(v, ['title', 'description', 'position', 'quaternion', 'attributes', 'held', 'files', 'pinned'])) return null;
  const { title, description } = v;
  if (typeof title !== 'string' || title.length < 1 || title.length > MODEL3D_LIMITS.titleLength) return null;
  if (typeof description !== 'string' || description.length > MODEL3D_LIMITS.descriptionLength) return null;
  const position = parsePoint(v['position']);
  const quaternion = parseQuaternion(v['quaternion']);
  const attributes = parseAttributes(v['attributes']);
  if (position === null || quaternion === null || attributes === null) return null;
  const held = v['held'];
  if (!isRecord(held)) return null;
  const heldBytes = jsonBytes(held);
  if (heldBytes === null || heldBytes > MODEL3D_LIMITS.heldJsonBytes) return null;
  const files = v['files'] === undefined ? undefined : parseFileNames(v['files']);
  if (files === null) return null;
  const pinned = v['pinned'];
  if (pinned !== undefined && typeof pinned !== 'boolean') return null;
  const input: PlacementInput = { title, description, position, quaternion, attributes, held, ...(files === undefined ? {} : { files }), ...(pinned === undefined ? {} : { pinned }) };
  const total = jsonBytes(v);
  if (total === null || total > MODEL3D_LIMITS.placementJsonBytes) return null;
  return input;
}

/** ライブラリのアイテムの中身の形(詳細設計 §14.4.2)。違反なら null。 */
export function parseLibraryItemInput(v: unknown): LibraryItemInput | null {
  if (!isRecord(v) || !hasOnlyKeys(v, ['categoryName', 'title', 'fileName', 'thumbnailFileName', 'yUpToZUp', 'boundingBoxOriginCorrectionType', 'files'])) return null;
  const categoryName = normalizeCategoryName(v['categoryName']);
  const title = v['title'];
  if (categoryName === null || typeof title !== 'string' || title.length < 1 || title.length > MODEL3D_LIMITS.titleLength) return null;
  const fileName = normalizeFileName(v['fileName']);
  if (fileName === null) return null;
  const thumb = v['thumbnailFileName'];
  const thumbnailFileName = thumb === null ? null : normalizeFileName(thumb);
  if (thumb !== null && thumbnailFileName === null) return null;
  const yUpToZUp = v['yUpToZUp'];
  if (yUpToZUp !== undefined && typeof yUpToZUp !== 'boolean') return null;
  const correction = v['boundingBoxOriginCorrectionType'];
  if (!(ORIGIN_CORRECTIONS as readonly unknown[]).includes(correction)) return null;
  const files = v['files'] === undefined ? undefined : parseFileNames(v['files']);
  if (files === null) return null;
  return {
    categoryName,
    title,
    fileName,
    thumbnailFileName,
    ...(yUpToZUp === undefined ? {} : { yUpToZUp }),
    boundingBoxOriginCorrectionType: correction as OriginCorrection,
    ...(files === undefined ? {} : { files }),
  };
}

/** ファイルの指し方(3 つの形)。名前は NFC にそろえた値を返す。違反なら null。 */
export function parseFileRef(v: unknown): FileRefDto | null {
  if (!isRecord(v)) return null;
  switch (v['area']) {
    case 'placementModel': {
      if (!hasOnlyKeys(v, ['area', 'handle', 'id', 'name'])) return null;
      const name = normalizeFileName(v['name']);
      return isHandle(v['handle']) && isIdString(v['id']) && name !== null ? { area: 'placementModel', handle: v['handle'], id: v['id'], name } : null;
    }
    case 'placementIcon':
      if (!hasOnlyKeys(v, ['area', 'handle', 'id'])) return null;
      return isHandle(v['handle']) && isIdString(v['id']) ? { area: 'placementIcon', handle: v['handle'], id: v['id'] } : null;
    case 'library': {
      if (!hasOnlyKeys(v, ['area', 'itemId', 'name'])) return null;
      const name = normalizeFileName(v['name']);
      return isIdString(v['itemId']) && name !== null ? { area: 'library', itemId: v['itemId'], name } : null;
    }
    default:
      return null;
  }
}

/** 置き場の区分(2 つの形)。違反なら null。 */
export function parseArea(v: unknown): AreaDto | null {
  if (!isRecord(v)) return null;
  if (v['kind'] === 'placements') return hasOnlyKeys(v, ['kind', 'handle']) && isHandle(v['handle']) ? { kind: 'placements', handle: v['handle'] } : null;
  if (v['kind'] === 'library') return hasOnlyKeys(v, ['kind']) ? { kind: 'library' } : null;
  return null;
}

/** 変換結果の書き込みの条件。違反なら null。 */
export function parseWriteCondition(v: unknown): WriteConditionDto | null {
  if (!isRecord(v)) return null;
  if (v['kind'] === 'absent') return hasOnlyKeys(v, ['kind']) ? { kind: 'absent' } : null;
  if (v['kind'] === 'match') return hasOnlyKeys(v, ['kind', 'version']) && isVersionString(v['version']) ? { kind: 'match', version: v['version'] } : null;
  return null;
}

/** 変換結果のファイル名(`<名前>.json`)か。 */
export const isConvertedName = (name: string): boolean => name.toLowerCase().endsWith('.json') && name.length > '.json'.length;

/** model3d:changed の形(preload が受けて確かめる)。 */
export function isModel3dChanged(v: unknown): v is Model3dChanged {
  if (!isRecord(v)) return false;
  const ids = v['ids'];
  const idsOk = ids === null || (Array.isArray(ids) && ids.every((i) => typeof i === 'string'));
  if (v['area'] === 'placements') return isHandle(v['handle']) && idsOk;
  return v['area'] === 'library' && idsOk;
}

/** model3d:progress の形。 */
export function isModel3dProgress(v: unknown): v is Model3dProgress {
  return isRecord(v) && typeof v['opId'] === 'string' && isOffset(v['done']) && isOffset(v['total']);
}
