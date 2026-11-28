// 合成の zip(詳細設計 §5.7)。本体の ZipWriter を使わずにレコードを自前で組む
// (データディスクリプタ付きの入力は本体の書き手が作れないため、また読み手の試験を書き手に依存させないため)。
import { crc32, deflateRawSync } from 'node:zlib';

export interface SynthExtraField {
  readonly id: number;
  readonly data: Buffer;
}

export interface SynthZipEntry {
  /** 文字列なら UTF-8 のバイト列にする。Buffer ならそのまま。 */
  readonly name: string | Buffer;
  /** 解凍後の中身。文字列なら UTF-8。 */
  readonly data: Uint8Array | string;
  /** 圧縮方式(既定 8)。 */
  readonly method?: 0 | 8;
  /** 汎用フラグのビット 11(既定: 名前が文字列で ASCII 以外を含むとき true)。 */
  readonly utf8?: boolean;
  /** データディスクリプタ付き(ビット 3 を立て、ローカルヘッダの CRC・サイズを 0 にして、データの後に記述子を書く)。 */
  readonly dataDescriptor?: boolean;
  readonly comment?: string | Buffer;
  /** 中央ディレクトリの拡張フィールド。 */
  readonly extraFields?: readonly SynthExtraField[];
  /** ローカルヘッダの拡張フィールド(既定は extraFields と同じ)。 */
  readonly localExtraFields?: readonly SynthExtraField[];
  readonly versionMadeBy?: number;
  readonly versionNeeded?: number;
  /** ビット 3・11 以外に足す汎用フラグ。 */
  readonly extraFlags?: number;
  readonly dosTime?: number;
  readonly dosDate?: number;
  readonly internalAttributes?: number;
  readonly externalAttributes?: number;
  /** CRC の不一致の変種: 中央ディレクトリとローカルヘッダ(と記述子)の CRC をこの値だけずらす。 */
  readonly crc32Delta?: number;
  /** 圧縮後のサイズの食い違いの変種: 記録する圧縮後のサイズをこの値だけずらす(データはそのまま)。 */
  readonly compressedSizeDelta?: number;
}

/** 書いたエントリの値(期待値に使う)。 */
export interface SynthZipRecord {
  readonly index: number;
  readonly nameBytes: Buffer;
  /** 名前の文字列(ビット 11 があれば UTF-8、無ければ latin1)。 */
  readonly name: string;
  readonly data: Buffer;
  readonly compressed: Buffer;
  readonly method: number;
  readonly flags: number;
  /** 記録した CRC-32(crc32Delta を含む)。 */
  readonly crc32: number;
  /** 中身から計算した CRC-32。 */
  readonly actualCrc32: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  readonly versionMadeBy: number;
  readonly versionNeeded: number;
  readonly dosTime: number;
  readonly dosDate: number;
  readonly internalAttributes: number;
  readonly externalAttributes: number;
  readonly extraFields: readonly SynthExtraField[];
  readonly localExtraFields: readonly SynthExtraField[];
  readonly commentBytes: Buffer;
  readonly localHeaderOffset: number;
  /** 圧縮済みのデータの始まり。 */
  readonly dataOffset: number;
  readonly centralRecordOffset: number;
}

export interface MakeZipOptions {
  /** zip 全体のコメント。 */
  readonly comment?: string | Buffer;
  /** 中央ディレクトリの破損の変種: 中央ディレクトリの先頭の印を壊す。 */
  readonly corruptCentralDirectory?: boolean;
}

export interface SynthZip {
  readonly bytes: Buffer;
  readonly records: readonly SynthZipRecord[];
  readonly centralDirectoryOffset: number;
  readonly centralDirectorySize: number;
  /** 終端レコードの位置。 */
  readonly endOffset: number;
  readonly comment: Buffer;
}

export const DEFAULT_DOS_TIME = 0x6b5a;
export const DEFAULT_DOS_DATE = 0x5b5d;

const toBuffer = (v: Uint8Array | string): Buffer =>
  typeof v === 'string' ? Buffer.from(v, 'utf8') : Buffer.from(v.buffer, v.byteOffset, v.byteLength);

const encodeExtras = (fields: readonly SynthExtraField[]): Buffer =>
  Buffer.concat(
    fields.map((f) => {
      const head = Buffer.alloc(4);
      head.writeUInt16LE(f.id, 0);
      head.writeUInt16LE(f.data.length, 2);
      return Buffer.concat([head, f.data]);
    }),
  );

/** ASCII 以外を含むか。 */
const hasNonAscii = (s: string): boolean => /[^\x00-\x7f]/.test(s);

export function makeZip(entries: readonly SynthZipEntry[], options: MakeZipOptions = {}): SynthZip {
  const parts: Buffer[] = [];
  let pos = 0;
  const push = (b: Buffer): void => {
    parts.push(b);
    pos += b.length;
  };
  const records: SynthZipRecord[] = [];

  entries.forEach((e, index) => {
    const nameBytes = typeof e.name === 'string' ? Buffer.from(e.name, 'utf8') : e.name;
    const utf8 = e.utf8 ?? (typeof e.name === 'string' && hasNonAscii(e.name));
    const method = e.method ?? 8;
    const data = toBuffer(e.data);
    const compressed = method === 8 ? deflateRawSync(data) : Buffer.from(data);
    const actualCrc32 = crc32(data) >>> 0;
    const recordedCrc = (actualCrc32 + (e.crc32Delta ?? 0)) >>> 0;
    const compressedSize = compressed.length + (e.compressedSizeDelta ?? 0);
    const flags = (e.extraFlags ?? 0) | (utf8 ? 0x0800 : 0) | (e.dataDescriptor ? 0x0008 : 0);
    const versionNeeded = e.versionNeeded ?? 20;
    const versionMadeBy = e.versionMadeBy ?? 0x0314;
    const dosTime = e.dosTime ?? DEFAULT_DOS_TIME;
    const dosDate = e.dosDate ?? DEFAULT_DOS_DATE;
    const extraFields = e.extraFields ?? [];
    const localExtraFields = e.localExtraFields ?? extraFields;
    const commentBytes = e.comment === undefined ? Buffer.alloc(0) : toBuffer(e.comment);
    const localExtra = encodeExtras(localExtraFields);

    const localHeaderOffset = pos;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(versionNeeded, 4);
    lh.writeUInt16LE(flags, 6);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(dosTime, 10);
    lh.writeUInt16LE(dosDate, 12);
    lh.writeUInt32LE(e.dataDescriptor ? 0 : recordedCrc, 14);
    lh.writeUInt32LE(e.dataDescriptor ? 0 : compressedSize >>> 0, 18);
    lh.writeUInt32LE(e.dataDescriptor ? 0 : data.length, 22);
    lh.writeUInt16LE(nameBytes.length, 26);
    lh.writeUInt16LE(localExtra.length, 28);
    push(lh);
    push(nameBytes);
    push(localExtra);
    const dataOffset = pos;
    push(compressed);
    if (e.dataDescriptor) {
      const dd = Buffer.alloc(16);
      dd.writeUInt32LE(0x08074b50, 0);
      dd.writeUInt32LE(recordedCrc, 4);
      dd.writeUInt32LE(compressedSize >>> 0, 8);
      dd.writeUInt32LE(data.length, 12);
      push(dd);
    }

    records.push({
      index,
      nameBytes,
      name: nameBytes.toString(utf8 ? 'utf8' : 'latin1'),
      data,
      compressed,
      method,
      flags,
      crc32: recordedCrc,
      actualCrc32,
      compressedSize,
      uncompressedSize: data.length,
      versionMadeBy,
      versionNeeded,
      dosTime,
      dosDate,
      internalAttributes: e.internalAttributes ?? 0,
      externalAttributes: e.externalAttributes ?? 0,
      extraFields,
      localExtraFields,
      commentBytes,
      localHeaderOffset,
      dataOffset,
      centralRecordOffset: -1,
    });
  });

  const centralDirectoryOffset = pos;
  const finalRecords = records.map((r, i) => {
    const centralRecordOffset = pos;
    const extra = encodeExtras(r.extraFields);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(options.corruptCentralDirectory && i === 0 ? 0x02014b51 : 0x02014b50, 0);
    ch.writeUInt16LE(r.versionMadeBy, 4);
    ch.writeUInt16LE(r.versionNeeded, 6);
    ch.writeUInt16LE(r.flags, 8);
    ch.writeUInt16LE(r.method, 10);
    ch.writeUInt16LE(r.dosTime, 12);
    ch.writeUInt16LE(r.dosDate, 14);
    ch.writeUInt32LE(r.crc32, 16);
    ch.writeUInt32LE(r.compressedSize >>> 0, 20);
    ch.writeUInt32LE(r.uncompressedSize, 24);
    ch.writeUInt16LE(r.nameBytes.length, 28);
    ch.writeUInt16LE(extra.length, 30);
    ch.writeUInt16LE(r.commentBytes.length, 32);
    ch.writeUInt16LE(0, 34);
    ch.writeUInt16LE(r.internalAttributes, 36);
    ch.writeUInt32LE(r.externalAttributes >>> 0, 38);
    ch.writeUInt32LE(r.localHeaderOffset, 42);
    push(ch);
    push(r.nameBytes);
    push(extra);
    push(r.commentBytes);
    return { ...r, centralRecordOffset };
  });
  const centralDirectorySize = pos - centralDirectoryOffset;

  const comment = options.comment === undefined ? Buffer.alloc(0) : toBuffer(options.comment);
  const endOffset = pos;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(records.length, 8);
  end.writeUInt16LE(records.length, 10);
  end.writeUInt32LE(centralDirectorySize, 12);
  end.writeUInt32LE(centralDirectoryOffset, 16);
  end.writeUInt16LE(comment.length, 20);
  push(end);
  push(comment);

  return {
    bytes: Buffer.concat(parts),
    records: finalRecords,
    centralDirectoryOffset,
    centralDirectorySize,
    endOffset,
    comment,
  };
}
