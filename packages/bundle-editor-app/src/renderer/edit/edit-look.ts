// 編集の見た目の表(詳細設計 §4.26・機能設計 §2.17・§2.19)。色・ハンドルの形と大きさ・線の太さと、ドラッグ中の値の札。
// ビューの色と形はここからだけ引く(ハンドルの形と色を定める所を 1 か所にするため)。
import type { Mask2d, Volume } from '@bundle-editor/core/geometry';
import type { Handle } from './handles.ts';

/** 強調色(橙)・ほかのボリューム(灰青)・誤り(赤)・ほかの 2D マスク・高さのハンドル(水色)・回転のハンドル(紫)・縁取り(白)。 */
export const EDIT_COLORS = { accent: 0xff9a2e, other: 0x8fa3bf, invalid: 0xff4040, mask: 0xffd24a, height: 0x29b6f6, rotate: 0xb26cff, outline: 0xffffff } as const;

/** ボリュームの中の点の強調色(マゼンタ。ボリュームの面・枠・ハンドルの色と見分けるため別の色にする。機能設計 §2.19)。 */
export const POINT_HIGHLIGHT_COLOR = 0xff00ff;

/** ハンドル・点の形(view/edit-icons.ts が canvas に描く)。 */
export type IconShape = 'square' | 'squareRing' | 'heightArrow' | 'rotateArc';

/**
 * 点 1 つの見た目。width・height は形の幅と高さ(画面の px)、size は描く四角(Points の大きさ)の一辺で幅と高さの大きい方。
 * outline は縁取りの色(無ければ null。濃い影の縁は形の側で描く)。
 */
export interface PointLook {
  readonly shape: IconShape;
  readonly color: number;
  readonly width: number;
  readonly height: number;
  readonly size: number;
  readonly opacity: number;
  readonly outline: number | null;
}

function look(shape: IconShape, color: number, width: number, height = width, opacity = 1, outline: number | null = null): PointLook {
  return { shape, color, width, height, size: Math.max(width, height), opacity, outline };
}

/** 形の四角の周りに足す余白(画面の px)。回転の円弧の矢頭が輪の外径より外へ出る分を収める。 */
export const ICON_PAD_PX = 4;

/**
 * 点を描く四角(Points の大きさと texture の一辺。画面の px)。形は縁取り・影の線を含めた外形が width × height で、この四角の中央に描く
 * (詳細設計 §4.27)。
 */
export function iconSidePx(look: PointLook): number {
  return look.size + ICON_PAD_PX * 2;
}

/** ハンドルの種類ごとの見た目(機能設計 §2.19 の見た目の表)。本体は点を描かない(null)。 */
export const HANDLE_LOOKS: Readonly<Record<Handle['kind'], PointLook | null>> = {
  corner: look('square', EDIT_COLORS.accent, 10),
  edge: look('square', EDIT_COLORS.accent, 10),
  vertex: look('square', EDIT_COLORS.accent, 10),
  midpoint: look('square', EDIT_COLORS.accent, 10, 10, 0.5),
  // 幅 20 px・高さ 32 px の縦の矢印を 32 px の四角の中に描く。
  height: look('heightArrow', EDIT_COLORS.height, 20, 32),
  // 約 270° の円弧(外径 32 px)。他のハンドルより大きく描く。
  rotate: look('rotateArc', EDIT_COLORS.rotate, 32),
  body: null,
};

/** 置いている途中の見た目(機能設計 §2.17)。点は頂点のハンドルと同じ、閉じられる最初の頂点は一回り大きく白い縁取り。 */
export const DRAFT_LOOK = {
  point: HANDLE_LOOKS.vertex as PointLook,
  closable: look('squareRing', EDIT_COLORS.accent, 14, 14, 1, EDIT_COLORS.outline),
  /** 置いた辺(実線)の太さ(px)。 */
  solidWidth: 3,
  /** 仮の辺・戻る辺・矩形の下書きの破線の太さ(px)。 */
  dashedWidth: 2,
  /** 破線の線と隙間の長さ(px)。 */
  dashPx: 8,
  gapPx: 6,
} as const;

/**
 * 正距円筒の表示の、通常の表示の今の向きと画角の枠(機能設計 §2.28.2)。暗い縁取りの太い線の上に黄の 3 px の線を重ねる
 * (色と太さは実物レビューで決め直す仮の値。詳細設計 §4.39)。
 */
export const FRAME_LOOK = { color: 0xffd400, width: 3, outlineColor: 0x202124, outlineWidth: 6 } as const;

/**
 * ボリュームの見た目(機能設計 §2.19 の見た目の表)。辺は選択中 3 px・ほかは 2 px の線で、点群の裏に隠れる所は同じ色・同じ太さの点線
 * (線と隙間の長さは px)。不透明度は選択中とカーソルを載せたときが bold、ほかが other。面は選択中だけ faceOpacity で塗る。
 */
export const VOLUME_LOOK = { selectedWidth: 3, otherWidth: 2, boldOpacity: 1, otherOpacity: 0.7, faceOpacity: 0.3, dashPx: 6, gapPx: 4 } as const;

/**
 * 点群の裏の判定(詳細設計 §4.43)。点群の深度を周りへ広げる半径(画面の px。画素比を掛けて丸め、maxSpreadPx の描画先の px で挟む)と、
 * 比べる余裕(点群の奥行きの marginRel 倍と marginMinM m の大きいほう)。実物レビューで直す値。
 */
export const CLOUD_HIDE = { spreadPx: 3, maxSpreadPx: 8, marginRel: 0.015, marginMinM: 0.02 } as const;

/** 回転の案内の円(紫の破線、太さ 2 px)。 */
export const GUIDE_LOOK = { color: EDIT_COLORS.rotate, width: 2, dashPx: 8, gapPx: 6 } as const;

/** 値の札(辞書のキーと差し込む値。数値は桁を整えた文字列)。 */
export interface DragValueLabel {
  readonly key: 'edit.dragHeight' | 'edit.dragThickness' | 'edit.dragRotation';
  readonly params: Readonly<Record<string, string>>;
}

/** 角度を閉区間 −180〜180 に畳む(範囲の中はそのまま、外は ±360 して収める。540 は 180、−540 は −180)。 */
export function foldDeg(deg: number): number {
  let d = deg;
  while (d > 180) d -= 360;
  while (d < -180) d += 360;
  return d;
}

/** 桁を整えた文字列(−0 は 0 にする)。 */
function fixed(n: number, digits: number): string {
  const s = n.toFixed(digits);
  return Number(s) === 0 ? (0).toFixed(digits) : s;
}

/**
 * ドラッグ中の値の札(詳細設計 §4.26・§4.57)。drag は掴んだハンドルと今の形(EditStore.drag。ドラッグしていなければ null)。
 * 高さのハンドルは底面・上面(0.001 m まで)、回転は rotationDeg を −180〜180 に畳んだ角度(0.1° まで)を返し、ほかのハンドル・2D マスク・
 * ドラッグなしは null。垂直・自由のボリュームの厚みは手前(zTop)・奥(−zBottom)、回転は面の向き(headingDeg を畳んだ値)。
 */
export function dragValueLabel(drag: { readonly handle: Handle; readonly current: Volume | Mask2d } | null): DragValueLabel | null {
  if (drag === null) return null;
  const { handle, current: mask } = drag;
  if ('target' in mask) return null;
  const plane = mask.orientation === 'vertical' || mask.orientation === 'free' ? mask.plane : undefined;
  if (plane !== undefined) {
    if (handle.kind === 'height') return { key: 'edit.dragThickness', params: { front: fixed(mask.zTop, 3), back: fixed(-mask.zBottom, 3) } };
    if (handle.kind === 'rotate' && plane.headingDeg !== undefined) return { key: 'edit.dragRotation', params: { deg: fixed(foldDeg(plane.headingDeg), 1) } };
    return null;
  }
  if (handle.kind === 'height') return { key: 'edit.dragHeight', params: { bottom: fixed(mask.zBottom, 3), top: fixed(mask.zTop, 3) } };
  if (handle.kind === 'rotate' && mask.shape.type === 'rect') return { key: 'edit.dragRotation', params: { deg: fixed(foldDeg(mask.shape.rotationDeg), 1) } };
  return null;
}

/** 回転のハンドルに載せたとき・掴んでいる間のカーソル(円弧の矢印。CSS の cursor の値)。 */
export const ROTATE_CURSOR =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24'%3E" +
  "%3Cpath d='M12 4a8 8 0 1 1-7.4 5' fill='none' stroke='black' stroke-width='4'/%3E" +
  "%3Cpath d='M12 4a8 8 0 1 1-7.4 5' fill='none' stroke='white' stroke-width='2'/%3E" +
  "%3Cpath d='M1 6l4.5 4.5L9 5z' fill='white' stroke='black' stroke-width='1'/%3E%3C/svg%3E\") 12 12, grab";

/** ビューのカーソル: 回転のハンドル > マーカー > 既定(空の文字列)の順に決める(詳細設計 §4.27)。 */
export function editCursor(onRotate: boolean, onMarker: boolean): string {
  return onRotate ? ROTATE_CURSOR : onMarker ? 'pointer' : '';
}
