// CSV の書き出し(詳細設計 §16.10、機能設計 §15.11.7)。行の列から CSV の文字列を作る純関数と、一時ファイルに書いて rename する書き手。
// 書き方: 先頭に BOM、改行は CRLF、文字列の値は全部 " で囲み中の " を "" に。数値は囲まず、位置と大きさは小数 3 桁、法線と向きは小数 4 桁、null は空。
// 式の注入の防ぎ: 文字列の値の先頭が = + - @ タブ CR なら前に ' を付ける(数値の列には当てない)。有限でない数値は書かずに失敗する。
import { randomUUID } from 'node:crypto';
import { open, rename, rm, type FileHandle } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type { Confidence, DirectionClass, Place, ReviewState, Vec3Tuple } from '../../shared/plate-api.ts';
import { groupDisplayName, ITEM_COLUMNS, type DirectionKind, type GroupName } from '../../shared/plate-group.ts';
import { ok, type Result } from '../../shared/result.ts';
import { storageErr } from './plate-paths.ts';
import type { RecordColumns } from './plate-query.ts';

/** 見出し(英語の決まった名前。33 列)。 */
export const CSV_COLUMNS = [
  'id', 'group_id', 'group_name', 'text', 'normalized', 'model', 'product', 'maker', 'location', 'symbol', 'guidance', 'items_json',
  'center_x', 'center_y', 'center_z', 'normal_x', 'normal_y', 'normal_z', 'width_m', 'height_m', 'floor_height_m', 'place',
  'direction_kind', 'direction_x', 'direction_y', 'direction_z', 'direction_class', 'confidence', 'review', 'representative_image_id',
  'equipment_key', 'poi_id', 'updated_at',
] as const;

export const CSV_BOM = '﻿';
export const CSV_EOL = '\r\n';

/** CSV の 1 行の元(plate-db-core.ts の exportRows が 1,000 行ずつ返す)。 */
export interface PlateCsvRow {
  readonly id: string;
  readonly groupId: string;
  readonly groupName: GroupName;
  readonly text: string;
  readonly normalized: string;
  readonly columns: RecordColumns;
  readonly items: Readonly<Record<string, string>>;
  readonly center: Vec3Tuple;
  readonly normal: Vec3Tuple;
  readonly width: number;
  readonly height: number;
  readonly floorHeight: number | null;
  readonly place: Place;
  readonly directionKind: DirectionKind;
  readonly direction: Vec3Tuple | null;
  readonly directionClass: DirectionClass;
  readonly confidence: Confidence;
  readonly review: ReviewState;
  readonly representativeImageId: number | null;
  readonly equipmentKey: string | null;
  readonly poiId: string | null;
  readonly updatedAt: string;
}

type Cell = { readonly s: string | null } | { readonly n: number | null; readonly digits: number | null };

const FORMULA_HEAD = /^[=+\-@\t\r]/;

/** 文字列の値: 式の先頭なら ' を付け、" で囲む。null は空。 */
export function csvString(v: string | null): string {
  if (v === null) return '';
  const safe = FORMULA_HEAD.test(v) ? `'${v}` : v;
  return `"${safe.replaceAll('"', '""')}"`;
}

/** 数値の値: 囲まず、digits があればその桁に丸める。null は空。有限でなければ null(書かない)。 */
export function csvNumber(v: number | null, digits: number | null): string | null {
  if (v === null) return '';
  if (!Number.isFinite(v)) return null;
  return digits === null ? String(v) : v.toFixed(digits);
}

function cells(row: PlateCsvRow, lang: 'ja' | 'en'): Cell[] {
  const s = (v: string | null): Cell => ({ s: v });
  const pos = (v: number | null): Cell => ({ n: v, digits: 3 });
  const dir = (v: number | null): Cell => ({ n: v, digits: 4 });
  const d = row.direction;
  return [
    s(row.id), s(row.groupId), s(groupDisplayName(row.groupName, lang)), s(row.text), s(row.normalized),
    ...ITEM_COLUMNS.map((c) => s(row.columns[c])),
    s(JSON.stringify(row.items)),
    pos(row.center[0]), pos(row.center[1]), pos(row.center[2]),
    dir(row.normal[0]), dir(row.normal[1]), dir(row.normal[2]),
    pos(row.width), pos(row.height), pos(row.floorHeight), s(row.place),
    s(row.directionKind), dir(d === null ? null : d[0]), dir(d === null ? null : d[1]), dir(d === null ? null : d[2]), s(row.directionClass),
    s(row.confidence), s(row.review), { n: row.representativeImageId, digits: null },
    s(row.equipmentKey), s(row.poiId), s(row.updatedAt),
  ];
}

/** 1 行(CRLF を含む)。有限でない数値があれば null。 */
export function csvLine(row: PlateCsvRow, lang: 'ja' | 'en'): string | null {
  const out: string[] = [];
  for (const c of cells(row, lang)) {
    const v = 's' in c ? csvString(c.s) : csvNumber(c.n, c.digits);
    if (v === null) return null;
    out.push(v);
  }
  return out.join(',') + CSV_EOL;
}

/** BOM と見出しの行。 */
export const csvHeader = (): string => CSV_BOM + CSV_COLUMNS.join(',') + CSV_EOL;

/** 行の列の全体(BOM・見出し・行)。有限でない数値があれば null。 */
export function formatCsv(rows: readonly PlateCsvRow[], lang: 'ja' | 'en'): string | null {
  let out = csvHeader();
  for (const row of rows) {
    const line = csvLine(row, lang);
    if (line === null) return null;
    out += line;
  }
  return out;
}

/** 書き手の使うファイルの口(試験で差し替える)。 */
export interface CsvFileSystem {
  readonly open: (path: string) => Promise<Pick<FileHandle, 'write' | 'close'>>;
  readonly rename: (from: string, to: string) => Promise<void>;
  readonly rm: (path: string) => Promise<void>;
}

const nodeFs: CsvFileSystem = {
  open: (path) => open(path, 'wx'),
  rename,
  rm: (path) => rm(path, { force: true }),
};

/**
 * CSV を同じフォルダの一時ファイルへ塊ごとに書き、finish で決めたパスへ rename する(§16.10)。
 * write は同期に呼べ(exportRows の塊の知らせから呼ぶ)、書き込みは内側で順に流す。失敗は一時ファイルを消して storage の dbWrite。
 */
export class CsvFileWriter {
  readonly #fs: CsvFileSystem;
  readonly #target: string;
  readonly #temp: string;
  readonly #lang: 'ja' | 'en';
  #handle: Pick<FileHandle, 'write' | 'close'> | null = null;
  #chain: Promise<void> = Promise.resolve();
  #failed = false;
  #written = 0;

  private constructor(fs: CsvFileSystem, target: string, lang: 'ja' | 'en') {
    this.#fs = fs;
    this.#target = target;
    this.#lang = lang;
    this.#temp = join(dirname(target), `.${basename(target)}.${randomUUID()}.tmp`);
  }

  /** 一時ファイルを作り、BOM と見出しを書く。 */
  static async open(target: string, lang: 'ja' | 'en', fs: CsvFileSystem = nodeFs): Promise<Result<CsvFileWriter>> {
    const w = new CsvFileWriter(fs, target, lang);
    try {
      w.#handle = await fs.open(w.#temp);
      await w.#handle.write(csvHeader());
      return ok(w);
    } catch {
      await w.abort();
      return storageErr('dbWrite');
    }
  }

  /** 一時ファイルのパス(試験の確かめ)。 */
  get tempPath(): string {
    return this.#temp;
  }

  /** 塊を書く(順に流す)。有限でない数値の行があれば、それ以降を書かずに失敗とする。 */
  write(rows: readonly PlateCsvRow[]): void {
    this.#chain = this.#chain.then(async () => {
      if (this.#failed || this.#handle === null) return;
      let text = '';
      for (const row of rows) {
        const line = csvLine(row, this.#lang);
        if (line === null) {
          this.#failed = true;
          return;
        }
        text += line;
      }
      try {
        await this.#handle.write(text);
        this.#written += rows.length;
      } catch {
        this.#failed = true;
      }
    });
  }

  /** 書き終えて rename する。失敗なら一時ファイルを消して dbWrite。 */
  async finish(): Promise<Result<{ readonly written: number }>> {
    await this.#chain;
    if (!this.#failed && this.#handle !== null) {
      try {
        const h = this.#handle;
        this.#handle = null;
        await h.close();
        await this.#fs.rename(this.#temp, this.#target);
        return ok({ written: this.#written });
      } catch {
        // 下で消す。
      }
    }
    await this.abort();
    return storageErr('dbWrite');
  }

  /** 書くのをやめて一時ファイルを消す。 */
  async abort(): Promise<void> {
    await this.#chain;
    this.#failed = true;
    const h = this.#handle;
    this.#handle = null;
    if (h !== null) await h.close().catch(() => undefined);
    await this.#fs.rm(this.#temp).catch(() => undefined);
  }
}
