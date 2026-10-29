// 新しい zip の書き(詳細設計 §4.2)。書く位置を自分で数え、FileHandle へ位置指定で書く
// (書き込みは 1 MiB 程度にまとめる)。改名は書き出しの流れが行う(ZipWriter は出力先の名前を知らない)。
import type { Readable } from 'node:stream';
import type { ZipEntryMeta } from './records.ts';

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

  protected constructor(path: string) {
    this.path = path;
  }

  /** 新しいファイルを作って開く(既にあれば失敗する)。 */
  static async create(path: string, options?: ZipWriterOptions): Promise<ZipWriter> {
    throw new Error('未実装: ZipWriter.create');
  }

  /**
   * 写す口: 元のメタデータでローカルヘッダを書き、圧縮済みのバイト列を流す。CRC とサイズは元の値。
   * 汎用フラグのビット 3 を落とし、拡張フィールドは ZIP64(ID 0x0001)を除いて元の並びで書く。
   */
  async copyEntry(meta: ZipEntryMeta, compressed: Readable | Buffer): Promise<void> {
    throw new Error('未実装: ZipWriter.copyEntry');
  }

  /**
   * deflate して足す口: 名前・時刻・属性・フラグは元のまま、方式を 8 にし、CRC とサイズは仮置きでヘッダを書いて、
   * 中身を deflateRaw に通しながら数え、溜めを流してからヘッダを埋め直す。
   */
  async addDeflated(meta: ZipEntryMeta, content: Readable | Buffer): Promise<DeflatedEntryResult> {
    throw new Error('未実装: ZipWriter.addDeflated');
  }

  /** 中央ディレクトリと終端を書き、sync してから閉じる。 */
  async close(): Promise<ZipWriterCloseResult> {
    throw new Error('未実装: ZipWriter.close');
  }

  /** 破棄する口: 記述子を閉じて書きかけのファイルを消す。2 度呼んでも例外を出さない。 */
  async abort(): Promise<void> {
    throw new Error('未実装: ZipWriter.abort');
  }
}
