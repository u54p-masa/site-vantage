// 試験の口のレンダラの側(詳細設計 §3.4)。--test-hooks のビルドでだけ置き、メインの memoryBudget が executeJavaScript で読む。
import type { CloudView } from '../renderer/view/cloud-view.ts';

export const RENDERER_PROBE_GLOBAL = '__siteVantageTestRenderer';

/** メインが executeJavaScript へ渡す式(レンダラの主ワールドで評価する)。束で落ちるよう文字列の定数で書く。 */
export const RENDERER_BUDGET_EXPRESSION = 'globalThis.__siteVantageTestRenderer?.memoryBudget() ?? null';

/** レンダラの予算の値。メインは形が合わない戻りの値を null にする。 */
export interface RendererBudget {
  readonly inFlightBytes: number;
  readonly retainedBytes: number | null;
  readonly evictedNodes: number | null;
  readonly deferredRequests: number | null;
}

/** 3D モデルの口の式(詳細設計 §14.10)。E2E が page.evaluate で直接評価する(メインを経由しない)。 */
export const RENDERER_MODEL3D_EXPRESSION = 'globalThis.__siteVantageTestRenderer?.model3d?.() ?? null';

export interface ProbePoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}
/** 画面の px(CSS の px。3D 表示の左上が原点)。写らないときは null。 */
export interface ProbePixel {
  readonly x: number;
  readonly y: number;
}

/** 3D モデルの行(詳細設計 §14.10)。 */
export interface Model3dProbeRow {
  readonly id: string;
  readonly title: string;
  readonly visible: boolean;
  readonly locked: boolean;
  readonly unsaved: boolean;
  /** 競合の下書き。 */
  readonly conflict: boolean;
  /** 読み込みの状態(none・loading・loaded・failed)。 */
  readonly loadState: 'none' | 'loading' | 'loaded' | 'failed';
  readonly position: ProbePoint;
  readonly quaternion: ProbePoint & { readonly w: number };
  readonly scale: ProbePoint;
  /** モデルの原点の画面の px。 */
  readonly originPx: ProbePixel | null;
}

export interface Model3dProbe {
  readonly rows: readonly Model3dProbeRow[];
  readonly selectedId: string | null;
  /** 操作モード(move・rotate・scale・relocate・deform)。 */
  readonly mode: string;
  /** ギズモのハンドルの名前と画面の px。出していなければ空。 */
  readonly gizmoHandles: readonly (ProbePixel & { readonly name: string })[];
  /** 下書きの件数(全範囲)。 */
  readonly draftCount: number;
  /** 変換と変換結果の再利用の回数。 */
  readonly conversions: number;
  readonly reuses: number;
  /** 直前の読み込みの時間(ms)。まだ無ければ null。 */
  readonly lastLoadMs: number | null;
  /** renderer.info.memory。3D 表示ができる前は null。 */
  readonly memory: { readonly geometries: number; readonly textures: number } | null;
  /** シーン直下の光源の名前の列。 */
  readonly lights: readonly string[];
}

/** 拾う口の結果(種類・点・法線)。 */
export interface PickProbe {
  readonly kind: 'cloud' | 'mesh';
  readonly point: ProbePoint;
  readonly normal: ProbePoint | null;
}

/** 3D モデルの口(詳細設計 §14.10)。3D 表示ができる前はどれも null を返す。 */
export interface Model3dRendererProbe {
  model3d(): Model3dProbe | null;
  pickAt(x: number, y: number): PickProbe | null;
  /** サイト座標の点の画面の px。 */
  project(point: ProbePoint): ProbePixel | null;
}

/** 3D モデルの口は 3D モデルの部品を配線したときだけ足す。 */
export interface RendererProbe extends Partial<Model3dRendererProbe> {
  /** 3D 表示ができる前は null。 */
  memoryBudget(): RendererBudget | null;
}

/** 口が読む CloudView の値。 */
export type RendererBudgetSource = Pick<CloudView, 'inFlightBytes' | 'retainedBytes' | 'evictedNodes' | 'deferredRequests'>;

/** view は 3D 表示ができるまで null を返す。 */
export function createRendererProbe(view: () => RendererBudgetSource | null): RendererProbe {
  return {
    memoryBudget: () => {
      const v = view();
      return v === null ? null : { inFlightBytes: v.inFlightBytes, retainedBytes: v.retainedBytes, evictedNodes: v.evictedNodes, deferredRequests: v.deferredRequests };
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
