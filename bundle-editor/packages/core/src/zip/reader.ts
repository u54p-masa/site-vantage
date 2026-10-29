// 元 bundle の読み(詳細設計 §4.1)。yauzl を lazyEntries・autoClose: false・decodeStrings: false・
// validateEntrySizes: true で開き、開いた時に中央ディレクトリを全部読む。書き込みの口を持たない。
import { createWriteStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import { Transform, type Readable, type TransformCallback } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { crc32 } from 'node:zlib';
import yauzl from 'yauzl';
import { BundleEditorError } from '../errors.ts';
import { FLAG_UTF8, type ZipEntryMeta } from './records.ts';

/** エントリ(中央ディレクトリ上の番号で識別する)。 */
export type ZipEntry = ZipEntryMeta;

/** ファイルへ解凍した結果。 */
export interface ExtractResult {
  readonly path: string;
  readonly size: number;
  readonly crc32: number;
}

/** yauzl の例外などを ZIP_CORRUPT に包む(既に BundleEditorError ならそのまま)。 */
function toCorrupt(path: string, entry: string, cause: unknown): BundleEditorError {
  if (cause instanceof BundleEditorError) return cause;
  return new BundleEditorError('ZIP_CORRUPT', { path, entry }, { cause });
}

/** yauzl のエントリから写すメタデータを作る(Buffer は yauzl の一時領域から切り離して持つ)。 */
function toMeta(index: number, e: yauzl.Entry): ZipEntryMeta {
  const nameBytes = Buffer.from(e.fileName as unknown as Buffer);
  const flags = e.generalPurposeBitFlag;
  return {
    index,
    nameBytes,
    name: nameBytes.toString((flags & FLAG_UTF8) !== 0 ? 'utf8' : 'latin1'),
    commentBytes: Buffer.from(e.fileComment as unknown as Buffer),
    versionMadeBy: e.versionMadeBy,
    versionNeeded: e.versionNeededToExtract,
    flags,
    method: e.compressionMethod,
    dosTime: e.lastModFileTime,
    dosDate: e.lastModFileDate,
    crc32: e.crc32 >>> 0,
    compressedSize: e.compressedSize,
    uncompressedSize: e.uncompressedSize,
    internalAttributes: e.internalFileAttributes,
    externalAttributes: e.externalFileAttributes >>> 0,
    extraFields: e.extraFields.map((f) => ({ id: f.id, data: Buffer.from(f.data) })),
    localHeaderOffset: e.relativeOffsetOfLocalHeader,
  };
}

/** 開いた yauzl の ZipFile を閉じ、記述子が閉じ終わるのを待つ。 */
function closeZipFile(zip: yauzl.ZipFile): Promise<void> {
  if (!zip.isOpen) return Promise.resolve();
  return new Promise((resolve) => {
    zip.once('close', () => resolve());
    // 記述子の close の失敗は、閉じる口の呼び手には伝えない(読み取りだけで失うものが無い)。
    zip.once('error', () => resolve());
    zip.close();
  });
}

/**
 * 読み手へ渡すストリームの元を数える変換。解凍後なら CRC-32 と長さ、圧縮済みなら長さを、終わりで記録と比べる。
 * 元のストリームのエラーも ZIP_CORRUPT に包んでこのストリームのエラーにする。
 */
class CheckingStream extends Transform {
  private crc = 0;
  private length = 0;
  private readonly expected: { readonly crc32?: number; readonly length: number };
  private readonly fail: (cause?: unknown) => BundleEditorError;

  constructor(
    expected: { readonly crc32?: number; readonly length: number },
    fail: (cause?: unknown) => BundleEditorError,
  ) {
    super();
    this.expected = expected;
    this.fail = fail;
  }

  override _transform(chunk: Buffer, _encoding: BufferEncoding, callback: TransformCallback): void {
    if (this.expected.crc32 !== undefined) this.crc = crc32(chunk, this.crc);
    this.length += chunk.length;
    callback(null, chunk);
  }

  override _flush(callback: TransformCallback): void {
    const crcBad = this.expected.crc32 !== undefined && this.crc >>> 0 !== this.expected.crc32;
    if (crcBad || this.length !== this.expected.length) {
      callback(this.fail());
      return;
    }
    callback();
  }
}

export class ZipReader {
  /** 開いたファイルのパス。 */
  readonly path: string;
  /** 開いた時のファイルのバイト数。 */
  readonly fileSize: number;
  /** 中央ディレクトリ上の番号の順のエントリ。 */
  readonly entries: readonly ZipEntry[];
  /** zip 全体のコメント(バイト列)。 */
  readonly comment: Buffer;

  #zip: yauzl.ZipFile | undefined;
  #yauzlEntries: readonly yauzl.Entry[] = [];
  /** まだ閉じていない、この口が渡したストリーム(閉じる口で壊す)。 */
  readonly #streams = new Set<Readable>();

  protected constructor(path: string, fileSize: number, entries: readonly ZipEntry[], comment: Buffer) {
    this.path = path;
    this.fileSize = fileSize;
    this.entries = entries;
    this.comment = comment;
  }

  /** 読み取り専用で開き、中央ディレクトリを読む。読めなければ ZIP_CORRUPT(元の例外は cause)。 */
  static async open(path: string): Promise<ZipReader> {
    let zip: yauzl.ZipFile;
    try {
      zip = await yauzl.openPromise(path, {
        lazyEntries: true,
        autoClose: false,
        decodeStrings: false,
        validateEntrySizes: true,
      });
    } catch (cause) {
      const code = (cause as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'EISDIR') throw new BundleEditorError('INPUT_NOT_FOUND', { path }, { cause });
      throw toCorrupt(path, '', cause);
    }
    const yEntries: yauzl.Entry[] = [];
    try {
      await new Promise<void>((resolve, reject) => {
        zip.on('entry', (e: yauzl.Entry) => {
          yEntries.push(e);
          zip.readEntry();
        });
        zip.once('end', () => resolve());
        zip.once('error', reject);
        zip.readEntry();
      });
    } catch (cause) {
      await closeZipFile(zip);
      throw toCorrupt(path, '', cause);
    }
    zip.removeAllListeners('entry');
    const entries = yEntries.map((e, i) => toMeta(i, e));
    const reader = new ZipReader(path, zip.fileSize, entries, Buffer.from(zip.comment as unknown as Buffer));
    reader.#zip = zip;
    reader.#yauzlEntries = yEntries;
    return reader;
  }

  /** 番号かエントリからエントリを得る。 */
  entry(entry: ZipEntry | number): ZipEntry {
    const index = typeof entry === 'number' ? entry : entry.index;
    const found = this.entries[index];
    if (found === undefined) {
      throw new BundleEditorError('INTERNAL', { message: `zip のエントリの番号が範囲外: ${index}` });
    }
    return found;
  }

  /** yauzl のストリームを開く(開けなければ ZIP_CORRUPT)。 */
  async #open(meta: ZipEntry, raw: boolean): Promise<Readable> {
    const zip = this.#zip;
    const yEntry = this.#yauzlEntries[meta.index];
    if (zip === undefined || !zip.isOpen || yEntry === undefined) {
      throw new BundleEditorError('INTERNAL', { message: 'zip は閉じている' });
    }
    try {
      return await zip.openReadStreamPromise(yEntry, raw ? { decodeFileData: false } : {});
    } catch (cause) {
      throw toCorrupt(this.path, meta.name, cause);
    }
  }

  /** 元のストリームを検査の変換へつなぎ、閉じる口で壊せるよう覚える。 */
  #wrap(source: Readable, meta: ZipEntry, expected: { readonly crc32?: number; readonly length: number }): Readable {
    const out = new CheckingStream(expected, (cause) => toCorrupt(this.path, meta.name, cause));
    source.on('error', (err) => out.destroy(toCorrupt(this.path, meta.name, err)));
    out.on('close', () => {
      this.#streams.delete(out);
      if (!source.destroyed) source.destroy();
    });
    this.#streams.add(out);
    source.pipe(out);
    return out;
  }

  /**
   * 解凍して読む口。終わりで CRC-32 を中央ディレクトリの値と比べ、違えばストリームのエラー ZIP_CORRUPT(params にエントリ名)。
   * readBuffer・extractToFile もこの口を this 経由で使う(試験が vi.spyOn で読む範囲を記録するため)。
   */
  async openReadStream(entry: ZipEntry | number): Promise<Readable> {
    const meta = this.entry(entry);
    const source = await this.#open(meta, false);
    return this.#wrap(source, meta, { crc32: meta.crc32, length: meta.uncompressedSize });
  }

  /** 圧縮済みのまま読む口。読んだ長さが圧縮後のサイズと違えば ZIP_CORRUPT。 */
  async openRawStream(entry: ZipEntry | number): Promise<Readable> {
    const meta = this.entry(entry);
    const source = await this.#open(meta, true);
    return this.#wrap(source, meta, { length: meta.compressedSize });
  }

  /** 解凍した全体を Buffer で読む口(CRC-32 を検査する)。 */
  async readBuffer(entry: ZipEntry | number): Promise<Buffer> {
    return collect(await this.openReadStream(entry));
  }

  /** 圧縮済みのバイト列の全体を Buffer で読む(openRawStream を使う)。 */
  async readRawBuffer(entry: ZipEntry | number): Promise<Buffer> {
    return collect(await this.openRawStream(entry));
  }

  /** ファイルへ解凍する口(CRC-32 を検査する)。 */
  async extractToFile(entry: ZipEntry | number, destPath: string): Promise<ExtractResult> {
    const meta = this.entry(entry);
    const stream = await this.openReadStream(meta);
    try {
      await pipeline(stream, createWriteStream(destPath));
    } catch (err) {
      await rm(destPath, { force: true });
      throw err;
    }
    return { path: destPath, size: meta.uncompressedSize, crc32: meta.crc32 };
  }

  /** 閉じる。2 度呼んでもよい。 */
  async close(): Promise<void> {
    const zip = this.#zip;
    if (zip === undefined) return;
    this.#zip = undefined;
    for (const s of this.#streams) s.destroy();
    this.#streams.clear();
    await closeZipFile(zip);
  }
}

/** ストリームを全部読んで 1 つの Buffer にする。 */
async function collect(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}
