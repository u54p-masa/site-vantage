// zip のレコードを値から Buffer へ組む純関数と ZIP64 の判定(詳細設計 §2.1・§4.2)。
// 巨大な値の境界は、データを書かずにこの関数へ大きな値を渡して試験する。
import { BundleEditorError } from '../errors.ts';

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
  return value >= ZIP32_MARK;
}

/** エントリ数を ZIP64 で持つか(0xFFFF 以上で真)。 */
export function needsZip64Count(count: number): boolean {
  return count >= ZIP16_MARK;
}

/** 64 ビットの値を書く(number は 2^53 未満)。 */
function writeU64(buf: Buffer, value: number, offset: number): void {
  buf.writeBigUInt64LE(BigInt(value), offset);
}

/** ZIP64 の拡張フィールド(ID 0x0001)を、渡した値を規定の順(圧縮前・圧縮後・位置)で並べて組む。 */
export function buildZip64Extra(values: {
  readonly uncompressedSize?: number;
  readonly compressedSize?: number;
  readonly localHeaderOffset?: number;
}): ExtraField {
  const list = [values.uncompressedSize, values.compressedSize, values.localHeaderOffset].filter(
    (v): v is number => v !== undefined,
  );
  const data = Buffer.alloc(list.length * 8);
  list.forEach((v, i) => writeU64(data, v, i * 8));
  return { id: ZIP64_EXTRA_ID, data };
}

/** 拡張フィールドの列を Buffer に並べる。 */
export function encodeExtraFields(fields: readonly ExtraField[]): Buffer {
  return Buffer.concat(
    fields.map((f) => {
      const head = Buffer.alloc(4);
      head.writeUInt16LE(f.id, 0);
      head.writeUInt16LE(f.data.length, 2);
      return Buffer.concat([head, f.data]);
    }),
  );
}

/** 中央ディレクトリの記録を組む。収まらない項目だけ ZIP64 の拡張に入れ、必要版を 45 以上に上げる。 */
export function buildCentralRecord(input: CentralRecordInput): Buffer {
  const force = input.forceZip64 === true;
  const zUncompressed = force || needsZip64Value(input.uncompressedSize);
  const zCompressed = force || needsZip64Value(input.compressedSize);
  const zOffset = force || needsZip64Value(input.localHeaderOffset);
  const zip64 = zUncompressed || zCompressed || zOffset;
  const fields: ExtraField[] = [];
  if (zip64) {
    fields.push(
      buildZip64Extra({
        uncompressedSize: zUncompressed ? input.uncompressedSize : undefined,
        compressedSize: zCompressed ? input.compressedSize : undefined,
        localHeaderOffset: zOffset ? input.localHeaderOffset : undefined,
      }),
    );
  }
  fields.push(...input.extraFields.filter((f) => f.id !== ZIP64_EXTRA_ID));
  const extra = encodeExtraFields(fields);
  const versionNeeded = zip64 ? Math.max(input.versionNeeded, ZIP64_VERSION_NEEDED) : input.versionNeeded;

  const head = Buffer.alloc(CENTRAL_RECORD_FIXED_SIZE);
  head.writeUInt32LE(SIGNATURE.CENTRAL_DIRECTORY, 0);
  head.writeUInt16LE(input.versionMadeBy, 4);
  head.writeUInt16LE(versionNeeded, 6);
  head.writeUInt16LE(input.flags, 8);
  head.writeUInt16LE(input.method, 10);
  head.writeUInt16LE(input.dosTime, 12);
  head.writeUInt16LE(input.dosDate, 14);
  head.writeUInt32LE(input.crc32 >>> 0, 16);
  head.writeUInt32LE(zCompressed ? ZIP32_MARK : input.compressedSize, 20);
  head.writeUInt32LE(zUncompressed ? ZIP32_MARK : input.uncompressedSize, 24);
  head.writeUInt16LE(input.nameBytes.length, 28);
  head.writeUInt16LE(extra.length, 30);
  head.writeUInt16LE(input.commentBytes.length, 32);
  head.writeUInt16LE(0, 34);
  head.writeUInt16LE(input.internalAttributes, 36);
  head.writeUInt32LE(input.externalAttributes >>> 0, 38);
  head.writeUInt32LE(zOffset ? ZIP32_MARK : input.localHeaderOffset, 42);
  return Buffer.concat([head, input.nameBytes, extra, input.commentBytes]);
}

/** ローカルヘッダを組む。 */
export function buildLocalHeader(input: LocalHeaderInput): Buffer {
  const fields: ExtraField[] = [];
  if (input.zip64) {
    fields.push(buildZip64Extra({ uncompressedSize: input.uncompressedSize, compressedSize: input.compressedSize }));
  }
  fields.push(...input.extraFields.filter((f) => f.id !== ZIP64_EXTRA_ID));
  const extra = encodeExtraFields(fields);
  const versionNeeded = input.zip64 ? Math.max(input.versionNeeded, ZIP64_VERSION_NEEDED) : input.versionNeeded;

  const head = Buffer.alloc(LOCAL_HEADER_FIXED_SIZE);
  head.writeUInt32LE(SIGNATURE.LOCAL_HEADER, 0);
  head.writeUInt16LE(versionNeeded, 4);
  head.writeUInt16LE(input.flags, 6);
  head.writeUInt16LE(input.method, 8);
  head.writeUInt16LE(input.dosTime, 10);
  head.writeUInt16LE(input.dosDate, 12);
  head.writeUInt32LE(input.crc32 >>> 0, 14);
  head.writeUInt32LE(input.zip64 ? ZIP32_MARK : input.compressedSize, 18);
  head.writeUInt32LE(input.zip64 ? ZIP32_MARK : input.uncompressedSize, 22);
  head.writeUInt16LE(input.nameBytes.length, 26);
  head.writeUInt16LE(extra.length, 28);
  return Buffer.concat([head, input.nameBytes, extra]);
}

/** ローカルヘッダの CRC とサイズの位置を書き直した写しを返す(長さは変わらない)。ZIP64 の拡張があればその中を書く。 */
export function patchLocalHeader(header: Buffer, patch: LocalHeaderPatch): Buffer {
  const out = Buffer.from(header);
  out.writeUInt32LE(patch.crc32 >>> 0, 14);
  const nameLength = out.readUInt16LE(26);
  const extraLength = out.readUInt16LE(28);
  let p = LOCAL_HEADER_FIXED_SIZE + nameLength;
  const end = p + extraLength;
  while (p + 4 <= end) {
    const id = out.readUInt16LE(p);
    const size = out.readUInt16LE(p + 2);
    if (id === ZIP64_EXTRA_ID && size >= 16) {
      // ZIP64 の拡張を持つヘッダは、32 ビットの欄を印の値のまま、拡張の中に実の値を書く。
      writeU64(out, patch.uncompressedSize, p + 4);
      writeU64(out, patch.compressedSize, p + 12);
      return out;
    }
    p += 4 + size;
  }
  if (needsZip64Value(patch.compressedSize) || needsZip64Value(patch.uncompressedSize)) {
    throw new BundleEditorError('INTERNAL', {
      message: 'ZIP64 の拡張を予約していないローカルヘッダに 32 ビットに収まらない値は書けない',
    });
  }
  out.writeUInt32LE(patch.compressedSize, 18);
  out.writeUInt32LE(patch.uncompressedSize, 22);
  return out;
}

/** deflate の最悪の膨張の見込み(圧縮前 n バイトに対して増えうるバイト数)。 */
export function maxDeflateExpansion(uncompressedSize: number): number {
  // zlib の deflateBound(既定の windowBits・memLevel)の項に、ラッパーの分を余裕として足したもの。
  const n = uncompressedSize;
  return Math.floor(n / 4096) + Math.floor(n / 16384) + Math.floor(n / 33554432) + 13;
}

/** deflate のローカルヘッダに ZIP64 の拡張を予め置くか(n + 膨張(n) ≥ 0xFFFFFFFF で真)。 */
export function shouldReserveZip64(uncompressedSize: number): boolean {
  return needsZip64Value(uncompressedSize + maxDeflateExpansion(uncompressedSize));
}

/** 終端を組む。必要なら ZIP64 の終端(56 バイト)+ ロケータ(20 バイト)+ 終端レコード(22 バイト + コメント)の順。 */
export function buildEndRecords(input: EndRecordInput): Buffer {
  const force = input.forceZip64 === true;
  const zCount = force || needsZip64Count(input.entryCount);
  const zSize = force || needsZip64Value(input.centralDirectorySize);
  const zOffset = force || needsZip64Value(input.centralDirectoryOffset);
  const parts: Buffer[] = [];
  if (zCount || zSize || zOffset) {
    const zip64EndOffset = input.centralDirectoryOffset + input.centralDirectorySize;
    const z = Buffer.alloc(ZIP64_END_RECORD_SIZE);
    z.writeUInt32LE(SIGNATURE.ZIP64_END, 0);
    writeU64(z, ZIP64_END_RECORD_SIZE - 12, 4);
    z.writeUInt16LE(ZIP64_VERSION_NEEDED, 12);
    z.writeUInt16LE(ZIP64_VERSION_NEEDED, 14);
    z.writeUInt32LE(0, 16);
    z.writeUInt32LE(0, 20);
    writeU64(z, input.entryCount, 24);
    writeU64(z, input.entryCount, 32);
    writeU64(z, input.centralDirectorySize, 40);
    writeU64(z, input.centralDirectoryOffset, 48);
    const loc = Buffer.alloc(ZIP64_LOCATOR_SIZE);
    loc.writeUInt32LE(SIGNATURE.ZIP64_LOCATOR, 0);
    loc.writeUInt32LE(0, 4);
    writeU64(loc, zip64EndOffset, 8);
    loc.writeUInt32LE(1, 16);
    parts.push(z, loc);
  }
  const end = Buffer.alloc(END_RECORD_SIZE);
  end.writeUInt32LE(SIGNATURE.END, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(zCount ? ZIP16_MARK : input.entryCount, 8);
  end.writeUInt16LE(zCount ? ZIP16_MARK : input.entryCount, 10);
  end.writeUInt32LE(zSize ? ZIP32_MARK : input.centralDirectorySize, 12);
  end.writeUInt32LE(zOffset ? ZIP32_MARK : input.centralDirectoryOffset, 16);
  end.writeUInt16LE(input.comment.length, 20);
  parts.push(end, input.comment);
  return Buffer.concat(parts);
}
