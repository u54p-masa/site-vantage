// viewPreset:* の受け口(詳細設計 §70.3.2)。project-ipc.ts と同じ形で、ipc.ts の createRegistrar を使い、
// 取り回し番号・1 件・ID の列を確かめてから ViewPresetBackend へ渡す。違反と上限超えは invalidArgument で渡さない。
import type { IpcMain, WebContents } from 'electron';
import { VIEW_PRESET_CHANNELS as C, type ViewPreset, type ViewPresetList, type ViewPresetSaved, parsePresetIds, parseViewPreset } from '../shared/view-preset-api.ts';
import { type IpcRecord, createRegistrar } from './ipc.ts';
import { IvionError } from './ivion-client.ts';
import type { ProjectSitePort } from './project-ipc.ts';
import type { ViewPresetStore } from './view-preset-store.ts';

export interface ViewPresetHandlers {
  list(handle: number): ViewPresetList;
  put(handle: number, preset: ViewPreset): ViewPresetSaved;
  remove(handle: number, ids: readonly string[]): ViewPresetSaved;
}

const invalid = (): IvionError => new IvionError('invalidArgument');

export class ViewPresetBackend implements ViewPresetHandlers {
  readonly #store: Pick<ViewPresetStore, 'list' | 'put' | 'remove'>;
  readonly #site: Pick<ProjectSitePort, 'localSite'>;

  constructor(deps: { readonly store: Pick<ViewPresetStore, 'list' | 'put' | 'remove'>; readonly site: Pick<ProjectSitePort, 'localSite'> }) {
    this.#store = deps.store;
    this.#site = deps.site;
  }

  list(handle: number): ViewPresetList {
    const { instanceId, siteId } = this.#site.localSite(handle);
    return this.#store.list(instanceId, siteId);
  }

  /** 新しい ID で上限を超えるなら invalidArgument。 */
  put(handle: number, preset: ViewPreset): ViewPresetSaved {
    const { instanceId, siteId } = this.#site.localSite(handle);
    const r = this.#store.put(instanceId, siteId, preset);
    if (r === null) throw invalid();
    return r;
  }

  remove(handle: number, ids: readonly string[]): ViewPresetSaved {
    const { instanceId, siteId } = this.#site.localSite(handle);
    return this.#store.remove(instanceId, siteId, ids);
  }
}

export function registerViewPresetIpc(ipcMain: Pick<IpcMain, 'handle'>, getApp: () => WebContents | null, handlers: ViewPresetHandlers, record?: (entry: IpcRecord) => void): void {
  const handle = createRegistrar(ipcMain, getApp, record);
  const h = (v: unknown): number => {
    if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) throw invalid();
    return v;
  };
  handle(C.list, (v) => handlers.list(h(v)));
  handle(C.put, (v, p) => {
    const handleId = h(v);
    const preset = parseViewPreset(p);
    if (preset === null) throw invalid();
    return handlers.put(handleId, preset);
  });
  handle(C.remove, (v, ids) => {
    const handleId = h(v);
    const list = parsePresetIds(ids);
    if (list === null) throw invalid();
    return handlers.remove(handleId, list);
  });
}
