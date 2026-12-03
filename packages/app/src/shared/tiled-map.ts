// カラーの地図(IVION の tiled_maps)の四分木(詳細設計 §21.4.9、機能設計 §20.5.5)。main と renderer が同じ定義を読む。
// 読み方は bundle-editor のアプリ(手順 5 で消した)の src/shared/site-map.ts の parseQuadtree を写す。同じ読み方は core の parseQuadtree(@bundle-editor/core/geometry。packages/core/src/site/quadtree.ts)にある。

/** 四分木のノード(幅優先の順の番号 k が .nvr のエントリ k)。 */
export interface QuadNode {
  readonly level: number;
  /** 段の中の列(0 が −x 側)と行(0 が +y 側)。 */
  readonly col: number;
  readonly row: number;
  /** 親の番号(根は null)。 */
  readonly parent: number | null;
  /** 子の番号(ビットの小さい順)。 */
  readonly children: readonly number[];
}

/**
 * quadtree の 16 進を読む。根から幅優先の順に、段が depth 未満のノードが 1 桁ずつ消費する(子の無いノードも 0 の 1 桁を持つ)。
 * 桁の値のビット s が立っていれば、象限 列 = s mod 2・行 = ⌊s / 2⌋ の子がある(1 = 左上・2 = 右上・4 = 左下・8 = 右下)。
 * 桁が足りない・余る・16 進でない文字・depth が 0 以上の整数でなければ null。
 */
export function parseQuadtree(quadtree: string, depth: number): QuadNode[] | null {
  if (!Number.isInteger(depth) || depth < 0 || !/^[0-9a-fA-F]*$/.test(quadtree)) return null;
  const nodes: { level: number; col: number; row: number; parent: number | null; children: number[] }[] = [{ level: 0, col: 0, row: 0, parent: null, children: [] }];
  let digit = 0;
  for (let k = 0; k < nodes.length; k++) {
    const node = nodes[k]!;
    if (node.level >= depth) continue;
    if (digit >= quadtree.length) return null;
    const bits = parseInt(quadtree[digit++]!, 16);
    for (let s = 0; s < 4; s++) {
      if ((bits & (1 << s)) === 0) continue;
      node.children.push(nodes.length);
      nodes.push({ level: node.level + 1, col: node.col * 2 + (s % 2), row: node.row * 2 + Math.floor(s / 2), parent: k, children: [] });
    }
  }
  return digit === quadtree.length ? nodes : null;
}
