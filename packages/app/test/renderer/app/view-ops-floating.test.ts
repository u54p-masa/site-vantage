// プライマリの「視点の操作」のフローティングの既定の位置(詳細設計 §58.17.3。単体試験仕様 test-unit/view-lock.yml の UT-8623)。
import { describe, expect, it } from 'vitest';
import { VIEW_OPS_INSET_PX, viewOpsDefaultPos } from '../../../src/renderer/app/view-ops-floating.ts';

describe('UT-8623 viewOpsDefaultPos はプライマリの右端から 12 px と幅 280 px 内側・帯の下端から 12 px 下に置き、中央パネルの中へ挟む', () => {
  it('a〜e', () => {
    const area = { width: 1200, height: 800 };
    expect(VIEW_OPS_INSET_PX).toBe(12);
    expect(viewOpsDefaultPos(1000, 40, area)).toEqual({ x: 708, y: 52 });
    expect(viewOpsDefaultPos(250, 40, area)).toEqual({ x: 0, y: 52 });
    expect(viewOpsDefaultPos(1000, 790, area)).toEqual({ x: 708, y: 774 });
    expect(viewOpsDefaultPos(1500, 40, area)).toEqual({ x: 920, y: 52 });
  });
});
