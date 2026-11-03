// 試験の口のレンダラの側(詳細設計 §3.4)。--test-hooks のビルドでだけ置き、メインの memoryBudget が executeJavaScript で読む。
import type { DollhouseService } from '../renderer/services/dollhouse.service.ts';
import type { CloudNavigator } from '../renderer/view/cloud-navigator.ts';
import type { CloudView } from '../renderer/view/cloud-view.ts';
import { cropHandleId, type PlacedCropHandle } from '../renderer/view/crop-box.ts';
import type { CropController } from '../renderer/view/crop-controller.ts';
import type { CropBox } from './crop.ts';
import type { MeasureController } from '../renderer/view/measure-controller.ts';
import type { MeasureValues } from '../renderer/view/measure-math.ts';
import type { MeasureKind, MeasurePoint, Measurement } from './measure.ts';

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

/** 描いている POI の印の画面の位置(canvas の CSS px。詳細設計 §9.1)。 */
export interface PoiMarkerPosition {
  readonly id: number;
  readonly x: number;
  readonly y: number;
}

/** 画面に写した取っ手の 1 つ(E2E が掴む位置。canvas の左上からの px)。 */
export interface ProbeCropHandle {
  /** 種類(corner・face・arc・axis)。 */
  readonly kind: string;
  /** corner:+-+・face:x+・arc・axis:z(crop-box.ts の cropHandleId)。 */
  readonly id: string;
  readonly x: number;
  readonly y: number;
  /** 掴む位置が描く面の中(0 ≤ x ≤ 幅、0 ≤ y ≤ 高さ)にあるか。 */
  readonly onScreen: boolean;
}

/** クロップの今の箱と画面に写した取っ手(詳細設計 §10.1)。 */
export interface ProbeCrop {
  readonly box: CropBox | null;
  readonly handles: readonly ProbeCropHandle[];
}

/** ドールハウスの表示の状態(詳細設計 §12.1。E2E が結果を数値で読む)。 */
export interface ProbeDollhouse {
  /** 表示の種類(normal・dollhouse)。 */
  readonly mode: string;
  /** 効いている天井の高さ(切らない・通常の表示では null)。 */
  readonly ceiling: number | null;
  /** オービットの状態(一人称・視点が無いときは null)。 */
  readonly orbit: { readonly target: readonly [number, number, number]; readonly distance: number; readonly yaw: number; readonly pitch: number } | null;
  /** 階の数(未着・読めないときは 0)。 */
  readonly floors: number;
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
  /** 3D 表示ができる前は null。 */
  crop(): ProbeCrop | null;
  /** 3D 表示ができる前は null。 */
  dollhouse(): ProbeDollhouse | null;
  /** 体積の計測の状態(計測の部品ができる前は null)。 */
  volumeResult(): VolumeProbe | null;
  /** 平面図のサイト座標の x・y を中央パネルの画面の位置(px)へ(平面図でなければ null。E2E が頂点を置く位置を求める)。 */
  planToScreen(x: number, y: number): readonly [number, number] | null;
  /** 計測の列と値・各点の画面の px・道具の状態・断面の数。3D 表示ができる前は null。 */
  measure(): MeasureProbeState | null;
  /** 指定した px(描く面の左上からの CSS の px)のピック。3D 表示の前と当たりが無いときは null。 */
  measurePick(x: number, y: number): { readonly point: MeasurePoint; readonly depth: number } | null;
  /** 描いている POI の印(重なりの順で手前ほど後)。3D 表示ができる前は null。E2E が印を押すのに使う。 */
  poiMarkers(): PoiMarkerPosition[] | null;
}

/** 取っ手を掴む位置: 点の取っ手はその点、円弧は真ん中の折れ線の中点、軸の線は中心から + の側の面へ 3/4 の所(3 本が交わる中心を避ける)。 */
export function handleGrabPoint(h: PlacedCropHandle): { readonly x: number; readonly y: number } | null {
  if (h.point !== undefined) return { x: h.point.px[0], y: h.point.px[1] };
  const segments = h.segments ?? [];
  if (segments.length === 0) return null;
  if (h.handle.kind === 'axis') {
    const s = segments[segments.length - 1]!;
    return { x: s.pa[0] + (s.pb[0] - s.pa[0]) * 0.75, y: s.pa[1] + (s.pb[1] - s.pa[1]) * 0.75 };
  }
  const s = segments[Math.floor(segments.length / 2)]!;
  return { x: (s.pa[0] + s.pb[0]) / 2, y: (s.pa[1] + s.pb[1]) / 2 };
}

/** 体積の口が読む値。 */
export interface VolumeProbeSource {
  probe(): VolumeProbe;
  planToScreen(x: number, y: number): readonly [number, number] | null;
}

/** 口が読む CloudView の値。 */
export type RendererBudgetSource = Pick<CloudView, 'inFlightBytes' | 'retainedBytes' | 'evictedNodes' | 'deferredRequests'>;

/** 口が読む CropController の値。 */
export type RendererCropSource = Pick<CropController, 'box' | 'handles' | 'viewSize'>;

/** 口が読むドールハウスの値(表示の状態はサービス、オービットはナビゲータ)。 */
export interface RendererDollhouseSource {
  readonly service: Pick<DollhouseService, 'mode' | 'effectiveCeiling' | 'floors'>;
  readonly navigator: Pick<CloudNavigator, 'state'>;
}

/** view・crop・dollhouse は 3D 表示ができるまで null を返す。volume は計測の部品ができるまで null を返す。measure は 3D 表示ができるまで null を返す。pois は描いている印の位置を返す口(3D 表示ができるまで null)。 */
export function createRendererProbe(view: () => RendererBudgetSource | null, crop: () => RendererCropSource | null = () => null, dollhouse: () => RendererDollhouseSource | null = () => null, volume: () => VolumeProbeSource | null = () => null, measure: () => MeasureProbeSource | null = () => null, pois: () => readonly PoiMarkerPosition[] | null = () => null): RendererProbe {
  return {
    dollhouse: () => {
      const d = dollhouse();
      if (d === null) return null;
      const state = d.navigator.state;
      const orbit = state?.kind === 'orbit' ? { target: state.orbit.target, distance: state.orbit.distance, yaw: state.orbit.yaw, pitch: state.orbit.pitch } : null;
      return { mode: d.service.mode().value, ceiling: d.service.effectiveCeiling(), orbit, floors: d.service.floors()?.length ?? 0 };
    },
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
    crop: () => {
      const c = crop();
      if (c === null) return null;
      const handles: ProbeCropHandle[] = [];
      const { width, height } = c.viewSize();
      for (const h of c.handles()) {
        const p = handleGrabPoint(h);
        if (p !== null) handles.push({ kind: h.handle.kind, id: cropHandleId(h.handle), x: p.x, y: p.y, onScreen: p.x >= 0 && p.x <= width && p.y >= 0 && p.y <= height });
      }
      return { box: c.box, handles };
    },
    volumeResult: () => volume()?.probe() ?? null,
    planToScreen: (x, y) => volume()?.planToScreen(x, y) ?? null,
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
