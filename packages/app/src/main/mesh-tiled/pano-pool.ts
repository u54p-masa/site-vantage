// 実行の中のパノラマの格子の置き場 PanoPool(詳細設計 §19.4.3・§19.2.5)。`<userData>/mesh-work/<実行 ID>/panos/` に計画の使うパノラマの番号 n で
// `pano-<n>.*`(§17.2.5 の形)を 1 つずつ置き、パノラマごとに「それを使うタイルのうち入力を送り終えていない数」を持つ。0 になったら格子と写真を消す。
// タイルの作業の置き場 `tiles/<タイルの実行 ID>/` もここで作る。取り消し・実行を止める失敗では実行の置き場ごと消し、再開は新しい実行 ID の置き場で作り直す。
// 格子を作るのは MeshService の mesh:pano(MeshPano の workDir を panosDir にする)で、本モジュールは数えと消去と depthReady の控えだけを持つ。
import { mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { MESH_WORK_DIR } from '../mesh/mesh-work.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** 差し替えられる fs の口(試験で消去の失敗を差し込む)。 */
export interface PanoPoolFs {
  mkdir(path: string, options: { recursive: true }): Promise<unknown>;
  rm(path: string, options: { recursive: true; force: true }): Promise<void>;
  readdir(path: string): Promise<string[]>;
}

const defaultFs: PanoPoolFs = { mkdir, rm, readdir };

/** 格子の状態。none は未作成(または消した)、grid は作った(奥行きが無い)、depth は奥行きのタイルか点群の奥行きを持つ。 */
export type PanoGridState = 'none' | 'grid' | 'depth';

export interface PanoPoolOptions {
  /** app.getPath('userData')。 */
  readonly userData: string;
  readonly runId: string;
  /** タイルの名前 → そのタイルが使う計画のパノラマの番号の列(流すタイルだけ)。 */
  readonly uses: ReadonlyMap<string, readonly number[]>;
  readonly fs?: PanoPoolFs;
}

export class PanoPool {
  readonly runDir: string;
  readonly panosDir: string;
  readonly #fs: PanoPoolFs;
  readonly #uses: ReadonlyMap<string, readonly number[]>;
  /** パノラマの番号 → 入力を送り終えていないタイルの数。 */
  readonly #counts = new Map<number, number>();
  readonly #grids = new Map<number, PanoGridState>();
  /** 入力を送り終えた(飛ばした・失敗した)タイル。二重の閉じを 1 回分だけ数える。 */
  readonly #released = new Set<string>();

  constructor(options: PanoPoolOptions) {
    if (!UUID.test(options.runId)) throw new RangeError('実行 ID が UUID の形でない');
    this.runDir = join(options.userData, MESH_WORK_DIR, options.runId);
    this.panosDir = join(this.runDir, 'panos');
    this.#fs = options.fs ?? defaultFs;
    this.#uses = options.uses;
    for (const indices of options.uses.values()) for (const i of new Set(indices)) this.#counts.set(i, (this.#counts.get(i) ?? 0) + 1);
  }

  /** 置き場を作る。 */
  async open(): Promise<void> {
    await this.#fs.mkdir(this.panosDir, { recursive: true });
    await this.#fs.mkdir(join(this.runDir, 'tiles'), { recursive: true });
  }

  /** タイルの作業の置き場のパス(UUID の形でなければ投げる)。 */
  tileDir(tileRunId: string): string {
    if (!UUID.test(tileRunId)) throw new RangeError('タイルの実行 ID が UUID の形でない');
    return join(this.runDir, 'tiles', tileRunId);
  }

  async openTile(tileRunId: string): Promise<string> {
    const dir = this.tileDir(tileRunId);
    await this.#fs.mkdir(dir, { recursive: true });
    return dir;
  }

  /** タイルの作業の置き場を消す。失敗は投げない。 */
  async removeTile(tileRunId: string): Promise<void> {
    await this.#fs.rm(this.tileDir(tileRunId), { recursive: true, force: true }).catch(() => undefined);
  }

  /** 入力を送り終えていないタイルの数。 */
  count(index: number): number {
    return this.#counts.get(index) ?? 0;
  }

  gridState(index: number): PanoGridState {
    return this.#grids.get(index) ?? 'none';
  }

  /** 格子が奥行きのタイルか点群の奥行きを既に持つ(mesh-tiled:next の depthReady)。 */
  depthReady(index: number): boolean {
    return this.gridState(index) === 'depth';
  }

  /** mesh:pano で格子を作った。奥行きのタイルがあれば depth。 */
  markGrid(index: number, hasTileDepth: boolean): void {
    if (this.gridState(index) === 'depth') return;
    this.#grids.set(index, hasTileDepth ? 'depth' : 'grid');
  }

  /** mesh:pano-depth で点群の奥行きを書いた。 */
  markDepth(index: number): void {
    if (this.gridState(index) !== 'none') this.#grids.set(index, 'depth');
  }

  /**
   * タイルの入力を送り終えた(closeInput が済んだ)か、飛ばした・失敗した。そのタイルの使うパノラマの数を 1 つずつ減らし、0 になった格子と写真を消す。
   * 消した番号を返す。同じタイルの 2 回目は何もしない。消去の失敗は投げない(残りは次の起動の mesh-work/ の片付けで消える)。
   */
  async release(tile: string): Promise<number[]> {
    if (this.#released.has(tile)) return [];
    const indices = this.#uses.get(tile);
    if (indices === undefined) return [];
    this.#released.add(tile);
    const removed: number[] = [];
    for (const i of new Set(indices)) {
      // 数は構築のときに使うタイルごとに足してあり、同じタイルは 1 回だけ減らすので負にならない。
      const n = this.#counts.get(i)! - 1;
      this.#counts.set(i, n);
      if (n === 0) removed.push(i);
    }
    for (const i of removed) {
      this.#grids.delete(i);
      await this.#removePano(i);
    }
    return removed;
  }

  /**
   * 入力を送り終えた後に待ちに戻したタイル(面張りの memory・disk で N を減らしたもの)をもう一度数える。
   * 消した格子の番号(作り直しが要るもの)を返す。MeshService はその画像の mesh:pano の答えを捨てて作り直す。
   */
  reacquire(tile: string): number[] {
    if (!this.#released.delete(tile)) return [];
    const rebuild: number[] = [];
    for (const i of new Set(this.#uses.get(tile)!)) {
      const n = this.#counts.get(i)!;
      // 0 になった格子は release で消してある。
      if (n === 0) rebuild.push(i);
      this.#counts.set(i, n + 1);
    }
    return rebuild;
  }

  /** 実行の置き場ごと消す(取り消し・実行を止める失敗・終わり)。失敗は投げない。 */
  async dispose(): Promise<void> {
    this.#grids.clear();
    await this.#fs.rm(this.runDir, { recursive: true, force: true }).catch(() => undefined);
  }

  async #removePano(index: number): Promise<void> {
    let names: string[];
    try {
      names = await this.#fs.readdir(this.panosDir);
    } catch {
      return;
    }
    const prefix = `pano-${index}.`;
    await Promise.all(names.filter((n) => n.startsWith(prefix)).map((n) => this.#fs.rm(join(this.panosDir, n), { recursive: true, force: true }).catch(() => undefined)));
  }
}
