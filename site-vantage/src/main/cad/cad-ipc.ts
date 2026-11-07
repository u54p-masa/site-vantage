// cad:* の受け口の登録(詳細設計 §67.3・§67.1.1)。ipc.ts の createRegistrar を使い、形と上限を shared/cad-api.ts の検証関数で
// 確かめて CadService へ渡す(ai-ipc.ts と同じ形)。違反と未完了の要求 ID の重なりはサービスへ渡さず invalidArgument にする。
import type { IpcMain, WebContents } from 'electron';
import { CAD_CHANNELS as C, acceptsCadBytes, isCadFormat, isCadInstallOp, isCadRequestId } from '../../shared/cad-api.ts';
import type { Result, ResultError } from '../../shared/result.ts';
import { type IpcRecord, createRegistrar } from '../ipc.ts';
import type { CadService } from './cad-service.ts';

/** registerCadIpc が検証の後に呼ぶ口。 */
export type CadHandlers = Pick<CadService, 'status' | 'install' | 'installCancel' | 'convert' | 'convertCancel' | 'hasRequest'>;

/** Result の失敗を運ぶ例外(createRegistrar が toResultError の値を写す)。 */
class CadResultError extends Error {
  readonly #error: ResultError;
  constructor(error: ResultError) {
    super(error.kind);
    this.#error = error;
  }
  toResultError(): ResultError {
    return this.#error;
  }
}

const invalid = (): CadResultError => new CadResultError({ kind: 'invalidArgument' });

async function unwrap<T>(work: Result<T> | Promise<Result<T>>): Promise<T> {
  const r = await work;
  if (!r.ok) throw new CadResultError(r.error);
  return r.value;
}

/** IPC で届いたバイト列(ArrayBuffer か Uint8Array)を Uint8Array で見る(写さない)。 */
const asBytes = (v: ArrayBuffer | Uint8Array): Uint8Array => (v instanceof Uint8Array ? v : new Uint8Array(v));

export function registerCadIpc(ipcMain: Pick<IpcMain, 'handle'>, getApp: () => WebContents | null, handlers: CadHandlers, record?: (entry: IpcRecord) => void): void {
  const handle = createRegistrar(ipcMain, getApp, record);
  const is = <T>(guard: (v: unknown) => v is T) => (v: unknown): T => {
    if (!guard(v)) throw invalid();
    return v;
  };
  const requestId = is(isCadRequestId);

  handle(C.status, () => unwrap(handlers.status()));
  handle(C.install, (op) => unwrap(handlers.install(is(isCadInstallOp)(op))));
  handle(C.installCancel, () => unwrap(handlers.installCancel()));
  handle(C.convert, (id, format, bytes) => {
    const rid = requestId(id);
    const fmt = is(isCadFormat)(format);
    if (!acceptsCadBytes(bytes) || handlers.hasRequest(rid)) throw invalid();
    return unwrap(handlers.convert(rid, fmt, asBytes(bytes)));
  });
  handle(C.convertCancel, (id) => unwrap(handlers.convertCancel(requestId(id))));
}
