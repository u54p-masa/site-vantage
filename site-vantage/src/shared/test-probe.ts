// 試験の口のレンダラの側(詳細設計 §3.4)。--test-hooks のビルドでだけ置き、メインの memoryBudget が executeJavaScript で読む。
import type { CloudView } from '../renderer/view/cloud-view.ts';
import type { MeasureController } from '../renderer/view/measure-controller.ts';
import type { MeasureValues } from '../renderer/view/measure-math.ts';
import type { MeasureKind, MeasurePoint, Measurement } from './measure.ts';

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

/** 計測の口の 1 件(詳細設計 §13.10)。value は measureValues と同じ値、screen は各点の画面の px(近平面より手前は null)。 */
export interface MeasureProbeItem {
  readonly id: string;
  readonly kind: MeasureKind;
  readonly name: string;
  readonly visible: boolean;
  readonly points: readonly MeasurePoint[];
  readonly value: MeasureValues;
  readonly screen: readonly ({ readonly x: number; readonly y: number } | null)[];
}

export interface MeasureProbeState {
  readonly items: readonly MeasureProbeItem[];
  readonly selectedId: string | null;
  /** 道具の状態と、置いている途中の点(無ければ null)。 */
  readonly tool: { readonly mode: string; readonly kind: MeasureKind | null; readonly placing: readonly MeasurePoint[] | null };
  /** 断面の帯の状態。total は帯の中の点の全体、drawn は図に描く点の数(求めている間は null)。 */
  readonly section: { readonly id: string; readonly status: 'scanning' | 'done'; readonly total: number | null; readonly drawn: number | null; readonly stale: boolean; readonly truncated: boolean } | null;
}

/** 口が読む計測の源。 */
export interface MeasureProbeSource {
  measurements(): readonly Measurement[];
  selectedId(): string | null;
  values(m: Measurement): MeasureValues;
  readonly controller: Pick<MeasureController, 'snapshot' | 'screenOf' | 'pickAt' | 'section'>;
}

export interface RendererProbe {
  /** 3D 表示ができる前は null。 */
  memoryBudget(): RendererBudget | null;
  /** 計測の列と値・各点の画面の px・道具の状態・断面の数。3D 表示ができる前は null。 */
  measure(): MeasureProbeState | null;
  /** 指定した px(描く面の左上からの CSS の px)のピック。3D 表示の前と当たりが無いときは null。 */
  measurePick(x: number, y: number): { readonly point: MeasurePoint; readonly depth: number } | null;
}

/** 口が読む CloudView の値。 */
export type RendererBudgetSource = Pick<CloudView, 'inFlightBytes' | 'retainedBytes' | 'evictedNodes' | 'deferredRequests'>;

/** view は 3D 表示ができるまで null を返す。 */
export function createRendererProbe(view: () => RendererBudgetSource | null, measure: () => MeasureProbeSource | null = () => null): RendererProbe {
  return {
    measure: () => {
      const m = measure();
      if (m === null) return null;
      const tool = m.controller.snapshot();
      const section = m.controller.section;
      return {
        items: m.measurements().map((x) => ({ id: x.id, kind: x.kind, name: x.name, visible: x.visible, points: x.points, value: m.values(x), screen: m.controller.screenOf(x.points) })),
        selectedId: m.selectedId(),
        tool: { mode: tool.mode, kind: tool.kind, placing: tool.placing?.points ?? null },
        section:
          section === null
            ? null
            : section.status === 'done'
              ? { id: section.id, status: 'done', total: section.result.total, drawn: section.result.t.length, stale: section.stale, truncated: section.result.truncated }
              : { id: section.id, status: 'scanning', total: null, drawn: null, stale: false, truncated: false },
      };
    },
    measurePick: (x, y) => {
      const hit = measure()?.controller.pickAt(x, y) ?? null;
      return hit === null ? null : { point: hit.point, depth: hit.depth };
    },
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
