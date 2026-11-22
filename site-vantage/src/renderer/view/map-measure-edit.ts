// 2D フロアマップでの計測の編集(詳細設計 §13.21.2、振る舞いの正は機能設計 §12.21)。点の印の当たり・ドラッグの点・ギズモのドラッグ・ギズモを出す計測・ホバーの道具の置き場を決める純関数。
// canvas・DOM・サービスを持たない(地図の部品 floor-map.ts が呼ぶ)。点の面への寄せは計測の状態機械(measure-tool.ts の dragMove)が行う。
import type { MeasurePoint, Measurement } from '../../shared/measure.ts';
import type { MapGizmoHandle } from './map-gizmo.ts';
import { mapGizmoDelta } from './map-gizmo.ts';
import type { MapMeasureLabelRect } from './map-measure.ts';
import { measureCenter, rotateMeasurement, translateMeasurement, withinLimits } from './measure-edit.ts';
import { HANDLE_HIT_PX } from './measure-tool.ts';

type Xy = readonly [number, number];

/**
 * 地図で点を動かせる計測(3D 表示の印の当たりと同じ: 選んだ計測と置いている途中の計測)。選んだ計測は地図に描いている(drawn に在る)ものだけ。
 * 置いている途中の計測は最後に並べる(重なれば後の方を取らないよう、当たりは距離で決める)。
 */
export function mapHandleTargets(drawn: readonly Measurement[], selectedId: string | null, placing: Measurement | null): Measurement[] {
  const out: Measurement[] = [];
  const selected = selectedId === null ? undefined : drawn.find((m) => m.id === selectedId);
  if (selected !== undefined && selected.id !== placing?.id) out.push(selected);
  if (placing !== null) out.push(placing);
  return out;
}

/** px の点の印(8 px の中で最も近いもの。比 10⁻⁹ を許す)。無ければ null。 */
export function mapHandleAt(targets: readonly Measurement[], toScreen: (x: number, y: number) => Xy, x: number, y: number): { readonly measurement: Measurement; readonly index: number } | null {
  let best: { measurement: Measurement; index: number } | null = null;
  let bestD = HANDLE_HIT_PX * (1 + 1e-9);
  for (const m of targets) {
    m.points.forEach((p, index) => {
      const [px, py] = toScreen(p[0], p[1]);
      const d = Math.hypot(px - x, py - y);
      if (d <= bestD) {
        bestD = d;
        best = { measurement: m, index };
      }
    });
  }
  return best;
}

/** 地図で動かす点の拾った位置: カーソルのサイト座標の x・y と、押した時の点の高さ(面へ寄せるのは状態機械)。 */
export function mapDragPoint(original: MeasurePoint, site: Xy): MeasurePoint {
  return [site[0], site[1], original[2]];
}

/** 地図にギズモを出す計測: 選んだ計測が地図に描かれていて、道具を選んでおらず、点を動かしておらず、スペースクリアのセッションが無いとき(機能設計 §12.21.3)。 */
export function mapGizmoTarget(drawn: readonly Measurement[], selectedId: string | null, toolSelected: boolean, busy: boolean): Measurement | null {
  if (toolSelected || busy || selectedId === null) return null;
  return drawn.find((m) => m.id === selectedId) ?? null;
}

/** 地図のギズモのドラッグ(押した時の計測・原点・位置と、回した角の積み)。 */
export interface MapGizmoDrag {
  readonly handle: MapGizmoHandle;
  readonly start: Measurement;
  readonly origin: Xy;
  readonly center: MeasurePoint;
  readonly from: Xy;
  readonly px: Xy;
  /** 直前の位置(回転の角を積む)と積んだ角。 */
  last: Xy;
  rad: number;
  moved: boolean;
  /** 今の写し(押した時のまま、か動かした形)。 */
  current: Measurement;
}

export function beginMapGizmoDrag(handle: MapGizmoHandle, m: Measurement, from: Xy, px: Xy): MapGizmoDrag {
  const center = measureCenter(m.points);
  return { handle, start: m, origin: [center[0], center[1]], center, from, px, last: from, rad: 0, moved: false, current: m };
}

/**
 * ドラッグを今の位置へ進める(to はサイト座標、px は canvas の px)。押した位置から clickPx を超えて動くまでは形を変えない。
 * 移動は押した位置からの軸の成分、回転は直前の位置からの角の差を積む(半周を超えても飛ばない)。座標の上限を超える形には変えない。形が変わったら新しい写しを返す。
 */
export function moveMapGizmoDrag(d: MapGizmoDrag, to: Xy, px: Xy, clickPx: number): Measurement | null {
  if (!d.moved) {
    if (!(Math.hypot(px[0] - d.px[0], px[1] - d.px[1]) > clickPx)) return null;
    d.moved = true;
  }
  let next: Measurement;
  if (d.handle === 'rz') {
    const step = mapGizmoDelta('rz', d.origin, d.last, to);
    d.last = to;
    if (step.kind !== 'rotate' || step.rad === 0) return null;
    d.rad += step.rad;
    next = rotateMeasurement(d.start, d.center, d.rad);
  } else {
    const delta = mapGizmoDelta(d.handle, d.origin, d.from, to);
    next = delta.kind === 'translate' ? translateMeasurement(d.start, [delta.dx, delta.dy, 0]) : d.start;
  }
  if (!withinLimits(next)) return null;
  d.current = next;
  return next;
}

/** 動かしている計測の写し(点のドラッグ・ギズモ。3D 表示と地図のどちらで動かしていても)を列の同じ id に差し替える。 */
export function withPreview(list: readonly Measurement[], preview: Measurement | null): readonly Measurement[] {
  return preview === null ? list : list.map((m) => (m.id === preview.id ? preview : m));
}

/** ホバーの道具を置く px: その計測の主な値のラベルの右端から 2 px 重ね、縦はラベルの真ん中(3D 表示と同じ。主な値のラベルが無ければ null)。 */
export function mapToolsAnchor(rects: readonly MapMeasureLabelRect[], id: string): Xy | null {
  const r = rects.find((x) => x.id === id && x.main === true);
  return r === undefined ? null : [r.x1 - 2, (r.y0 + r.y1) / 2];
}
