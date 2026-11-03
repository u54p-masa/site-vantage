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

/** 描いている POI の印の画面の位置(canvas の CSS px。詳細設計 §9.1)。 */
export interface PoiMarkerPosition {
  readonly id: number;
  readonly x: number;
  readonly y: number;
}

export interface RendererProbe {
  /** 3D 表示ができる前は null。 */
  memoryBudget(): RendererBudget | null;
  /** 描いている POI の印(重なりの順で手前ほど後)。3D 表示ができる前は null。E2E が印を押すのに使う。 */
  poiMarkers(): PoiMarkerPosition[] | null;
}

/** view は 3D 表示ができるまで null を返す。pois は描いている印の位置を返す口(3D 表示ができるまで null)。 */
export function createRendererProbe(view: () => { readonly inFlightBytes: number } | null, pois: () => readonly PoiMarkerPosition[] | null = () => null): RendererProbe {
  return {
    memoryBudget: () => {
      const v = view();
      return v === null ? null : { inFlightBytes: v.inFlightBytes, retainedBytes: null, evictedNodes: null, deferredRequests: null };
    },
    poiMarkers: () => {
      const list = pois();
      return list === null ? null : list.map((p) => ({ id: p.id, x: p.x, y: p.y }));
    },
  };
}

export function installRendererProbe(target: object, probe: RendererProbe): void {
  (target as Record<string, unknown>)[RENDERER_PROBE_GLOBAL] = probe;
}

const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const isCountOrNull = (v: unknown): v is number | null => v === null || isCount(v);

/** E2E がレンダラから読んだ印の位置を確かめる。配列でなければ null。形の合わない項目は捨て、余分な項目は落とす。 */
export function parsePoiMarkers(value: unknown): PoiMarkerPosition[] | null {
  if (!Array.isArray(value)) return null;
  const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  const out: PoiMarkerPosition[] = [];
  for (const item of value) {
    if (typeof item !== 'object' || item === null) continue;
    const v = item as Record<string, unknown>;
    if (finite(v['id']) && finite(v['x']) && finite(v['y'])) out.push({ id: v['id'], x: v['x'], y: v['y'] });
  }
  return out;
}

/** executeJavaScript の戻りを確かめる。形が合わなければ null。 */
export function parseRendererBudget(value: unknown): RendererBudget | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  if (!isCount(v['inFlightBytes']) || !isCountOrNull(v['retainedBytes']) || !isCountOrNull(v['evictedNodes']) || !isCountOrNull(v['deferredRequests'])) return null;
  return { inFlightBytes: v['inFlightBytes'], retainedBytes: v['retainedBytes'], evictedNodes: v['evictedNodes'], deferredRequests: v['deferredRequests'] };
}
