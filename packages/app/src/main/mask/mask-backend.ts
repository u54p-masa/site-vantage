// マスクのプロジェクトの IPC(詳細設計 §73.3)。開いている bundle の読み取りプロセス(§73.2)へ読み書きを渡す。
// パスは main だけが持つ(bundle のパスは Backend が開いたときに控え、プロジェクトのファイルのパスは読み取りプロセスが bundle から決める)。
// レンダラへは表示のためのパスの文字列だけを返す。IVION のサイトでは unsupported、今の bundle でない handle は invalidArgument。
import type { IpcMain, WebContents } from 'electron';
import type { MaskProjectData } from '../../shared/be-core.ts';
import { CHANNELS, isIntId } from '../../shared/bridge-api.ts';
import { MASK_MAX_VOLUMES, type MaskProjectView } from '../../shared/mask-api.ts';
import type { BundleReaderClient } from '../bundle/reader-client.ts';
import { IvionError } from '../ivion-client.ts';
import { type IpcRecord, createRegistrar } from '../ipc.ts';

/** 開いている bundle(Backend が渡す。§73.3)。path は bundle のパス(main の中だけで使う)。 */
export interface MaskBundle {
  readonly handle: number;
  readonly path: string;
  readonly reader: Pick<BundleReaderClient, 'projectLoad' | 'projectSave' | 'projectReset' | 'checkOutput'>;
}

export interface MaskBackendDeps {
  /** 開いている bundle(IVION のサイト・閉じている間は null)。 */
  current(): MaskBundle | null;
}

const badArgument = (): IvionError => new IvionError('invalidArgument');

export class MaskBackend {
  readonly #deps: MaskBackendDeps;

  constructor(deps: MaskBackendDeps) {
    this.#deps = deps;
  }

  /** プロジェクトを読む(§73.3)。読み取りプロセスの状態をレンダラの形へ写す(ready は区画の列と 2D のマスクの件数)。 */
  async load(handle: number): Promise<MaskProjectView> {
    const { path, state } = await this.#bundle(handle).reader.projectLoad();
    switch (state.kind) {
      case 'none':
        return { kind: 'none', path };
      case 'ready': {
        // data は読み取りプロセスが core で検査した MaskProjectData(§73.2)。
        const data = state.data as MaskProjectData;
        return { kind: 'ready', path, volumes: data.volumes, masks2dCount: data.masks2d.length, migrated: state.migrated };
      }
      case 'mismatch':
        return { kind: 'mismatch', path, fields: state.fields };
      case 'invalid':
        return { kind: 'invalid', path, code: state.code };
    }
  }

  /** 区画の列を保存する(§73.3)。配列で MASK_MAX_VOLUMES 件までだけを渡す。中身の検査は読み取りプロセス(core)が行う。 */
  async save(handle: number, volumes: unknown): Promise<null> {
    const bundle = this.#bundle(handle);
    if (!Array.isArray(volumes) || volumes.length > MASK_MAX_VOLUMES) throw badArgument();
    await bundle.reader.projectSave(volumes);
    return null;
  }

  /** 空のプロジェクトで置き換える(§73.3)。 */
  async reset(handle: number): Promise<null> {
    await this.#bundle(handle).reader.projectReset();
    return null;
  }

  /** 開いている bundle。無ければ unsupported、handle が違えば invalidArgument。 */
  #bundle(handle: number): MaskBundle {
    const bundle = this.#deps.current();
    if (bundle === null) throw new IvionError('unsupported');
    if (bundle.handle !== handle) throw badArgument();
    return bundle;
  }
}

/** マスクの受け口(§73.3)。handle の形だけをここで見て、ほかは MaskBackend が見る。 */
export function registerMaskIpc(ipcMain: Pick<IpcMain, 'handle'>, getApp: () => WebContents | null, handlers: Pick<MaskBackend, 'load' | 'save' | 'reset'>, record?: (entry: IpcRecord) => void): void {
  const handle = createRegistrar(ipcMain, getApp, record);
  const h = (v: unknown): number => {
    if (!isIntId(v)) throw badArgument();
    return v;
  };
  handle(CHANNELS.maskLoad, (v) => handlers.load(h(v)));
  handle(CHANNELS.maskSave, (v, volumes) => handlers.save(h(v), volumes));
  handle(CHANNELS.maskReset, (v) => handlers.reset(h(v)));
}
