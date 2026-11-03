// window.siteVantage の口(詳細設計 §3.2)を包む。結果型のまま返し、AbortSignal を cloud:cancel へつなぐ。
import type { CloudReadNodeRequest, CloudReadRequest, Layer, SiteVantageBridge } from '../../shared/bridge-api.ts';
import { err, type Result } from '../../shared/result.ts';

export function getBridge(win: { siteVantage?: SiteVantageBridge }): SiteVantageBridge {
  const bridge = win.siteVantage;
  if (bridge === undefined) throw new Error('preload の口(window.siteVantage)がありません');
  return bridge;
}

export interface ReadTarget {
  readonly handle: number;
  readonly datasetId: number;
  readonly layer: Layer;
  readonly offset: number;
  readonly size: number;
}

export class BridgeService {
  readonly api: SiteVantageBridge;
  #nextRequestId = 1;

  constructor(api: SiteVantageBridge) {
    this.api = api;
  }

  /** 階層の塊を読む。 */
  readHierarchy(target: ReadTarget, signal: AbortSignal): Promise<Result<Uint8Array>> {
    return this.#read((request) => this.api.cloudReadHierarchy(request), target, signal);
  }

  /** ノードを読む(解凍済み)。 */
  readNode(target: ReadTarget & Pick<CloudReadNodeRequest, 'expectedBytes'>, signal: AbortSignal): Promise<Result<Uint8Array>> {
    return this.#read<CloudReadNodeRequest>((request) => this.api.cloudReadNode(request), target, signal);
  }

  /** 取り消されたら cloud:cancel を送り、結果は aborted で返す。 */
  async #read<R extends CloudReadRequest>(call: (request: R) => Promise<Result<Uint8Array>>, target: Omit<R, 'requestId'>, signal: AbortSignal): Promise<Result<Uint8Array>> {
    if (signal.aborted) return err('aborted');
    const requestId = this.#nextRequestId++;
    const cancel = (): void => void this.api.cloudCancel([requestId]);
    signal.addEventListener('abort', cancel, { once: true });
    try {
      const result = await call({ ...target, requestId } as R);
      return signal.aborted ? err('aborted') : result;
    } finally {
      signal.removeEventListener('abort', cancel);
    }
  }
}
