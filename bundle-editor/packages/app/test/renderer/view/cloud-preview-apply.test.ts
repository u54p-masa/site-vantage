// renderer/view/cloud-preview-apply.ts のノードごとの当て方(詳細設計 §4.53。test-unit/app-cloud-process-preview.yml の UT-1073)。
// 判定は位置を記録して x で結果を返す偽物(CloudPreviewJudge の judge だけを Pick する)。
import { describe, expect, it } from 'vitest';
import { CLOUD_PREVIEW_CUT, CLOUD_PREVIEW_KEEP, type CloudPreviewJudge, type Vec3 } from '@bundle-editor/core/geometry';
import { PREVIEW_MARK, previewNodeColors } from '../../../src/renderer/view/cloud-preview-apply.ts';

function judgeBy(table: Record<number, number>) {
  const seen: Vec3[] = [];
  const judge: Pick<CloudPreviewJudge, 'judge'> = {
    judge: (p) => {
      seen.push([...p] as unknown as Vec3);
      return table[Math.round(p[0])] ?? CLOUD_PREVIEW_KEEP;
    },
  };
  return { judge, seen };
}

describe('UT-1073 ノードの点を箱の最小の角と site_transform でサイトへ移して判定し、落とす点は印 2、塗る点は印 1 と塗る色、ほかは元の色のままの写しを作る', () => {
  it('UT-1073 1. 3 点(落とす・塗る・そのまま)と回転・並進', () => {
    const positions = new Float32Array([0, 0, 0, 0, 1, 0, 0, 2, 0]);
    const original = new Uint8Array([255, 0, 0, 0, 255, 0, 0, 0, 255]);
    // z 軸まわり +90°(x' = −y)と並進 (10, 0, 5)、箱の最小の角 (1, 0, 0)。サイトの x は 10, 9, 8。
    const { judge, seen } = judgeBy({ 10: CLOUD_PREVIEW_CUT, 9: 0x112233 });
    const result = previewNodeColors(positions, [1, 0, 0], { rotation: [0, -1, 0, 1, 0, 0, 0, 0, 1], translation: [10, 0, 5] }, original, 255, judge);
    expect(seen).toEqual([
      [10, 1, 5],
      [9, 1, 5],
      [8, 1, 5],
    ]);
    expect(Array.from(result!.marks)).toEqual([PREVIEW_MARK.cut, PREVIEW_MARK.paint, PREVIEW_MARK.keep]);
    expect(Array.from(result!.colors)).toEqual([1, 0, 0, 0x11 / 255, 0x22 / 255, 0x33 / 255, 0, 0, 1].map(Math.fround));
    // 元の配列は書き換えない。
    expect(Array.from(original)).toEqual([255, 0, 0, 0, 255, 0, 0, 0, 255]);
    expect(PREVIEW_MARK).toEqual({ keep: 0, paint: 1, cut: 2 });
  });

  it('UT-1073 2. 落とす点も塗る点も無ければ null、元の値は scale で割る', () => {
    const identity = { rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1] as const, translation: [0, 0, 0] as const };
    expect(previewNodeColors(new Float32Array([5, 0, 0]), [0, 0, 0], identity as never, [1, 1, 1], 1, judgeBy({}).judge)).toBeNull();
    const r = previewNodeColors(new Float32Array([5, 0, 0, 6, 0, 0]), [0, 0, 0], identity as never, [0.5, 0.25, 1, 2, 2, 2], 2, judgeBy({ 6: 0 }).judge);
    expect(Array.from(r!.colors)).toEqual([0.25, 0.125, 0.5, 0, 0, 0]);
    expect(Array.from(r!.marks)).toEqual([0, 1]);
  });
});
