// 検証(段 5。roundtrip のみ。詳細設計 §5.4)。出力を開き直してエントリ数・名前・順・CRC-32・大きさを元と比べる。
import type { Readable } from 'node:stream';
import { crc32 } from 'node:zlib';
import { throwIfAborted } from '../errors.ts';
import type { ProgressReporter } from './progress.ts';
import { firstDifference } from './compare.ts';
import type { ZipEntry, ZipReader } from '../zip/reader.ts';

export type VerifyReason = 'name' | 'order' | 'size' | 'crc' | 'missing' | 'extra' | 'content';

export interface VerifyMismatch {
  /** 元(missing 以外)か出力(extra)のエントリの番号。 */
  readonly index: number;
  readonly entry: string;
  readonly reason: VerifyReason;
  /** 元と出力を並べて解凍して最初に食い違ったバイト位置(求めたときだけ)。 */
  readonly byteOffset?: number;
}

export interface VerifyResult {
  readonly entries: number;
  readonly match: number;
  readonly mismatch: number;
  readonly mismatches: readonly VerifyMismatch[];
}

/** recompress のときの点群の検査(CRC で比べず、ノードの解凍後の中身と pointCount で比べる)。 */
export interface DeferredCloudCheck {
  /** 元の hierarchy.bin・octree.bin のエントリの番号(手順 2 で元と比べない)。 */
  readonly hierarchyEntry: number;
  readonly octreeEntry: number;
  /** 出力の側を作業領域へ解凍して比べる。一致なら true、違えばその理由。 */
  check(output: ZipReader): Promise<{ readonly match: true } | { readonly match: false; readonly reason: VerifyReason; readonly byteOffset?: number }>;
}

export interface VerifyOptions {
  readonly deferredClouds?: readonly DeferredCloudCheck[];
  readonly signal?: AbortSignal;
  readonly progress?: ProgressReporter;
}

/** 元と出力を比べる。 */
export async function verifyOutput(original: ZipReader, output: ZipReader, options?: VerifyOptions): Promise<VerifyResult> {
  const signal = options?.signal;
  const progress = options?.progress;
  const deferred = new Map<number, DeferredCloudCheck>();
  for (const d of options?.deferredClouds ?? []) {
    deferred.set(d.hierarchyEntry, d);
    deferred.set(d.octreeEntry, d);
  }
  const originalNames = new Set(original.entries.map((e) => e.nameBytes.toString('latin1')));
  const outputNames = new Set(output.entries.map((e) => e.nameBytes.toString('latin1')));
  const mismatches: VerifyMismatch[] = [];
  /** 一致に数えた元のエントリの数(後から deferred の結果で減らす)。 */
  let match = 0;
  progress?.begin('verify', original.entries.length);

  // 手順 1・2: 番号ごとに名前と順、続いて中身の CRC-32 と大きさを比べる。
  for (const orig of original.entries) {
    throwIfAborted(signal);
    const out = output.entries[orig.index];
    const mismatch = out === undefined ? missing(orig) : await compareEntry(original, output, orig, out, deferred, originalNames, outputNames);
    if (mismatch === null) match++;
    else mismatches.push(mismatch);
    progress?.advance('verify', orig.name);
  }
  for (const out of output.entries.slice(original.entries.length)) {
    mismatches.push({ index: out.index, entry: out.name, reason: 'extra' });
  }

  // 手順 3: recompress の点群はノードの解凍後の中身と pointCount で比べる(名前が合ったものだけ。合わなければ手順 1 で数えた)。
  for (const d of new Set(deferred.values())) {
    throwIfAborted(signal);
    const orig = original.entries[d.octreeEntry] as ZipEntry;
    if (!sameName(orig, output.entries[d.octreeEntry]) || !sameName(original.entries[d.hierarchyEntry], output.entries[d.hierarchyEntry])) continue;
    const result = await d.check(output);
    if (result.match) continue;
    match--;
    mismatches.push({
      index: orig.index,
      entry: orig.name,
      reason: result.reason,
      ...(result.byteOffset === undefined ? {} : { byteOffset: result.byteOffset }),
    });
  }
  return { entries: original.entries.length, match, mismatch: mismatches.length, mismatches };
}

function missing(orig: ZipEntry): VerifyMismatch {
  return { index: orig.index, entry: orig.name, reason: 'missing' };
}

function sameName(a: ZipEntry | undefined, b: ZipEntry | undefined): boolean {
  return a !== undefined && b !== undefined && a.nameBytes.equals(b.nameBytes);
}

/** 1 つのエントリを比べる。一致なら null。 */
async function compareEntry(
  original: ZipReader,
  output: ZipReader,
  orig: ZipEntry,
  out: ZipEntry,
  deferred: ReadonlyMap<number, DeferredCloudCheck>,
  originalNames: ReadonlySet<string>,
  outputNames: ReadonlySet<string>,
): Promise<VerifyMismatch | null> {
  if (!orig.nameBytes.equals(out.nameBytes)) {
    // 両方の名前が相手の側にもあれば並びの違い、そうでなければ名前の違い。
    const swapped = originalNames.has(out.nameBytes.toString('latin1')) && outputNames.has(orig.nameBytes.toString('latin1'));
    return { index: orig.index, entry: orig.name, reason: swapped ? 'order' : 'name' };
  }
  // recompress の点群の octree.bin・hierarchy.bin は手順 3 で比べる(再圧縮で必ず変わるため)。
  if (deferred.has(orig.index)) return null;

  const counted = await countEntry(output, out);
  const reason: VerifyReason | null =
    counted.size !== out.uncompressedSize || counted.size !== orig.uncompressedSize
      ? 'size'
      : counted.crc32 !== out.crc32 || counted.crc32 !== orig.crc32 || counted.broken
        ? 'crc'
        : null;
  if (reason === null) return null;
  const byteOffset = await firstDifferenceInEntries(original, orig, output, out);
  return { index: orig.index, entry: orig.name, reason, ...(byteOffset === null ? {} : { byteOffset }) };
}

/** 出力のエントリを解凍しながら CRC-32 と大きさを数える。解凍の誤りは broken にして、数えた分を返す。 */
async function countEntry(reader: ZipReader, entry: ZipEntry): Promise<{ readonly crc32: number; readonly size: number; readonly broken: boolean }> {
  let crc = 0;
  let size = 0;
  let broken = false;
  try {
    for await (const chunk of await reader.openReadStream(entry)) {
      crc = crc32(chunk as Buffer, crc);
      size += (chunk as Buffer).length;
    }
  } catch {
    // 出力の中央ディレクトリと中身の食い違い(読み手の検査の ZIP_CORRUPT)も、元との比較の不一致として扱う。
    broken = true;
  }
  return { crc32: crc >>> 0, size, broken };
}

/** 元と出力を並べて解凍し、最初に食い違ったバイト位置を返す(同一なら null)。出力が途中で読めなくなればそこまで比べる。 */
async function firstDifferenceInEntries(original: ZipReader, orig: ZipEntry, output: ZipReader, out: ZipEntry): Promise<number | null> {
  const a = new ChunkPuller(await original.openReadStream(orig));
  const b = new ChunkPuller(await output.openReadStream(out), true);
  try {
    let position = 0;
    for (;;) {
      const [x, y] = await Promise.all([a.peek(), b.peek()]);
      if (x === null || y === null) {
        if (x === null && y === null) return null;
        return position;
      }
      const n = Math.min(x.length, y.length);
      const diff = firstDifference(x.subarray(0, n), y.subarray(0, n));
      if (diff !== null) return position + diff;
      a.consume(n);
      b.consume(n);
      position += n;
    }
  } finally {
    a.destroy();
    b.destroy();
  }
}

/** ストリームから塊を取り出し、使った分だけ進める。 */
class ChunkPuller {
  readonly #stream: Readable;
  readonly #iterator: AsyncIterator<Buffer>;
  readonly #tolerant: boolean;
  #current: Buffer | null = null;
  #done = false;

  /** tolerant なら読みの誤りを終わりとして扱う。 */
  constructor(stream: Readable, tolerant = false) {
    this.#stream = stream;
    this.#iterator = stream[Symbol.asyncIterator]() as AsyncIterator<Buffer>;
    this.#tolerant = tolerant;
  }

  async peek(): Promise<Buffer | null> {
    while (!this.#done && (this.#current === null || this.#current.length === 0)) {
      try {
        const next = await this.#iterator.next();
        if (next.done === true) this.#done = true;
        else this.#current = next.value;
      } catch (error) {
        if (!this.#tolerant) throw error;
        this.#done = true;
      }
    }
    return this.#done && (this.#current === null || this.#current.length === 0) ? null : this.#current;
  }

  consume(n: number): void {
    if (this.#current !== null) this.#current = this.#current.subarray(n);
  }

  destroy(): void {
    this.#stream.destroy();
  }
}
