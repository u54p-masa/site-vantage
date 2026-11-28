// メッシュ化の作業の置き場 `<userData>/mesh-work/<作業 ID>/`(詳細設計 §17.2.5)。作業 ID は main の UUID で、IVION の値・名前をパスに入れない。
// 閉じる・捨てる・取り消しでは消し始めるだけで終わりを待たず、消せなかった分は次の起動の片付けで消す。
import { mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

export const MESH_WORK_DIR = 'mesh-work';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** 差し替えられる fs の口(試験で EBUSY を差し込む)。 */
export interface MeshWorkFs {
  mkdir(path: string, options: { recursive: true }): Promise<unknown>;
  rm(path: string, options: { recursive: true; force: true }): Promise<void>;
  readdir(path: string): Promise<string[]>;
}

const defaultFs: MeshWorkFs = { mkdir, rm, readdir };

export class MeshWork {
  readonly #root: string;
  readonly #fs: MeshWorkFs;

  /** userData は app.getPath('userData')。dirName は置き場のフォルダの名前(部材の当てはめは bim-work。詳細設計 §18.1.5)。 */
  constructor(userData: string, fs: MeshWorkFs = defaultFs, dirName: string = MESH_WORK_DIR) {
    this.#root = join(userData, dirName);
    this.#fs = fs;
  }

  /** 作業 ID の置き場のパス(UUID の形でなければ投げる。パスに他の値を入れない)。 */
  dirOf(workId: string): string {
    if (!UUID.test(workId)) throw new RangeError('作業 ID が UUID の形でない');
    return join(this.#root, workId);
  }

  /** 置き場を作ってパスを返す。 */
  async create(workId: string): Promise<string> {
    const dir = this.dirOf(workId);
    await this.#fs.mkdir(dir, { recursive: true });
    return dir;
  }

  /** 消す(終わりを待つ)。失敗は投げない(残りは次の起動で消す)。 */
  async remove(workId: string): Promise<void> {
    await this.#fs.rm(this.dirOf(workId), { recursive: true, force: true }).catch(() => undefined);
  }

  /** 消し始める(終わりを待たない)。 */
  startRemove(workId: string): void {
    void this.remove(workId);
  }

  /** 起動のときの片付け: mesh-work/ の下を全部消す。使用中で消せないものは残し、例外を投げない。 */
  async cleanup(): Promise<void> {
    let names: string[];
    try {
      names = await this.#fs.readdir(this.#root);
    } catch {
      return;
    }
    await Promise.all(names.map((n) => this.#fs.rm(join(this.#root, n), { recursive: true, force: true }).catch(() => undefined)));
  }
}
