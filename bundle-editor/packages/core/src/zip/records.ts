// zip のレコードを値から Buffer へ組む純関数と ZIP64 の判定(詳細設計 §2.1・§4.2)。
// 巨大な値の境界は、データを書かずにこの関数へ大きな値を渡して試験する。

export const SIGNATURE = {
  LOCAL_HEADER: 0x04034b50,
  DATA_DESCRIPTOR: 0x08074b50,
  CENTRAL_DIRECTORY: 0x02014b50,
  ZIP64_END: 0x06064b50,
  ZIP64_LOCATOR: 0x07064b50,
  END: 0x06054b50,
} as const;

/** サイズ・位置の印の値。これ以上の値は ZIP64 で持つ。 */
export const ZIP32_MARK = 0xffffffff;
/** エントリ数の印の値。これ以上の値は ZIP64 で持つ。 */
export const ZIP16_MARK = 0xffff;
/** ZIP64 の拡張フィールドの ID。 */
export const ZIP64_EXTRA_ID = 0x0001;
/** ZIP64 を使ったエントリの必要版の下限。 */
export const ZIP64_VERSION_NEEDED = 45;
/** 汎用フラグのビット 3(データディスクリプタ)。書くときは落とす。 */
export const FLAG_DATA_DESCRIPTOR = 0x0008;
/** 汎用フラグのビット 11(名前が UTF-8)。 */
export const FLAG_UTF8 = 0x0800;

export const LOCAL_HEADER_FIXED_SIZE = 30;
export const CENTRAL_RECORD_FIXED_SIZE = 46;
export const END_RECORD_SIZE = 22;
export const ZIP64_END_RECORD_SIZE = 56;
export const ZIP64_LOCATOR_SIZE = 20;

export interface ExtraField {
  readonly id: number;
  readonly data: Buffer;
}

/** エントリの写すメタデータ(詳細設計 §2.1)。サイズと位置は number(2^53 未満)で持つ。 */
export interface ZipEntryMeta {
  /** 中央ディレクトリ上の番号(0 始まり)。エントリの識別。 */
  readonly index: number;
  /** 元の名前のバイト列。書くときはこれをそのまま使う。 */
  readonly nameBytes: Buffer;
  /** 名前(ビット 11 があれば UTF-8、無ければ latin1 で復号)。判定と表示に使う。 */
  readonly name: string;
  readonly commentBytes: Buffer;
  readonly versionMadeBy: number;
  readonly versionNeeded: number;
  readonly flags: number;
  readonly method: number;
  /** DOS 形式の時刻の生の値。 */
  readonly dosTime: number;
  /** DOS 形式の日付の生の値。 */
  readonly dosDate: number;
  readonly crc32: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  readonly internalAttributes: number;
  readonly externalAttributes: number;
  /** 中央ディレクトリの拡張フィールド(元の並び。ZIP64 も含めて読んだまま)。 */
  readonly extraFields: readonly ExtraField[];
  readonly localHeaderOffset: number;
}

/** 中央ディレクトリの記録を組む入力。 */
export interface CentralRecordInput {
  readonly nameBytes: Buffer;
  readonly commentBytes: Buffer;
  readonly versionMadeBy: number;
  readonly versionNeeded: number;
  readonly flags: number;
  readonly method: number;
  readonly dosTime: number;
  readonly dosDate: number;
  readonly crc32: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  readonly internalAttributes: number;
  readonly externalAttributes: number;
  /** ZIP64(ID 0x0001)を除いた拡張フィールド。ZIP64 の拡張はこの関数が先頭に足す。 */
  readonly extraFields: readonly ExtraField[];
  readonly localHeaderOffset: number;
  /** true なら収まる値でも 3 項目とも ZIP64 で持つ(zip64: 'always')。 */
  readonly forceZip64?: boolean;
}

/** ローカルヘッダを組む入力。 */
export interface LocalHeaderInput {
  readonly nameBytes: Buffer;
  readonly versionNeeded: number;
  readonly flags: number;
  readonly method: number;
  readonly dosTime: number;
  readonly dosDate: number;
  readonly crc32: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  /** 中央ディレクトリと同じ拡張フィールド(ZIP64 を除く)。 */
  readonly extraFields: readonly ExtraField[];
  /** true なら ZIP64 の拡張(圧縮前・圧縮後の 2 項目)を置き、32 ビットのサイズ欄を 0xFFFFFFFF にする。 */
  readonly zip64: boolean;
}

/** 終端を組む入力。 */
export interface EndRecordInput {
  readonly entryCount: number;
  readonly centralDirectorySize: number;
  readonly centralDirectoryOffset: number;
  readonly comment: Buffer;
  /** true なら収まる値でも ZIP64 の終端とロケータを書く(zip64: 'always')。 */
  readonly forceZip64?: boolean;
}

/** ローカルヘッダの埋め直しの値。 */
export interface LocalHeaderPatch {
  readonly crc32: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
}

/** サイズ・位置の値を ZIP64 で持つか(0xFFFFFFFF 以上で真)。 */
export function needsZip64Value(value: number): boolean {
  throw new Error('未実装: needsZip64Value');
}

/** エントリ数を ZIP64 で持つか(0xFFFF 以上で真)。 */
export function needsZip64Count(count: number): boolean {
  throw new Error('未実装: needsZip64Count');
}

/** ZIP64 の拡張フィールド(ID 0x0001)を、渡した値を規定の順(圧縮前・圧縮後・位置)で並べて組む。 */
export function buildZip64Extra(values: {
  readonly uncompressedSize?: number;
  readonly compressedSize?: number;
  readonly localHeaderOffset?: number;
}): ExtraField {
  throw new Error('未実装: buildZip64Extra');
}

/** 拡張フィールドの列を Buffer に並べる。 */
export function encodeExtraFields(fields: readonly ExtraField[]): Buffer {
  throw new Error('未実装: encodeExtraFields');
}

/** 中央ディレクトリの記録を組む。収まらない項目だけ ZIP64 の拡張に入れ、必要版を 45 以上に上げる。 */
export function buildCentralRecord(input: CentralRecordInput): Buffer {
  throw new Error('未実装: buildCentralRecord');
}

/** ローカルヘッダを組む。 */
export function buildLocalHeader(input: LocalHeaderInput): Buffer {
  throw new Error('未実装: buildLocalHeader');
}

/** ローカルヘッダの CRC とサイズの位置を書き直した写しを返す(長さは変わらない)。ZIP64 の拡張があればその中を書く。 */
export function patchLocalHeader(header: Buffer, patch: LocalHeaderPatch): Buffer {
  throw new Error('未実装: patchLocalHeader');
}

/** deflate の最悪の膨張の見込み(圧縮前 n バイトに対して増えうるバイト数)。 */
export function maxDeflateExpansion(uncompressedSize: number): number {
  throw new Error('未実装: maxDeflateExpansion');
}

/** deflate のローカルヘッダに ZIP64 の拡張を予め置くか(n + 膨張(n) ≥ 0xFFFFFFFF で真)。 */
export function shouldReserveZip64(uncompressedSize: number): boolean {
  throw new Error('未実装: shouldReserveZip64');
}

/** 終端を組む。必要なら ZIP64 の終端(56 バイト)+ ロケータ(20 バイト)+ 終端レコード(22 バイト + コメント)の順。 */
export function buildEndRecords(input: EndRecordInput): Buffer {
  throw new Error('未実装: buildEndRecords');
}
