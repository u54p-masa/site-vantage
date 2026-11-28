// pick.ts(詳細設計 §13.5)。カメラは原点から +Y を向く縦の画角 90°・200 × 200 px(焦点距離 100 px、画面の中心が (100, 100))。
import { describe, expect, it, vi } from 'vitest';
import type { Vec3 } from '../../../src/shared/node-box.ts';
import { type DrawnNode, PICK_RADIUS_PX, type PickQuery, type Pickable, cloudPickable, pickCloudPoint, pickNearest } from '../../../src/renderer/view/pick.ts';
import { nodeOf, queryAt } from './measure-fakes.ts';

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
