// ローカルの保存先の記録と目録の純関数(詳細設計 §14.3.3、機能設計 §13.5.2)。fs に触れない。
// 目録は {version: 1, categories, items} で、アイテムは原文のオブジェクトを手元に持ち、書き直すときは対象のアイテムだけを入れ替える。
import { normalizeCategoryName, normalizeFileName, parseLibraryItemInput, parsePlacementInput } from '../../shared/model3d-api.ts';
import { sha256Hex } from './local-files.ts';
import { isLocalRecordId } from './local-paths.ts';
import {
  StorageError,
  type LibraryItem,
  type LibraryItemInput,
  type LibraryListing,
  type PlacementInput,
  type PlacementRecord,
  type RecordId,
  type Unreadable,
  type Version,
  type Versioned,
} from './storage-provider.ts';

export const RECORD_FORMAT_VERSION = 1;
export const CATALOG_VERSION = 1;
/** グループのアイテム(REQ-121)。一覧の items に入れず hiddenCount に数える。 */
export const GROUP_MANIFEST = 'group_manifest.json';

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function parseJson(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(decoder.decode(bytes)) as unknown;
  } catch {
    return undefined;
  }
}

/** 記録のファイル名(<UUID>.json)から ID。形が違えば null(一覧で無視する)。 */
export function recordIdOfFileName(fileName: string): RecordId | null {
  if (!fileName.endsWith('.json')) return null;
  const id = fileName.slice(0, -'.json'.length);
  return isLocalRecordId(id) ? id : null;
}

// ---- 配置の記録 ----

export type ParsedRecord =
  | { readonly kind: 'ok'; readonly versioned: Versioned<PlacementRecord> }
  | { readonly kind: 'corrupt' };

/** 記録のバイト列を読む。形式の版が 1 より大きいものは読める項目だけで返して writable を偽にする。 */
export function parseRecord(bytes: Uint8Array, id: RecordId, siteId: number): ParsedRecord {
  const raw = parseJson(bytes);
  if (!isObject(raw)) return { kind: 'corrupt' };
  const formatVersion = raw['formatVersion'];
  if (typeof formatVersion !== 'number' || !Number.isSafeInteger(formatVersion) || formatVersion < 1) return { kind: 'corrupt' };
  const input = parsePlacementInput({
    title: raw['title'],
    description: raw['description'],
    position: raw['position'],
    quaternion: raw['quaternion'],
    attributes: raw['attributes'],
    held: raw['held'],
    ...('files' in raw ? { files: raw['files'] } : {}),
    ...('pinned' in raw ? { pinned: raw['pinned'] } : {}),
  });
  const { createdAt, updatedAt, hasIcon } = raw;
  if (input === null || typeof createdAt !== 'string' || typeof updatedAt !== 'string' || typeof hasIcon !== 'boolean') return { kind: 'corrupt' };
  const content: PlacementRecord = { formatVersion, id, siteId, ...input, hasIcon, createdAt, updatedAt };
  return { kind: 'ok', versioned: { id, version: sha256Hex(bytes) as Version, content, writable: formatVersion <= RECORD_FORMAT_VERSION } };
}

/** 書く記録の組み立て。ID・サイト ID・時刻はメインが決め、更新では預かりの欄を今の値で置き換える(§14.3.3)。 */
export function buildRecord(args: {
  readonly id: RecordId;
  readonly siteId: number;
  readonly input: PlacementInput;
  readonly hasIcon: boolean;
  readonly now: string;
  readonly previous: PlacementRecord | null;
}): PlacementRecord {
  const { id, siteId, input, hasIcon, now, previous } = args;
  return {
    formatVersion: RECORD_FORMAT_VERSION,
    id,
    siteId,
    title: input.title,
    description: input.description,
    position: input.position,
    quaternion: input.quaternion,
    hasIcon,
    attributes: input.attributes,
    held: previous === null ? input.held : previous.held,
    ...(input.files === undefined ? {} : { files: input.files }),
    ...(input.pinned === undefined ? {} : { pinned: input.pinned }),
    createdAt: previous === null ? now : previous.createdAt,
    updatedAt: now,
  };
}

export function serializeRecord(record: PlacementRecord): Uint8Array {
  return encoder.encode(`${JSON.stringify(record, null, 2)}\n`);
}

/** 記録が参照するファイル名(属性の値と、その / の後ろの名前のうちファイル名の形のもの、と files の名前。詳細設計 §19.3.4)。 */
export function recordFileNames(record: Pick<PlacementRecord, 'attributes' | 'files'>): string[] {
  const names = new Set<string>();
  for (const f of record.files ?? []) {
    const name = normalizeFileName(f);
    if (name !== null) names.add(name);
  }
  for (const { value } of record.attributes) {
    for (const candidate of [value, value.slice(value.lastIndexOf('/') + 1)]) {
      const name = normalizeFileName(candidate);
      if (name !== null) names.add(name);
    }
  }
  return [...names];
}

// ---- 目録 ----

export interface CatalogEntry {
  /** 原文のオブジェクト(書き直すときにそのまま並べる)。 */
  readonly raw: unknown;
  /** itemId が文字列のときだけ。 */
  readonly id: string | null;
  /** 形の合うものだけ。 */
  readonly item: LibraryItem | null;
}

export interface Catalog {
  /** 目録の最上位の原文(知らない項目を残す)。 */
  readonly top: Readonly<Record<string, unknown>>;
  readonly categories: readonly string[];
  readonly entries: readonly CatalogEntry[];
}

export type ParsedCatalog = { readonly kind: 'absent' } | { readonly kind: 'corrupt' } | { readonly kind: 'ok'; readonly catalog: Catalog };

export const EMPTY_CATALOG: Catalog = { top: {}, categories: [], entries: [] };

function parseItem(raw: unknown): LibraryItem | null {
  if (!isObject(raw) || !isLocalRecordId(raw['itemId'])) return null;
  const known: Record<string, unknown> = {};
  for (const key of ['categoryName', 'title', 'fileName', 'thumbnailFileName', 'yUpToZUp', 'boundingBoxOriginCorrectionType', 'files'] as const) {
    if (key in raw) known[key] = raw[key];
  }
  if (!('thumbnailFileName' in known)) return null;
  const item = parseLibraryItemInput(known);
  // 原文と正規化した値が違う(前後の空白・NFD)ものは形が合わないとして扱い、原文を変えない。
  if (item === null || item.categoryName !== raw['categoryName'] || item.fileName !== raw['fileName'] || item.thumbnailFileName !== raw['thumbnailFileName']) return null;
  return item;
}

/** 目録を読む。無い(null)は absent、目録の形が違えば corrupt、アイテムの形の違いはそのアイテムだけ読めない。 */
export function parseCatalog(bytes: Uint8Array | null): ParsedCatalog {
  if (bytes === null) return { kind: 'absent' };
  const raw = parseJson(bytes);
  if (!isObject(raw) || raw['version'] !== CATALOG_VERSION) return { kind: 'corrupt' };
  const { categories, items } = raw;
  if (!Array.isArray(categories) || !categories.every((c) => typeof c === 'string') || !Array.isArray(items)) return { kind: 'corrupt' };
  const entries: CatalogEntry[] = items.map((itemRaw: unknown) => ({
    raw: itemRaw,
    id: isObject(itemRaw) && typeof itemRaw['itemId'] === 'string' ? itemRaw['itemId'] : null,
    item: parseItem(itemRaw),
  }));
  return { kind: 'ok', catalog: { top: raw, categories: categories as string[], entries } };
}

export function serializeCatalog(catalog: Catalog): Uint8Array {
  const doc = { ...catalog.top, version: CATALOG_VERSION, categories: catalog.categories, items: catalog.entries.map((e) => e.raw) };
  return encoder.encode(`${JSON.stringify(doc, null, 2)}\n`);
}

/** アイテムの版: 原文のオブジェクトの JSON.stringify の UTF-8 の SHA-256。 */
export function itemVersionOf(raw: unknown): Version {
  return sha256Hex(encoder.encode(JSON.stringify(raw))) as Version;
}

const isGroup = (item: LibraryItem): boolean => item.fileName === GROUP_MANIFEST;

/** 一覧(グループのアイテムは数えるだけ)。 */
export function listingOf(catalog: Catalog, catalogVersion: Version | null): LibraryListing {
  const items: Versioned<LibraryItem>[] = [];
  const unreadable: Unreadable[] = [];
  let hiddenCount = 0;
  for (const entry of catalog.entries) {
    if (entry.item === null) {
      if (entry.id !== null) unreadable.push({ id: entry.id as RecordId, kind: 'corrupt' });
      continue;
    }
    if (isGroup(entry.item)) {
      hiddenCount += 1;
      continue;
    }
    items.push({ id: entry.id as RecordId, version: itemVersionOf(entry.raw), content: entry.item, writable: true });
  }
  return { categories: [...catalog.categories], items, unreadable, hiddenCount, catalogVersion };
}

/** 読めない目録の一覧(空と corrupt)。 */
export function corruptListing(): LibraryListing {
  return { categories: [], items: [], unreadable: [], hiddenCount: 0, catalogVersion: null };
}

export function findEntry(catalog: Catalog, id: string): CatalogEntry | undefined {
  return catalog.entries.find((e) => e.id === id);
}

/** アイテムが参照するファイル名(files の名前を含む。詳細設計 §19.3.4)。 */
export function itemFileNames(item: LibraryItem): string[] {
  const names = item.thumbnailFileName === null ? [item.fileName] : [item.fileName, item.thumbnailFileName];
  for (const f of item.files ?? []) if (!names.includes(f)) names.push(f);
  return names;
}

function itemRaw(previous: unknown, id: string, input: LibraryItemInput): Record<string, unknown> {
  const base: Record<string, unknown> = isObject(previous) ? { ...previous } : {};
  base['itemId'] = id;
  base['categoryName'] = input.categoryName;
  base['title'] = input.title;
  base['fileName'] = input.fileName;
  base['thumbnailFileName'] = input.thumbnailFileName;
  if (input.yUpToZUp === undefined) delete base['yUpToZUp'];
  else base['yUpToZUp'] = input.yUpToZUp;
  if (input.files === undefined) delete base['files'];
  else base['files'] = [...input.files];
  base['boundingBoxOriginCorrectionType'] = input.boundingBoxOriginCorrectionType;
  return base;
}

export interface PutItemApplied {
  readonly catalog: Catalog;
  readonly raw: Record<string, unknown>;
  readonly version: Version;
  readonly categoryCreated: boolean;
  /** 更新の前のアイテム(新規は null)。 */
  readonly previous: LibraryItem | null;
}

/**
 * アイテムの保存を当てる。新規(expected が null)は ID が目録に無いこと、更新はアイテムの今の版が expected と一致すること。
 * createCategory があれば同じ書き込みでカテゴリを足す。アイテムのカテゴリが無ければ conflict。
 */
export function applyPutItem(catalog: Catalog, id: RecordId, input: LibraryItemInput, expected: Version | null, createCategory: string | null): PutItemApplied {
  const index = catalog.entries.findIndex((e) => e.id === id);
  const current = index >= 0 ? catalog.entries[index] : undefined;
  if (expected === null) {
    if (current !== undefined) throw new StorageError('conflict');
  } else {
    if (current === undefined) throw new StorageError('notFound');
    if (current.item === null) throw new StorageError('readOnly');
    if (itemVersionOf(current.raw) !== expected) throw new StorageError('conflict');
  }
  let categories = catalog.categories;
  let categoryCreated = false;
  if (createCategory !== null) {
    const name = normalizeCategoryName(createCategory);
    if (name === null) throw new StorageError('conflict');
    if (!categories.includes(name)) {
      categories = [...categories, name];
      categoryCreated = true;
    }
  }
  if (!categories.includes(input.categoryName)) throw new StorageError('conflict');
  const raw = itemRaw(current?.raw, id, input);
  const entry: CatalogEntry = { raw, id, item: parseItem(raw) };
  const entries = [...catalog.entries];
  if (index >= 0) entries[index] = entry;
  else entries.push(entry);
  return { catalog: { ...catalog, categories, entries }, raw, version: itemVersionOf(raw), categoryCreated, previous: current?.item ?? null };
}

/** アイテムの削除を当てる。 */
export function applyRemoveItem(catalog: Catalog, id: RecordId, expected: Version): { readonly catalog: Catalog; readonly previous: LibraryItem | null } {
  const current = findEntry(catalog, id);
  if (current === undefined) throw new StorageError('notFound');
  if (itemVersionOf(current.raw) !== expected) throw new StorageError('conflict');
  return { catalog: { ...catalog, entries: catalog.entries.filter((e) => e !== current) }, previous: current.item };
}

export function applyAddCategory(catalog: Catalog, name: string): Catalog {
  if (catalog.categories.includes(name)) throw new StorageError('conflict');
  return { ...catalog, categories: [...catalog.categories, name] };
}

/** カテゴリ名の変更は、該当するアイテムの categoryName を同じ書き込みで替える。 */
export function applyRenameCategory(catalog: Catalog, from: string, to: string): Catalog {
  if (!catalog.categories.includes(from)) throw new StorageError('notFound');
  if (from === to) return catalog;
  if (catalog.categories.includes(to)) throw new StorageError('conflict');
  const entries = catalog.entries.map((e) => {
    if (e.item === null || e.item.categoryName !== from) return e;
    const raw = { ...(e.raw as Record<string, unknown>), categoryName: to };
    return { raw, id: e.id, item: parseItem(raw) };
  });
  return { ...catalog, categories: catalog.categories.map((c) => (c === from ? to : c)), entries };
}

/** アイテム(グループのアイテムを含む)を持つカテゴリの削除は conflict。 */
export function applyRemoveCategory(catalog: Catalog, name: string): Catalog {
  if (!catalog.categories.includes(name)) throw new StorageError('notFound');
  if (catalog.entries.some((e) => e.item !== null && e.item.categoryName === name)) throw new StorageError('conflict');
  return { ...catalog, categories: catalog.categories.filter((c) => c !== name) };
}
