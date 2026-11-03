// 作業の置き場(詳細設計 §15.7.3)。OPFS(navigator.storage.getDirectory())の ai-work/<実行 ID>/<順番>.bin に、
// ラベルの worker が createSyncAccessHandle で 1 パノラマ 1 ファイルを書いて、2 回目に 1 回だけ読む。
// 中身: 見出し(形式の版・画像 ID・p・q・r)、和の格子 1 MiB、縁の格子 1 MiB、near 4 MiB、unknown 0.25 MiB の順(見出しを除き 6.25 MiB)。
// 片付け(startRemoveRun・clearWorkFiles)は renderer の側(AiRun と起動)が呼ぶ。
import { bitGridBytes, wrapBitGrid, type BitGrid } from '../../shared/bit-grid.ts';
import { DEPTH_GRID_HEIGHT, DEPTH_GRID_WIDTH, EQUIRECT_HEIGHT, EQUIRECT_WIDTH, type Quat, type Vec3 } from '../../shared/pano-geometry.ts';
import { DEPTH_CELLS, type DepthCells } from './depth-grid.ts';

/** OPFS の根の下の作業の置き場の名前。 */
export const WORK_DIR = 'ai-work';
export const WORK_FORMAT_VERSION = 1;
/** 見出し: 版(u32)・予備(u32)・画像 ID(f64)・p(f64 × 3)・q(f64 × 4)・r(f64)。 */
export const WORK_HEADER_BYTES = 80;
export const CUT_GRID_BYTES = bitGridBytes(EQUIRECT_WIDTH, EQUIRECT_HEIGHT);
const NEAR_BYTES = DEPTH_CELLS * 2;
const UNKNOWN_BYTES = bitGridBytes(DEPTH_GRID_WIDTH, DEPTH_GRID_HEIGHT);
/** 見出しを除いた本体のバイト数(6.25 MiB)。 */
export const WORK_BODY_BYTES = CUT_GRID_BYTES * 2 + NEAR_BYTES + UNKNOWN_BYTES;
export const WORK_FILE_BYTES = WORK_HEADER_BYTES + WORK_BODY_BYTES;

const RUN_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** 作業のファイルの見出し。position は計算の原点 O からの相対。 */
export interface WorkHeader {
  readonly imageId: number;
  readonly position: Vec3;
  readonly quaternion: Quat;
  readonly radius: number;
}

/** 1 パノラマの作業のファイルの中身。 */
export interface WorkPano extends DepthCells {
  readonly header: WorkHeader;
  readonly union: BitGrid;
  readonly edge: BitGrid;
}

/** 作業のファイルを書けない・読めない(理由のコード workFile)。原文とパスを持たない。 */
export class WorkFileError extends Error {
  constructor() {
    super('workFile');
    this.name = 'WorkFileError';
  }
}

// OPFS の同期の口。TypeScript の dom の型は createSyncAccessHandle を持たない(webworker の型だけが持つ)ので、使う分を仕様の形で置く。
export interface SyncAccessHandle {
  read(buffer: Uint8Array, options: { at: number }): number;
  write(buffer: Uint8Array, options: { at: number }): number;
  truncate(size: number): void;
  getSize(): number;
  flush(): void;
  close(): void;
}
export interface WorkFileHandle {
  createSyncAccessHandle(): Promise<SyncAccessHandle>;
}
/** 片付けが使う口(renderer の主の側。FileSystemDirectoryHandle がそのまま満たす)。 */
export interface RemovableDirectory {
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<RemovableDirectory>;
  removeEntry(name: string, options?: { recursive?: boolean }): Promise<void>;
}
export interface WorkDirectory extends RemovableDirectory {
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<WorkDirectory>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<WorkFileHandle>;
}

/** 実行 ID と順番からの置き場(OPFS の根からの段)。 */
export function workFilePath(runId: string, order: number): readonly [string, string, string] {
  if (!RUN_ID.test(runId) || !Number.isSafeInteger(order) || order < 0) throw new WorkFileError();
  return [WORK_DIR, runId, `${order}.bin`];
}

function writeHeader(header: WorkHeader): Uint8Array {
  const out = new Uint8Array(WORK_HEADER_BYTES);
  const v = new DataView(out.buffer);
  v.setUint32(0, WORK_FORMAT_VERSION, true);
  v.setFloat64(8, header.imageId, true);
  for (let i = 0; i < 3; i++) v.setFloat64(16 + i * 8, header.position[i]!, true);
  for (let i = 0; i < 4; i++) v.setFloat64(40 + i * 8, header.quaternion[i]!, true);
  v.setFloat64(72, header.radius, true);
  return out;
}

function readHeader(bytes: Uint8Array): WorkHeader | null {
  const v = new DataView(bytes.buffer, bytes.byteOffset, WORK_HEADER_BYTES);
  if (v.getUint32(0, true) !== WORK_FORMAT_VERSION) return null;
  const f = (at: number): number => v.getFloat64(at, true);
  return {
    imageId: f(8),
    position: [f(16), f(24), f(32)],
    quaternion: [f(40), f(48), f(56), f(64)],
    radius: f(72),
  };
}

/** near(Uint16)のバイト列(写しを作らずに同じ ArrayBuffer を見る)。 */
const bytesOf = (a: Uint16Array): Uint8Array => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);

/** 作業のファイルの書き込みと読み込み(ラベルの worker の中で使う)。 */
export class WorkFiles {
  readonly #root: () => Promise<WorkDirectory>;

  constructor(root: () => Promise<WorkDirectory>) {
    this.#root = root;
  }

  async #handle(runId: string, order: number, create: boolean): Promise<SyncAccessHandle> {
    const [dir, run, file] = workFilePath(runId, order);
    try {
      const base = await (await this.#root()).getDirectoryHandle(dir, { create });
      const runDir = await base.getDirectoryHandle(run, { create });
      return await (await runDir.getFileHandle(file, { create })).createSyncAccessHandle();
    } catch {
      throw new WorkFileError();
    }
  }

  /** 1 パノラマを書く。失敗は WorkFileError。 */
  async write(runId: string, order: number, pano: WorkPano): Promise<void> {
    if (pano.union.bits.length !== CUT_GRID_BYTES || pano.edge.bits.length !== CUT_GRID_BYTES || pano.near.length !== DEPTH_CELLS || pano.unknown.bits.length !== UNKNOWN_BYTES) {
      throw new WorkFileError();
    }
    const handle = await this.#handle(runId, order, true);
    try {
      handle.truncate(0);
      let at = 0;
      for (const part of [writeHeader(pano.header), pano.union.bits, pano.edge.bits, bytesOf(pano.near), pano.unknown.bits]) {
        if (handle.write(part, { at }) !== part.length) throw new WorkFileError();
        at += part.length;
      }
      handle.flush();
    } catch {
      throw new WorkFileError();
    } finally {
      try {
        handle.close();
      } catch {
        // 閉じられなくても書いた中身は読み直しで確かめる。
      }
    }
  }

  /** 1 パノラマを読む。無い・大きさが違う・版が違うときは WorkFileError。 */
  async read(runId: string, order: number): Promise<WorkPano> {
    const handle = await this.#handle(runId, order, false);
    try {
      if (handle.getSize() !== WORK_FILE_BYTES) throw new WorkFileError();
      const buffer = new Uint8Array(WORK_FILE_BYTES);
      if (handle.read(buffer, { at: 0 }) !== WORK_FILE_BYTES) throw new WorkFileError();
      const header = readHeader(buffer);
      if (header === null) throw new WorkFileError();
      let at = WORK_HEADER_BYTES;
      const take = (n: number): Uint8Array => {
        const part = buffer.subarray(at, at + n);
        at += n;
        return part;
      };
      const union = wrapBitGrid(EQUIRECT_WIDTH, EQUIRECT_HEIGHT, take(CUT_GRID_BYTES))!;
      const edge = wrapBitGrid(EQUIRECT_WIDTH, EQUIRECT_HEIGHT, take(CUT_GRID_BYTES))!;
      // 見出しが 8 の倍数なので near は 2 バイトの境にそろう。
      const near = new Uint16Array(buffer.buffer, buffer.byteOffset + at, DEPTH_CELLS);
      at += NEAR_BYTES;
      const unknown = wrapBitGrid(DEPTH_GRID_WIDTH, DEPTH_GRID_HEIGHT, take(UNKNOWN_BYTES))!;
      return { header, union, edge, near, unknown };
    } catch {
      throw new WorkFileError();
    } finally {
      try {
        handle.close();
      } catch {
        // 読んだ後は閉じられなくても続ける。
      }
    }
  }
}

/** 実行の終わり・取り消し・失敗で ai-work/<実行 ID>/ を消し始める。終わりを待たず、失敗は捨てる(残りは次の起動で消す)。 */
export function startRemoveRun(root: () => Promise<RemovableDirectory>, runId: string): void {
  if (!RUN_ID.test(runId)) return;
  void (async () => {
    const base = await (await root()).getDirectoryHandle(WORK_DIR);
    await base.removeEntry(runId, { recursive: true });
  })().catch(() => undefined);
}

/** アプリの起動のとき ai-work/ の下を全部消す(アプリは同時に 1 つしか起動しない)。無ければ何もしない。失敗は捨てる。 */
export async function clearWorkFiles(root: () => Promise<RemovableDirectory>): Promise<void> {
  try {
    await (await root()).removeEntry(WORK_DIR, { recursive: true });
  } catch {
    // 無い(NotFoundError)・消せないものは次の起動で消す。
  }
}
