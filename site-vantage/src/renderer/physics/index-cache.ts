// 索引のキャッシュの renderer の側(詳細設計 §65.5)。索引の本体とバイト列の相互の変換、鍵の組み立て、main の口(physics:index-get/put/delete)の呼び出し。
// 置き場を知らない(main の physics-index-store.ts が決める)。点群の版は main が鍵に足して照合する。
import type { SiteVantageBridge } from '../../shared/bridge-api.ts';
import type { CropBox } from '../../shared/crop.ts';
import { PHYSICS_INDEX_FORMAT, type PhysicsIndexKey, type PhysicsKeyCloud, type PhysicsKeyHide } from '../../shared/model-physics.ts';
import type { OccupancyIndex } from './occupancy-index.ts';

/** 本体の識別('SVIB' の little-endian)と、先頭の固定の長さ。 */
const BODY_MAGIC = 0x42495653;
const HEADER_BYTES = 64;

export interface PhysicsKeyInput {
  readonly box: CropBox;
  readonly voxel: number;
  readonly occupancyMin: number;
  readonly margin: number;
  readonly cell: number;
  readonly hide: readonly PhysicsKeyHide[];
  readonly clouds: readonly PhysicsKeyCloud[];
}

/** 鍵を組む(詳細設計 §65.5.1)。データセットの ID の列は指紋の順。値は写して持つ(呼び手の配列の変化を持ち込まない)。 */
export function physicsIndexKey(input: PhysicsKeyInput): PhysicsIndexKey {
  return {
    format: PHYSICS_INDEX_FORMAT,
    box: { center: [...input.box.center], size: [...input.box.size], yaw: input.box.yaw },
    voxel: input.voxel,
    occupancyMin: input.occupancyMin,
    margin: input.margin,
    cell: input.cell,
    datasets: input.clouds.map((c) => c.datasetId),
    hide: input.hide.map((h) => ({ vertices: h.vertices.map((v) => [v[0], v[1]] as const), bottom: h.bottom, top: h.top })),
    clouds: input.clouds.map((c) => ({ ...c, boundingBox: { min: [...c.boundingBox.min], max: [...c.boundingBox.max] }, matrix: [...c.matrix] })),
  };
}

/** 索引の本体をバイト列にする(little-endian。先頭 64 バイトに格子の値、続いて cellStart・positions)。 */
export function encodeIndex(index: OccupancyIndex): ArrayBuffer {
  const cells = index.cellStart.length;
  const points = index.positions.length;
  const buf = new ArrayBuffer(HEADER_BYTES + cells * 4 + points * 4);
  const v = new DataView(buf);
  const g = index.grid;
  v.setUint32(0, BODY_MAGIC, true);
  v.setUint32(4, PHYSICS_INDEX_FORMAT, true);
  for (let a = 0; a < 3; a++) v.setFloat64(8 + a * 8, g.min[a]!, true);
  v.setFloat64(32, g.cell, true);
  v.setUint32(40, g.nx, true);
  v.setUint32(44, g.ny, true);
  v.setUint32(48, g.nz, true);
  v.setUint32(52, index.unreadable, true);
  v.setUint32(56, cells, true);
  v.setUint32(60, points, true);
  new Uint32Array(buf, HEADER_BYTES, cells).set(index.cellStart);
  new Float32Array(buf, HEADER_BYTES + cells * 4, points).set(index.positions);
  return buf;
}

/** バイト列を索引へ戻す(箱・原点・幅は鍵から)。識別・長さ・格子の数が合わなければ null。 */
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
  const cells = v.getUint32(56, true);
  const points = v.getUint32(60, true);
  if (cells !== nx * ny * nz + 1 || points % 3 !== 0 || bytes.byteLength !== HEADER_BYTES + cells * 4 + points * 4 || !(cell > 0) || !min.every(Number.isFinite)) return null;
  const cellStart = new Uint32Array(bytes.slice(HEADER_BYTES, HEADER_BYTES + cells * 4));
  const positions = new Float32Array(bytes.slice(HEADER_BYTES + cells * 4));
  if (cellStart[0] !== 0 || cellStart[cells - 1] !== points / 3) return null;
  return { origin: key.box.center, box: key.box, margin: key.margin, grid: { min, cell, nx, ny, nz }, cellStart, positions, unreadable };
}

/** main の口を呼ぶ薄い包み。失敗は null・偽にして投げない(知らせない。機能設計 §65.9.2)。 */
export class PhysicsIndexCache {
  readonly #bridge: Pick<SiteVantageBridge, 'physicsIndexGet' | 'physicsIndexPut' | 'physicsIndexDelete'>;

  constructor(bridge: Pick<SiteVantageBridge, 'physicsIndexGet' | 'physicsIndexPut' | 'physicsIndexDelete'>) {
    this.#bridge = bridge;
  }

  /** 一致する索引(無い・壊れている・読めなければ null)。 */
  async read(handle: number, key: PhysicsIndexKey): Promise<OccupancyIndex | null> {
    try {
      const r = await this.#bridge.physicsIndexGet(handle, key);
      return r.ok && r.value !== null ? decodeIndex(r.value, key) : null;
    } catch {
      return null;
    }
  }

  /** 書く(待たずに呼ぶ)。書けたか。 */
  async write(handle: number, key: PhysicsIndexKey, index: OccupancyIndex): Promise<boolean> {
    try {
      const r = await this.#bridge.physicsIndexPut(handle, key, encodeIndex(index));
      return r.ok && r.value;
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
