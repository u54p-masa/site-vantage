// nvr の検査・割り当て・梱包(詳細設計 §2.3・§4.4)。
// 配置: NVR\x01(4)・本体(エントリの連結)・サイズ表(件数 × 4 big-endian)・フッタ 42(本体の SHA-256 32・件数 4 big-endian・版 3・RVN)。
import { createHash } from 'node:crypto';
import { BundleEditorError, ERROR_CODES } from '../errors.ts';
import { decodeDepthPng, type DepthMap } from './depth.ts';
import { isNvrFormat, NVR_ENTRY_COUNT, slotOf, type NvrFormat, type NvrSlot } from './layout.ts';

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

interface NvrFrame {
  readonly count: number;
  readonly sizes: readonly number[];
  readonly tableOffset: number;
  readonly footerOffset: number;
}

/** 長さ → 先頭の印 → 末尾の RVN → サイズ表を確かめる(どれも NVR_FORMAT)。 */
function readFrame(bytes: Buffer, entry: string): NvrFrame {
  const formatError = (): BundleEditorError => new BundleEditorError(ERROR_CODES.NVR_FORMAT, { entry });
  const length = bytes.length;
  if (length < NVR_MIN_SIZE) throw formatError();
  if (!bytes.subarray(0, NVR_MAGIC.length).equals(NVR_MAGIC)) throw formatError();
  if (!bytes.subarray(length - NVR_TRAILER.length).equals(NVR_TRAILER)) throw formatError();

  const footerOffset = length - NVR_FOOTER_SIZE;
  const count = bytes.readUInt32BE(footerOffset + 32);
  // サイズ表がファイルに収まるか(印 4 + 表 + フッタ 42 ≦ ファイル長)。count は 2^32 未満なので number で足りる。
  const tableOffset = footerOffset - count * 4;
  if (tableOffset < NVR_MAGIC.length) throw formatError();
  const sizes: number[] = [];
  let total = 0;
  for (let i = 0; i < count; i++) {
    const size = bytes.readUInt32BE(tableOffset + i * 4);
    sizes.push(size);
    total += size;
  }
  if (NVR_MAGIC.length + total !== tableOffset) throw formatError();
  return { count, sizes, tableOffset, footerOffset };
}

/** 本体の SHA-256 がフッタと一致するか(違えば NVR_HASH)。 */
function checkHash(bytes: Buffer, tableOffset: number, footerOffset: number, entry: string): void {
  const body = bytes.subarray(NVR_MAGIC.length, tableOffset);
  const digest = createHash('sha256').update(body).digest();
  if (!digest.equals(bytes.subarray(footerOffset, footerOffset + 32))) {
    throw new BundleEditorError(ERROR_CODES.NVR_HASH, { entry });
  }
}

export class NvrArchive {
  readonly format: NvrFormat;
  /** フッタの版の 3 バイト(梱包でそのまま書く)。 */
  readonly version: Buffer;
  readonly entries: readonly NvrEntry[];
  /** setEntry が差し替える実体(entries と同じ配列)。 */
  private readonly mutableEntries: NvrEntry[];
  /** エラーの params に入れるエントリ名(parse の context)。 */
  private entryName = '';

  protected constructor(format: NvrFormat, version: Buffer, entries: readonly NvrEntry[]) {
    this.format = format;
    this.version = version;
    this.mutableEntries = [...entries];
    this.entries = this.mutableEntries;
  }

  /**
   * 検査して解析する。検査の順は 長さ → 先頭の印 → 末尾の RVN → サイズ表 → 型とエントリ数 → SHA-256。
   * 前の 3 つと長さの不一致は NVR_FORMAT、型(未知の文字列を含む)は NVR_TYPE、SHA-256 は NVR_HASH。入力を書き換えない。
   */
  static parse(bytes: Buffer, format: string, context?: NvrParseContext): NvrArchive {
    const entry = context?.entry ?? '';
    const { count, sizes, tableOffset, footerOffset } = readFrame(bytes, entry);

    if (!isNvrFormat(format) || count !== NVR_ENTRY_COUNT[format]) {
      throw new BundleEditorError(ERROR_CODES.NVR_TYPE, { entry, format, count });
    }
    checkHash(bytes, tableOffset, footerOffset, entry);

    // エントリは入力の部分の view(写さない。詳細設計 §4.4)。版の 3 バイトだけは小さいので写して持つ。
    const entries: NvrEntry[] = [];
    let offset = NVR_MAGIC.length;
    sizes.forEach((size, index) => {
      entries.push({ index, slot: slotOf(format, index), data: bytes.subarray(offset, offset + size) });
      offset += size;
    });
    const version = Buffer.from(bytes.subarray(footerOffset + 36, footerOffset + 39));
    const archive = new NvrArchive(format, version, entries);
    archive.entryName = entry;
    return archive;
  }

  /**
   * 型とエントリ数を問わない容れ物の検査と分解(サイト地図の nvr に使う。詳細設計 §3.8)。検査は parse と同じ
   * 長さ → 先頭の印 → 末尾の RVN → サイズ表 → SHA-256 で、エラーも同じ NVR_FORMAT・NVR_HASH。エントリのバイト列(入力の view)の配列を返す。
   */
  static parseContainer(bytes: Buffer, context?: NvrParseContext): Buffer[] {
    const entry = context?.entry ?? '';
    const { sizes, tableOffset, footerOffset } = readFrame(bytes, entry);
    checkHash(bytes, tableOffset, footerOffset, entry);
    const out: Buffer[] = [];
    let offset = NVR_MAGIC.length;
    for (const size of sizes) {
      out.push(bytes.subarray(offset, offset + size));
      offset += size;
    }
    return out;
  }

  /** k のエントリを差し替える(梱包でサイズ表・SHA-256 を計算し直す)。 */
  setEntry(index: number, data: Buffer): void {
    const current = this.mutableEntries[index];
    if (!Number.isInteger(index) || current === undefined) {
      throw new RangeError(`nvr のエントリの番号が範囲外: ${index}`);
    }
    this.mutableEntries[index] = { index, slot: current.slot, data };
  }

  /** 梱包する。版は解析したものをそのまま書く。 */
  pack(): Buffer {
    const count = this.mutableEntries.length;
    const table = Buffer.alloc(count * 4);
    const hash = createHash('sha256');
    this.mutableEntries.forEach((e, i) => {
      table.writeUInt32BE(e.data.length, i * 4);
      hash.update(e.data);
    });
    const footer = Buffer.alloc(NVR_FOOTER_SIZE);
    hash.digest().copy(footer, 0);
    footer.writeUInt32BE(count, 32);
    this.version.copy(footer, 36, 0, 3);
    NVR_TRAILER.copy(footer, 39);
    return Buffer.concat([NVR_MAGIC, ...this.mutableEntries.map((e) => e.data), table, footer]);
  }

  /** 深度のエントリを復号する(depth.ts)。画像のエントリを渡したら RangeError。 */
  decodeDepth(entry: NvrEntry | number): DepthMap {
    const target = typeof entry === 'number' ? this.mutableEntries[entry] : entry;
    if (target === undefined) throw new RangeError(`nvr のエントリの番号が範囲外: ${String(entry)}`);
    if (target.slot.type !== 'depth') throw new RangeError(`深度のエントリではない: ${target.index}`);
    return decodeDepthPng(target.data, { entry: this.entryName, index: target.index });
  }
}
