// 試験の口のレンダラの側(詳細設計 §3.4)。--test-hooks のビルドでだけ置き、メインの memoryBudget が executeJavaScript で読む。
import type { CloudView } from '../renderer/view/cloud-view.ts';

export const RENDERER_PROBE_GLOBAL = '__siteVantageTestRenderer';

/** メインが executeJavaScript へ渡す式(レンダラの主ワールドで評価する)。束で落ちるよう文字列の定数で書く。 */
export const RENDERER_BUDGET_EXPRESSION = 'globalThis.__siteVantageTestRenderer?.memoryBudget() ?? null';

/** 体積の計測の状態と丸める前の結果(詳細設計 §11.1)。 */
export const RENDERER_VOLUME_EXPRESSION = 'globalThis.__siteVantageTestRenderer?.volumeResult() ?? null';

export const VOLUME_PROBE_STATES = ['idle', 'draw', 'edit', 'calc', 'done', 'fail'] as const;
export type VolumeProbeState = (typeof VOLUME_PROBE_STATES)[number];

export interface VolumeProbeResult {
  readonly fill: number;
  readonly cut: number;
  readonly area: number;
  readonly maxHeight: number;
  readonly points: number;
  readonly excluded: number;
  readonly filledRatio: number;
}

export interface VolumeProbe {
  readonly state: VolumeProbeState;
  readonly vertices: number;
  /** 結果あり(開いた記録を含む)のときだけ。 */
  readonly result: VolumeProbeResult | null;
  /** 失敗の理由(失敗のときだけ)。 */
  readonly failure: string | null;
  /** 近くに点の無い頂点の番号(vertexNoPoints のときだけ)。 */
  readonly vertex: number | null;
}

/** レンダラの予算の値。メインは形が合わない戻りの値を null にする。 */
export interface RendererBudget {
  readonly inFlightBytes: number;
  readonly retainedBytes: number | null;
  readonly evictedNodes: number | null;
  readonly deferredRequests: number | null;
}

export interface RendererProbe {
  /** 3D 表示ができる前は null。 */
  memoryBudget(): RendererBudget | null;
  /** 体積の計測の状態(計測の部品ができる前は null)。 */
  volumeResult(): VolumeProbe | null;
  /** 平面図のサイト座標の x・y を中央パネルの画面の位置(px)へ(平面図でなければ null。E2E が頂点を置く位置を求める)。 */
  planToScreen(x: number, y: number): readonly [number, number] | null;
}

/** 体積の口が読む値。 */
export interface VolumeProbeSource {
  probe(): VolumeProbe;
  planToScreen(x: number, y: number): readonly [number, number] | null;
}

/** 口が読む CloudView の値。 */
export type RendererBudgetSource = Pick<CloudView, 'inFlightBytes' | 'retainedBytes' | 'evictedNodes' | 'deferredRequests'>;

/** view は 3D 表示ができるまで null を返す。volume は計測の部品ができるまで null を返す。 */
export function createRendererProbe(view: () => RendererBudgetSource | null, volume: () => VolumeProbeSource | null = () => null): RendererProbe {
  return {
    memoryBudget: () => {
      const v = view();
      return v === null ? null : { inFlightBytes: v.inFlightBytes, retainedBytes: v.retainedBytes, evictedNodes: v.evictedNodes, deferredRequests: v.deferredRequests };
    },
    volumeResult: () => volume()?.probe() ?? null,
    planToScreen: (x, y) => volume()?.planToScreen(x, y) ?? null,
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

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** volumeResult の戻りを確かめる。形が合わなければ null。 */
export function parseVolumeProbe(value: unknown): VolumeProbe | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  if (!(VOLUME_PROBE_STATES as readonly unknown[]).includes(v['state']) || !isCount(v['vertices'])) return null;
  if (v['failure'] !== null && typeof v['failure'] !== 'string') return null;
  if (v['vertex'] !== null && !isCount(v['vertex'])) return null;
  let result: VolumeProbeResult | null = null;
  if (v['result'] !== null) {
    const r = v['result'] as Record<string, unknown> | undefined;
    if (typeof r !== 'object' || r === null) return null;
    const keys = ['fill', 'cut', 'area', 'maxHeight', 'points', 'excluded', 'filledRatio'] as const;
    if (!keys.every((k) => isNum(r[k]))) return null;
    result = { fill: r['fill'] as number, cut: r['cut'] as number, area: r['area'] as number, maxHeight: r['maxHeight'] as number, points: r['points'] as number, excluded: r['excluded'] as number, filledRatio: r['filledRatio'] as number };
  }
  return { state: v['state'] as VolumeProbeState, vertices: v['vertices'], result, failure: v['failure'] as string | null, vertex: v['vertex'] as number | null };
}
