// renderer/view/cloud-mask-preview.ts のノードごとの点の印(詳細設計 §73.16.3。単体試験仕様 test-unit/mask-6.yml の UT-9597・UT-9598)。
// bundle-editor の cloud-preview-apply.test.ts(UT-1073)を移したもの。判定は位置を記録して x で結果を返す偽物(CloudPreviewJudge の judge だけを Pick する)。
import { describe, expect, it } from 'vitest';
import { CLOUD_PREVIEW_CUT, CLOUD_PREVIEW_KEEP, CloudPreviewJudge, normalizeVolume, type CloudPreviewJudge as Judge, type Vec3, type Volume } from '../../../src/shared/be-core.ts';
import type { AffineMatrix12 } from '../../../src/shared/bridge-api.ts';
import { CLOUD_MASK_CUT, CLOUD_MASK_KEEP, CLOUD_MASK_PAINT, cloudMaskAttribute } from '../../../src/renderer/view/cloud-mask-preview.ts';

function judgeBy(table: Record<number, number>) {
  const seen: Vec3[] = [];
  const judge: Pick<Judge, 'judge'> = {
    judge: (p) => {
      seen.push([...p] as unknown as Vec3);
      return table[Math.round(p[0])] ?? CLOUD_PREVIEW_KEEP;
    },
  };
  return { judge, seen };
}

const IDENTITY: AffineMatrix12 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

describe('UT-9597 ノードの点をノードの隅とデータセットの行列でサイトへ移して判定し、切り取りは a = 0、塗りは a = 128 と色、ほかは a = 255 の svMask を作る', () => {
  it('UT-9597 a. 3 点(切り取り・塗る・そのまま)と回転・並進(行優先の 12 項目)', () => {
    const positions = new Float32Array([0, 0, 0, 0, 1, 0, 0, 2, 0]);
    // z 軸まわり +90°(x' = −y)と並進 (10, 0, 5)、ノードの隅 (1, 0, 0)。サイトの x は 10, 9, 8。
    const matrix: AffineMatrix12 = [0, -1, 0, 10, 1, 0, 0, 0, 0, 0, 1, 5];
    const { judge, seen } = judgeBy({ 10: CLOUD_PREVIEW_CUT, 9: 0x112233 });
    const out = cloudMaskAttribute(positions, [1, 0, 0], matrix, judge);
    expect(seen).toEqual([
      [10, 1, 5],
      [9, 1, 5],
      [8, 1, 5],
    ]);
    expect(Array.from(out!)).toEqual([0, 0, 0, CLOUD_MASK_CUT, 0x11, 0x22, 0x33, CLOUD_MASK_PAINT, 0, 0, 0, CLOUD_MASK_KEEP]);
    expect([CLOUD_MASK_KEEP, CLOUD_MASK_PAINT, CLOUD_MASK_CUT]).toEqual([255, 128, 0]);
  });
  it('UT-9597 b. サイトの座標は倍精度で求める(ノードの隅が原点から遠くても桁が落ちない)', () => {
    const { judge, seen } = judgeBy({});
    cloudMaskAttribute(new Float32Array([0.25, 0.5, 0.125]), [100000, 200000, 30], [1, 0, 0, 0.5, 0, 1, 0, 0, 0, 0, 1, 0], judge);
    expect(seen).toEqual([[100000.75, 200000.5, 30.125]]);
  });
});

describe('UT-9598 どの点も「そのまま」なら null。本物の CloudPreviewJudge で切り取りとべた塗りの区画の中の点に印を付ける', () => {
  it('UT-9598 a. 全部そのまま・点が無いと null', () => {
    expect(cloudMaskAttribute(new Float32Array([5, 0, 0, 6, 0, 0]), [0, 0, 0], IDENTITY, judgeBy({}).judge)).toBeNull();
    expect(cloudMaskAttribute(new Float32Array(0), [0, 0, 0], IDENTITY, judgeBy({ 0: CLOUD_PREVIEW_CUT }).judge)).toBeNull();
  });
  it('UT-9598 b. 本物の判定: x = 0〜1 の切り取りと x = 2〜3 の赤のべた塗り', () => {
    const box = (id: string, x: number, pointCloud: Volume['pointCloud']): Volume => ({ id, name: id, shape: { type: 'rect', center: [x, 0.5], width: 1, depth: 1, rotationDeg: 0 }, zBottom: 0, zTop: 1, pointCloud, panorama: { method: 'none' } });
    const volumes = [box('cut', 0.5, { method: 'cut' }), box('red', 2.5, { method: 'fill', fillColor: '#ff0000' })].map((v) => normalizeVolume(v));
    const judge = new CloudPreviewJudge(volumes, [null, { kind: 'color', rgb: [255, 0, 0] }]);
    // ノードの隅 (0, 0, 0)、点は x = 0.5(切り取り)・2.5(赤)・5(外)。
    const out = cloudMaskAttribute(new Float32Array([0.5, 0.5, 0.5, 2.5, 0.5, 0.5, 5, 0.5, 0.5]), [0, 0, 0], IDENTITY, judge);
    expect(Array.from(out!)).toEqual([0, 0, 0, 0, 255, 0, 0, 128, 0, 0, 0, 255]);
  });
});
