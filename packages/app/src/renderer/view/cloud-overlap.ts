// 重なりの整理のレンダラの側(詳細設計 §74.4)。勝ちの表と格子(OverlapJudge)を引いて点ごとの印(1 点 1 バイト。OVERLAP_MARK)を求め、
// 点の属性 svOverlap に置く。頂点のシェーダ(cloud-material.ts)は共有の uOverlapOn が真のとき、負けの点を描かず勝ちの点を 1.5 倍で描く。
// bundle-editor の src/renderer/view/cloud-overlap.ts(属性の名前 aOverlap・GLSL・倍率)と src/reader/overlap-marks.ts(overlapNodeMarks の式)を移した。
// 印は読み取り側でなくレンダラで付ける(設計 §5.12)。ノードの位置(箱の最小の角からの float32)にノードの隅を足し、データセットの行列でサイト座標へ移す
// (マスクの点群のプレビューの cloudMaskAttribute と同じ材料)。付け外しと描画ごとの区切りは cloud-mask-preview.ts の形を属性の名前と鍵を替えて使う。
import type { IUniform, Points } from 'three';
import type { AffineMatrix12 } from '../../shared/bridge-api.ts';
import type { Vec3 } from '../../shared/node-box.ts';
import { OVERLAP_MARK, overlapCell, overlapHeightSlot, overlapNearMask, type OverlapGrid } from '../../shared/overlap-grid.ts';
import type { WinnerTable } from '../../shared/overlap-table.ts';
import { detachNodeMarks, disposeNodeMarks, setNodeMarks, siteTransform, syncMarkedNodes, type NodeMarkKeys } from './cloud-mask-preview.ts';

/** 点を判定する材料(§74.4.1)。表は main から引いた wire から new WinnerTable で作る(レンダラは表を作る build を呼ばない。§74.1.2)。表が無いときは judge を null にする。 */
export interface OverlapJudge {
  /** 表の世代(ノードに当てた印の世代と比べる)。 */
  readonly generation: number;
  readonly grid: OverlapGrid;
  readonly table: WinnerTable;
}

/** 印の点の属性の名前(Uint8Array × 点の数、項目 1、正規化しない。0 なし・1 勝ち・2 負け)。 */
export const OVERLAP_ATTRIBUTE = 'svOverlap';
/** 入の間、負けの点のある升で勝ちの点を描く大きさの倍率(bundle-editor の実画面で決めた値)。 */
export const OVERLAP_WINNER_POINT_SCALE = 1.5;
/** 1 回の描画の前に印を当てる点の数の上限(svMask と同じ区切り。§74.4.3)。 */
export const OVERLAP_SYNC_POINTS_PER_FRAME = 1_000_000;

/** 頂点のシェーダの宣言と判定(§74.4.2)。切(uOverlapOn が偽)では印を見ない。属性の無いノードは材質の既定 0(なし)。 */
export const OVERLAP_GLSL = `
uniform bool uOverlapOn;
attribute float ${OVERLAP_ATTRIBUTE};
bool overlapDrops() {
  return uOverlapOn && ${OVERLAP_ATTRIBUTE} > ${(OVERLAP_MARK.winner + 0.5).toFixed(1)};
}
float overlapPointScale() {
  return (uOverlapOn && ${OVERLAP_ATTRIBUTE} > ${(OVERLAP_MARK.none + 0.5).toFixed(1)} && ${OVERLAP_ATTRIBUTE} < ${(OVERLAP_MARK.winner + 0.5).toFixed(1)}) ? ${OVERLAP_WINNER_POINT_SCALE.toFixed(2)} : 1.0;
}
`;

/**
 * ノードの点ごとの印(§74.4.1)。サイト座標 = matrix ×(positions[i] + nodeMin)を倍精度で求め、bundle-editor の overlapNodeMarks と同じ判定をする:
 * 升の勝ちが datasetId なら勝ち、別のデータセットが勝つ升で、残す格子でなく、勝ちの点が近い高さ(約 ±0.5 m)にあれば負け、ほかはなし。
 * 表の勝ちの値は「データセットの位置 + 1」で datasetId と同じ。表が空・全部なしなら null。
 */
export function overlapPointMarks(judge: OverlapJudge, datasetId: number, matrix: AffineMatrix12, positions: ArrayLike<number>, nodeMin: Vec3): Uint8Array | null {
  const { table, grid } = judge;
  if (table.size === 0) return null;
  const { rotation: r, translation: t } = siteTransform(matrix);
  const position = datasetId - 1;
  const count = Math.floor(positions.length / 3);
  const marks = new Uint8Array(count);
  let any = false;
  for (let i = 0; i < count; i++) {
    const x = (positions[i * 3] as number) + nodeMin[0];
    const y = (positions[i * 3 + 1] as number) + nodeMin[1];
    const z = (positions[i * 3 + 2] as number) + nodeMin[2];
    const siteZ = r[6] * x + r[7] * y + r[8] * z + t[2];
    const cell = overlapCell(grid, r[0] * x + r[1] * y + r[2] * z + t[0], r[3] * x + r[4] * y + r[5] * z + t[1], siteZ);
    if (cell < 0) continue;
    const winner = table.get(cell);
    if (winner === 0) continue;
    if (winner === datasetId) marks[i] = OVERLAP_MARK.winner;
    else if (table.keeps(position, cell)) continue;
    // 勝ちの点が近い高さに無ければ、別の面なので消さない。
    else if ((table.heightsAt(cell) & overlapNearMask(overlapHeightSlot(grid, siteZ))) === 0) continue;
    else marks[i] = OVERLAP_MARK.drop;
    any = true;
  }
  return any ? marks : null;
}

const OVERLAP_KEYS: NodeMarkKeys = { attribute: OVERLAP_ATTRIBUTE, generation: 'svOverlapGeneration', kept: 'svOverlap' };

/** 見えているノードのうち世代 generation の印が済んでいないものを、点の数の和が perFrame に届くまで sync で当てる。まだ残っていれば真(§74.4.3)。 */
export function syncOverlapNodes<N extends { readonly points: number; readonly value: Points }>(nodes: Iterable<N>, generation: number, perFrame: number, sync: (node: N) => void): boolean {
  return syncMarkedNodes(OVERLAP_KEYS, nodes, generation, perFrame, sync);
}

/**
 * ノードに judge の世代の印を当てる(済んでいれば何もしない。§74.4.3)。place はデータセットの id・ノードの隅(データセットの座標)・データセットの行列
 * (データセットが無ければ null)。どの点もなしなら属性を外す。属性はノードごとに 1 つを使い直す。
 */
export function syncNodeOverlap(points: Points, judge: OverlapJudge, place: { readonly datasetId: number; readonly min: Vec3; readonly matrix: AffineMatrix12 } | null): void {
  if (points.userData[OVERLAP_KEYS.generation] === judge.generation) return;
  const position = points.geometry.getAttribute('position');
  const marks = place === null || position === undefined ? null : overlapPointMarks(judge, place.datasetId, place.matrix, position.array, place.min);
  setNodeMarks(points, OVERLAP_KEYS, marks, 1, false, judge.generation);
}

/** ノードの印を外し、世代を忘れる(属性は userData に残す。表が無くなったとき)。 */
export const detachNodeOverlap = (points: Points): void => detachNodeMarks(points, OVERLAP_KEYS);

/** ノードを捨てる前に呼ぶ: 外してある印の属性を形に戻し、geometry.dispose() で GPU の写しも一緒に捨てさせる。 */
export const disposeNodeOverlap = (points: Points): void => disposeNodeMarks(points, OVERLAP_KEYS);

/** ノードに今付いている印(拾う所が負けの点を飛ばす。§74.4.4)。付いていなければ null。 */
export function nodeOverlapDrops(points: Points): Uint8Array | null {
  const attr = points.geometry.getAttribute(OVERLAP_ATTRIBUTE);
  return attr === undefined ? null : (attr.array as Uint8Array);
}

/** ノードに今付いている印の数(試験の口の overlapStats。§74.4.3)。marked は勝ちと負けの点の数、dropped は負けの点の数。 */
export function countOverlapMarks(nodes: Iterable<Points>): { marked: number; dropped: number } {
  let marked = 0;
  let dropped = 0;
  for (const p of nodes) {
    for (const m of nodeOverlapDrops(p) ?? []) {
      if (m !== OVERLAP_MARK.none) marked++;
      if (m === OVERLAP_MARK.drop) dropped++;
    }
  }
  return { marked, dropped };
}

/** ノードの置き場(データセットの id・ノードの隅・データセットの行列。データセットが無ければ null)。 */
export type OverlapPlace = { readonly datasetId: number; readonly min: Vec3; readonly matrix: AffineMatrix12 } | null;

/**
 * CloudView の重なりの整理の状態(§74.4.3。cloud-view.ts を 1,000 行に収めるためここに置き、CloudView は口と呼び出しだけを持つ)。
 * 表(judge)・入切(共有の uOverlapOn)と、今の世代でない見えているノードがあるかもしれない印(stale)を持つ。新しい表では前の印を外さず、
 * 入の間だけ当てる(切の間は印を作らない)。表が無くなったら全ノードの印を外す。
 */
export class OverlapMarker {
  #judge: OverlapJudge | null = null;
  #stale = false;
  readonly #on: IUniform<boolean>;
  readonly #perFrame: number;

  constructor(on: IUniform<boolean>, perFrame: number) {
    this.#on = on;
    this.#perFrame = perFrame;
  }

  /** 入で表があるか(印を当て、拾う所に印を渡し、数える)。 */
  get applied(): boolean {
    return this.#judge !== null && this.#on.value;
  }

  /** 表を替える。null なら nodes の印を全部外す。 */
  setJudge(judge: OverlapJudge | null, nodes: Iterable<Points>): void {
    this.#judge = judge;
    this.#stale = judge !== null;
    if (judge === null) for (const p of nodes) detachNodeOverlap(p);
  }

  /** 入切を共有の uniform へ書く。入にすると今の世代でない見えているノードを当て直す。 */
  setOn(on: boolean): void {
    this.#on.value = on;
    if (on) this.touch();
  }

  /** 見えているノードが変わった(次の描画の前に当てる)。 */
  touch(): void {
    if (this.#judge !== null) this.#stale = true;
  }

  /** 入の間、見えているノードのうち今の世代の印が済んでいないものを点の上限まで当てる。まだ残っていれば真。 */
  step<N extends { readonly key: string; readonly points: number; readonly value: Points }>(nodes: Iterable<N>, placeOf: (key: string) => OverlapPlace): boolean {
    if (!this.applied || !this.#stale) return false;
    const judge = this.#judge!;
    return (this.#stale = syncOverlapNodes(nodes, judge.generation, this.#perFrame, (n) => syncNodeOverlap(n.value, judge, placeOf(n.key))));
  }

  /** 入の間、ノード 1 つに今の世代の印を当てる(見せる前のノード)。 */
  sync(points: Points, place: OverlapPlace): void {
    if (this.applied) syncNodeOverlap(points, this.#judge!, place);
  }

  /** 拾う所に渡す印(入で印のあるノードだけ)。 */
  drops(points: Points): Uint8Array | null {
    return this.applied ? nodeOverlapDrops(points) : null;
  }

  /** 見えているノード nodes の印の数(入で表が無ければ 0)。 */
  stats(nodes: Iterable<Points>): { applied: boolean; marked: number; dropped: number } {
    const applied = this.applied;
    return { applied, ...(applied ? countOverlapMarks(nodes) : { marked: 0, dropped: 0 }) };
  }
}
