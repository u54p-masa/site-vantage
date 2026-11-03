// load-corrections.ts・origin-correction.ts と、補正の段への当て方(model3d-layer.ts の applyResolvedLoadCorrections。詳細設計 §14.6.1)。
import { describe, expect, it } from 'vitest';
import { Box3, BoxGeometry, Group, Mesh, MeshBasicMaterial, Vector3 } from 'three';
import { resolveLoadCorrections, toLoadCorrectionAttributes, type ResolvedLoadCorrections } from '../../../../src/renderer/view/model3d/load-corrections.ts';
import { normalizeOriginCorrection, type OriginCorrection } from '../../../../src/renderer/view/model3d/origin-correction.ts';
import { applyResolvedLoadCorrections } from '../../../../src/renderer/view/model3d/model3d-layer.ts';

/** 箱 (min..max) のメッシュを子に持つ補正の段。 */
function correctionWithBox(min: [number, number, number], max: [number, number, number]): Group {
  const size = new Vector3(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
  const geometry = new BoxGeometry(size.x, size.y, size.z);
  geometry.translate((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2);
  const correction = new Group();
  correction.add(new Mesh(geometry, new MeshBasicMaterial()));
  return correction;
}

/** 補正の段の行列を当てた後の箱(段の親の座標系)。 */
function boxAfter(correction: Group, corrections: ResolvedLoadCorrections): [number[], number[]] {
  applyResolvedLoadCorrections(correction, corrections);
  correction.updateMatrixWorld(true);
  const box = new Box3().setFromObject(correction, true);
  const round = (v: Vector3) => v.toArray().map((n) => Math.round(n * 1e9) / 1e9 + 0);
  return [round(box.min), round(box.max)];
}

const corr = (originCorrection: OriginCorrection, up: 'y-up' | 'none' = 'none', leftToRight = false): ResolvedLoadCorrections => ({ leftToRight, upCorrection: up, originCorrection });

describe('load-corrections', () => {
  it('UT-1491 読み込みの補正(X 軸の反転・Y-up→Z-up・原点補正の 4 値)', () => {
    // 原点補正の 4 値(none・center・min・bottom-center)
    expect(boxAfter(correctionWithBox([0, 0, 0], [2, 4, 6]), corr('none'))).toEqual([[0, 0, 0], [2, 4, 6]]);
    expect(boxAfter(correctionWithBox([0, 0, 0], [2, 4, 6]), corr('center'))).toEqual([[-1, -2, -3], [1, 2, 3]]);
    expect(boxAfter(correctionWithBox([0, 0, 0], [2, 4, 6]), corr('smallest-xyz'))).toEqual([[0, 0, 0], [2, 4, 6]]);
    expect(boxAfter(correctionWithBox([0, 0, 0], [2, 4, 6]), corr('bottom-center'))).toEqual([[-1, -2, 0], [1, 2, 6]]);
    // 原点から外れた箱でも min は最小点を原点へ、none は元のまま
    expect(boxAfter(correctionWithBox([1, 2, 3], [3, 6, 9]), corr('smallest-xyz'))).toEqual([[0, 0, 0], [2, 4, 6]]);
    expect(boxAfter(correctionWithBox([1, 2, 3], [3, 6, 9]), corr('none'))).toEqual([[1, 2, 3], [3, 6, 9]]);
    // 選択の値 min は属性 smallest-xyz に、知らない値は center に落ちる
    expect(normalizeOriginCorrection('smallest-xyz')).toBe('smallest-xyz');
    expect(normalizeOriginCorrection('min')).toBe('center');
    // Y-up→Z-up は Y の上を Z の上へ回す(X 軸まわり +90°: (x, y, z) → (x, −z, y))
    expect(boxAfter(correctionWithBox([0, 0, 0], [2, 4, 6]), corr('none', 'y-up'))).toEqual([[0, -6, 0], [2, 0, 4]]);
    // 回した後の姿勢の箱で原点を寄せる
    expect(boxAfter(correctionWithBox([0, 0, 0], [2, 4, 6]), corr('bottom-center', 'y-up'))).toEqual([[-1, -3, 0], [1, 3, 4]]);
    // X 軸の反転
    expect(boxAfter(correctionWithBox([0, 0, 0], [2, 4, 6]), corr('none', 'none', true))).toEqual([[-2, 0, 0], [0, 4, 6]]);
    // 当て直しは重ならない(段を既定へ戻してから当てる)
    const again = correctionWithBox([0, 0, 0], [2, 4, 6]);
    boxAfter(again, corr('center', 'y-up', true));
    expect(boxAfter(again, corr('none'))).toEqual([[0, 0, 0], [2, 4, 6]]);
    // 属性からの解決: 3 属性が無い記録は形式の既定(IFC・STEP・DAE は y-up)で原点は none
    expect(resolveLoadCorrections({}, 'a.ifc')).toEqual({ leftToRight: false, upCorrection: 'y-up', originCorrection: 'none' });
    expect(resolveLoadCorrections({}, 'a.glb')).toEqual({ leftToRight: false, upCorrection: 'none', originCorrection: 'none' });
    const c = corr('bottom-center', 'y-up', true);
    expect(resolveLoadCorrections(toLoadCorrectionAttributes(c), 'a.glb')).toEqual(c);
  });
});
