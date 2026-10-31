// パノラマの番号の描き方(詳細設計 §4.37・機能設計 §2.11.2)。地図とビューで共有する canvas 2D の描画・ビューの画面への写し方・地図での置き方。
// 文字の揃え方(textAlign・textBaseline)は呼び手が当てる(ビューは中央、地図は左端・上下の中央)。
import type { Matrix4 } from 'three';
import type { Vec3 } from '../../shared/pano-geometry.ts';

/** 描く番号 1 つ(位置は CSS の px)。 */
export interface NumberLabel {
  readonly text: string;
  readonly color: string;
  readonly x: number;
  readonly y: number;
}

/** 字体(12 px の太字のサンセリフ)。 */
export const LABEL_FONT = 'bold 12px sans-serif';
/** 縁取りの色(黒の不透明度 0.7)。 */
export const LABEL_OUTLINE = 'rgba(0, 0, 0, 0.7)';
/** strokeText の線の幅(内側の半分は塗りで隠れ、外側の 3 px が残る)。 */
export const LABEL_OUTLINE_WIDTH = 6;
/** ビューでマーカーの中心を写した点から上へずらす px。 */
export const LABEL_LIFT_PX = 14;
/** 地図で円の縁から番号の左端までの px。 */
export const MAP_LABEL_GAP_PX = 4;

/** 地図の円の半径(普通の円)。 */
export const MAP_MARKER_RADIUS_PX = 4;
/** 地図の円の半径(カーソルを載せた円・今の地点の円)。 */
export const MAP_MARKER_RADIUS_HOT_PX = 6;

type LabelContext = Pick<CanvasRenderingContext2D, 'font' | 'lineWidth' | 'lineJoin' | 'strokeStyle' | 'fillStyle' | 'strokeText' | 'fillText'>;

/**
 * 番号を描く。字体と線の設定は 1 回だけ当て、ラベルごとに縁取りの strokeText の後にデータセットの色の fillText を、渡した順に描く
 * (後に描いたものが上になる)。ラベルごとに save・restore しない。呼び手が canvas に画素比の変換を当て、位置は CSS の px で渡す。
 */
export function drawNumberLabels(ctx: LabelContext, labels: readonly NumberLabel[]): void {
  if (labels.length === 0) return;
  ctx.font = LABEL_FONT;
  ctx.lineWidth = LABEL_OUTLINE_WIDTH;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = LABEL_OUTLINE;
  for (const l of labels) {
    ctx.strokeText(l.text, l.x, l.y);
    ctx.fillStyle = l.color;
    ctx.fillText(l.text, l.x, l.y);
  }
}

/**
 * ビューへの写し方: 点にビューと投影の行列を当てた同次座標の w が正で、正規化した x・y・z がどれも [−1, 1] の内なら、
 * 画面の (x, y) から 14 px 上の位置(CSS の px)を返し、そうでなければ null(パースペクティブもオルソも同じ条件で外す)。
 */
export function projectLabel(viewProjection: Pick<Matrix4, 'elements'>, point: Vec3, width: number, height: number): readonly [number, number] | null {
  const e = viewProjection.elements;
  const [x, y, z] = point;
  const w = e[3]! * x + e[7]! * y + e[11]! * z + e[15]!;
  if (!(w > 0)) return null;
  const nx = (e[0]! * x + e[4]! * y + e[8]! * z + e[12]!) / w;
  const ny = (e[1]! * x + e[5]! * y + e[9]! * z + e[13]!) / w;
  const nz = (e[2]! * x + e[6]! * y + e[10]! * z + e[14]!) / w;
  if (Math.abs(nx) > 1 || Math.abs(ny) > 1 || Math.abs(nz) > 1) return null;
  return [((nx + 1) / 2) * width, ((1 - ny) / 2) * height - LABEL_LIFT_PX];
}

/** 地図での置き方: 円の中心の画面の位置から、円の半径 + 4 px だけ右(左端をそろえ上下の中央で置く)。 */
export function mapLabelPosition(sx: number, sy: number, radius: number): readonly [number, number] {
  return [sx + radius + MAP_LABEL_GAP_PX, sy];
}
