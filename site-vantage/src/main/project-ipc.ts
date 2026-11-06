// project:* の受け口(詳細設計 §63.3.2)。viewer-ipc.ts と同じ形で、ipc.ts の createRegistrar を使い、
// 取り回し番号・サイト ID・文書を確かめてから ProjectBackend へ渡す。違反は invalidArgument で渡さない。
import type { IpcMain, WebContents } from 'electron';
import { PROJECT_CHANNELS as C, type ProjectDoc, type ProjectLoaded, type ProjectSaved, type ProjectSummary, parseProjectDoc } from '../shared/project-api.ts';
import { type IpcRecord, createRegistrar } from './ipc.ts';
import { IvionError } from './ivion-client.ts';
import type { ProjectStore } from './project-store.ts';

export interface ProjectHandlers {
  get(handle: number): ProjectLoaded;
  put(handle: number, doc: ProjectDoc): ProjectSaved;
  peek(siteId: number): ProjectSummary[];
}

/** Backend(ipc.ts)が持つサイトの口。閉じた番号の localSite は aborted を投げる。 */
export interface ProjectSitePort {
  localSite(handle: number): { readonly instanceId: string; readonly siteId: number };
  selectedInstanceId(): string | null;
}

export class ProjectBackend implements ProjectHandlers {
  readonly #store: Pick<ProjectStore, 'get' | 'put' | 'peek'>;
  readonly #site: ProjectSitePort;

  constructor(deps: { readonly store: Pick<ProjectStore, 'get' | 'put' | 'peek'>; readonly site: ProjectSitePort }) {
    this.#store = deps.store;
    this.#site = deps.site;
  }

  get(handle: number): ProjectLoaded {
    const { instanceId, siteId } = this.#site.localSite(handle);
    return this.#store.get(instanceId, siteId);
  }

  put(handle: number, doc: ProjectDoc): ProjectSaved {
    const { instanceId, siteId } = this.#site.localSite(handle);
    return this.#store.put(instanceId, siteId, doc);
  }

  /** 選択中のインスタンスの別のサイトのプロジェクト(関連プロジェクトの候補。機能設計 §63.7)。 */
  peek(siteId: number): ProjectSummary[] {
    const instanceId = this.#site.selectedInstanceId();
    if (instanceId === null) throw new IvionError('aborted');
    return this.#store.peek(instanceId, siteId);
  }
}

const invalid = (): IvionError => new IvionError('invalidArgument');

export function registerProjectIpc(ipcMain: Pick<IpcMain, 'handle'>, getApp: () => WebContents | null, handlers: ProjectHandlers, record?: (entry: IpcRecord) => void): void {
  const handle = createRegistrar(ipcMain, getApp, record);
  const h = (v: unknown): number => {
    if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) throw invalid();
    return v;
  };
  handle(C.get, (v) => handlers.get(h(v)));
  handle(C.put, (v, d) => {
    const handleId = h(v);
    const doc = parseProjectDoc(d);
    if (doc === null) throw invalid();
    return handlers.put(handleId, doc);
  });
  handle(C.peek, (v) => {
    if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) throw invalid();
    return handlers.peek(v);
  });
}
