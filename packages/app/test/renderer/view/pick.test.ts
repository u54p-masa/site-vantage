// pick.ts(詳細設計 §13.5。重なりの整理の負けの点を飛ばすのは §74.4.4)。カメラは原点から +Y を向く縦の画角 90°・200 × 200 px(焦点距離 100 px、画面の中心が (100, 100))。
import { describe, expect, it, vi } from 'vitest';
import type { Vec3 } from '../../../src/shared/node-box.ts';
import { type DrawnNode, PICK_RADIUS_PX, type PickQuery, type Pickable, cloudPickable, multiply, pickCloudPoint, pickNearest } from '../../../src/renderer/view/pick.ts';
import { nodeOf, queryAt } from './measure-fakes.ts';
import { OVERLAP_MARK } from '../../../src/shared/overlap-grid.ts';
import { type CloudCamera, cameraMetersPerPx, screenRay } from '../../../src/renderer/view/cloud-camera.ts';
import { ViewCameras } from '../../../src/renderer/view/view-engine.ts';

describe('pickCloudPoint', () => {
  it('UT-1111 ピックは画面の 6 px の中の点を拾い、超える点を拾わない', () => {
    expect(PICK_RADIUS_PX).toBe(6);
    const nodes = [nodeOf([[0, 10, 0]])];
    for (const [x, y] of [[100, 100], [106, 100], [100, 94]] as const) {
      const hit = pickCloudPoint(nodes, queryAt(x, y));
      expect(hit, `${x},${y}`).not.toBeNull();
      expect(hit!.point).toEqual([0, 10, 0]);
      expect(hit!.depth).toBeCloseTo(10, 9);
      expect(hit!.source).toBe('cloud');
    }
    expect(pickCloudPoint(nodes, queryAt(106.01, 100))).toBeNull();
    expect(pickCloudPoint(nodes, queryAt(104.25, 104.25))).toBeNull();
    expect(pickCloudPoint([nodeOf([])], queryAt(100, 100))).toBeNull();
    expect(pickCloudPoint([], queryAt(100, 100))).toBeNull();
  });

  it('UT-1112 半径の中の点のうち奥行きが最も小さい点を選ぶ', () => {
    const P: Vec3 = [0, 10, 0];
    const Q: Vec3 = [0.2, 5, 0];
    const q = queryAt(100, 100);
    const close = (hit: ReturnType<typeof pickCloudPoint>, p: Vec3) => hit!.point.forEach((c, i) => expect(c).toBeCloseTo(p[i]!, 6));
    close(pickCloudPoint([nodeOf([P, Q])], q), Q);
    close(pickCloudPoint([nodeOf([Q, P])], q), Q);
    close(pickCloudPoint([nodeOf([P]), nodeOf([Q])], q), Q);
    close(pickCloudPoint([nodeOf([P, [0.4, 5, 0]])], q), P);
  });

  it('UT-1113 近平面より手前とカメラの後ろの点を拾わない', () => {
    const q = queryAt(100, 100);
    expect(pickCloudPoint([nodeOf([[0, 0.05, 0]])], q)).toBeNull();
    expect(pickCloudPoint([nodeOf([[0, -10, 0]])], q)).toBeNull();
    expect(pickCloudPoint([nodeOf([[0, 0.05, 0], [0, -10, 0], [0, 20, 0]])], q)!.point).toEqual([0, 20, 0]);
  });

  it('UT-1114 拾った点は S × (最小の角 + l) を倍精度で求めたサイト座標', () => {
    // a. Z 軸まわり 90°(x, y, z → −y, x, z)。データセット座標の (10, 0, 0) がサイトの (0, 10, 0)。
    const rot = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const a = nodeOf([[0, 10, 0]], { transform: rot, min: [8, -1, 0], toLocal: (p) => [p[1], -p[0], p[2]], box: { min: [8, -1, 0], max: [12, 1, 1] } });
    expect(Array.from(a.positions)).toEqual([2, 1, 0]);
    const ha = pickCloudPoint([a], queryAt(100, 100))!;
    ha.point.forEach((c, i) => expect(c).toBeCloseTo([0, 10, 0][i]!, 12));
    expect(ha.depth).toBeCloseTo(10, 9);
    // b. 原点から遠い位置。
    const t = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 400_000, 300_000, 0, 1];
    const b: DrawnNode = { transform: t, min: [0, 10, 50], box: { min: [0, 10, 50], max: [1, 11, 51] }, count: 1, positions: new Float32Array([0.25, 0.75, 0]), colors: new Uint8Array(3) };
    const eye: Vec3 = [400_000.25, 300_000.75, 50];
    const hb = pickCloudPoint([b], queryAt(100, 100, eye))!;
    [400_000.25, 300_010.75, 50].forEach((c, i) => expect(Math.abs(hb.point[i]! - c)).toBeLessThan(1e-9));
    expect(hb.depth).toBeCloseTo(10, 6);
    expect(pickCloudPoint([b], queryAt(105.99, 100, eye))).not.toBeNull();
    expect(pickCloudPoint([b], queryAt(106.02, 100, eye))).toBeNull();
  });

  it('UT-1115 視線の円錐に入り得ないノードは点を見ない', () => {
    // 画面の中心へ写る点 (0, 10, 0) を、小さな箱(外接球の半径がほぼ 0)と食い違えて入れる。半角は atan(6 × 1.5 ÷ 100)。
    const at = (px: number) => {
      const c: Vec3 = [px, 100, 0];
      const e = 1e-6;
      return nodeOf([[0, 10, 0]], { min: [c[0] - e, c[1] - e, c[2] - e], box: { min: [c[0] - e, c[1] - e, c[2] - e], max: [c[0] + e, c[1] + e, c[2] + e] } });
    };
    expect(pickCloudPoint([at(8)], queryAt(100, 100))).not.toBeNull();
    expect(pickCloudPoint([at(10)], queryAt(100, 100))).toBeNull();
  });

  it('UT-1116 accept が拒む点を飛ばし、次に手前の点を拾う', () => {
    const P: Vec3 = [0, 10, 0];
    const Q: Vec3 = [0.2, 5, 0];
    const nodes = [nodeOf([P, Q])];
    const args: unknown[] = [];
    const notQ = (p: Vec3) => {
      args.push(p);
      return Math.abs(p[1] - 5) > 1e-6;
    };
    expect(pickCloudPoint(nodes, queryAt(100, 100, [0, 0, 0], { accept: notQ }))!.point).toEqual(P);
    expect(args.every((a) => Array.isArray(a) && a.length === 3 && a.every((c) => typeof c === 'number'))).toBe(true);
    expect(pickCloudPoint(nodes, queryAt(100, 100, [0, 0, 0], { accept: () => false }))).toBeNull();
    expect(pickCloudPoint(nodes, queryAt(100, 100))!.point[1]).toBeCloseTo(5, 6);
  });

  it('UT-W702 pickCloudPoint は最小を更新する点だけ accept に問う', () => {
    const near: Vec3[] = [[0, 5, 0], [0, 10, 0], [0, 20, 0]];
    const count = (points: Vec3[]) => {
      const accept = vi.fn(() => true);
      pickCloudPoint([nodeOf(points)], queryAt(100, 100, [0, 0, 0], { accept }));
      return accept.mock.calls.length;
    };
    expect(count(near)).toBe(1);
    expect(count([...near].reverse())).toBe(3);
  });
});

describe('pickNearest と cloudPickable', () => {
  it('UT-1117 複数の拾う源から奥行きの最小を選び、偽のメッシュの源も同じ口で選ばれる', () => {
    const cloud = cloudPickable({ drawnNodes: () => [nodeOf([[0, 10, 0]])] });
    const asked: PickQuery[] = [];
    const mesh = (depth: number | null): Pickable => ({
      pick: (q) => {
        asked.push(q);
        return depth === null ? null : { point: [0, depth, 0], depth, source: 'mesh' };
      },
    });
    const accept = () => true;
    const q = queryAt(100, 100, [0, 0, 0], { accept });
    expect(pickNearest([cloud, mesh(4)], q)!.source).toBe('mesh');
    expect(pickNearest([cloud, mesh(12)], q)!.source).toBe('cloud');
    expect(pickNearest([cloud, mesh(10 + 1e-12)], q)!.source).toBe('cloud');
    const cloudDepth = pickNearest([cloud], q)!.depth;
    expect(pickNearest([cloud, mesh(cloudDepth)], q)!.source).toBe('cloud');
    expect(pickNearest([mesh(cloudDepth), cloud], q)!.source).toBe('mesh');
    expect(pickNearest([cloudPickable({ drawnNodes: () => [] }), mesh(null)], q)).toBeNull();
    const last = asked.at(-1)!;
    expect([last.x, last.y, last.radius, last.viewProjection, last.ray, last.accept]).toEqual([100, 100, 6, q.viewProjection, q.ray, accept]);
  });

  it('UT-1118 cloudPickable は呼ぶたびに今の drawnNodes を読む', () => {
    let nodes: DrawnNode[] = [nodeOf([[0, 10, 0]])];
    const p = cloudPickable({ drawnNodes: () => nodes });
    expect(p.pick(queryAt(100, 100))).not.toBeNull();
    nodes = [];
    expect(p.pick(queryAt(100, 100))).toBeNull();
  });
});

describe('重なりの整理の負けの点(詳細設計 §74.4.4。bundle-editor の UT-1880 を元にした)', () => {
  const { none, winner, drop } = OVERLAP_MARK;
  /** 光線の上の手前の点 near と奥の点 far を持つノード(drops はその順の印)。 */
  const twoOnRay = (near: Vec3, far: Vec3, drops?: readonly number[] | null): DrawnNode => {
    const node = nodeOf([near, far]);
    return drops === undefined ? node : { ...node, drops: drops === null ? null : Uint8Array.from(drops) };
  };
  it('UT-9779 透視の拾いは drops が負け(2)の点を飛ばし、なし・勝ちの点と drops の無いノードは拾う', () => {
    const q = queryAt(100, 100);
    const near: Vec3 = [0, 5, 0];
    const far: Vec3 = [0, 10, 0];
    expect(pickCloudPoint([twoOnRay(near, far)], q)!.point).toEqual(near);
    expect(pickCloudPoint([twoOnRay(near, far, null)], q)!.point).toEqual(near);
    expect(pickCloudPoint([twoOnRay(near, far, [none, drop])], q)!.point).toEqual(near);
    expect(pickCloudPoint([twoOnRay(near, far, [winner, drop])], q)!.point).toEqual(near);
    // 2 点目の印は i で引く(位置の配列の o ÷ 3)。
    expect(pickCloudPoint([twoOnRay(near, far, [drop, winner])], q)!.point).toEqual(far);
    expect(pickCloudPoint([twoOnRay(near, far, [drop, drop])], q)).toBeNull();
    // cloudPickable も drawnNodes の drops を見る。
    expect(cloudPickable({ drawnNodes: () => [twoOnRay(near, far, [drop, none])] }).pick(q)!.point).toEqual(far);
  });
  it('UT-9780 平行投影の拾いも同じに負けの点を飛ばす', () => {
    // 原点の上 10 m から真下を向く平行投影(1 px = 0.1 m)。
    const cam: CloudCamera = { position: [0, 0, 10], yaw: 90, pitch: -89, fov: 90, orthoMpp: 0.1 };
    const c = new ViewCameras();
    c.resize(200, 200);
    c.setCloudOrtho(cam);
    const o = c.orthoCamera;
    const ray = screenRay(cam, 100, 100, 200, 200);
    const q: PickQuery = { x: 100, y: 100, radius: 6, width: 200, height: 200, viewProjection: multiply(o.projectionMatrix.elements, o.matrixWorldInverse.elements), near: 0, ray: { origin: ray.origin, direction: ray.dir }, focalPx: 100, ortho: { metersPerPx: cameraMetersPerPx(cam, 1, 200) } };
    const at = (t: number): Vec3 => [ray.origin[0] + ray.dir[0] * t, ray.origin[1] + ray.dir[1] * t, ray.origin[2] + ray.dir[2] * t];
    const near = at(4);
    const far = at(8);
    const close = (hit: ReturnType<typeof pickCloudPoint>, p: Vec3) => hit!.point.forEach((v, i) => expect(v).toBeCloseTo(p[i]!, 4));
    close(pickCloudPoint([twoOnRay(near, far, null)], q), near);
    close(pickCloudPoint([twoOnRay(near, far, [winner, none])], q), near);
    close(pickCloudPoint([twoOnRay(near, far, [drop, none])], q), far);
    expect(pickCloudPoint([twoOnRay(near, far, [drop, drop])], q)).toBeNull();
  });
});
