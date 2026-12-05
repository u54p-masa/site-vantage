// 索引のキャッシュの renderer の側(詳細設計 §65.5)。索引の本体とバイト列の相互の変換、鍵の組み立て、main の口(physics:index-*)の呼び出し。
// バイト列は塊(既定 PHYSICS_INDEX_CHUNK_BYTES)に分けて読み書きする。置き場を知らない(main の physics-index-store.ts が決める)。点群の版は main が鍵に足して照合する。
import type { SiteVantageBridge } from '../../shared/bridge-api.ts';
import type { CropBox } from '../../shared/crop.ts';
import { PHYSICS_INDEX_CHUNK_BYTES, PHYSICS_INDEX_FORMAT, type PhysicsIndexKey, type PhysicsIndexMode, type PhysicsKeyCloud, type PhysicsKeyHide } from '../../shared/model-physics.ts';
import { type OccupancyIndex, blockWords, voxelsPerCell } from './occupancy-index.ts';

/** 本体の識別('SVIB' の little-endian)と、先頭の固定の長さ。 */
const BODY_MAGIC = 0x42495653;
const HEADER_BYTES = 72;
/** 本体の方式の番号(§65.5.5)。 */
const MODE_CODES: Readonly<Record<PhysicsIndexMode, number>> = { points: 0, bitmap: 1 };

export interface PhysicsKeyInput {
  readonly mode: PhysicsIndexMode;
  readonly box: CropBox;
  readonly voxel: number;
  readonly occupancyMin: number;
  readonly margin: number;
  readonly cell: number;
  readonly hide: readonly PhysicsKeyHide[];
  readonly clouds: readonly PhysicsKeyCloud[];
  /** 重なりの整理の判定の要約(overlap-key.ts の overlapKeyDigest。無ければ null)。 */
  readonly overlap?: string | null;
}

/** 鍵を組む(詳細設計 §65.5.1)。データセットの ID の列は指紋の順。値は写して持つ(呼び手の配列の変化を持ち込まない)。 */
export function physicsIndexKey(input: PhysicsKeyInput): PhysicsIndexKey {
  return {
    format: PHYSICS_INDEX_FORMAT,
    mode: input.mode,
    box: { center: [...input.box.center], size: [...input.box.size], yaw: input.box.yaw },
    voxel: input.voxel,
    occupancyMin: input.occupancyMin,
    margin: input.margin,
    cell: input.cell,
    datasets: input.clouds.map((c) => c.datasetId),
    hide: input.hide.map((h) => ({ vertices: h.vertices.map((v) => [v[0], v[1]] as const), bottom: h.bottom, top: h.top, origin: [...h.origin], orientationDeg: [...h.orientationDeg] })),
    clouds: input.clouds.map((c) => ({ ...c, boundingBox: { min: [...c.boundingBox.min], max: [...c.boundingBox.max] }, matrix: [...c.matrix] })),
    overlap: input.overlap ?? null,
  };
}

/** 本体の続く 2 つの配列(points は cellStart・positions、bitmap は cellBlock・bits)。 */
const bodyArrays = (index: OccupancyIndex): readonly [Uint32Array | Int32Array, Uint32Array | Float32Array] => (index.kind === 'points' ? [index.cellStart, index.positions] : [index.cellBlock, index.bits]);

/** 本体のバイト列の全体の長さ(§65.5.5)。 */
export function encodedIndexBytes(index: OccupancyIndex): number {
  const [a, b] = bodyArrays(index);
  return HEADER_BYTES + a.length * 4 + b.length * 4;
}

/** 先頭の固定の長さ(識別・版・格子の原点・cell・nx・ny・nz・読めないノードの数・方式・count・続く 2 つの配列の要素の数)。 */
function encodeHeader(index: OccupancyIndex): Uint8Array {
  const [a, b] = bodyArrays(index);
  const buf = new ArrayBuffer(HEADER_BYTES);
  const v = new DataView(buf);
  const g = index.grid;
  v.setUint32(0, BODY_MAGIC, true);
  v.setUint32(4, PHYSICS_INDEX_FORMAT, true);
  for (let i = 0; i < 3; i++) v.setFloat64(8 + i * 8, g.min[i]!, true);
  v.setFloat64(32, g.cell, true);
  v.setUint32(40, g.nx, true);
  v.setUint32(44, g.ny, true);
  v.setUint32(48, g.nz, true);
  v.setUint32(52, index.unreadable, true);
  v.setUint32(56, MODE_CODES[index.kind], true);
  v.setUint32(60, index.count, true);
  v.setUint32(64, a.length, true);
  v.setUint32(68, b.length, true);
  return new Uint8Array(buf);
}

/**
 * encodeIndex が返すバイト列の [offset, offset + length) を、先頭と 2 つの配列から直に写して返す(全体の写しを作らない。§65.5.5)。
 * 4 バイトの要素はどれも同じ並び(little-endian の実行環境の語のまま)なので、配列のバイトをそのまま写す。範囲は全体の長さの中に切り詰める。
 */
export function encodeIndexRange(index: OccupancyIndex, offset: number, length: number): ArrayBuffer {
  const [a, b] = bodyArrays(index);
  const total = encodedIndexBytes(index);
  const from = Math.max(0, Math.min(offset, total));
  const to = Math.max(from, Math.min(offset + length, total));
  const out = new Uint8Array(to - from);
  const parts: readonly Uint8Array[] = [encodeHeader(index), new Uint8Array(a.buffer, a.byteOffset, a.length * 4), new Uint8Array(b.buffer, b.byteOffset, b.length * 4)];
  let at = 0;
  for (const part of parts) {
    const lo = Math.max(from, at);
    const hi = Math.min(to, at + part.length);
    if (lo < hi) out.set(part.subarray(lo - at, hi - at), lo - from);
    at += part.length;
  }
  return out.buffer;
}

/**
 * 索引の本体をバイト列にする(little-endian。§65.5.5)。先頭 72 バイトに識別・版・格子の原点・cell・nx・ny・nz・読めないノードの数・方式・count・続く 2 つの配列の要素の数を置き、
 * 続きは points なら cellStart・positions、bitmap なら cellBlock・bits。
 */
export function encodeIndex(index: OccupancyIndex): ArrayBuffer {
  return encodeIndexRange(index, 0, encodedIndexBytes(index));
}

/** 立っているビットの数。 */
function popcount(bits: Uint32Array): number {
  let n = 0;
  for (let w of bits) {
    while (w !== 0) {
      w = (w & (w - 1)) >>> 0;
      n++;
    }
  }
  return n;
}

/**
 * バイト列を索引へ戻す(箱・原点・幅・v は鍵から)。方式の札で読み分ける。
 * 識別・版が違う、方式が鍵の mode と違う、全体の長さが固定の長さ + 2 つの配列と合わない、方式ごとの検査(§65.5.5)に通らなければ null。
 * 2 つの配列は受けたバッファの view で作り、写さない(先頭の固定の長さは 4 の倍数なので揃う)。
 */
export function decodeIndex(bytes: ArrayBuffer, key: PhysicsIndexKey): OccupancyIndex | null {
  if (bytes.byteLength < HEADER_BYTES) return null;
  const v = new DataView(bytes);
  if (v.getUint32(0, true) !== BODY_MAGIC || v.getUint32(4, true) !== PHYSICS_INDEX_FORMAT) return null;
  const min = [v.getFloat64(8, true), v.getFloat64(16, true), v.getFloat64(24, true)] as const;
  const cell = v.getFloat64(32, true);
  const nx = v.getUint32(40, true);
  const ny = v.getUint32(44, true);
  const nz = v.getUint32(48, true);
  const unreadable = v.getUint32(52, true);
  const modeCode = v.getUint32(56, true);
  const count = v.getUint32(60, true);
  const lenA = v.getUint32(64, true);
  const lenB = v.getUint32(68, true);
  if (modeCode !== MODE_CODES[key.mode] || bytes.byteLength !== HEADER_BYTES + lenA * 4 + lenB * 4 || !(cell > 0) || !min.every(Number.isFinite)) return null;
  const cells = nx * ny * nz;
  const grid = { min, cell, nx, ny, nz };
  const common = { origin: key.box.center, box: key.box, margin: key.margin, grid, count, unreadable };
  const endA = HEADER_BYTES + lenA * 4;
  if (key.mode === 'points') {
    if (lenA !== cells + 1 || lenB !== count * 3) return null;
    const cellStart = new Uint32Array(bytes, HEADER_BYTES, lenA);
    if (cellStart[0] !== 0 || cellStart[cells] !== count) return null;
    return { ...common, kind: 'points', cellStart, positions: new Float32Array(bytes, endA, lenB) };
  }
  const m = voxelsPerCell(cell, key.voxel);
  if (lenA !== cells || m === null) return null;
  const cellBlock = new Int32Array(bytes, HEADER_BYTES, lenA);
  // −1 でない値がセルの番号の順に 0, 1, 2, … と並ぶ(その数がブロックの数)。
  let blocks = 0;
  for (const b of cellBlock) {
    if (b === -1) continue;
    if (b !== blocks) return null;
    blocks++;
  }
  if (lenB !== blocks * blockWords(m)) return null;
  const bits = new Uint32Array(bytes, endA, lenB);
  if (popcount(bits) !== count) return null;
  return { ...common, kind: 'bitmap', voxel: key.voxel, cellBlock, bits };
}

/** renderer が使う main の口(§65.5.2)。 */
export type PhysicsIndexBridge = Pick<SiteVantageBridge, 'physicsIndexOpen' | 'physicsIndexRead' | 'physicsIndexPutBegin' | 'physicsIndexPutChunk' | 'physicsIndexPutEnd' | 'physicsIndexDelete'>;

/** 書き込みの 1 回(新しい書き込みが来たら stopped に印を付け、前は次の塊の手前で止まる)。 */
interface WriteJob {
  stopped: boolean;
  done: Promise<boolean>;
}

/** main の口を呼ぶ薄い包み。失敗は null・偽にして投げない(知らせない。機能設計 §65.9.2)。書き込みは 1 つずつ順に行う(詳細設計 §65.5.4)。 */
export class PhysicsIndexCache {
  readonly #bridge: PhysicsIndexBridge;
  #writing: WriteJob | null = null;

  constructor(bridge: PhysicsIndexBridge) {
    this.#bridge = bridge;
  }

  /**
   * 一致する索引(無い・壊れている・読めなければ null)。-open で本体のバイト数を得て確保し、chunkBytes ごとに -read を先頭から順に呼んで詰めて復号する。
   * 途中の null・失敗・例外(確保できない場合を含む)は null。
   */
  async read(handle: number, key: PhysicsIndexKey, chunkBytes: number = PHYSICS_INDEX_CHUNK_BYTES): Promise<OccupancyIndex | null> {
    try {
      const opened = await this.#bridge.physicsIndexOpen(handle, key);
      if (!opened.ok || opened.value === null) return null;
      const total = opened.value;
      const body = new Uint8Array(total);
      for (let offset = 0; offset < total; offset += chunkBytes) {
        const length = Math.min(chunkBytes, total - offset);
        const r = await this.#bridge.physicsIndexRead(handle, offset, length);
        if (!r.ok || r.value === null || r.value.byteLength !== length) return null;
        body.set(new Uint8Array(r.value), offset);
      }
      return decodeIndex(body.buffer, key);
    } catch {
      return null;
    }
  }

  /**
   * 書く(待たずに呼ぶ)。書けたか。-put-begin の後、encodeIndexRange で切った塊を -put-chunk で順に送り、-put-end で終える。どこかで偽・失敗なら黙って止める。
   * 前の書き込みが走っていれば印を付けて止まるのを待ってから始める(前の塊が新しい書きかけへ紛れ込まないため)。
   */
  async write(handle: number, key: PhysicsIndexKey, index: OccupancyIndex, chunkBytes: number = PHYSICS_INDEX_CHUNK_BYTES): Promise<boolean> {
    const prev = this.#writing;
    if (prev !== null) prev.stopped = true;
    const job: WriteJob = { stopped: false, done: Promise.resolve(false) };
    this.#writing = job;
    job.done = (async (): Promise<boolean> => {
      if (prev !== null) await prev.done;
      return this.#put(job, handle, key, index, chunkBytes);
    })();
    const r = await job.done;
    if (this.#writing === job) this.#writing = null;
    return r;
  }

  async #put(job: WriteJob, handle: number, key: PhysicsIndexKey, index: OccupancyIndex, chunkBytes: number): Promise<boolean> {
    try {
      if (job.stopped) return false;
      const total = encodedIndexBytes(index);
      const begun = await this.#bridge.physicsIndexPutBegin(handle, key, total);
      if (!begun.ok || !begun.value) return false;
      for (let offset = 0; offset < total; offset += chunkBytes) {
        if (job.stopped) return false;
        const r = await this.#bridge.physicsIndexPutChunk(handle, offset, encodeIndexRange(index, offset, chunkBytes));
        if (!r.ok || !r.value) return false;
      }
      if (job.stopped) return false;
      const end = await this.#bridge.physicsIndexPutEnd(handle);
      return end.ok && end.value;
    } catch {
      return false;
    }
  }

  /** そのサイトの索引を消す(「作り直す」)。 */
  async remove(handle: number): Promise<void> {
    try {
      await this.#bridge.physicsIndexDelete(handle);
    } catch {
      // 消せなくても作り直す。
    }
  }
}
