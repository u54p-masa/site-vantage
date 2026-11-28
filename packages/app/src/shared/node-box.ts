// ノードの箱(詳細設計 §5.6)。根は metadata.json の boundingBox、子は親を各軸で半分にし、
// 子の番号のビット 2 が x、ビット 1 が y、ビット 0 が z の上半分(mmview2 の deriveChildBoundingBox と同じ)。

export type Vec3 = readonly [number, number, number];

export interface Box3 {
  readonly min: Vec3;
  readonly max: Vec3;
}

/** 子の箱。 */
export function childBox(box: Box3, child: number): Box3 {
  const min = [...box.min] as [number, number, number];
  const max = [...box.max] as [number, number, number];
  for (let axis = 0; axis < 3; axis++) {
    const mid = (box.min[axis]! + box.max[axis]!) / 2;
    if ((child >> (2 - axis)) & 1) min[axis] = mid;
    else max[axis] = mid;
  }
  return { min, max };
}

/** ノード名("r" + 子の番号の並び)の箱。 */
export function nodeBox(root: Box3, name: string): Box3 {
  let box = root;
  for (const ch of name.slice(1)) box = childBox(box, Number(ch));
  return box;
}
