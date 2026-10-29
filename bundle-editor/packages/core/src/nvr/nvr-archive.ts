// nvr の検査・割り当て・梱包(詳細設計 §2.3・§4.4)。
// 配置: NVR\x01(4)・本体(エントリの連結)・サイズ表(件数 × 4 big-endian)・フッタ 42(本体の SHA-256 32・件数 4 big-endian・版 3・RVN)。
import type { DepthMap } from './depth.ts';
import type { NvrFormat, NvrSlot } from './layout.ts';

export const NVR_MAGIC = Buffer.from('NVR\x01', 'latin1');
export const NVR_TRAILER = Buffer.from('RVN', 'latin1');
export const NVR_FOOTER_SIZE = 42;
/** 印 4 + フッタ 42。これより短いと NVR_FORMAT。 */
export const NVR_MIN_SIZE = 46;

export interface NvrEntry {
  /** エントリの並びの 0 始まりの番号 k。 */
  readonly index: number;
  readonly slot: NvrSlot;
  /** 解析した直後は入力の Buffer の部分の view(写さない)。setEntry で差し替えたものはその Buffer。 */
  readonly data: Buffer;
}

export interface NvrParseContext {
  /** エラーの params に入れるエントリ名。 */
  readonly entry?: string;
}

export class NvrArchive {
  readonly format: NvrFormat;
  /** フッタの版の 3 バイト(梱包でそのまま書く)。 */
  readonly version: Buffer;
  readonly entries: readonly NvrEntry[];

  protected constructor(format: NvrFormat, version: Buffer, entries: readonly NvrEntry[]) {
    this.format = format;
    this.version = version;
    this.entries = entries;
  }

  /**
   * 検査して解析する。検査の順は 長さ → 先頭の印 → 末尾の RVN → サイズ表 → 型とエントリ数 → SHA-256。
   * 前の 3 つと長さの不一致は NVR_FORMAT、型(未知の文字列を含む)は NVR_TYPE、SHA-256 は NVR_HASH。入力を書き換えない。
   */
  static parse(bytes: Buffer, format: string, context?: NvrParseContext): NvrArchive {
    throw new Error('未実装: NvrArchive.parse');
  }

  /** k のエントリを差し替える(梱包でサイズ表・SHA-256 を計算し直す)。 */
  setEntry(index: number, data: Buffer): void {
    throw new Error('未実装: NvrArchive.setEntry');
  }

  /** 梱包する。版は解析したものをそのまま書く。 */
  pack(): Buffer {
    throw new Error('未実装: NvrArchive.pack');
  }

  /** 深度のエントリを復号する(depth.ts)。画像のエントリを渡したら RangeError。 */
  decodeDepth(entry: NvrEntry | number): DepthMap {
    throw new Error('未実装: NvrArchive.decodeDepth');
  }
}
