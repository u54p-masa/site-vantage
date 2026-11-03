// renderer/bim/bim-pick.ts の bimPickable・pickMember(詳細設計 §18.5.6)。部材の形は memberMesh で作り、光線を直接渡す。
import { describe, expect, it } from 'vitest';
import type { Vec3Tuple } from '../../../src/shared/bim-api.ts';
import type { PickQuery } from '../../../src/renderer/view/pick.ts';
import { viewDepth } from '../../../src/renderer/view/model3d/mesh-pick.ts';
import { type BimPickTarget, bimPickable, pickMember } from '../../../src/renderer/bim/bim-pick.ts';
import { memberMesh } from '../../../src/renderer/bim/bim-shapes.ts';
import { member, opening } from './bim-members.ts';

// 視線の向きの奥行きが x になる射影 × ビュー(4 行目が (1, 0, 0, 0))。
const VP = [0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
const query = (y = 0): PickQuery => ({ x: 0, y: 0, radius: 6, width: 100, height: 100, viewProjection: VP, near: 0.01, ray: { origin: [0, y, 1], direction: [1, 0, 0] }, focalPx: 100 });

const target = (m: ReturnType<typeof member>, origin: Vec3Tuple): BimPickTarget => ({ id: m.id, origin, mesh: memberMesh(m, origin) });
// 壁は面が x = 5、柱は面が x = 3。
const wallM = member('wall', { start: [5.1, -2], end: [5.1, 2], thickness: 0.2, bottom: 0, top: 2.8, openings: [] });
const doorWall = member('wall', { start: [5.1, -2], end: [5.1, 2], thickness: 0.2, bottom: 0, top: 2.8, openings: [opening('door', 1.5, 0, 1, 2.1)] });
const columnM = member('column', { position: [3.2, 0], section: { shape: 'rect', width: 0.4, depth: 0.4, angle: 0 }, bottom: 0, top: 2.8 });

describe('UT-2306 bimPickable は表示中の部材の最も手前の交点を返し、外れたら null', () => {
  it('a: 両方表示なら柱で、奥行きが meshPickable と同じ尺度の 3', () => {
    const source = { bimPickTargets: () => [target(wallM, [5, 0, 1]), target(columnM, [3, 0, 1])] };
    const hit = pickMember(source, query());
    expect(hit?.id).toBe(columnM.id);
    expect(hit?.depth).toBeCloseTo(3, 6);
    expect(bimPickable(source).pick(query())?.depth).toBeCloseTo(3, 6);
    // meshPickable と同じ奥行きの式(射影 × ビューの 4 行目)。
    expect(hit?.depth).toBe(viewDepth(VP, hit!.point));
  });
  it('b: 柱を非表示にすると壁で 5', () => {
    const hit = pickMember({ bimPickTargets: () => [target(wallM, [5, 0, 1])] }, query());
    expect(hit?.id).toBe(wallM.id);
    expect(hit?.depth).toBeCloseTo(5, 6);
  });
  it('c: 光線が両方を外せば null', () => {
    const source = { bimPickTargets: () => [target(wallM, [5, 0, 1]), target(columnM, [3, 0, 1])] };
    expect(bimPickable(source).pick(query(10))).toBeNull();
  });
  it('d: 壁のドアの開口を通る光線は抜けて null', () => {
    expect(pickMember({ bimPickTargets: () => [target(doorWall, [5, 0, 1])] }, query())).toBeNull();
  });
});
