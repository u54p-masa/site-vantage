// CloudView の見せているノードの組み立て(詳細設計 §13.5.2・§12.12.2・§18.5.5・§74.4.4)。cloud-view.ts を 1,000 行に収めるため、
// drawnNodes・cullNodes・drawnNodeEntries が共有する「見せているノードを選んで箱を求める」所と、DrawnNode の形を作る所をここに置く。
import type { Group, Points } from 'three';
import { nodeBox, type Box3 } from '../../shared/node-box.ts';
import type { CullNode } from './dollhouse-cull.ts';
import type { DrawnNode } from './pick.ts';

/** 見せているノード 1 つ(データセット・ノードの名前・点・データセットの Group・ノードの箱)。 */
export interface ShownNode {
  readonly dataset: number;
  readonly name: string;
  readonly points: Points;
  readonly group: Group;
  readonly box: Box3;
}

/** 載っているノード(鍵は「データセット/名前」)のうち、見せていて、木と Group があり Group が見えているもの。 */
export function* shownNodes(nodes: Iterable<{ readonly key: string; readonly value: Points }>, trees: ReadonlyMap<number, { readonly rootBox: Box3 }>, groups: ReadonlyMap<number, Group>): Generator<ShownNode> {
  for (const n of nodes) {
    if (!n.value.visible) continue;
    const slash = n.key.indexOf('/');
    const dataset = Number(n.key.slice(0, slash));
    const tree = trees.get(dataset);
    const group = groups.get(dataset);
    if (tree === undefined || group === undefined || !group.visible) continue;
    const name = n.key.slice(slash + 1);
    yield { dataset, name, points: n.value, group, box: nodeBox(tree.rootBox, name) };
  }
}

/** 見せているノードの DrawnNode(配列は写さず参照を渡す)。法線の属性は withNormals のときだけ添える(無ければ null)。 */
function drawnNodeOf(s: ShownNode, withNormals: boolean): DrawnNode {
  const geometry = s.points.geometry;
  const position = geometry.getAttribute('position');
  const base = { transform: s.group.matrix.elements, min: s.box.min, box: s.box, count: position.count, positions: position.array as Float32Array, colors: geometry.getAttribute('color').array };
  if (!withNormals) return base;
  const normal = geometry.getAttribute('normal');
  return { ...base, normals: normal === undefined ? null : (normal.array as Int8Array) };
}

/** 計測と拾う所の DrawnNode(法線つき)。drops は重なりの整理の印(入で印のあるノードだけ。null なら添えない。§74.4.4)。 */
export function drawnNode(s: ShownNode, drops: Uint8Array | null): DrawnNode {
  const node = drawnNodeOf(s, true);
  return drops === null ? node : { ...node, drops };
}

/** ドールハウスの試験の口の CullNode(法線つき。重なりの整理の印は添えない)。 */
export const cullNode = (s: ShownNode): CullNode => drawnNodeOf(s, true) as CullNode;

/** 部材の残差の色の、データセットとノードの名前つきの DrawnNode(法線なし)。 */
export const drawnNodeEntry = (s: ShownNode): { readonly dataset: number; readonly name: string; readonly node: DrawnNode } => ({ dataset: s.dataset, name: s.name, node: drawnNodeOf(s, false) });
