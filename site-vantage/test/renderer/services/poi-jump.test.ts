// jumpToPoi の段取り(詳細設計 §39.3。単体試験仕様 test-unit/poi-jump.yml)。deps をすべて偽にして呼んだ口を記録する。
import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../../../src/shared/node-box.ts';
import type { ViewPano } from '../../../src/shared/viewer-api.ts';
import { POI_JUMP_NOTICE, type PoiJumpDeps, jumpToPoi } from '../../../src/renderer/services/poi-jump.ts';
import type { SightVerdict } from '../../../src/renderer/view/poi-sight.ts';

const pano = (imageId: number, x: number): ViewPano => ({ imageId, datasetId: 1, position: [x, 0, 1.5], quaternion: [1, 0, 0, 0], hidden: false, floorZ: null });
const LOC: Vec3 = [0, 0, 1];

function fake(over: { location?: Vec3 | null; panos?: ViewPano[]; canEnter?: boolean; inPano?: boolean; open?: boolean; judge?: (from: Vec3) => SightVerdict } = {}) {
  const calls: string[] = [];
  const deps: PoiJumpDeps = {
    location: () => (over.location === undefined ? LOC : over.location),
    panos: () => over.panos ?? [pano(1, 1), pano(2, 2), pano(3, 3)],
    canEnter: () => over.canEnter ?? true,
    inPano: () => over.inPano ?? false,
    open: async (imageId, target) => {
      calls.push(`open:${imageId}:${target.join(',')}`);
      return over.open ?? true;
    },
    back: () => void calls.push('back'),
    focus: (id) => void calls.push(`focus:${id}`),
    judge: (from) => (over.judge ?? (() => 'clear'))(from),
    notices: { report: (target, kind) => void calls.push(`report:${target}:${kind}`), clear: (target) => void calls.push(`clear:${target}`) },
  };
  return { deps, calls };
}

describe('UT-4910 jumpToPoi は位置の無い POI では何もしない', () => {
  it('none', async () => {
    const f = fake({ location: null });
    expect(await jumpToPoi(f.deps, 7)).toBe('none');
    expect(f.calls).toEqual([]);
  });
});

describe('UT-4911 jumpToPoi は入れないとき視点を寄せ、パノラマが無いときだけ poiJumpNoPano を知らせる', () => {
  it('パノラマが無い', async () => {
    const f = fake({ canEnter: false, panos: [] });
    expect(await jumpToPoi(f.deps, 7)).toBe('focus');
    expect(f.calls).toEqual([`report:${POI_JUMP_NOTICE}:poiJumpNoPano`, 'focus:7']);
  });
  it('入れない操作の間', async () => {
    const f = fake({ canEnter: false, panos: [pano(1, 1)] });
    expect(await jumpToPoi(f.deps, 7)).toBe('focus');
    expect(f.calls).toEqual(['focus:7']);
  });
});

describe('UT-4912 jumpToPoi は見えるパノラマが無いと poiJumpNotVisible を知らせ、パノラマの表示なら戻ってから寄せる', () => {
  it('点群の表示', async () => {
    const f = fake({ judge: () => 'blocked' });
    expect(await jumpToPoi(f.deps, 7)).toBe('focus');
    expect(f.calls).toEqual([`report:${POI_JUMP_NOTICE}:poiJumpNotVisible`, 'focus:7']);
  });
  it('パノラマの表示', async () => {
    const f = fake({ judge: () => 'blocked', inPano: true });
    await jumpToPoi(f.deps, 7);
    expect(f.calls).toEqual([`report:${POI_JUMP_NOTICE}:poiJumpNotVisible`, 'back', 'focus:7']);
  });
});

describe('UT-4913 jumpToPoi は選んだパノラマを POI の位置を向き先に開き、開けたら知らせを消す', () => {
  it('最も近いものが遮られる', async () => {
    const f = fake({ judge: (from) => (from[0] === 1 ? 'blocked' : 'clear') });
    expect(await jumpToPoi(f.deps, 7)).toBe('pano');
    expect(f.calls).toEqual(['open:2:0,0,1', `clear:${POI_JUMP_NOTICE}`]);
  });
});

describe('UT-4914 jumpToPoi は開けなかったとき、点群の表示なら寄せ、パノラマの表示なら留まる', () => {
  it('点群の表示', async () => {
    const f = fake({ open: false });
    expect(await jumpToPoi(f.deps, 7)).toBe('focus');
    expect(f.calls).toEqual(['open:1:0,0,1', 'focus:7']);
  });
  it('パノラマの表示', async () => {
    const f = fake({ open: false, inPano: true });
    expect(await jumpToPoi(f.deps, 7)).toBe('focus');
    expect(f.calls).toEqual(['open:1:0,0,1']);
  });
});
