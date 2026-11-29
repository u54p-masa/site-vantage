// サイト地図(maps-<階>.nvr)の諸元と四分木(bundle-editor の詳細設計 §1.37・§2.8・§2.9)。Node に依らない純粋なファイルで、幾何の入口(geometry.ts)と読むだけの入口(read.ts)の両方から出す。
// ここは何も import しない(幾何の入口から辿れるため。§1.9 の不変条件)。

/** 階のサイト地図の諸元(要約の floors[].siteMap)。nvr のエントリ名は持たない(読み取りプロセスだけが持つ)。 */
export interface SiteMapInfo {
  /** 建物の offset(サイト座標の xy。根のタイルの中心)。 */
  readonly offset: readonly [number, number];
  /** 建物の向き(ラジアン。+x から +y へ回る向きを正)。 */
  readonly orientation: number;
  /** 最も深い段の 1 px の長さ(m)。 */
  readonly pixelSize: number;
  readonly depth: number;
  /** 四分木の 16 進の文字列。 */
  readonly quadtree: string;
  /** 根のタイルの一辺(m)。 */
  readonly tileSize: number;
  /** タイルの一辺(px)。 */
  readonly tileSizePx: number;
  readonly floorId: string;
  /** 四分木のノードの数(nvr のエントリ数と一致する)。 */
  readonly nodeCount: number;
}

/** 四分木のノード(幅優先の順の番号 k が nvr のエントリ k)。 */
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
