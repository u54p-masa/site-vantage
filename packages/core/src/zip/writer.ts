// 新しい zip の書き(詳細設計 §4.2)。書く位置を自分で数え、FileHandle へ位置指定で書く
// (書き込みは 1 MiB 程度にまとめる)。改名は書き出しの流れが行う(ZipWriter は出力先の名前を知らない)。
import { open, rm, type FileHandle } from 'node:fs/promises';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { crc32, createDeflateRaw } from 'node:zlib';
import { BundleEditorError } from '../errors.ts';
import {
  buildCentralRecord,
  buildEndRecords,
  buildLocalHeader,
  type CentralRecordInput,
  FLAG_DATA_DESCRIPTOR,
  needsZip64Value,
  patchLocalHeader,
  shouldReserveZip64,
  ZIP64_EXTRA_ID,
  ZIP64_VERSION_NEEDED,
  type ZipEntryMeta,
} from './records.ts';

/** 書き込みをまとめる大きさ。 */
const WRITE_CHUNK = 1024 * 1024;
/** deflate の方式。 */
const METHOD_DEFLATE = 8;
/** deflate の展開に要る版。 */
const VERSION_DEFLATE = 20;

export type Zip64Mode = 'auto' | 'always';

export interface ZipWriterOptions {
  /** 'auto'(既定)は必要な所だけ ZIP64、'always' は全部 ZIP64(試験用)。 */
  readonly zip64?: Zip64Mode;
  /** zip 全体のコメント(バイト列)。既定は空。 */
  readonly comment?: Buffer;
}

/** deflate して書いたエントリの値。 */
export interface DeflatedEntryResult {
  readonly crc32: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
}

export interface ZipWriterCloseResult {
  /** 書き終えたファイルのバイト数。 */
  readonly size: number;
}

export class ZipWriter {
  /** 書き先(一時ファイル)のパス。 */
  readonly path: string;

  #handle: FileHandle | undefined;
  #zip64: Zip64Mode = 'auto';
  #comment: Buffer = Buffer.alloc(0);
  /** 書いたバイト数(溜めの分も含む論理の位置)。 */
  #position = 0;
  /** ファイルへ書き終えた位置(溜めの先頭)。 */
  #flushed = 0;
  #pending: Buffer[] = [];
  #pendingLength = 0;
  readonly #central: CentralRecordInput[] = [];
  #finished = false;

  protected constructor(path: string) {
    this.path = path;
  }

  /** 新しいファイルを作って開く(既にあれば失敗する)。 */
  static async create(path: string, options?: ZipWriterOptions): Promise<ZipWriter> {
    const writer = new ZipWriter(path);
    writer.#handle = await open(path, 'wx');
    writer.#zip64 = options?.zip64 ?? 'auto';
    writer.#comment = options?.comment ?? Buffer.alloc(0);
    return writer;
  }

  #requireHandle(): FileHandle {
    if (this.#handle === undefined || this.#finished) {
      throw new BundleEditorError('INTERNAL', { message: 'ZipWriter は閉じている' });
    }
    return this.#handle;
  }

  /** 溜めへ足し、1 MiB を超えたら流す。 */
  async #append(buf: Buffer): Promise<void> {
    if (buf.length === 0) return;
    this.#pending.push(buf);
    this.#pendingLength += buf.length;
    this.#position += buf.length;
    if (this.#pendingLength >= WRITE_CHUNK) await this.#flush();
  }

  /** 溜めをファイルへ位置指定で書く。 */
  async #flush(): Promise<void> {
    if (this.#pendingLength === 0) return;
    const handle = this.#requireHandle();
    const data = this.#pending.length === 1 ? (this.#pending[0] as Buffer) : Buffer.concat(this.#pending);
    this.#pending = [];
    this.#pendingLength = 0;
    await writeFully(handle, data, this.#flushed);
    this.#flushed += data.length;
  }

  /** 中央ディレクトリ用の値を覚える(拡張フィールドは ZIP64 を除いた元の並び)。 */
  #remember(input: CentralRecordInput): void {
    this.#central.push(input);
  }

  /**
   * 写す口: 元のメタデータでローカルヘッダを書き、圧縮済みのバイト列を流す。CRC とサイズは元の値。
   * 汎用フラグのビット 3 を落とし、拡張フィールドは ZIP64(ID 0x0001)を除いて元の並びで書く。
   */
  async copyEntry(meta: ZipEntryMeta, compressed: Readable | Buffer): Promise<void> {
    this.#requireHandle();
    const offset = this.#position;
    const always = this.#zip64 === 'always';
    const localZip64 = always || needsZip64Value(meta.compressedSize) || needsZip64Value(meta.uncompressedSize);
    const anyZip64 = localZip64 || needsZip64Value(offset);
    const versionNeeded = anyZip64 ? Math.max(meta.versionNeeded, ZIP64_VERSION_NEEDED) : meta.versionNeeded;
    const flags = meta.flags & ~FLAG_DATA_DESCRIPTOR;
    const extraFields = meta.extraFields.filter((f) => f.id !== ZIP64_EXTRA_ID);

    await this.#append(
      buildLocalHeader({
        nameBytes: meta.nameBytes,
        versionNeeded,
        flags,
        method: meta.method,
        dosTime: meta.dosTime,
        dosDate: meta.dosDate,
        crc32: meta.crc32,
        compressedSize: meta.compressedSize,
        uncompressedSize: meta.uncompressedSize,
        extraFields,
        zip64: localZip64,
      }),
    );
    let length = 0;
    if (Buffer.isBuffer(compressed)) {
      length = compressed.length;
      await this.#append(compressed);
    } else {
      for await (const chunk of compressed) {
        const buf = chunk as Buffer;
        length += buf.length;
        await this.#append(buf);
      }
    }
    if (length !== meta.compressedSize) {
      throw new BundleEditorError('INTERNAL', {
        message: `写すバイト列の長さ ${length} が圧縮後のサイズ ${meta.compressedSize} と違う: ${meta.name}`,
      });
    }
    this.#remember({
      nameBytes: meta.nameBytes,
      commentBytes: meta.commentBytes,
      versionMadeBy: meta.versionMadeBy,
      versionNeeded,
      flags,
      method: meta.method,
      dosTime: meta.dosTime,
      dosDate: meta.dosDate,
      crc32: meta.crc32,
      compressedSize: meta.compressedSize,
      uncompressedSize: meta.uncompressedSize,
      internalAttributes: meta.internalAttributes,
      externalAttributes: meta.externalAttributes,
      extraFields,
      localHeaderOffset: offset,
      forceZip64: always,
    });
  }

  /**
   * deflate して足す口: 名前・時刻・属性・フラグは元のまま、方式を 8 にし、CRC とサイズは仮置きでヘッダを書いて、
   * 中身を deflateRaw に通しながら数え、溜めを流してからヘッダを埋め直す。
   * expectedSize は Readable の中身の大きさの見込み(ZIP64 の予約の判断に使う。点群の octree.bin のように
   * 一時ファイルの大きさが分かっているときに渡す)。省けば元のエントリの圧縮前のサイズで決める。Buffer では使わない。
   */
  async addDeflated(meta: ZipEntryMeta, content: Readable | Buffer, expectedSize?: number): Promise<DeflatedEntryResult> {
    const handle = this.#requireHandle();
    const offset = this.#position;
    const always = this.#zip64 === 'always';
    const sizeHint = Buffer.isBuffer(content) ? content.length : (expectedSize ?? meta.uncompressedSize);
    const reserve = always || shouldReserveZip64(sizeHint);
    const baseVersion = Math.max(meta.versionNeeded, VERSION_DEFLATE);
    const versionNeeded =
      reserve || needsZip64Value(offset) ? Math.max(baseVersion, ZIP64_VERSION_NEEDED) : baseVersion;
    const flags = meta.flags & ~FLAG_DATA_DESCRIPTOR;
    const extraFields = meta.extraFields.filter((f) => f.id !== ZIP64_EXTRA_ID);

    const header = buildLocalHeader({
      nameBytes: meta.nameBytes,
      versionNeeded,
      flags,
      method: METHOD_DEFLATE,
      dosTime: meta.dosTime,
      dosDate: meta.dosDate,
      crc32: 0,
      compressedSize: 0,
      uncompressedSize: 0,
      extraFields,
      zip64: reserve,
    });
    await this.#append(header);

    let crc = 0;
    let uncompressedSize = 0;
    let compressedSize = 0;
    const source: AsyncIterable<Buffer> = Buffer.isBuffer(content)
      ? (async function* () {
          yield content;
        })()
      : (content as AsyncIterable<Buffer>);
    await pipeline(
      source,
      async function* (input: AsyncIterable<Buffer>) {
        for await (const chunk of input) {
          crc = crc32(chunk, crc);
          uncompressedSize += chunk.length;
          yield chunk;
        }
      },
      createDeflateRaw(),
      async (output: AsyncIterable<Buffer>) => {
        for await (const chunk of output) {
          compressedSize += chunk.length;
          await this.#append(chunk);
        }
      },
    );
    crc = crc >>> 0;
    if (!reserve && (needsZip64Value(compressedSize) || needsZip64Value(uncompressedSize))) {
      throw new BundleEditorError('INTERNAL', {
        message: `ZIP64 を予約していないエントリが 32 ビットに収まらない: ${meta.name}`,
      });
    }

    // 溜めを流してから、ヘッダの CRC とサイズの位置を書き直す。
    await this.#flush();
    const patched = patchLocalHeader(header, { crc32: crc, compressedSize, uncompressedSize });
    await writeFully(handle, patched, offset);

    this.#remember({
      nameBytes: meta.nameBytes,
      commentBytes: meta.commentBytes,
      versionMadeBy: meta.versionMadeBy,
      versionNeeded,
      flags,
      method: METHOD_DEFLATE,
      dosTime: meta.dosTime,
      dosDate: meta.dosDate,
      crc32: crc,
      compressedSize,
      uncompressedSize,
      internalAttributes: meta.internalAttributes,
      externalAttributes: meta.externalAttributes,
      extraFields,
      localHeaderOffset: offset,
      forceZip64: always,
    });
    return { crc32: crc, compressedSize, uncompressedSize };
  }

  /** 中央ディレクトリと終端を書き、sync してから閉じる。 */
  async close(): Promise<ZipWriterCloseResult> {
    const handle = this.#requireHandle();
    const centralDirectoryOffset = this.#position;
    for (const input of this.#central) await this.#append(buildCentralRecord(input));
    const centralDirectorySize = this.#position - centralDirectoryOffset;
    await this.#append(
      buildEndRecords({
        entryCount: this.#central.length,
        centralDirectorySize,
        centralDirectoryOffset,
        comment: this.#comment,
        forceZip64: this.#zip64 === 'always',
      }),
    );
    await this.#flush();
    await handle.sync();
    this.#finished = true;
    this.#handle = undefined;
    await handle.close();
    return { size: this.#position };
  }

  /** 破棄する口: 記述子を閉じて書きかけのファイルを消す。2 度呼んでも例外を出さない。 */
  async abort(): Promise<void> {
    const handle = this.#handle;
    this.#handle = undefined;
    this.#finished = true;
    this.#pending = [];
    this.#pendingLength = 0;
    if (handle !== undefined) {
      try {
        await handle.close();
      } catch {
        // 既に閉じた記述子の失敗は無視する(消すことが目的)。
      }
    }
    await rm(this.path, { force: true });
  }
}

/** 位置指定で全部を書く(短い書き込みを繰り返す)。 */
async function writeFully(handle: FileHandle, data: Buffer, position: number): Promise<void> {
  let written = 0;
  while (written < data.length) {
    const { bytesWritten } = await handle.write(data, written, data.length - written, position + written);
    written += bytesWritten;
  }
}
