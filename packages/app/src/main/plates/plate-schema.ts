// プレートのデータベースの形(詳細設計 §16.8.2・§16.8.3)。DDL・索引・移行の段の列の正。
// 形の版は PRAGMA user_version。移行は「版 v → v + 1」の段の列で、plate-db-core.ts が 1 つのトランザクションで順に流す。
// 詳細設計の DDL に、読みの向き(reading.direction。代表を替えたときと未確認の記録を決め直すときに読みの向きが要るため)を足している。

/** アプリが知る形の版。 */
export const SCHEMA_VERSION = 1;

/** 形の版 1 の DDL(表と索引)。 */
export const SCHEMA_V1: readonly string[] = [
  `CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT`,
  `CREATE TABLE group_snapshot (
    id INTEGER PRIMARY KEY, group_id TEXT NOT NULL, rev INTEGER NOT NULL,
    name TEXT NOT NULL, color INTEGER NOT NULL, def TEXT NOT NULL,
    UNIQUE (group_id, rev)) STRICT`,
  `CREATE TABLE run (
    id TEXT PRIMARY KEY, started_at TEXT NOT NULL, finished_at TEXT NOT NULL,
    ending TEXT NOT NULL CHECK (ending IN ('done', 'early')),
    snapshots TEXT NOT NULL, target_count INTEGER NOT NULL, searched_count INTEGER NOT NULL,
    models TEXT NOT NULL, tier INTEGER, precision TEXT, form TEXT, conditions TEXT NOT NULL,
    skipped TEXT NOT NULL, place_mismatch INTEGER NOT NULL, read_failed INTEGER NOT NULL,
    new_records INTEGER NOT NULL, merged_records INTEGER NOT NULL) STRICT`,
  `CREATE TABLE record (
    id TEXT PRIMARY KEY, snapshot_id INTEGER NOT NULL REFERENCES group_snapshot(id), group_id TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('normal', 'excluded')),
    confidence TEXT NOT NULL CHECK (confidence IN ('high', 'mid', 'review', 'unreadable')),
    review TEXT NOT NULL CHECK (review IN ('unconfirmed', 'confirmed', 'edited')),
    text TEXT NOT NULL, machine_text TEXT NOT NULL, normalized TEXT NOT NULL, match_key TEXT NOT NULL,
    model TEXT, product TEXT, maker TEXT, location TEXT, symbol TEXT, guidance TEXT, items TEXT NOT NULL,
    cx REAL NOT NULL, cy REAL NOT NULL, cz REAL NOT NULL, nx REAL NOT NULL, ny REAL NOT NULL, nz REAL NOT NULL,
    width REAL NOT NULL, height REAL NOT NULL, shape TEXT NOT NULL,
    cell_x INTEGER NOT NULL, cell_y INTEGER NOT NULL, cell_z INTEGER NOT NULL,
    dir_kind TEXT NOT NULL, dir_class TEXT NOT NULL, dir_x REAL, dir_y REAL, dir_z REAL, dir_confidence TEXT,
    place TEXT NOT NULL, floor_height REAL, ceiling_distance REAL, unknown TEXT NOT NULL, near_panos TEXT,
    representative_id TEXT, conflict INTEGER NOT NULL DEFAULT 0,
    label_ref TEXT, label_missing INTEGER NOT NULL DEFAULT 0, equipment_key TEXT, poi_id TEXT, external TEXT,
    search TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, last_run_id TEXT REFERENCES run(id)) STRICT`,
  `CREATE TABLE reading (
    id TEXT PRIMARY KEY, record_id TEXT NOT NULL REFERENCES record(id) ON DELETE CASCADE,
    run_id TEXT NOT NULL REFERENCES run(id), image_id INTEGER NOT NULL, dataset_id INTEGER NOT NULL,
    pano_x REAL NOT NULL, pano_y REAL NOT NULL, pano_z REAL NOT NULL, box TEXT NOT NULL,
    distance REAL NOT NULL, view_angle REAL NOT NULL, apparent_px REAL NOT NULL, quality REAL NOT NULL,
    vlm TEXT NOT NULL, ocr TEXT NOT NULL, confidence TEXT NOT NULL, adopted TEXT NOT NULL, direction TEXT NOT NULL,
    shape TEXT NOT NULL, outline TEXT, created_at TEXT NOT NULL) STRICT`,
  `CREATE TABLE reading_image (
    reading_id TEXT NOT NULL REFERENCES reading(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('crop', 'context')), jpeg BLOB NOT NULL,
    PRIMARY KEY (reading_id, kind)) STRICT, WITHOUT ROWID`,
  `CREATE TABLE edit_log (
    id INTEGER PRIMARY KEY, record_id TEXT NOT NULL REFERENCES record(id) ON DELETE CASCADE,
    at TEXT NOT NULL, field TEXT NOT NULL, before TEXT, after TEXT) STRICT`,
  `CREATE INDEX record_updated ON record (updated_at DESC, id)`,
  `CREATE INDEX record_group_updated ON record (group_id, updated_at DESC, id)`,
  `CREATE INDEX record_cell ON record (group_id, cell_x, cell_y, cell_z)`,
  `CREATE INDEX reading_record ON reading (record_id, quality DESC)`,
  `CREATE INDEX edit_log_record ON edit_log (record_id, at)`,
];

/** 移行の段 1 つ(版 from → from + 1)。 */
export interface Migration {
  readonly from: number;
  readonly statements: readonly string[];
}

/** 版 v → v + 1 の段の列(今は版 1 だけなので空)。 */
export const MIGRATIONS: readonly Migration[] = [];

/** 開くときに使う形(試験が版と段を差し替えられるよう、plate-db-core.ts はこの値を受ける)。 */
export interface PlateSchema {
  readonly version: number;
  /** 空のファイルに流す版 1 の DDL。この後に段を順に流して version にする。 */
  readonly ddl: readonly string[];
  readonly migrations: readonly Migration[];
}

export const PLATE_SCHEMA: PlateSchema = { version: SCHEMA_VERSION, ddl: SCHEMA_V1, migrations: MIGRATIONS };

/** 表の名前(stats と試験の確かめ)。 */
export const PLATE_TABLES = ['meta', 'group_snapshot', 'run', 'record', 'reading', 'reading_image', 'edit_log'] as const;
