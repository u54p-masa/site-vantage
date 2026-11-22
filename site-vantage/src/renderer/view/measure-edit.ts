// 計測の編集の純関数(詳細設計 §13.18、規則の正は機能設計 §12.18)。全体の移動・水平の回転、複製、色、フォルダの並び、補助平面の形。
// 点はサイト座標(倍精度)のまま動かし、値は持たない(点から求め直す)。
import { MEASURE_LIMITS, type MeasureKind, type MeasurePoint, type Measurement, nameLength, planeOf, shapeOf } from '../../shared/measure.ts';
import { verticalNormal } from './measure-plane.ts';

/** 色を当てていない計測の色(既定の橙。機能設計 §12.18.3)。 */
export const MEASURE_DEFAULT_COLOR = '#f57c00';

/** 色の候補(機能設計 §12.18.3)。選んだ計測の青(#1a73e8)と既定の橙(#f57c00)に近い色は入れない。 */
export const MEASURE_COLORS: readonly string[] = ['#e53935', '#8e24aa', '#43a047', '#00897b', '#6d4c41', '#d81b60', '#c0ca33', '#5e35b1'];

/** 補助平面の一辺の半分(m)と、鉛直の面の線の外へ伸ばす長さ(m)。 */
export const HELPER_PLANE_HALF_M = 2;

/** 点の重心(ギズモの原点・回転の中心)。 */
export function measureCenter(points: readonly MeasurePoint[]): MeasurePoint {
  const n = points.length;
  if (n === 0) return [0, 0, 0];
  let x = 0;
  let y = 0;
  let z = 0;
  for (const p of points) {
    x += p[0];
    y += p[1];
    z += p[2];
  }
  return [x / n, y / n, z / n];
}

/** 全部の点を d だけ動かす(形と面はそのまま)。 */
export function translateMeasurement(m: Measurement, d: MeasurePoint): Measurement {
  if (d[0] === 0 && d[1] === 0 && d[2] === 0) return m;
  return { ...m, points: m.points.map((p) => [p[0] + d[0], p[1] + d[1], p[2] + d[2]] as const) };
}

/** 全部の点を、center を通る鉛直の軸のまわりに rad だけ回す(上から見て反時計回りが正。高さは変えないので横・縦の種類の面は保たれる)。 */
export function rotateMeasurement(m: Measurement, center: MeasurePoint, rad: number): Measurement {
  if (rad === 0) return m;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return {
    ...m,
    points: m.points.map((p) => {
      const dx = p[0] - center[0];
      const dy = p[1] - center[1];
      return [center[0] + dx * c - dy * s, center[1] + dx * s + dy * c, p[2]] as const;
    }),
  };
}

/** 座標が上限(MEASURE_LIMITS.coordinate)の中か(動かした・貼った計測を保存できるか)。 */
export function withinLimits(m: Measurement): boolean {
  return m.points.every((p) => p.every((c) => Number.isFinite(c) && Math.abs(c) <= MEASURE_LIMITS.coordinate));
}

/**
 * 複製(Ctrl+V。機能設計 §12.18.2): 新しい id・名前・時刻で、表示を入れた写しを作る。色・説明・フォルダ・帯の幅は写す。
 * at があれば 1 点目がその点に来るよう全体を動かし、無ければ元と同じ位置に置く。
 */
export function duplicateMeasurement(m: Measurement, fresh: { readonly id: string; readonly name: string; readonly createdAt: number }, at: MeasurePoint | null): Measurement {
  const copy: Measurement = { ...m, id: fresh.id, name: fresh.name, createdAt: fresh.createdAt, visible: true };
  const first = m.points[0];
  if (at === null || first === undefined) return copy;
  return translateMeasurement(copy, [at[0] - first[0], at[1] - first[1], at[2] - first[2]]);
}

/** 次の色(スポイト): 今の色と違う候補から random() で 1 つ選ぶ。random は [0, 1) を返す。 */
export function nextColor(current: string | undefined, random: () => number): string {
  const pool = MEASURE_COLORS.filter((c) => c !== current);
  const i = Math.min(pool.length - 1, Math.floor(random() * pool.length));
  return pool[Math.max(0, i)]!;
}

/** 説明の入力を確かめる(前後の空白を落とし、空なら説明なし = null、上限を超えたら undefined で取りやめ)。 */
export function normalizeNote(input: string): string | null | undefined {
  const note = input.trim();
  if (note === '') return null;
  return nameLength(note) > MEASURE_LIMITS.noteLength ? undefined : note;
}

/** フォルダの入力を確かめる(前後の空白を落とし、空ならフォルダから出す = null、上限を超えたら undefined で取りやめ)。 */
export function normalizeFolder(input: string): string | null | undefined {
  const folder = input.trim();
  if (folder === '') return null;
  return nameLength(folder) > MEASURE_LIMITS.folderLength ? undefined : folder;
}

/** 一覧の組(フォルダに入れない計測の組は folder が null)。 */
export interface MeasureGroup {
  readonly folder: string | null;
  readonly items: readonly Measurement[];
}

/** 一覧の並び(機能設計 §12.18.4): フォルダに入れない計測を作った順に先へ、その後にフォルダを名前の順(ロケールの比較)に、中は作った順。 */
export function groupByFolder(list: readonly Measurement[]): MeasureGroup[] {
  const loose: Measurement[] = [];
  const folders = new Map<string, Measurement[]>();
  for (const m of list) {
    if (m.folder === undefined) loose.push(m);
    else {
      const items = folders.get(m.folder);
      if (items === undefined) folders.set(m.folder, [m]);
      else items.push(m);
    }
  }
  const names = [...folders.keys()].sort((a, b) => a.localeCompare(b));
  return [...(loose.length > 0 ? [{ folder: null, items: loose }] : []), ...names.map((folder) => ({ folder, items: folders.get(folder)! }))];
}

/**
 * 補助平面(機能設計 §12.18.5): 置いている途中の横・縦の種類が点を寄せる面を、4 隅のサイト座標で返す。
 * 横は 1 点目を中心にした一辺 4 m の水平の正方形、縦の多角形・長方形・円形は 1・2 点目を通る鉛直の面の、2 点の外へ 2 m ずつ伸ばし上下 2 m の長方形。
 * 面を決める点がまだ無い・面の無い種類(自由・距離(縦)の線)は null。
 */
export function helperPlane(kind: MeasureKind, points: readonly MeasurePoint[]): readonly MeasurePoint[] | null {
  const plane = planeOf(kind);
  const h = HELPER_PLANE_HALF_M;
  const a = points[0];
  if (plane === 'free' || a === undefined) return null;
  if (plane === 'horizontal') {
    return [
      [a[0] - h, a[1] - h, a[2]],
      [a[0] + h, a[1] - h, a[2]],
      [a[0] + h, a[1] + h, a[2]],
      [a[0] - h, a[1] + h, a[2]],
    ];
  }
  // 距離(縦)は鉛直の線へ寄せるので面を出さない。円形(縦)は中心と円周の 1 点で終わるので、置いている間に面は決まらない。
  if (shapeOf(kind) === 'distance') return null;
  const b = points[1];
  if (b === undefined || verticalNormal(a, b) === null) return null;
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const ux = (b[0] - a[0]) / len;
  const uy = (b[1] - a[1]) / len;
  const s: MeasurePoint = [a[0] - ux * h, a[1] - uy * h, a[2]];
  const e: MeasurePoint = [b[0] + ux * h, b[1] + uy * h, a[2]];
  return [
    [s[0], s[1], a[2] - h],
    [e[0], e[1], a[2] - h],
    [e[0], e[1], a[2] + h],
    [s[0], s[1], a[2] + h],
  ];
}
