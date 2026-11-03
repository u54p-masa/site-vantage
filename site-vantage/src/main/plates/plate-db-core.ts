// プレートのデータベースの 1 通の処理 handleDbMessage(詳細設計 §16.8)。node:sqlite を import する唯一のファイル(§16.15。部品を替えるときに直すのはここだけ)。
// 接続はサイトを開いている間の 1 本だけ。ファイルが無ければ最初の書き込み(commit)で作り、読むだけの口は空を返してファイルを作らない。
// 書き込みは全部 BEGIN IMMEDIATE から COMMIT で、失敗は ROLLBACK して理由のコードだけを返す(SQLite の文言・パスを返さない。§16.8.3)。
// 実行の保存は、候補の記録を読んでから plate-merge.ts の計画を作り、その計画を順に書く(計画を作る間は SQL を読まない)。
import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import type {
  AngularBox, ClusterDirection, ClusterResult, Confidence, DirectionClass, EditLogEntry, GroupSnapshot, NearPano, OcrReading, PlaceResult, PlateConditions,
  PlateFilter, PlateGroupInfo, PlateImageKind, PlateQueried, PlateShape, PlateSort, PlateStorageReason, PlateUpdateOp, Reading, ReadingDetail, RecordDetail,
  RecordSummary, RunEnding, UnknownName, Vec3Tuple, VlmReading,
} from '../../shared/plate-api.ts';
import { PLATE_LIMITS } from '../../shared/plate-api.ts';
import { ITEM_COLUMNS, type DirectionKind, type GroupDef, type GroupName } from '../../shared/plate-group.ts';
import { matchKey, normalizeText } from '../../shared/plate-text.ts';
import type { ErrorKind } from '../../shared/result.ts';
import type { PlateCsvRow } from './plate-csv.ts';
import { planMerge, type MergeCandidate, type MergeCluster, type MergeReading, type PlanRedecide } from './plate-merge.ts';
import { siteDbPath } from './plate-paths.ts';
import { buildExportQuery, buildRecordQuery, buildSearch, LATEST_GROUPS_SQL, type ExportTarget, type RecordColumns } from './plate-query.ts';
import { PLATE_SCHEMA, type PlateSchema } from './plate-schema.ts';

// ---- 受け渡しの形(§16.8.6) ----

export const DB_OPS = ['open', 'close', 'query', 'get', 'image', 'commit', 'update', 'delete', 'exportRows', 'dropInstance', 'stats', 'failNextDbWrite'] as const;
export type DbOp = (typeof DB_OPS)[number];

export interface DbRequest {
  readonly id: number;
  readonly op: DbOp;
  readonly args?: unknown;
}

export type DbReply =
  | { readonly id: number; readonly ok: true; readonly value: unknown }
  | { readonly id: number; readonly ok: false; readonly kind: ErrorKind; readonly reason?: PlateStorageReason }
  | { readonly id: number; readonly chunk: readonly PlateCsvRow[] };

export type DbPost = (reply: DbReply, transfer?: ArrayBuffer[]) => void;

/** open の引数。instanceUrl と siteId を meta と照らす。 */
export interface DbOpenArgs {
  readonly userData: string;
  readonly instanceId: string;
  readonly instanceUrl: string;
  readonly siteId: number;
}

export interface DbQueryArgs {
  readonly filter: PlateFilter;
  readonly sort: PlateSort;
  readonly offset: number;
  readonly limit: number;
}

export interface DbUpdateArgs {
  readonly id: string;
  readonly expectedUpdatedAt: string;
  readonly change: PlateUpdateOp;
}

export interface DbExportArgs {
  readonly target: ExportTarget;
  readonly sort: PlateSort;
}

/** 試験の読み取りの口 plates() のデータベースの項目(§16.13)。 */
export interface DbStats {
  readonly schema: number;
  readonly records: number;
  readonly readings: number;
  readonly images: number;
  readonly bytes: number;
  /** 保存のトランザクションの回数(この接続の worker の生存中)。 */
  readonly commits: number;
}

// ---- 実行の保存の入力(plate-service.ts が組む) ----

/** main が持つ切り出しの控え 1 つ(切り出しの ID → 写りの情報と画像の JPEG 2 枚)。 */
export interface CommitCrop {
  readonly imageId: number;
  readonly datasetId: number;
  readonly panoPosition: Vec3Tuple;
  readonly box: AngularBox;
  readonly distance: number;
  readonly viewAngleDeg: number;
  readonly apparentPx: number;
  readonly quality: number;
  readonly shape: PlateShape;
  /** 周りの見えの輪郭(画素の整数)。 */
  readonly outline: readonly (readonly [number, number])[] | null;
  readonly cropJpeg: Uint8Array;
  readonly contextJpeg: Uint8Array;
}

/** 実行の表に書くもの。 */
export interface CommitRun {
  readonly runId: string;
  readonly ending: RunEnding;
  readonly startedAt: string;
  readonly snapshots: readonly GroupSnapshot[];
  readonly targetCount: number;
  readonly models: readonly { readonly id: string; readonly revision: string }[];
  readonly tier: number | null;
  readonly precision: string | null;
  readonly form: string | null;
  readonly conditions: PlateConditions;
  readonly counts: {
    readonly searched: number;
    readonly skipped: Readonly<Record<string, number>>;
    readonly placeMismatch: number;
    readonly readFailed: number;
  };
}

/** commit の引数。clusters の読みの cropId は crops にあり、groupSnapshot は run.snapshots にある。 */
export interface CommitInput {
  readonly run: CommitRun;
  readonly clusters: readonly ClusterResult[];
  readonly crops: Readonly<Record<string, CommitCrop>>;
}

export interface CommitValue {
  readonly newRecords: number;
  readonly mergedRecords: number;
  readonly excludedHits: number;
  readonly sizeWarning: boolean;
}

// ---- 状態 ----

/** 書き込みの段(試験が失敗を差し込む口 beforeWrite の名前)。 */
export type WriteStep = 'snapshot' | 'run' | 'record' | 'reading' | 'image' | 'removeReading' | 'runCounts' | 'update' | 'editLog' | 'delete';

export interface DbCoreOptions {
  readonly schema?: PlateSchema;
  readonly now?: () => number;
  readonly newId?: () => string;
  /** ファイルの大きさ(page_count × page_size)。試験で差し替える。 */
  readonly fileBytes?: (db: DatabaseSync) => number;
  /** 書き込みの文の前に呼ぶ(試験が例外を投げさせる)。 */
  readonly beforeWrite?: (step: WriteStep) => void;
}

interface OpenSite {
  readonly instanceId: string;
  readonly instanceUrl: string;
  readonly siteId: number;
  readonly path: string;
}

export interface DbState {
  readonly options: DbCoreOptions;
  site: OpenSite | null;
  db: DatabaseSync | null;
  /** 開いたファイルが使えない理由(dbNewer・dbCorrupt)。開き直すまで全部の口がこれを返す。 */
  broken: PlateStorageReason | null;
  /** failNextDbWrite で立てた、次の書き込みのトランザクションの失敗。 */
  failNext: 'dbWrite' | 'dbFull' | null;
  commits: number;
}

export function createDbState(options: DbCoreOptions = {}): DbState {
  return { options, site: null, db: null, broken: null, failNext: null, commits: 0 };
}

/** 処理の途中で失敗を返す(トランザクションの中なら巻き戻す)。 */
class DbFail extends Error {
  readonly kind: ErrorKind;
  readonly reason: PlateStorageReason | undefined;
  constructor(kind: ErrorKind, reason?: PlateStorageReason) {
    super(kind);
    this.kind = kind;
    this.reason = reason;
  }
}

const storage = (reason: PlateStorageReason): DbFail => new DbFail('storage', reason);

/** SQLite の失敗を理由のコードに写す(§16.8.3)。errcode は拡張のコードを含むので下位 8 ビットで見る。 */
export function reasonOfError(e: unknown): PlateStorageReason {
  const code = typeof e === 'object' && e !== null ? (e as { errcode?: unknown }).errcode : undefined;
  if (typeof code === 'number') {
    const primary = code & 0xff;
    // SQLITE_CORRUPT 11・SQLITE_NOTADB 26・SQLITE_FULL 13。
    if (primary === 11 || primary === 26) return 'dbCorrupt';
    if (primary === 13) return 'dbFull';
  }
  return 'dbWrite';
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

// ---- 時刻 ----

const iso = (ms: number): string => new Date(ms).toISOString();
const nowMs = (state: DbState): number => (state.options.now ?? Date.now)();

/** updated_at は前の値より必ず大きくする(同じミリ秒なら 1 ms 足す。§16.8.2)。 */
function nextStamp(state: DbState, previous: string | null): string {
  const now = nowMs(state);
  const prev = previous === null ? Number.NEGATIVE_INFINITY : Date.parse(previous);
  return iso(Number.isFinite(prev) && prev >= now ? prev + 1 : now);
}

// ---- 接続(§16.8.1・§16.8.3) ----

function tableCount(db: DatabaseSync): number {
  return Number((db.prepare(`SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table'`).get() as { n: number }).n);
}

const userVersion = (db: DatabaseSync): number => Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);

function setPragmas(db: DatabaseSync): void {
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA synchronous = NORMAL');
  db.exec('PRAGMA temp_store = MEMORY');
  // 型の定義(@types/node)に無いが、Node 24 の DatabaseSync は持つ。
  (db as unknown as { enableDefensive: (on: boolean) => void }).enableDefensive(true);
}

/** 空のファイルに表を作り、meta を書く(1 つのトランザクション)。 */
function createSchema(state: DbState, db: DatabaseSync, site: OpenSite): void {
  const schema = state.options.schema ?? PLATE_SCHEMA;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const sql of schema.ddl) db.exec(sql);
    for (const m of [...schema.migrations].sort((a, b) => a.from - b.from)) for (const sql of m.statements) db.exec(sql);
    const meta = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)');
    meta.run('instanceUrl', site.instanceUrl);
    meta.run('siteId', String(site.siteId));
    meta.run('createdAt', iso(nowMs(state)));
    db.exec(`PRAGMA user_version = ${Math.trunc(schema.version)}`);
    db.exec('COMMIT');
  } catch (e) {
    rollback(db);
    throw e;
  }
}

/** 古い版を写してから、1 つのトランザクションで段を順に流す。途中の失敗は巻き戻して dbWrite(写しは残す)。 */
function migrate(state: DbState, db: DatabaseSync, path: string, from: number): void {
  const schema = state.options.schema ?? PLATE_SCHEMA;
  try {
    db.prepare('VACUUM INTO ?').run(`${path}.v${from}.bak`);
  } catch (e) {
    throw storage(reasonOfError(e) === 'dbFull' ? 'dbFull' : 'dbWrite');
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    for (let v = from; v < schema.version; v++) {
      const step = schema.migrations.find((m) => m.from === v);
      if (step === undefined) throw storage('dbWrite');
      for (const sql of step.statements) db.exec(sql);
    }
    db.exec(`PRAGMA user_version = ${Math.trunc(schema.version)}`);
    db.exec('COMMIT');
  } catch (e) {
    rollback(db);
    throw e instanceof DbFail ? e : storage(reasonOfError(e) === 'dbFull' ? 'dbFull' : 'dbWrite');
  }
}

/** meta の instanceUrl・siteId が開いたサイトと同じか。 */
function metaMatches(db: DatabaseSync, site: OpenSite): boolean {
  const rows = db.prepare(`SELECT key, value FROM meta WHERE key IN ('instanceUrl', 'siteId')`).all() as { key: string; value: string }[];
  const meta = new Map(rows.map((r) => [r.key, r.value]));
  return meta.get('instanceUrl') === site.instanceUrl && meta.get('siteId') === String(site.siteId);
}

/**
 * ファイルを開いて確かめる。版と meta を読むまでは何も書かない(新しい版・別のサイトのファイルを変えないため、WAL への切り替えもその後)。
 * create が真なら無いファイルを作る。
 */
function connect(state: DbState, site: OpenSite, create: boolean): DatabaseSync {
  const schema = state.options.schema ?? PLATE_SCHEMA;
  if (create) mkdirSync(dirname(site.path), { recursive: true });
  let db: DatabaseSync;
  try {
    db = new DatabaseSync(site.path, { enableForeignKeyConstraints: true });
  } catch (e) {
    throw storage(reasonOfError(e) === 'dbCorrupt' ? 'dbCorrupt' : 'dbWrite');
  }
  try {
    const version = userVersion(db);
    if (version > schema.version) throw storage('dbNewer');
    const tables = tableCount(db);
    if (version === 0 && tables === 0) {
      setPragmas(db);
      createSchema(state, db, site);
      return db;
    }
    if (version === 0 || !metaMatches(db, site)) throw storage('dbCorrupt');
    setPragmas(db);
    if (version < schema.version) migrate(state, db, site.path, version);
    return db;
  } catch (e) {
    try {
      db.close();
    } catch {
      // 閉じられなくても理由だけを返す。
    }
    if (e instanceof DbFail) throw e;
    const reason = reasonOfError(e);
    throw storage(reason === 'dbFull' ? 'dbFull' : reason === 'dbCorrupt' ? 'dbCorrupt' : 'dbWrite');
  }
}

function closeDb(state: DbState): void {
  const db = state.db;
  state.db = null;
  if (db === null) return;
  try {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  } catch {
    // 戻せなかった WAL は次に開いたときに戻る。
  }
  try {
    db.close();
  } catch {
    // 閉じ直さない。
  }
}

/** 開いたサイトの接続。ファイルが無ければ create のときだけ作り、他は null(空の結果を返す)。 */
function dbOf(state: DbState, create: boolean): DatabaseSync | null {
  const site = state.site;
  if (site === null) throw new DbFail('aborted');
  if (state.broken !== null) throw storage(state.broken);
  if (state.db !== null) return state.db;
  if (!existsSync(site.path)) {
    if (!create) return null;
  }
  try {
    state.db = connect(state, site, create);
  } catch (e) {
    if (e instanceof DbFail && (e.reason === 'dbNewer' || e.reason === 'dbCorrupt')) state.broken = e.reason;
    throw e;
  }
  return state.db;
}

function rollback(db: DatabaseSync): void {
  try {
    db.exec('ROLLBACK');
  } catch {
    // 巻き戻せなかった(トランザクションが無い)ときは何もしない。
  }
}

/** 書き込みのトランザクション。DbFail はそのまま、SQLite の失敗は理由のコードにして投げ直す。 */
function writeTx<T>(state: DbState, db: DatabaseSync, fn: () => T): T {
  const fail = state.failNext;
  if (fail !== null) {
    state.failNext = null;
    throw storage(fail);
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    const value = fn();
    db.exec('COMMIT');
    return value;
  } catch (e) {
    rollback(db);
    if (e instanceof DbFail) throw e;
    throw storage(reasonOfError(e));
  }
}

const step = (state: DbState, s: WriteStep): void => state.options.beforeWrite?.(s);

// ---- 値の写し ----

type Row = Record<string, SQLInputValue>;
type Cell = SQLInputValue | undefined;

const json = (v: unknown): string => JSON.stringify(v);
const parse = <T>(v: Cell): T => JSON.parse(String(v)) as T;
const str = (v: Cell): string => String(v);
const strOrNull = (v: Cell): string | null => (v === null || v === undefined ? null : String(v));
const num = (v: Cell): number => Number(v);
const numOrNull = (v: Cell): number | null => (v === null || v === undefined ? null : Number(v));

/** 共通の列(グループの読む項目の column の値の写し)。 */
function columnsOf(items: Readonly<Record<string, string>>, def: Pick<GroupDef, 'items'>): RecordColumns {
  const out: Record<string, string | null> = Object.fromEntries(ITEM_COLUMNS.map((c) => [c, null]));
  for (const item of def.items) {
    const v = items[item.key];
    if (item.column !== null && v !== undefined && v.length > 0) out[item.column] = v;
  }
  return out as RecordColumns;
}

/** 記録の幅と高さ(円筒は軸の上の長さと、半径 × 角の幅)。 */
function sizeOf(shape: PlateShape): { readonly width: number; readonly height: number } {
  if (shape.kind === 'plane') return { width: shape.w, height: shape.h };
  return { width: shape.tRange[1] - shape.tRange[0], height: shape.radius * (shape.phiRange[1] - shape.phiRange[0]) };
}

/** 記録の中身の列(新しい記録と決め直しで同じ形)。 */
interface RecordContent {
  readonly snapshotId: number;
  readonly def: GroupDef;
  readonly confidence: Confidence;
  readonly text: string;
  readonly items: Readonly<Record<string, string>>;
  readonly shape: PlateShape;
  readonly direction: ClusterDirection;
  readonly place: PlaceResult;
  readonly unknown: readonly UnknownName[];
  readonly nearPanos: readonly NearPano[] | null;
  readonly representativeId: string | null;
}

const CONTENT_COLUMNS = [
  'snapshot_id', 'group_id', 'confidence', 'text', 'machine_text', 'normalized', 'match_key', ...ITEM_COLUMNS, 'items',
  'cx', 'cy', 'cz', 'nx', 'ny', 'nz', 'width', 'height', 'shape', 'cell_x', 'cell_y', 'cell_z',
  'dir_kind', 'dir_class', 'dir_x', 'dir_y', 'dir_z', 'dir_confidence', 'place', 'floor_height', 'ceiling_distance', 'unknown', 'near_panos',
  'representative_id', 'search',
] as const;

function contentValues(c: RecordContent): Row {
  const normalized = normalizeText(c.text.split('\n'));
  const columns = columnsOf(c.items, c.def);
  const { width, height } = sizeOf(c.shape);
  const v = c.direction.vector;
  return {
    snapshot_id: c.snapshotId,
    group_id: c.def.id,
    confidence: c.confidence,
    text: c.text,
    machine_text: c.text,
    normalized,
    match_key: matchKey(normalized),
    ...columns,
    items: json(c.items),
    cx: c.shape.center[0],
    cy: c.shape.center[1],
    cz: c.shape.center[2],
    nx: c.shape.n[0],
    ny: c.shape.n[1],
    nz: c.shape.n[2],
    width,
    height,
    shape: json(c.shape),
    cell_x: Math.floor(c.shape.center[0]),
    cell_y: Math.floor(c.shape.center[1]),
    cell_z: Math.floor(c.shape.center[2]),
    dir_kind: c.direction.kind,
    dir_class: c.direction.class,
    dir_x: v === null ? null : v[0],
    dir_y: v === null ? null : v[1],
    dir_z: v === null ? null : v[2],
    dir_confidence: c.direction.confidence,
    place: c.place.place,
    floor_height: c.place.floorHeight,
    ceiling_distance: c.place.ceilingDistance,
    unknown: json(c.unknown),
    near_panos: c.nearPanos === null ? null : json(c.nearPanos),
    representative_id: c.representativeId,
    search: buildSearch(c.text, columns, c.items, c.def),
  };
}

/** 読みの項目(Qwen3-VL の項目。読めた読みだけ)。 */
const itemsOfReading = (r: Reading): Readonly<Record<string, string>> => (r.vlm.status === 'ok' && r.vlm.readable ? r.vlm.items : {});

/** 読みの表の行から合わせに使う読みを組み直す(正規化と鍵は採った文字列から作る)。 */
function mergeReadingOfRow(row: Row): MergeReading {
  const adopted = str(row['adopted']);
  const normalized = normalizeText(adopted.split('\n'));
  const direction = parse<{ class: DirectionClass; vector: Vec3Tuple | null }>(row['direction']);
  return {
    id: str(row['id']),
    imageId: num(row['image_id']),
    quality: num(row['quality']),
    shape: parse<PlateShape>(row['shape']),
    reading: {
      cropId: '',
      vlm: parse<VlmReading>(row['vlm']),
      ocr: parse<OcrReading>(row['ocr']),
      confidence: str(row['confidence']) as Confidence,
      adopted,
      normalized,
      key: matchKey(normalized),
      directionClass: direction.class,
      direction3d: direction.vector,
    },
  };
}

function summaryOf(row: Row): RecordSummary {
  const vector = row['dir_x'] === null ? null : ([num(row['dir_x']), num(row['dir_y']), num(row['dir_z'])] as Vec3Tuple);
  return {
    id: str(row['id']),
    groupId: str(row['group_id']),
    snapshotRev: num(row['snapshot_rev']),
    color: num(row['snapshot_color']),
    text: str(row['text']),
    mainItem: strOrNull(row['model']) ?? strOrNull(row['location']),
    confidence: str(row['confidence']) as Confidence,
    review: str(row['review']) as RecordSummary['review'],
    state: str(row['state']) as RecordSummary['state'],
    conflict: num(row['conflict']) === 1,
    place: str(row['place']) as RecordSummary['place'],
    center: [num(row['cx']), num(row['cy']), num(row['cz'])],
    n: [num(row['nx']), num(row['ny']), num(row['nz'])],
    width: num(row['width']),
    height: num(row['height']),
    direction: { kind: str(row['dir_kind']) as DirectionKind, class: str(row['dir_class']) as DirectionClass, vector },
    updatedAt: str(row['updated_at']),
  };
}

function readingDetailOf(row: Row): ReadingDetail {
  const box = parse<AngularBox>(row['box']);
  return {
    id: str(row['id']),
    runId: str(row['run_id']),
    imageId: num(row['image_id']),
    datasetId: num(row['dataset_id']),
    panoPosition: [num(row['pano_x']), num(row['pano_y']), num(row['pano_z'])],
    box,
    distance: num(row['distance']),
    viewAngleDeg: num(row['view_angle']),
    apparentPx: num(row['apparent_px']),
    quality: num(row['quality']),
    vlm: parse<VlmReading>(row['vlm']),
    ocr: parse<OcrReading>(row['ocr']),
    confidence: str(row['confidence']) as Confidence,
    adopted: str(row['adopted']),
    shape: parse<PlateShape>(row['shape']),
    outline: row['outline'] === null ? null : parse<[number, number][]>(row['outline']),
    createdAt: str(row['created_at']),
  };
}

const RECORD_DETAIL_SQL = 'SELECT r.*, g.rev AS snapshot_rev, g.color AS snapshot_color, g.group_id AS snapshot_group, g.def AS snapshot_def FROM record r JOIN group_snapshot g ON g.id = r.snapshot_id WHERE r.id = ?';

function detailOf(db: DatabaseSync, id: string): RecordDetail | null {
  const row = db.prepare(RECORD_DETAIL_SQL).get(id) as Row | undefined;
  if (row === undefined) return null;
  const readings = (db.prepare('SELECT * FROM reading WHERE record_id = ? ORDER BY quality DESC, image_id, id').all(id) as Row[]).map(readingDetailOf);
  const edits = (db.prepare('SELECT at, field, before, after FROM edit_log WHERE record_id = ? ORDER BY at DESC, id DESC LIMIT 50').all(id) as Row[]).map(
    (e): EditLogEntry => ({ at: str(e['at']), field: str(e['field']), before: strOrNull(e['before']), after: strOrNull(e['after']) }),
  );
  const def = parse<GroupDef>(row['snapshot_def']);
  return {
    ...summaryOf(row),
    snapshot: { groupId: str(row['snapshot_group']), rev: num(row['snapshot_rev']), def },
    machineText: str(row['machine_text']),
    normalized: str(row['normalized']),
    items: parse<Record<string, string>>(row['items']),
    columns: Object.fromEntries(ITEM_COLUMNS.map((c) => [c, strOrNull(row[c])])) as RecordDetail['columns'],
    shape: parse<PlateShape>(row['shape']),
    floorHeight: numOrNull(row['floor_height']),
    ceilingDistance: numOrNull(row['ceiling_distance']),
    unknown: parse<UnknownName[]>(row['unknown']),
    nearPanos: row['near_panos'] === null ? null : parse<NearPano[]>(row['near_panos']),
    representativeId: strOrNull(row['representative_id']),
    directionConfidence: strOrNull(row['dir_confidence']) as RecordDetail['directionConfidence'],
    labelRef: strOrNull(row['label_ref']),
    labelMissing: num(row['label_missing']) === 1,
    equipmentKey: strOrNull(row['equipment_key']),
    poiId: strOrNull(row['poi_id']),
    createdAt: str(row['created_at']),
    lastRunId: strOrNull(row['last_run_id']),
    readings,
    edits,
  };
}

// ---- 操作 ----

function opOpen(state: DbState, args: unknown): unknown {
  if (!isRecord(args) || typeof args['userData'] !== 'string' || typeof args['instanceUrl'] !== 'string') throw new DbFail('invalidArgument');
  const path = siteDbPath(args['userData'], args['instanceId'], args['siteId']);
  if (!path.ok) throw new DbFail('invalidArgument');
  closeDb(state);
  state.broken = null;
  state.site = { instanceId: args['instanceId'] as string, instanceUrl: args['instanceUrl'], siteId: args['siteId'] as number, path: path.value };
  const db = dbOf(state, false);
  return { exists: db !== null };
}

function opClose(state: DbState): unknown {
  closeDb(state);
  state.site = null;
  state.broken = null;
  return null;
}

function opDropInstance(state: DbState, args: unknown): unknown {
  if (!isRecord(args) || typeof args['instanceId'] !== 'string') throw new DbFail('invalidArgument');
  const closed = state.site !== null && state.site.instanceId === args['instanceId'];
  if (closed) opClose(state);
  return { closed };
}

function opQuery(state: DbState, args: unknown): PlateQueried {
  const a = args as DbQueryArgs;
  if (!isRecord(args) || !isRecord(a.filter) || typeof a.offset !== 'number' || typeof a.limit !== 'number') throw new DbFail('invalidArgument');
  const db = dbOf(state, false);
  if (db === null) return a.offset === 0 ? { rows: [], total: 0, groups: [] } : { rows: [], total: 0 };
  const q = buildRecordQuery(a.filter, a.sort, a.offset, a.limit);
  const rows = (db.prepare(q.rows.sql).all(...q.rows.params) as Row[]).map(summaryOf);
  const total = num((db.prepare(q.count.sql).get(...q.count.params) as Row)['n']!);
  if (a.offset !== 0) return { rows, total };
  const groups = (db.prepare(LATEST_GROUPS_SQL).all() as Row[]).map(
    (g): PlateGroupInfo => ({ groupId: str(g['group_id']), name: parse<GroupName>(g['name']), color: num(g['color']) }),
  );
  return { rows, total, groups };
}

function opGet(state: DbState, args: unknown): RecordDetail {
  if (!isRecord(args) || typeof args['id'] !== 'string') throw new DbFail('invalidArgument');
  const db = dbOf(state, false);
  const detail = db === null ? null : detailOf(db, args['id']);
  if (detail === null) throw new DbFail('notFound');
  return detail;
}

function opImage(state: DbState, args: unknown): Uint8Array {
  if (!isRecord(args) || typeof args['readingId'] !== 'string' || (args['kind'] !== 'crop' && args['kind'] !== 'context')) throw new DbFail('invalidArgument');
  const db = dbOf(state, false);
  const row = db?.prepare('SELECT jpeg FROM reading_image WHERE reading_id = ? AND kind = ?').get(args['readingId'], args['kind'] as PlateImageKind) as Row | undefined;
  if (row === undefined) throw new DbFail('notFound');
  return row['jpeg'] as Uint8Array;
}

function opStats(state: DbState): DbStats | null {
  if (state.site === null || state.broken !== null) return null;
  const db = dbOf(state, false);
  if (db === null) return null;
  const count = (table: string): number => num((db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as Row)['n']!);
  return { schema: userVersion(db), records: count('record'), readings: count('reading'), images: count('reading_image'), bytes: fileBytesOf(db), commits: state.commits };
}

function fileBytesOf(db: DatabaseSync): number {
  const pages = num((db.prepare('PRAGMA page_count').get() as Row)['page_count']!);
  const size = num((db.prepare('PRAGMA page_size').get() as Row)['page_size']!);
  return pages * size;
}

function opDelete(state: DbState, args: unknown): unknown {
  const all = args === 'all';
  if (!all && !(isRecord(args) && typeof args['groupId'] === 'string')) throw new DbFail('invalidArgument');
  const db = dbOf(state, false);
  if (db === null) return { deleted: 0 };
  return writeTx(state, db, () => {
    step(state, 'delete');
    const r = all ? db.prepare('DELETE FROM record').run() : db.prepare('DELETE FROM record WHERE group_id = ?').run((args as { groupId: string }).groupId);
    return { deleted: Number(r.changes) };
  });
}

function opExportRows(state: DbState, id: number, args: unknown, post: DbPost): unknown {
  const a = args as DbExportArgs;
  if (!isRecord(args) || (a.target !== 'all' && !isRecord(a.target))) throw new DbFail('invalidArgument');
  const db = dbOf(state, false);
  if (db === null) return { rows: 0 };
  const q = buildExportQuery(a.target, a.sort);
  let chunk: PlateCsvRow[] = [];
  let rows = 0;
  for (const row of db.prepare(q.sql).iterate(...q.params) as Iterable<Row>) {
    const vector = row['dir_x'] === null ? null : ([num(row['dir_x']), num(row['dir_y']), num(row['dir_z'])] as Vec3Tuple);
    chunk.push({
      id: str(row['id']),
      groupId: str(row['group_id']),
      groupName: parse<GroupName>(row['snapshot_name']),
      text: str(row['text']),
      normalized: str(row['normalized']),
      columns: Object.fromEntries(ITEM_COLUMNS.map((c) => [c, strOrNull(row[c])])) as RecordColumns,
      items: parse<Record<string, string>>(row['items']),
      center: [num(row['cx']), num(row['cy']), num(row['cz'])],
      normal: [num(row['nx']), num(row['ny']), num(row['nz'])],
      width: num(row['width']),
      height: num(row['height']),
      floorHeight: numOrNull(row['floor_height']),
      place: str(row['place']) as PlateCsvRow['place'],
      directionKind: str(row['dir_kind']) as DirectionKind,
      direction: vector,
      directionClass: str(row['dir_class']) as DirectionClass,
      confidence: str(row['confidence']) as Confidence,
      review: str(row['review']) as PlateCsvRow['review'],
      representativeImageId: numOrNull(row['representative_image_id']),
      equipmentKey: strOrNull(row['equipment_key']),
      poiId: strOrNull(row['poi_id']),
      updatedAt: str(row['updated_at']),
    });
    rows++;
    if (chunk.length === EXPORT_CHUNK) {
      post({ id, chunk });
      chunk = [];
    }
  }
  if (chunk.length > 0) post({ id, chunk });
  return { rows };
}

/** exportRows の 1 つの塊の行の数。 */
export const EXPORT_CHUNK = 1_000;

// ---- 人の直し(§16.8.4) ----

function opUpdate(state: DbState, args: unknown): RecordDetail {
  const a = args as DbUpdateArgs;
  if (!isRecord(args) || typeof a.id !== 'string' || typeof a.expectedUpdatedAt !== 'string' || !isRecord(a.change)) throw new DbFail('invalidArgument');
  const db = dbOf(state, false);
  if (db === null) throw new DbFail('notFound');
  return writeTx(state, db, () => {
    const row = db.prepare(RECORD_DETAIL_SQL).get(a.id) as Row | undefined;
    if (row === undefined) throw new DbFail('notFound');
    if (str(row['updated_at']) !== a.expectedUpdatedAt) throw new DbFail('conflict');
    const updatedAt = nextStamp(state, str(row['updated_at']));
    const logs: { field: string; before: unknown; after: unknown }[] = [];
    const set: Row = {};
    const change = a.change;
    let def = parse<GroupDef>(row['snapshot_def']);

    /** 文字列・項目・向きを書き替える(正規化と鍵と search を作り直す)。 */
    const rewrite = (text: string, items: Readonly<Record<string, string>>): void => {
      const normalized = normalizeText(text.split('\n'));
      const columns = columnsOf(items, def);
      Object.assign(set, { text, normalized, match_key: matchKey(normalized), items: json(items), ...columns, search: buildSearch(text, columns, items, def) });
    };

    switch (change.op) {
      case 'edit': {
        const beforeItems = parse<Record<string, string>>(row['items']);
        if (change.groupId !== undefined && change.groupId !== str(row['group_id'])) {
          const g = db.prepare('SELECT id, def FROM group_snapshot WHERE group_id = ? ORDER BY rev DESC LIMIT 1').get(change.groupId) as Row | undefined;
          if (g === undefined) throw new DbFail('invalidArgument');
          def = parse<GroupDef>(g['def']);
          Object.assign(set, { snapshot_id: num(g['id']), group_id: change.groupId });
          logs.push({ field: 'groupId', before: str(row['group_id']), after: change.groupId });
        }
        const text = change.text ?? str(row['text']);
        const items = change.items ?? beforeItems;
        if (text !== str(row['text'])) logs.push({ field: 'text', before: str(row['text']), after: text });
        for (const key of new Set([...Object.keys(beforeItems), ...Object.keys(items)])) {
          if (beforeItems[key] !== items[key]) logs.push({ field: `items.${key}`, before: beforeItems[key] ?? null, after: items[key] ?? null });
        }
        rewrite(text, items);
        if (change.direction !== undefined && change.direction !== str(row['dir_class'])) {
          logs.push({ field: 'direction', before: str(row['dir_class']), after: change.direction });
          set['dir_class'] = change.direction;
          // 一方向でなくなったら 3D の向きを持たない。
          if (change.direction !== 'one') Object.assign(set, { dir_x: null, dir_y: null, dir_z: null });
        }
        Object.assign(set, { review: 'edited', conflict: 0 });
        break;
      }
      case 'confirm':
        logs.push({ field: 'review', before: str(row['review']), after: 'confirmed' });
        Object.assign(set, { review: 'confirmed', conflict: 0 });
        break;
      case 'exclude':
      case 'unexclude': {
        const next = change.op === 'exclude' ? 'excluded' : 'normal';
        logs.push({ field: 'state', before: str(row['state']), after: next });
        set['state'] = next;
        break;
      }
      case 'representative': {
        const r = db.prepare('SELECT * FROM reading WHERE id = ? AND record_id = ?').get(change.readingId, a.id) as Row | undefined;
        if (r === undefined) throw new DbFail('invalidArgument');
        const m = mergeReadingOfRow(r);
        logs.push({ field: 'representative', before: strOrNull(row['representative_id']), after: m.id });
        rewrite(m.reading.adopted, itemsOfReading(m.reading));
        const v = m.reading.direction3d;
        Object.assign(set, {
          representative_id: m.id,
          dir_class: m.reading.directionClass,
          dir_x: v === null ? null : v[0],
          dir_y: v === null ? null : v[1],
          dir_z: v === null ? null : v[2],
          review: 'edited',
          conflict: 0,
        });
        break;
      }
      default:
        throw new DbFail('invalidArgument');
    }

    set['updated_at'] = updatedAt;
    step(state, 'update');
    const keys = Object.keys(set);
    db.prepare(`UPDATE record SET ${keys.map((k) => `${k} = $${k}`).join(', ')} WHERE id = $id`).run({ ...set, id: a.id });
    const log = db.prepare('INSERT INTO edit_log (record_id, at, field, before, after) VALUES (?, ?, ?, ?, ?)');
    for (const l of logs) {
      step(state, 'editLog');
      log.run(a.id, updatedAt, l.field, l.before === null ? null : json(l.before), l.after === null ? null : json(l.after));
    }
    return detailOf(db, a.id)!;
  });
}

// ---- 実行の保存(§16.8.4・§16.7.3) ----

/** 中心の格子(1 m)が隣り合う 27 の格子にある同じグループ ID の記録(除外を含む)。 */
const CANDIDATE_SQL =
  'SELECT id, group_id, state, review, match_key, conflict, shape, representative_id FROM record WHERE group_id = ? AND cell_x BETWEEN ? AND ? AND cell_y BETWEEN ? AND ? AND cell_z BETWEEN ? AND ?';

function readCandidates(db: DatabaseSync, clusters: readonly ClusterResult[]): MergeCandidate[] {
  const stmt = db.prepare(CANDIDATE_SQL);
  const readingsOf = db.prepare('SELECT * FROM reading WHERE record_id = ?');
  const found = new Map<string, MergeCandidate>();
  for (const c of clusters) {
    const [x, y, z] = c.shape.center.map(Math.floor) as [number, number, number];
    for (const row of stmt.all(c.groupSnapshot.groupId, x - 1, x + 1, y - 1, y + 1, z - 1, z + 1) as Row[]) {
      const id = str(row['id']);
      if (found.has(id)) continue;
      found.set(id, {
        id,
        groupId: str(row['group_id']),
        state: str(row['state']) as MergeCandidate['state'],
        review: str(row['review']) as MergeCandidate['review'],
        matchKey: str(row['match_key']),
        conflict: num(row['conflict']) === 1,
        shape: parse<PlateShape>(row['shape']),
        representativeId: strOrNull(row['representative_id']),
        readings: (readingsOf.all(id) as Row[]).map(mergeReadingOfRow),
      });
    }
  }
  return [...found.values()];
}

function opCommit(state: DbState, args: unknown): CommitValue {
  const input = args as CommitInput;
  if (!isRecord(args) || !isRecord(input.run) || !Array.isArray(input.clusters) || !isRecord(input.crops)) throw new DbFail('invalidArgument');
  const run = input.run;
  const snapshotOf = new Map(run.snapshots.map((s) => [`${s.groupId}\u0000${s.rev}`, s]));
  for (const c of input.clusters) {
    if (!snapshotOf.has(`${c.groupSnapshot.groupId}\u0000${c.groupSnapshot.rev}`)) throw new DbFail('invalidArgument');
    if (c.readings.length > PLATE_LIMITS.readingsPerCluster || c.readings.some((r: Reading) => input.crops[r.cropId] === undefined)) throw new DbFail('invalidArgument');
  }
  const db = dbOf(state, true)!;
  const newId = state.options.newId ?? randomUUID;

  const value = writeTx(state, db, () => {
    const stamp = nextStamp(state, null);

    // グループの写し(無い (group_id, rev) だけ)。
    const insertSnapshot = db.prepare('INSERT OR IGNORE INTO group_snapshot (group_id, rev, name, color, def) VALUES (?, ?, ?, ?, ?)');
    const snapshotId = new Map<string, number>();
    for (const s of run.snapshots) {
      step(state, 'snapshot');
      insertSnapshot.run(s.groupId, s.rev, json(s.def.name), s.def.color, json(s.def));
      const row = db.prepare('SELECT id FROM group_snapshot WHERE group_id = ? AND rev = ?').get(s.groupId, s.rev) as Row;
      snapshotId.set(`${s.groupId}\u0000${s.rev}`, num(row['id']!));
    }

    step(state, 'run');
    db.prepare(
      `INSERT INTO run (id, started_at, finished_at, ending, snapshots, target_count, searched_count, models, tier, precision, form, conditions, skipped, place_mismatch, read_failed, new_records, merged_records)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)`,
    ).run(
      run.runId, run.startedAt, stamp, run.ending, json(run.snapshots.map((s) => ({ groupId: s.groupId, rev: s.rev }))), run.targetCount, run.counts.searched,
      json(run.models), run.tier, run.precision, run.form, json(run.conditions), json(run.counts.skipped), run.counts.placeMismatch, run.counts.readFailed,
    );

    // 候補を読み、計画を作る(計画を作る間は SQL を読まない)。
    const candidates = readCandidates(db, input.clusters);
    const clusters: MergeCluster[] = input.clusters.map((c) => ({
      cluster: c,
      readings: c.readings.map((r) => {
        const crop = input.crops[r.cropId]!;
        return { id: newId(), imageId: crop.imageId, quality: crop.quality, shape: crop.shape, reading: r };
      }),
    }));
    const plan = planMerge({
      clusters,
      candidates,
      maxDistance: run.conditions.mergeDistanceCm / 100,
      directionOf: (groupId) => run.snapshots.find((s) => s.groupId === groupId)?.def.direction ?? 'none',
      newId,
    });

    const readingById = new Map<string, { reading: MergeReading; crop: CommitCrop | null }>();
    for (const c of clusters) c.readings.forEach((m, i) => readingById.set(m.id, { reading: m, crop: input.crops[c.cluster.readings[i]!.cropId]! }));
    for (const cand of candidates) for (const m of cand.readings) readingById.set(m.id, { reading: m, crop: null });

    const insertReading = db.prepare(
      `INSERT INTO reading (id, record_id, run_id, image_id, dataset_id, pano_x, pano_y, pano_z, box, distance, view_angle, apparent_px, quality, vlm, ocr, confidence, adopted, direction, shape, outline, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertImage = db.prepare('INSERT INTO reading_image (reading_id, kind, jpeg) VALUES (?, ?, ?)');
    const addReadings = (recordId: string, ids: readonly string[]): void => {
      for (const rid of ids) {
        const { reading: m, crop } = readingById.get(rid)!;
        const r = m.reading;
        step(state, 'reading');
        insertReading.run(
          m.id, recordId, run.runId, crop!.imageId, crop!.datasetId, crop!.panoPosition[0], crop!.panoPosition[1], crop!.panoPosition[2], json(crop!.box),
          crop!.distance, crop!.viewAngleDeg, crop!.apparentPx, crop!.quality, json(r.vlm), json(r.ocr), r.confidence, r.adopted,
          json({ class: r.directionClass, vector: r.direction3d }), json(crop!.shape), crop!.outline === null ? null : json(crop!.outline), stamp,
        );
        step(state, 'image');
        insertImage.run(m.id, 'crop', crop!.cropJpeg);
        step(state, 'image');
        insertImage.run(m.id, 'context', crop!.contextJpeg);
      }
    };
    const removeReading = db.prepare('DELETE FROM reading WHERE id = ?');
    const removeReadings = (ids: readonly string[]): void => {
      for (const rid of ids) {
        step(state, 'removeReading');
        removeReading.run(rid);
      }
    };
    const contentOf = (clusterIndex: number, rep: string | null, confidence: Confidence, shape: PlateShape, direction: ClusterDirection, unknown: readonly UnknownName[]): RecordContent => {
      const c = input.clusters[clusterIndex]!;
      const key = `${c.groupSnapshot.groupId}\u0000${c.groupSnapshot.rev}`;
      const repReading = rep === null ? null : readingById.get(rep)!.reading.reading;
      return {
        snapshotId: snapshotId.get(key)!,
        def: snapshotOf.get(key)!.def,
        confidence,
        text: repReading?.adopted ?? '',
        items: repReading === null ? {} : itemsOfReading(repReading),
        shape,
        direction,
        place: c.place,
        unknown,
        nearPanos: confidence === 'unreadable' ? c.nearPanos : null,
        representativeId: rep,
      };
    };

    const insertRecord = db.prepare(
      `INSERT INTO record (id, state, review, conflict, created_at, updated_at, last_run_id, ${CONTENT_COLUMNS.join(', ')})
       VALUES ($id, 'normal', 'unconfirmed', 0, $created_at, $updated_at, $last_run_id, ${CONTENT_COLUMNS.map((k) => `$${k}`).join(', ')})`,
    );
    for (const n of plan.newRecords) {
      const c = input.clusters[n.clusterIndex]!;
      step(state, 'record');
      insertRecord.run({ id: n.recordId, created_at: stamp, updated_at: stamp, last_run_id: run.runId, ...contentValues(contentOf(n.clusterIndex, n.representative, c.confidence, c.shape, c.direction, c.unknown)) });
      addReadings(n.recordId, n.addReadings);
    }

    const updateContent = db.prepare(`UPDATE record SET ${CONTENT_COLUMNS.map((k) => `${k} = $${k}`).join(', ')}, updated_at = $updated_at, last_run_id = $last_run_id WHERE id = $id`);
    const updateAppend = db.prepare('UPDATE record SET conflict = ?, updated_at = ?, last_run_id = ? WHERE id = ?');
    const updatedOf = db.prepare('SELECT updated_at FROM record WHERE id = ?');
    for (const u of plan.updates) {
      // 読みを先に消してから足す(残す読みの数を 4 つに保つ)。
      removeReadings(u.removeReadings);
      addReadings(u.recordId, u.addReadings);
      const updatedAt = nextStamp(state, str((updatedOf.get(u.recordId) as Row)['updated_at']!));
      step(state, 'record');
      if (u.mode === 'append') {
        updateAppend.run(u.conflict ? 1 : 0, updatedAt, run.runId, u.recordId);
        continue;
      }
      updateContent.run({ id: u.recordId, updated_at: updatedAt, last_run_id: run.runId, ...contentValues(redecided(u, input.clusters[u.clusterIndex]!, contentOf)) });
    }

    step(state, 'runCounts');
    db.prepare('UPDATE run SET new_records = ?, merged_records = ? WHERE id = ?').run(plan.counts.newRecords, plan.counts.mergedRecords, run.runId);
    return plan.counts;
  });
  state.commits++;
  const bytes = (state.options.fileBytes ?? fileBytesOf)(db);
  return { ...value, sizeWarning: bytes > PLATE_LIMITS.dbWarnBytes };
}

/** 未確認の記録の決め直しの中身(代表・確度・位置と向きは decideReadings の決定、場所はまとめのもの)。 */
function redecided(
  u: PlanRedecide,
  c: ClusterResult,
  contentOf: (i: number, rep: string | null, confidence: Confidence, shape: PlateShape, direction: ClusterDirection, unknown: readonly UnknownName[]) => RecordContent,
): RecordContent {
  const d = u.decision;
  const unknown = c.unknown.filter((n) => n !== 'plane');
  return contentOf(u.clusterIndex, d.representative, d.confidence, d.shape, d.direction, d.planeUnknown ? [...unknown, 'plane'] : unknown);
}

// ---- 1 通の処理 ----

/** 1 通を処理して応答を送る(同期)。id の無い通知は捨てる。 */
export function handleDbMessage(state: DbState, message: unknown, post: DbPost): void {
  if (!isRecord(message) || typeof message['id'] !== 'number') return;
  const id = message['id'];
  const args = message['args'];
  try {
    let value: unknown;
    let transfer: ArrayBuffer[] | undefined;
    switch (message['op'] as DbOp) {
      case 'open':
        value = opOpen(state, args);
        break;
      case 'close':
        value = opClose(state);
        break;
      case 'query':
        value = opQuery(state, args);
        break;
      case 'get':
        value = opGet(state, args);
        break;
      case 'image': {
        const jpeg = opImage(state, args);
        // 試験で直接呼ぶときも共有のバッファを渡さないよう、写しを送る。
        const copy = new Uint8Array(jpeg);
        value = copy;
        transfer = [copy.buffer];
        break;
      }
      case 'commit':
        value = opCommit(state, args);
        break;
      case 'update':
        value = opUpdate(state, args);
        break;
      case 'delete':
        value = opDelete(state, args);
        break;
      case 'exportRows':
        value = opExportRows(state, id, args, post);
        break;
      case 'dropInstance':
        value = opDropInstance(state, args);
        break;
      case 'stats':
        value = opStats(state);
        break;
      case 'failNextDbWrite': {
        const reason = isRecord(args) ? args['reason'] : undefined;
        if (reason !== 'dbWrite' && reason !== 'dbFull') throw new DbFail('invalidArgument');
        state.failNext = reason;
        value = null;
        break;
      }
      default:
        throw new DbFail('invalidArgument');
    }
    post({ id, ok: true, value }, transfer);
  } catch (e) {
    if (e instanceof DbFail) {
      post(e.reason === undefined ? { id, ok: false, kind: e.kind } : { id, ok: false, kind: e.kind, reason: e.reason });
      return;
    }
    // 思わぬ例外も理由のコードだけにする(文言を返さない)。
    post({ id, ok: false, kind: 'storage', reason: reasonOfError(e) });
  }
}

