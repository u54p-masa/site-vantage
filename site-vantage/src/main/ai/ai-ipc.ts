// ai:*・labels:* の受け口の登録(詳細設計 §15.9・§15.1.1)。ipc.ts の createRegistrar を使い、形と上限を shared/ai-api.ts の検証関数で
// 確かめて AiService へ渡す(registerModel3dIpc と同じ形)。違反は AiService へ渡さず invalidArgument にする。
// AiService の Result の失敗は、toResultError を持つ例外にして createRegistrar にそのまま写させる。
import type { IpcMain, WebContents } from 'electron';
import {
  AI_CHANNELS as C,
  isAiHandle,
  isAiInstallOp,
  isAiInstallSource,
  isAiRequestId,
  isAiToken,
  isLabelId,
  normalizeAiLabelName,
  parseAiPrepare,
  parseAiSegment,
  parseCloudVersionIds,
  parseConsentIds,
  parseLabelSave,
} from '../../shared/ai-api.ts';
import type { Result, ResultError } from '../../shared/result.ts';
import { type IpcRecord, createRegistrar } from '../ipc.ts';
import type { AiService } from './ai-service.ts';

/** registerAiIpc が検証の後に呼ぶ口。 */
export type AiHandlers = Pick<
  AiService,
  | 'aiStatus'
  | 'install'
  | 'installConsent'
  | 'installCancel'
  | 'tokenSet'
  | 'tokenClear'
  | 'openGuide'
  | 'openInstallLog'
  | 'panoramas'
  | 'prepare'
  | 'segmentPano'
  | 'cancel'
  | 'cloudVersion'
  | 'labelsList'
  | 'labelsLoad'
  | 'labelsSave'
  | 'labelsRename'
  | 'labelsDelete'
>;

/** Result の失敗を運ぶ例外(createRegistrar が toResultError の値を写す)。 */
class AiResultError extends Error {
  readonly #error: ResultError;
  constructor(error: ResultError) {
    super(error.kind);
    this.#error = error;
  }
  toResultError(): ResultError {
    return this.#error;
  }
}

const invalid = (): AiResultError => new AiResultError({ kind: 'invalidArgument' });

async function unwrap<T>(work: Result<T> | Promise<Result<T>>): Promise<T> {
  const r = await work;
  if (!r.ok) throw new AiResultError(r.error);
  return r.value;
}

export function registerAiIpc(ipcMain: Pick<IpcMain, 'handle'>, getApp: () => WebContents | null, handlers: AiHandlers, record?: (entry: IpcRecord) => void): void {
  const handle = createRegistrar(ipcMain, getApp, record);
  const need = <T>(value: T | null): T => {
    if (value === null) throw invalid();
    return value;
  };
  const is = <T>(guard: (v: unknown) => v is T) => (v: unknown): T => {
    if (!guard(v)) throw invalid();
    return v;
  };
  const h = is(isAiHandle);
  const labelId = is(isLabelId);
  const bool = (v: unknown): boolean => {
    if (typeof v !== 'boolean') throw invalid();
    return v;
  };

  handle(C.status, () => unwrap(handlers.aiStatus()));
  // 源は省けば file(§15.9.1)。
  handle(C.install, (op, source) => unwrap(handlers.install(is(isAiInstallOp)(op), source === undefined ? 'file' : is(isAiInstallSource)(source))));
  handle(C.installConsent, (ids, agreed) => unwrap(handlers.installConsent(need(parseConsentIds(ids)), bool(agreed))));
  handle(C.installCancel, () => unwrap(handlers.installCancel()));
  handle(C.tokenSet, (token) => unwrap(handlers.tokenSet(is(isAiToken)(token))));
  handle(C.tokenClear, () => unwrap(handlers.tokenClear()));
  handle(C.openGuide, () => unwrap(handlers.openGuide()));
  handle(C.openInstallLog, () => unwrap(handlers.openInstallLog()));
  handle(C.panoramas, (v) => unwrap(handlers.panoramas(h(v))));
  handle(C.prepare, (v) => unwrap(handlers.prepare(need(parseAiPrepare(v)))));
  handle(C.segmentPano, (v) => unwrap(handlers.segmentPano(need(parseAiSegment(v)))));
  handle(C.cancel, (id) => unwrap(handlers.cancel(is(isAiRequestId)(id))));
  handle(C.cloudVersion, (v, ids) => unwrap(handlers.cloudVersion(h(v), need(parseCloudVersionIds(ids)))));
  handle(C.labelsList, (v) => unwrap(handlers.labelsList(h(v))));
  handle(C.labelsLoad, (v, id) => unwrap(handlers.labelsLoad(h(v), labelId(id))));
  handle(C.labelsSave, (v) => unwrap(handlers.labelsSave(need(parseLabelSave(v)))));
  handle(C.labelsRename, (v, id, name) => unwrap(handlers.labelsRename(h(v), labelId(id), need(normalizeAiLabelName(name)))));
  handle(C.labelsDelete, (v, id) => unwrap(handlers.labelsDelete(h(v), labelId(id))));
}
