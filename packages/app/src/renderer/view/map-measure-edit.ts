// 2D フロアマップでの計測の編集(詳細設計 §13.21.1、振る舞いの正は機能設計 §12.21)。点の印の当たり・ドラッグの点・ギズモを出す計測とその置き方・ギズモで動かした形・ホバーの道具の置き場を決める純関数。
// canvas・DOM・サービスを持たない(地図の部品 floor-map.ts が呼ぶ)。点の面への寄せは計測の状態機械(measure-tool.ts の dragMove)が行う。
import type { MeasurePoint, Measurement } from '../../shared/measure.ts';
import { MAP_GIZMO_SITE_AXES, type MapGizmoPart, type MapGizmoSpec, mapGizmoMove, mapGizmoTurnDeg } from './map-gizmo.ts';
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

/** 計測の地図のギズモの置き方: 点の重心の x・y を原点に、サイトの +X・+Y の矢印と水平の回転の円弧を出す(機能設計 §12.21.3)。 */
export function mapMeasureGizmoSpec(m: Measurement): MapGizmoSpec {
  const c = measureCenter(m.points);
  return { origin: [c[0], c[1]], axes: MAP_GIZMO_SITE_AXES, translate: true, rotate: true };
}

/**
 * 地図のギズモのドラッグで動かした計測(start は押した時の計測、from・to は押した位置と今の位置のサイト座標)。
 * 矢印は押した位置からの移動をその軸へ射影した分だけ全部の点を動かし、円弧は重心から見た角の差(mapGizmoTurnDeg)だけ重心を通る鉛直の軸のまわりに回す。
 * 高さは変えない。角が決まらない(重心に重なる)・座標の上限を超えるときは null。
 */
export function mapMeasureGizmoMoved(start: Measurement, part: MapGizmoPart, from: Xy, to: Xy): Measurement | null {
  let next: Measurement;
  if (part === 'rz') {
    const c = measureCenter(start.points);
    const deg = mapGizmoTurnDeg([c[0], c[1]], from, to);
    if (deg === null) return null;
    next = rotateMeasurement(start, c, (deg * Math.PI) / 180);
  } else {
    const d = mapGizmoMove(part === 'x' ? [1, 0] : [0, 1], from, to);
    next = translateMeasurement(start, [d[0], d[1], 0]);
  }
  return withinLimits(next) ? next : null;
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
