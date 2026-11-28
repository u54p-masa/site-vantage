// ノードの点の色の置き換え(詳細設計 §15.10.3、機能設計 §14.5.4)。純関数。元の色の配列は変えず、写しにラベルの色を当てて返す。
// 点の番号は可視性を当てる前のノードの中の並び(indices が null なら点の並びの番号がそのまま元の番号)。
// 描く点の元の番号もラベルの番号の列も昇順なので、突き合わせは 2 つの列を並べて進めるだけで済む(列の和の長さ)。

/** ノードに当たる 1 つのラベル(番号の昇順の列と色)。 */
export interface PaintLayer {
  readonly rgb: readonly [number, number, number];
  readonly indices: Uint32Array;
}

/**
 * colors(r, g, b の繰り返し)の写しに、layers の色を当てて返す。layers は一覧の上のラベルが先で、1 つの点に複数が当たれば先のものを採る。
 * out を渡せばそこへ書く(長さは colors と同じ)。
 */
export function paintNode(colors: Uint8Array, indices: Uint32Array | null, layers: readonly PaintLayer[], out: Uint8Array = new Uint8Array(colors.length)): Uint8Array {
  out.set(colors);
  const points = Math.floor(colors.length / 3);
  if (layers.length === 0 || points === 0) return out;
  const painted = new Uint8Array(points);
  for (const layer of layers) {
    const list = layer.indices;
    if (list.length === 0) continue;
    let j = 0;
    for (let k = 0; k < points && j < list.length; k++) {
      const original = indices === null ? k : indices[k]!;
      while (j < list.length && list[j]! < original) j++;
      if (j < list.length && list[j] === original && painted[k] === 0) {
        painted[k] = 1;
        out[k * 3] = layer.rgb[0];
        out[k * 3 + 1] = layer.rgb[1];
        out[k * 3 + 2] = layer.rgb[2];
      }
    }
  }
  return out;
}
