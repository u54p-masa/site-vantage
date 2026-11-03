// 試験の口のレンダラの側(詳細設計 §3.4)。--test-hooks のビルドでだけ置き、メインの memoryBudget が executeJavaScript で読む。

export const RENDERER_PROBE_GLOBAL = '__siteVantageTestRenderer';

/** メインが executeJavaScript へ渡す式(レンダラの主ワールドで評価する)。束で落ちるよう文字列の定数で書く。 */
export const RENDERER_BUDGET_EXPRESSION = 'globalThis.__siteVantageTestRenderer?.memoryBudget() ?? null';

/** レンダラの予算の値。CloudView が読む口を持たない値は null。 */
export interface RendererBudget {
  readonly inFlightBytes: number;
  readonly retainedBytes: number | null;
  readonly evictedNodes: number | null;
  readonly deferredRequests: number | null;
}

export interface RendererProbe {
  /** 3D 表示ができる前は null。 */
  memoryBudget(): RendererBudget | null;
}

/** view は 3D 表示ができるまで null を返す。 */
export function createRendererProbe(view: () => { readonly inFlightBytes: number } | null): RendererProbe {
  return {
    memoryBudget: () => {
      const v = view();
      return v === null ? null : { inFlightBytes: v.inFlightBytes, retainedBytes: null, evictedNodes: null, deferredRequests: null };
    },
  };
}

export function installRendererProbe(target: object, probe: RendererProbe): void {
  (target as Record<string, unknown>)[RENDERER_PROBE_GLOBAL] = probe;
}

const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const isCountOrNull = (v: unknown): v is number | null => v === null || isCount(v);

/** executeJavaScript の戻りを確かめる。形が合わなければ null。 */
export function parseRendererBudget(value: unknown): RendererBudget | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  if (!isCount(v['inFlightBytes']) || !isCountOrNull(v['retainedBytes']) || !isCountOrNull(v['evictedNodes']) || !isCountOrNull(v['deferredRequests'])) return null;
  return { inFlightBytes: v['inFlightBytes'], retainedBytes: v['retainedBytes'], evictedNodes: v['evictedNodes'], deferredRequests: v['deferredRequests'] };
}
