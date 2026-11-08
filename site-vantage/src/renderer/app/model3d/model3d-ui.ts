// 3D モデルとライブラリの区画の見た目を mmview2 に写すための純関数と表(詳細設計 §14.14.2・§14.14.3、機能設計 §13.27)。
// アイコンの線画は MM `right-panel/model3d-view.ts`・`floating-panel/cad-model-float-menu.ts`・`ribbon/ribbon-icon.ts` のテンプレートの SVG を写す。
import { Euler, MathUtils, Quaternion, Vector3 } from 'three';
import type { CoordinateSpace, OperationMode } from '../../services/model3d-scene.service.ts';
import type { ModelTransform } from '../../view/model3d/model-transform.ts';
import type { RelocationAxisLimit, RelocationPivot, RelocationSettings } from '../../view/model3d/relocation.ts';

// ---- 一覧の並べ替え(MM `PoiTitleSortOrder`) ----

export type TitleSort = 'default' | 'asc' | 'desc';
export const NEXT_TITLE_SORT: Readonly<Record<TitleSort, TitleSort>> = { default: 'asc', asc: 'desc', desc: 'default' };
export const TITLE_SORT_LABEL_KEYS: Readonly<Record<TitleSort, string>> = {
  default: 'model3d.panel.sort.default',
  asc: 'model3d.panel.sort.asc',
  desc: 'model3d.panel.sort.desc',
};

// ---- アイコン ----

/** 1 本の線画。fill は塗り(線なし)、cls は色のクラス(axis-x など)、dash は破線、width はその線だけの線幅。 */
export interface IconShape {
  readonly d: string;
  readonly fill?: boolean;
  readonly cls?: string;
  readonly dash?: string;
  readonly opacity?: number;
  readonly width?: number;
}

const num = (v: number): string => String(Math.round(v * 10000) / 10000);

/** 角丸の四角を path の d にする(SVG の rect と同じ形。r <= 0 なら角なし)。 */
export function rectPath(x: number, y: number, w: number, h: number, r: number): string {
  if (r <= 0) return `M${num(x)} ${num(y)}h${num(w)}v${num(h)}h${num(-w)}Z`;
  const a = `a${num(r)} ${num(r)} 0 0 1`;
  return `M${num(x + r)} ${num(y)}h${num(w - 2 * r)}${a} ${num(r)} ${num(r)}v${num(h - 2 * r)}${a} ${num(-r)} ${num(r)}h${num(-(w - 2 * r))}${a} ${num(-r)} ${num(-r)}v${num(-(h - 2 * r))}${a} ${num(r)} ${num(-r)}Z`;
}

/** 円を 2 つの弧の path の d にする。 */
export function circlePath(cx: number, cy: number, r: number): string {
  return `M${num(cx - r)} ${num(cy)}a${num(r)} ${num(r)} 0 1 0 ${num(2 * r)} 0a${num(r)} ${num(r)} 0 1 0 ${num(-2 * r)} 0Z`;
}

const p = (d: string, extra: Omit<IconShape, 'd'> = {}): IconShape => ({ d, ...extra });
const PIVOT_CUBE = [p('M12 8.2 18 11v6l-6 3-6-3v-6l6-3Z'), p('M6 11l6 2.8L18 11M12 13.8V20')];
const LOCK_BODY = p(rectPath(5, 11, 14, 9, 1.5));
const EYE = p('M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12Z');
const REFERENCE_RING = [p(circlePath(12, 12, 7.5)), p('M12 2.2v3.4M12 18.4v3.4M2.2 12h3.4M18.4 12h3.4')];
const PENCIL = p('M4 20h4L19 9l-4-4L4 16v4ZM13.5 6.5l4 4');
const TRASH = p('M4 7h16M9 7V5h6v2M6.5 7l1 13h9l1-13M10 11v6M14 11v6');

export const M3D_ICONS = {
  // コマンドバー(MM model3d-view.ts)
  selectAll: [p(rectPath(4, 4, 16, 16, 2)), p('M8 12l3 3 5-6')],
  clearSelection: [p(rectPath(4, 4, 16, 16, 2)), p('M9 9l6 6M15 9l-6 6')],
  sortDefault: [p('M8 19V5M4.5 8.5 8 5l3.5 3.5'), p('M16 5v14M12.5 15.5 16 19l3.5-3.5')],
  sortAsc: [p('M6 20V4M3 7l3-3 3 3'), p('M13.5 10.5 16.5 3l3 7.5M14.6 7.8h3.8'), p('M13.5 13.5h6l-6 7.5h6')],
  sortDesc: [p('M6 4v16M3 17l3 3 3-3'), p('M13.5 3h6l-6 7.5h6'), p('M13.5 21l3-7.5 3 7.5M14.6 18.3h3.8')],
  show: [EYE, p(circlePath(12, 12, 2.6))],
  hide: [p('M3 3l18 18M10.6 5.1A10 10 0 0 1 22 12a15 15 0 0 1-3.2 3.8M6.6 6.6A14 14 0 0 0 2 12s3.5 6.5 10 6.5c1.4 0 2.7-.3 3.9-.8')],
  unlock: [LOCK_BODY, p('M8.5 11V7.5a3.5 3.5 0 0 1 6.8-1.2')],
  lock: [LOCK_BODY, p('M8.5 11V7.5a3.5 3.5 0 0 1 7 0V11')],
  duplicate: [p(rectPath(8, 8, 12, 12, 2)), p('M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2')],
  remove: [TRASH],
  // 行(MM model3d-view.ts)
  reference: [REFERENCE_RING[0]!, p(circlePath(12, 12, 2.8)), REFERENCE_RING[1]!],
  referenceOn: [REFERENCE_RING[0]!, p(circlePath(12, 12, 2.8), { fill: true }), REFERENCE_RING[1]!],
  edit: [PENCIL],
  info: [p(circlePath(12, 12, 9)), p('M12 11v5'), p(circlePath(12, 7.5, 1.1), { fill: true })],
  close: [p('M5 5l14 14M19 5 5 19')],
  // 操作パネルの切り離しと戻し(機能設計 §64.4。MM floating-panel/dock-icon.ts の popOut・dockIn)
  undock: [p('M13 5H5.5A1.5 1.5 0 0 0 4 6.5v12A1.5 1.5 0 0 0 5.5 20h12a1.5 1.5 0 0 0 1.5-1.5V11'), p('M20 4h-6M20 4v6M20 4l-8.5 8.5')],
  dock: [p('M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5Z'), p('M12 7.5v7M8.5 11l3.5 3.5 3.5-3.5')],
  // 浮いた窓の移動ハンドルの印(MM floating-panel.ts の drag-icon)と、見出しの閉じる(MM floating-panel.ts の close-icon。線幅 1.8)
  dragMove: [p('M12 2v20M2 12h20'), p('M12 2l-3 3M12 2l3 3M12 22l-3-3M12 22l3-3M2 12l3-3M2 12l3 3M22 12l-3-3M22 12l-3 3')],
  closeBar: [p('M5 5l14 14M19 5L5 19')],
  // ショートカットの行送り(MM cad-model-float-menu.ts の mode-shortcut-nav)
  shortcutPrev: [p('M6 15l6-6 6 6')],
  shortcutNext: [p('M6 9l6 6 6-6')],
  spinner: [p('M20 11a8 8 0 1 0-2.3 6.3')],
  // 見出し(MM app.html の更新。設定は SiteVantage の歯車)
  refresh: [p('M20 11a8 8 0 1 0-2.3 6.3M20 5v6h-6')],
  settings: [p(circlePath(12, 12, 3)), p('M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1')],
  // ライブラリのカテゴリ(MM feature-icons の編集・ごみ箱と同じ絵)
  pencil: [PENCIL],
  trash: [TRASH],
  // 操作モード(MM ribbon-icon.ts・cad-model-float-menu.ts)
  move: [p('M12 3.4v17.2M3.4 12h17.2'), p('M9.5 6 12 3.4 14.5 6M9.5 18 12 20.6 14.5 18M6 9.5 3.4 12 6 14.5M18 9.5 20.6 12 18 14.5')],
  rotate: [p('M8 5.1A8 8 0 1 0 16 5.1'), p('M19.5 5.1 16 5.1 17.8 8')],
  scale: [p('M5.6 18.4 18.4 5.6'), p('M13.6 5.6h4.8v4.8M10.4 18.4H5.6v-4.8')],
  relocate: [p(circlePath(12, 12, 8.4)), p('M15.6 8.4 13.2 13.2 8.4 15.6 10.8 10.8Z'), p('M4.6 4.6 19.4 19.4')],
  deform: [p(circlePath(6, 18, 2)), p(circlePath(12, 9, 2)), p('M7.5 16.5 10.8 10.6M13.8 9.6 20 7'), p('M3 21h6')],
  // 干渉チェックのモード(MM cad-model-float-menu.ts の 'port' の絵: 重なった 2 つの四角)と、自動実行(MM carryin-route-icon.ts の modelCollisionAuto: 同じ四角 + 稲妻)、実行(play)
  collision: [p(rectPath(3, 7, 10, 10, 1)), p(rectPath(11, 4, 10, 10, 1)), p('M11 7v6h2', { width: 2.4 })],
  collisionAuto: [p(rectPath(2, 6, 9, 9, 1)), p(rectPath(9, 3, 9, 9, 1)), p('M9 6v5h2'), p('M18.6 13 14.6 18.2h3.6l-1.4 4.8 4.6-6h-3.6Z', { fill: true })],
  play: [p('M6.3 4.5v15L17.7 12Z', { fill: true })],
  coordSite: [p('M2.6 10.4 8.6 8.2 14.6 10.4 20.6 8.2v10.4l-6 2.2-6-2.2-6 2.2Z'), p('M8.6 8.2v10.4M14.6 10.4v10.4'), p('M12 1.8a3 3 0 0 0-3 3c0 2.2 3 5.4 3 5.4s3-3.2 3-5.4a3 3 0 0 0-3-3Z', { fill: true })],
  coordObject: [p('M12 3.2 20.4 7.6v8.8L12 20.8 3.6 16.4V7.6Z'), p('M3.6 7.6 12 12l8.4-4.4M12 12v8.8')],
  // スケール
  ratioLocked: [p(rectPath(7, 10, 10, 8, 2.5)), p('M9.5 10V7a2.5 2.5 0 0 1 5 0V10')],
  ratioUnlocked: [p(rectPath(7, 10, 10, 8, 2.5)), p('M9.5 10V7a2.5 2.5 0 0 1 4.8-1.2')],
  shrink: [p(rectPath(3, 3, 18, 18, 1.5), { dash: '2.5 2' }), p(rectPath(3, 13, 8, 8, 1.5)), p('M19 5 12.5 11.5M12.5 6.5v5h5')],
  enlarge: [p(rectPath(3, 3, 18, 18, 1.5)), p(rectPath(3, 13, 8, 8, 1.5), { dash: '2.5 2' }), p('M12.5 11.5 19 5M14 5h5v5')],
  // 再配置
  limitVertical: [p('M12 3v18M12 3 9 6M12 3l3 3M12 21l-3-3M12 21l3-3')],
  limitHorizontal: [p('M3 12h18M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3')],
  pivotOrigin: [p(circlePath(12, 12, 3.5)), p('M12 2v4M12 18v4M2 12h4M18 12h4')],
  pivotTop: [...PIVOT_CUBE, p('M12 6V1.5M12 1.5 9.8 3.7M12 1.5 14.2 3.7', { cls: 'axis-z' })],
  pivotBottom: [...PIVOT_CUBE, p('M12 1.5V6M12 6 9.8 3.8M12 6l2.2-2.2', { cls: 'axis-z' })],
  pivotPosX: [...PIVOT_CUBE, p('M6.5 3.5h11M17.5 3.5l-2.2-2M17.5 3.5l-2.2 2', { cls: 'axis-x' })],
  pivotNegX: [...PIVOT_CUBE, p('M17.5 3.5h-11M6.5 3.5l2.2-2M6.5 3.5l2.2 2', { cls: 'axis-x' })],
  pivotPosY: [...PIVOT_CUBE, p('M7 6.5 16.5 1.5M16.5 1.5l-3.6.2M16.5 1.5l-.6 3.4', { cls: 'axis-y' })],
  pivotNegY: [...PIVOT_CUBE, p('M17 1.5 7.5 6.5M7.5 6.5l3.6-.2M7.5 6.5l.6-3.4', { cls: 'axis-y' })],
  level: [p(rectPath(3, 10, 18, 5, 1.5)), p('M10 10v5M14 10v5')],
  alignFace: [p('M5 3v18'), p(rectPath(13, 8, 8, 8, 1)), p('M13 12H7M9 10l-2 2 2 2')],
  // 下の段
  baseRestore: [p('M4 10h10a5 5 0 1 1 0 10h-5'), p('M8 6l-4 4 4 4')],
  baseSet: [p('M6 21V4'), p('M6 5h11l-2.5 4L17 13H6')],
  edges: [p('M12 2.5 20 7v10l-8 4.5L4 17V7l8-4.5Z'), p('M4 7l8 4.5L20 7M12 11.5V21.5')],
  bbox: [p('M4 4h4M10 4h4M16 4h4M4 4v4M4 10v4M4 16v4M20 4v4M20 10v4M20 16v4M4 20h4M10 20h4M16 20h4')],
  // 3D 表示のメニュー(2026-11-07): 立方体 + 右下の「+」、本棚
  addModel: [p('M10 3.6l6.5 3.7v7.4L10 18.4l-6.5-3.7V7.3z'), p('M10 11l6.5-3.7M10 11v7.4M10 11L3.5 7.3'), p('M16.5 17.5h5.5M19.25 14.75v5.5')],
  library: [p(rectPath(3.5, 4, 3.5, 16, 0.5)), p(rectPath(9, 4, 3.5, 16, 0.5)), p('M14.2 5.2l3.3-.9 4 15-3.3.9z')],
  // 描画(詳細設計 §69.9): 多角形 + 「+」、矩形 + 「+」、多角形 + 鉛筆。
  drawPolygon: [p('M3.5 9.5 9 4.5l7.5 2.5-1 8L8 18Z'), p('M16.5 18.5h5.5M19.25 15.75v5.5')],
  drawRect: [p(rectPath(3.5, 5, 13, 10, 0.5)), p('M16.5 18.5h5.5M19.25 15.75v5.5')],
  drawEdit: [p('M3.5 9.5 8.5 5l6 2-1 6L7 16Z'), p('M12 21h3l7-7-3-3-7 7v3Z')],
  // スペースクリア(詳細設計 §62.20・§62.22。MM pc-hide-volume-icons.ts): 3D 表示のメニューの項目(点の入った箱に斜線)、
  // 操作のモードの形状編集(不等辺の四角形と 4 隅の小さな四角)・属性編集(書類の枠と 3 行の点と線)、領域をポリゴンにする(五角形)
  clearSpace: [p('M5 9l4-3h10v9l-4 3H5Z'), p('M5 9h10v9M15 9l4-3'), p(circlePath(8, 13, 0.9)), p(circlePath(11, 14, 0.9)), p(circlePath(9.5, 16, 0.9)), p('M3 3L21 21')],
  shapeEdit: [p('M7 6.5 17 4.5M19.3 6.6 19.5 15.7M17.4 17.8 7 18.9M5 16.9 5 8.5'), p(rectPath(3, 4.5, 4, 4, 0)), p(rectPath(17, 2.6, 4, 4, 0)), p(rectPath(17.5, 15.7, 4, 4, 0)), p(rectPath(3, 16.9, 4, 4, 0))],
  attributesEdit: [p(rectPath(5, 3, 14, 18, 2)), p(circlePath(8.5, 8, 0.9)), p(circlePath(8.5, 12, 0.9)), p(circlePath(8.5, 16, 0.9)), p('M11 8h5M11 12h5M11 16h5')],
  convertPolygon: [p('M12 3.5l8.5 6.2-3.2 10H6.7l-3.2-10Z')],
  transparent: [p(rectPath(4, 4, 16, 16, 2)), p('M4 9h16M4 14h16M9 4v16M14 4v16', { opacity: 0.5 })],
  disp: [p(rectPath(8, 8, 12, 12, 1.5)), p('M16 4H5.5A1.5 1.5 0 0 0 4 5.5V16')],
} as const satisfies Record<string, readonly IconShape[]>;

export type M3dIconName = keyof typeof M3D_ICONS;

/** 線幅が 1.8 でないアイコン(MM のテンプレートの stroke-width)。 */
export const M3D_ICON_STROKE: Partial<Record<M3dIconName, number>> = { shrink: 1.6, enlarge: 1.6, info: 2, close: 2 };

/** 線の端と角を丸めるアイコン(MM `ribbon/ribbon-icon.ts` の写しは stroke-linecap / stroke-linejoin が round)。 */
export const M3D_ICON_ROUND: ReadonlySet<M3dIconName> = new Set<M3dIconName>(['move', 'rotate', 'scale', 'relocate', 'coordSite', 'coordObject', 'play', 'collisionAuto']);

// ---- 再配置(MM CadSceneService の relocation*) ----

/** 再配置の既定(MM と同じ垂直・原点)。 */
export const DEFAULT_RELOCATION: RelocationSettings = { limit: 'vertical', pivot: 'origin', levelHorizontal: false, alignToFace: false };

/** 移動制限ごとに出す基準点(MM `visiblePivotIds`)。 */
export function visiblePivots(limit: RelocationAxisLimit): readonly RelocationPivot[] {
  return limit === 'horizontal' ? ['origin', 'pos-x', 'neg-x', 'pos-y', 'neg-y'] : ['origin', 'top', 'bottom'];
}

export const PIVOT_ICONS: Readonly<Record<RelocationPivot, M3dIconName>> = {
  origin: 'pivotOrigin',
  top: 'pivotTop',
  bottom: 'pivotBottom',
  'pos-x': 'pivotPosX',
  'neg-x': 'pivotNegX',
  'pos-y': 'pivotPosY',
  'neg-y': 'pivotNegY',
};

export const PIVOT_LABEL_KEYS: Readonly<Record<RelocationPivot, string>> = {
  origin: 'model3d.ops.pivotValue.origin',
  top: 'model3d.ops.pivotValue.top',
  bottom: 'model3d.ops.pivotValue.bottom',
  'pos-x': 'model3d.ops.pivotValue.posx',
  'neg-x': 'model3d.ops.pivotValue.negx',
  'pos-y': 'model3d.ops.pivotValue.posy',
  'neg-y': 'model3d.ops.pivotValue.negy',
};

export type RelocationAction = { readonly limit: RelocationAxisLimit } | { readonly pivot: RelocationPivot } | { readonly toggle: 'level' | 'align' };

/** 再配置の設定を 1 つの操作で進める。移動制限を替えたら基準点を原点へ戻し、同じ制限なら同じ物を返す(MM `setRelocationAxisLimit`)。 */
export function nextRelocation(current: RelocationSettings, action: RelocationAction): RelocationSettings {
  if ('limit' in action) return current.limit === action.limit ? current : { ...current, limit: action.limit, pivot: 'origin' };
  if ('pivot' in action) return current.pivot === action.pivot ? current : { ...current, pivot: action.pivot };
  return action.toggle === 'level' ? { ...current, levelHorizontal: !current.levelHorizontal } : { ...current, alignToFace: !current.alignToFace };
}

// ---- 操作パネル ----

export const MOVE_PRESETS: readonly { readonly mm: number; readonly label: string }[] = [
  { mm: 1, label: '1mm' },
  { mm: 10, label: '1cm' },
  { mm: 100, label: '10cm' },
];
export const ROTATE_PRESETS: readonly number[] = [10, 1, 0.1];
export const SCALE_FACTOR_PRESETS: readonly number[] = [2, 10, 1000];
/** 倍率の欄の初期値(MM `scaleFactor`)。 */
export const DEFAULT_SCALE_FACTOR = 1.1;
/** 基準設定・基準に戻すの知らせを出す時間(MM と同じ 3 秒)。 */
export const BASE_NOTICE_MS = 3000;

export const MODE_ICONS: Readonly<Record<OperationMode, M3dIconName>> = { move: 'move', rotate: 'rotate', scale: 'scale', relocate: 'relocate', deform: 'deform', collision: 'collision' };

/** 操作モードのショートカットの並び(固定の 4 つ → 変形(可動モデルのときだけ)→ 干渉チェック。MM `modeShortcuts`)。 */
export function modeShortcuts(movable: boolean): readonly OperationMode[] {
  return movable ? ['move', 'rotate', 'scale', 'relocate', 'deform', 'collision'] : ['move', 'rotate', 'scale', 'relocate', 'collision'];
}

/** 座標系が効くのは移動・回転だけで、ほかは OBJECT に固定(MM `effectiveCoordinate`)。 */
export function effectiveSpace(mode: OperationMode, space: CoordinateSpace): CoordinateSpace {
  return mode === 'move' || mode === 'rotate' ? space : 'object';
}

/** 基準変位の表示の文字(MM `CadModelPanelBase.displacement`)。 */
export interface BaselineDisplacement {
  readonly move: string;
  readonly rotate: string;
  readonly scale: string;
}

const DISPLACEMENT_EPSILON = 1e-3;
const toQ = (q: ModelTransform['quaternion']): Quaternion => new Quaternion(q.x, q.y, q.z, q.w);

/**
 * 基準からの変位。OBJECT 座標では移動を基準の姿勢の軸の成分にし、回転を基準⁻¹ · 今にする。サイト座標では移動をサイトの軸の成分にし、回転を今 · 基準⁻¹ にする。
 * 移動・回転・スケールの差がどれも 0.001 未満なら null。
 */
export function baselineDisplacement(base: ModelTransform, current: ModelTransform, coordinate: CoordinateSpace): BaselineDisplacement | null {
  const move = new Vector3(current.position.x - base.position.x, current.position.y - base.position.y, current.position.z - base.position.z);
  const baseQ = toQ(base.quaternion);
  const curQ = toQ(current.quaternion);
  let euler: Euler;
  if (coordinate === 'object') {
    const inv = baseQ.clone().invert();
    move.applyQuaternion(inv);
    euler = new Euler().setFromQuaternion(inv.multiply(curQ), 'XYZ');
  } else {
    euler = new Euler().setFromQuaternion(curQ.clone().multiply(baseQ.clone().invert()), 'XYZ');
  }
  const rot = { x: MathUtils.radToDeg(euler.x), y: MathUtils.radToDeg(euler.y), z: MathUtils.radToDeg(euler.z) };
  const zero =
    [move.x, move.y, move.z, rot.x, rot.y, rot.z].every((v) => Math.abs(v) < DISPLACEMENT_EPSILON) &&
    (['x', 'y', 'z'] as const).every((a) => Math.abs(current.scale[a] - base.scale[a]) < DISPLACEMENT_EPSILON);
  if (zero) return null;
  const fixed = (v: number, digits: number): string => (Math.abs(v) < 0.5 * 10 ** -digits ? 0 : v).toFixed(digits);
  return {
    move: `${fixed(move.x, 3)}, ${fixed(move.y, 3)}, ${fixed(move.z, 3)}`,
    rotate: `${fixed(rot.x, 1)}, ${fixed(rot.y, 1)}, ${fixed(rot.z, 1)}`,
    scale: `${current.scale.x.toFixed(1)}, ${current.scale.y.toFixed(1)}, ${current.scale.z.toFixed(1)}`,
  };
}
