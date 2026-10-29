// 元 bundle の読み(詳細設計 §4.1)。yauzl を lazyEntries・autoClose: false・decodeStrings: false・
// validateEntrySizes: true で開き、開いた時に中央ディレクトリを全部読む。書き込みの口を持たない。
import type { Readable } from 'node:stream';
import type { ZipEntryMeta } from './records.ts';

/** エントリ(中央ディレクトリ上の番号で識別する)。 */
export type ZipEntry = ZipEntryMeta;

/** ファイルへ解凍した結果。 */
export interface ExtractResult {
  readonly path: string;
  readonly size: number;
  readonly crc32: number;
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

  protected constructor(path: string, fileSize: number, entries: readonly ZipEntry[], comment: Buffer) {
    this.path = path;
    this.fileSize = fileSize;
    this.entries = entries;
    this.comment = comment;
  }

  /** 読み取り専用で開き、中央ディレクトリを読む。読めなければ ZIP_CORRUPT(元の例外は cause)。 */
  static async open(path: string): Promise<ZipReader> {
    throw new Error('未実装: ZipReader.open');
  }

  /** 番号かエントリからエントリを得る。 */
  entry(entry: ZipEntry | number): ZipEntry {
    throw new Error('未実装: ZipReader.entry');
  }

  /**
   * 解凍して読む口。終わりで CRC-32 を中央ディレクトリの値と比べ、違えばストリームのエラー ZIP_CORRUPT(params にエントリ名)。
   * readBuffer・extractToFile もこの口を this 経由で使う(試験が vi.spyOn で読む範囲を記録するため)。
   */
  async openReadStream(entry: ZipEntry | number): Promise<Readable> {
    throw new Error('未実装: ZipReader.openReadStream');
  }

  /** 圧縮済みのまま読む口。読んだ長さが圧縮後のサイズと違えば ZIP_CORRUPT。 */
  async openRawStream(entry: ZipEntry | number): Promise<Readable> {
    throw new Error('未実装: ZipReader.openRawStream');
  }

  /** 解凍した全体を Buffer で読む口(CRC-32 を検査する)。 */
  async readBuffer(entry: ZipEntry | number): Promise<Buffer> {
    throw new Error('未実装: ZipReader.readBuffer');
  }

  /** 圧縮済みのバイト列の全体を Buffer で読む(openRawStream を使う)。 */
  async readRawBuffer(entry: ZipEntry | number): Promise<Buffer> {
    throw new Error('未実装: ZipReader.readRawBuffer');
  }

  /** ファイルへ解凍する口(CRC-32 を検査する)。 */
  async extractToFile(entry: ZipEntry | number, destPath: string): Promise<ExtractResult> {
    throw new Error('未実装: ZipReader.extractToFile');
  }

  /** 閉じる。2 度呼んでもよい。 */
  async close(): Promise<void> {
    throw new Error('未実装: ZipReader.close');
  }
}
