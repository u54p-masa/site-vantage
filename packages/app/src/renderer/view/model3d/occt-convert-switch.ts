// STEP・IGES・BREP の変換の切り替え(詳細設計 §67.6・§67.8.1、機能設計 §67.6)。ModelLoader の唯一の STEP・IGES・BREP の入口で、
// 表示の読み込み・プレビュー・配置のダイアログの試し読みの全部が通る。CAD 変換の部品が使える(cadUsable)ならネイティブ(main の子)に頼み、
// 取り消し以外の失敗なら同じバイト列で wasm の worker に落ちる。使えないときは初めから wasm。three・Angular を知らない。
// 変換の記録は戻りの record に載せ、札の口(CadStatusService)へ始め・落ちた・終わりを知らせる。
import { type CadConvertRecord, type CadEngine, type CadStatus, cadUsable } from '../../../shared/cad-api.ts';
import type { OcctFormat, OcctReadResult } from '../../../shared/occt-result.ts';
import type { Result } from '../../../shared/result.ts';
import { ModelLoadAbortedError, type OcctLoader } from './occt-loader.ts';

/** ネイティブの口(実物は CadStatusService)。 */
export interface NativeCadPort {
  status(): CadStatus | null;
  cadConvert(requestId: string, format: OcctFormat, bytes: ArrayBuffer): Promise<Result<OcctReadResult>>;
  cadConvertCancel(requestId: string): Promise<unknown>;
}

/** 札と直前の変換の口(実物は CadStatusService)。badgeStart の戻りの番号で、後の知らせがどの変換のものかを見分ける。 */
export interface CadBadgePort {
  badgeStart(label: string, engine: CadEngine, cancel: () => void): number;
  badgeEngine(engine: CadEngine, token?: number): void;
  badgeDone(method: CadConvertRecord['method'], ms: number, token?: number): void;
  badgeClear(token?: number): void;
  recordConvert(record: CadConvertRecord, label: string): void;
}

export interface OcctSwitchOptions {
  /** 真なら wasm へ渡すときにバイト列を transfer する(ネイティブは IPC の写しなので落ちた後も同じバイト列を渡せる)。 */
  readonly transfer: boolean;
  /** 札に出す名前(無ければ形式の名前)。 */
  readonly label?: string;
}

export interface OcctSwitchResult {
  readonly result: OcctReadResult;
  readonly record: CadConvertRecord;
}

export interface OcctConvertSwitchDeps {
  /** 無ければいつも wasm。 */
  readonly native: NativeCadPort | null;
  readonly wasm: Pick<OcctLoader, 'convert'>;
  readonly badge?: CadBadgePort | null;
  readonly now?: () => number;
  readonly requestId?: () => string;
}

let sequence = 0;
const defaultRequestId = (): string => `occt-${Date.now().toString(36)}-${(++sequence).toString(36)}`;

/** signal が切れたら ModelLoadAbortedError で返る約束(元の約束の結果を待たない)。 */
function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(new ModelLoadAbortedError());
    if (signal.aborted) return onAbort();
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(
      (v) => {
        signal.removeEventListener('abort', onAbort);
        resolve(v);
      },
      (e: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(e);
      },
    );
  });
}

export class OcctConvertSwitch {
  readonly #deps: OcctConvertSwitchDeps;

  constructor(deps: OcctConvertSwitchDeps) {
    this.#deps = deps;
  }

  async convert(bytes: ArrayBuffer, format: OcctFormat, signal: AbortSignal, options: OcctSwitchOptions): Promise<OcctSwitchResult> {
    if (signal.aborted) throw new ModelLoadAbortedError();
    const now = this.#deps.now ?? (() => performance.now());
    const started = now();
    const label = options.label ?? format.toUpperCase();
    const native = this.#deps.native;
    const usable = native !== null && cadUsable(native.status());
    const badge = this.#deps.badge ?? null;
    // 呼び手の取り消しと札の「中止」を 1 つの口にまとめる。
    const local = new AbortController();
    const forward = (): void => local.abort();
    signal.addEventListener('abort', forward, { once: true });
    const token = badge?.badgeStart(label, usable ? 'native' : 'wasm', () => local.abort());
    try {
      let fallback: string | null = null;
      if (usable) {
        const outcome = await this.#native(native, bytes, format, local.signal);
        if (outcome.ok) return this.#finish({ method: 'native', ms: now() - started, fallback: null }, outcome.value, label, token);
        fallback = outcome.reason;
        badge?.badgeEngine('wasm', token);
      }
      const result = await this.#deps.wasm.convert(bytes, format, local.signal, { transfer: options.transfer });
      if (local.signal.aborted) throw new ModelLoadAbortedError();
      return this.#finish({ method: fallback === null ? 'wasm' : 'wasmFallback', ms: now() - started, fallback }, result, label, token);
    } catch (error) {
      badge?.badgeClear(token);
      throw local.signal.aborted ? new ModelLoadAbortedError() : error;
    } finally {
      signal.removeEventListener('abort', forward);
    }
  }

  /** ネイティブで変換する。取り消しは ModelLoadAbortedError で投げ、他の失敗は落ちる理由(理由か種別)で返す。 */
  async #native(native: NativeCadPort, bytes: ArrayBuffer, format: OcctFormat, signal: AbortSignal): Promise<{ readonly ok: true; readonly value: OcctReadResult } | { readonly ok: false; readonly reason: string }> {
    const requestId = (this.#deps.requestId ?? defaultRequestId)();
    const cancel = (): void => void native.cadConvertCancel(requestId).catch(() => undefined);
    signal.addEventListener('abort', cancel, { once: true });
    let r: Result<OcctReadResult> | null;
    try {
      r = await untilAborted(native.cadConvert(requestId, format, bytes), signal);
    } catch {
      if (signal.aborted) throw new ModelLoadAbortedError();
      r = null;
    } finally {
      signal.removeEventListener('abort', cancel);
    }
    if (signal.aborted) throw new ModelLoadAbortedError();
    if (r === null) return { ok: false, reason: 'invalid' };
    if (r.ok) return r;
    if (r.error.kind === 'aborted' || r.error.reason === 'cancelled') throw new ModelLoadAbortedError();
    return { ok: false, reason: r.error.reason ?? r.error.kind };
  }

  #finish(record: CadConvertRecord, result: OcctReadResult, label: string, token: number | undefined): OcctSwitchResult {
    const badge = this.#deps.badge ?? null;
    badge?.badgeDone(record.method, record.ms, token);
    badge?.recordConvert(record, label);
    return { result, record };
  }
}
