// ドラッグの 1 回の移動の拘束(詳細設計 §65.11。単体試験仕様 test-unit/model-physics-2.yml)。偽の ShapePort と手で並べた代表点の索引で、入力と期待はサイト座標で書く。
import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../../../src/shared/node-box.ts';
import { buildHeightMap } from '../../../src/renderer/physics/height-map.ts';
import { settleZ } from '../../../src/renderer/physics/drop.ts';
import { type SweepResult, type SweepSettings, startContactRule, sweepMove, wallNormal } from '../../../src/renderer/physics/sweep.ts';
import { type Quat, type ShapePort, type ShapePose, type WideCollect, judgeContact } from '../../../src/renderer/physics/contact.ts';
import { PHYSICS_CONTACTS_MAX } from '../../../src/renderer/physics/physics-constants.ts';
import { FLOOR, FakeShape, ID, SETTINGS, TiltedBox, aboutX, makeIndex, modelM, other, plane, site, toI, wallX, wallY } from './physics-fakes.ts';

// 床(間隔は v と同じ 0.05。柱(一辺 v)ごとに代表点が 1 つある密度にする。§65.10)。
const BIG_FLOOR = plane(-5.2, 5.2, -1, 1, 0);

function move(points: readonly Vec3[], p0: Vec3, p1: Vec3, settings: Partial<SweepSettings> = {}, horizontal = true, shape: FakeShape = modelM(), others: Parameters<typeof sweepMove>[0]['others'] = []): SweepResult & { readonly site: Vec3 } {
  const r = sweepMove({ index: makeIndex(points), shape, map: buildHeightMap(shape, ID, 0.05), others, settings: { ...SETTINGS, ...settings } }, { position: toI(p0), quaternion: ID }, { position: toI(p1), quaternion: ID }, horizontal);
  return { ...r, site: site(r.position) };
}

const WALL = [...FLOOR, ...wallX(1, -2, 2, 0, 2)];

describe('UT-7032 水平のドラッグは当たりの無い道では p1 へ進み、壁の手前で止まって止めた相手の当たりを返す', () => {
  it('a. p1 (0.5, 0) へ進み当たり無し', () => {
    const r = move(WALL, [0, 0, 0.02], [0.5, 0, 0.02]);
    r.site.forEach((v, a) => expect(v).toBeCloseTo([0.5, 0, 0.02][a]!, 6));
    expect(r.contact?.hit).toBe(false);
  });
  it('b. p1 (2, 0) は壁の手前 x 0.73 で止まり、種類 cloud・接触点 1 以上', () => {
    const r = move(WALL, [0, 0, 0.02], [2, 0, 0.02]);
    expect(r.site[0]).toBeGreaterThanOrEqual(0.73 - 0.05 / 256 - 1e-9);
    expect(r.site[0]).toBeLessThanOrEqual(0.73 + 1e-9);
    expect(r.site[1]).toBeCloseTo(0, 9);
    expect(r.site[2]).toBeCloseTo(0.02, 6);
    expect(r.contact?.kind).toBe('cloud');
    expect(r.contact!.contacts.length).toBeGreaterThanOrEqual(1);
  });
});

describe('UT-7033 壁ずりが入なら残り d を止めた当たりの法線 n の接線 d − (d·n)n へ投影して進み、切なら止まり、角で投影も向きの探索も進めなければ止まる', () => {
  it('a. slide 真は slid・x ≈ 0.73・y 1', () => {
    const r = move(WALL, [0, 0, 0.02], [2, 1, 0.02]);
    expect(r.kind).toBe('slid');
    expect(r.site[0]).toBeCloseTo(0.73, 2);
    expect(r.site[1]).toBeCloseTo(1, 6);
    expect(r.contact?.hit).toBe(true);
  });
  it('b. slide 偽は斜めの線の上 x ≈ 0.73・y ≈ 0.365 で止まる', () => {
    const r = move(WALL, [0, 0, 0.02], [2, 1, 0.02], { slide: false });
    expect(r.kind).toBe('stopped');
    expect(r.site[0]).toBeCloseTo(0.73, 2);
    expect(r.site[1]).toBeCloseTo(0.365, 2);
    expect(r.contact?.hit).toBe(true);
  });
  it('c. y 0.6 の壁を足して p1 (2, 2) は slid・x ≈ 0.73・y ≈ 0.33', () => {
    const r = move([...WALL, ...wallY(0.6, -2, 2, 0, 2)], [0, 0, 0.02], [2, 2, 0.02]);
    expect(r.kind).toBe('slid');
    expect(r.site[0]).toBeCloseTo(0.73, 2);
    expect(r.site[1]).toBeCloseTo(0.33, 2);
    expect(r.contact?.hit).toBe(true);
  });
  it('d. x 1 と y 1 の角では stopped・p0 のまま', () => {
    const r = move([...WALL, ...wallY(1, -2, 2, 0, 2)], [0.73, 0.73, 0.02], [2, 2, 0.02]);
    expect(r.kind).toBe('stopped');
    r.site.forEach((v, a) => expect(v).toBeCloseTo([0.73, 0.73, 0.02][a]!, 6));
    expect(r.contact?.hit).toBe(true);
  });
});

describe('UT-7034 段差より低い段は持ち上げて割合なしで落とし直して乗り越え、高い段と壁は手前で止まる', () => {
  const stepOf = (h: number): Vec3[] => [...FLOOR.filter((p) => p[0] < 0.5), ...plane(0.5, 3, -2, 2, h), ...wallX(0.5, -2, 2, 0, h - 1e-9, 0.04)];
  it('a. h 0.08 は段の上へ乗って (1.5, 0, 0.10)・当たり無し', () => {
    const r = move(stepOf(0.08), [0, 0, 0.02], [1.5, 0, 0.02]);
    r.site.forEach((v, a) => expect(v).toBeCloseTo([1.5, 0, 0.1][a]!, 6));
    expect(r.contact?.hit).toBe(false);
  });
  it('b. h 0.15 は段の手前 x ≈ 0.23・z 0.02 で止まり種類 cloud', () => {
    const r = move(stepOf(0.15), [0, 0, 0.02], [1.5, 0, 0.02]);
    expect(r.site[0]).toBeCloseTo(0.23, 2);
    expect(r.site[2]).toBeCloseTo(0.02, 6);
    expect(r.contact?.kind).toBe('cloud');
  });
  it('c. 壁は登らず x ≈ 0.73・z 0.02 で止まり種類 cloud', () => {
    const r = move(WALL, [0, 0, 0.02], [1.5, 0, 0.02]);
    expect(r.site[0]).toBeCloseTo(0.73, 2);
    expect(r.site[2]).toBeCloseTo(0.02, 6);
    expect(r.contact?.kind).toBe('cloud');
  });
});

describe('UT-7035 大きな移動を刻んで途中の壁をすり抜けず、自由移動・Z の軸は to の姿勢が当たれば from の姿勢で stopped、当たらなければ to で free にし、壁ずり・落とし直しをしない', () => {
  const CEILING = [...FLOOR, ...plane(-1, 1, -1, 1, 1.3)];
  it('a. x 1 の 1 枚の壁で p1 (3, 0) は x ≈ 0.73', () => {
    expect(move(WALL, [0, 0, 0.02], [3, 0, 0.02]).site[0]).toBeCloseTo(0.73, 2);
  });
  it('b. x 5 の壁で p1 (10, 0) は x ≈ 4.73(刻みは 64 個)', () => {
    const r = move([...BIG_FLOOR, ...wallX(5, -1, 1, 0, 2)], [0, 0, 0.02], [10, 0, 0.02]);
    expect(r.site[0]).toBeCloseTo(4.73, 2);
  });
  it('c. 天井 z 1.3 で Z の軸の to (0, 0, 1) は stopped・from の位置と四元数・当たりが cloud', () => {
    const r = move(CEILING, [0, 0, 0.02], [0, 0, 1], {}, false);
    expect(r.kind).toBe('stopped');
    expect(r.site).toEqual([0, 0, 0.02].map((v) => expect.closeTo(v, 9)));
    expect(r.quaternion).toEqual(ID);
    expect(r.contact?.kind).toBe('cloud');
  });
  it('d. c で to (0, 0, 0.5) は free・(0, 0, 0.5)', () => {
    const r = move(CEILING, [0, 0, 0.02], [0, 0, 0.5], {}, false);
    expect(r.kind).toBe('free');
    r.site.forEach((v, a) => expect(v).toBeCloseTo([0, 0, 0.5][a]!, 9));
  });
  it('e. 自由移動の (3, 0, 0.02) は free でそのまま返し、その位置の当たり無し', () => {
    const r = move(WALL, [0, 0, 0.02], [3, 0, 0.02], {}, false);
    expect(r.kind).toBe('free');
    r.site.forEach((v, a) => expect(v).toBeCloseTo([3, 0, 0.02][a]!, 9));
    expect(r.contact?.hit).toBe(false);
  });
  it('f. 自由移動の (0.9, 0, 0.02) は壁に食い込むので stopped・from の位置と四元数', () => {
    const r = move(WALL, [0, 0, 0.02], [0.9, 0, 0.02], {}, false);
    expect(r.kind).toBe('stopped');
    r.site.forEach((v, a) => expect(v).toBeCloseTo([0, 0, 0.02][a]!, 9));
    expect(r.quaternion).toEqual(ID);
  });
});

describe('UT-7036 outside が stop なら範囲の縁で edge で止まり、free なら範囲の外は判定せず通して outside、戻れば判定する', () => {
  it('a. stop・(4, 0) → (6, 0) は x ≈ 4.95 で止まり edge・接触点 0', () => {
    const r = move(BIG_FLOOR, [4, 0, 0.02], [6, 0, 0.02]);
    expect(r.site[0]).toBeCloseTo(4.95, 2);
    expect(r.contact).toMatchObject({ kind: 'edge', contacts: [] });
  });
  it('b. free・同じ移動は (6, 0) で outside、z は p0 のまま', () => {
    const r = move(BIG_FLOOR, [4, 0, 0.02], [6, 0, 0.3], { outside: 'free' });
    expect(r.kind).toBe('outside');
    r.site.forEach((v, a) => expect(v).toBeCloseTo([6, 0, 0.02][a]!, 9));
  });
  it('c. free・(6, 0) → (4, 0) は (4, 0)・z 0.02 で判定する', () => {
    const r = move(BIG_FLOOR, [6, 0, 0.5], [4, 0, 0.5], { outside: 'free' });
    expect(r.kind).not.toBe('outside');
    r.site.forEach((v, a) => expect(v).toBeCloseTo([4, 0, 0.02][a]!, 6));
  });
});

describe('UT-7035 の分岐: 拘束しない移動の範囲の外', () => {
  it('free で範囲の外の p1 は判定せず outside', () => {
    const r = move(BIG_FLOOR, [4, 0, 0.02], [6, 0, 0.02], { outside: 'free' }, false);
    expect(r.kind).toBe('outside');
    expect(r.contact).toBeNull();
  });
});

describe('UT-7034 の分岐: 落とし直した位置で当たる', () => {
  it('p0 の底では通れても、落とした先の穴の中で当たるなら段差の乗り越えへ進み、底を保って通る', () => {
    // 試す位置 x 0.05 の下は穴(床 −0.3)で、穴の壁の点が側面の近くにある。
    const pit = [...plane(-0.2, 0.3, -0.2, 0.2, -0.3), [0.31, 0, -0.2] as Vec3];
    const r = move(pit, [0, 0, 0.02], [0.05, 0, 0.02]);
    expect(r.site[2]).toBeCloseTo(0.02, 6);
    expect(r.kind).toBe('free');
  });
  it('持ち上げた底で通れても、割合なしで落とし直した先で当たれば止まる', () => {
    // 支持の点 z 0.05(落とし直しの先 0.07)と、その高さで側面に近い点 z 0.06。
    const pts: Vec3[] = [[0.075, 0.025, 0.05], [0.31, 0, 0.06]];
    const r = move(pts, [0, 0, 0.02], [0.05, 0, 0.02]);
    expect(r.site[0]).toBeLessThan(0.05);
    expect(r.contact?.hit).toBe(true);
  });
});

describe('UT-7036 の分岐: 壁ずりで範囲の外へ出る', () => {
  it('free で、止まった後の x だけの移動が範囲の外へ出れば outside', () => {
    const r = move([...BIG_FLOOR, ...wallY(0.6, 3, 5.2, 0, 2)], [4, 0, 0.02], [6, 1, 0.02], { outside: 'free' });
    expect(r.kind).toBe('outside');
  });
});

const expectVec = (v: Vec3 | null | undefined, e: Vec3, digits = 6): void => {
  expect(v).toBeTruthy();
  e.forEach((x, a) => expect(v![a]).toBeCloseTo(x, digits));
};

/** x + y = 1.5 の線に沿う縦の壁の点(x 0〜3 を 0.002 間隔、z 0〜0.6 を 0.05 間隔)。 */
const DIAGONAL: Vec3[] = Array.from({ length: 1501 }, (_, i) => i * 0.002).flatMap((x) => Array.from({ length: 13 }, (_, k): Vec3 => [x, 1.5 - x, k * 0.05]));

describe('UT-7050 サイト座標の軸に斜めの壁に当たったら、壁の接線の向きへ投影して壁に沿って滑る', () => {
  it('p0 (0, 0) から p1 (2, 0) は slid で (1, −1)/√2 の側へ壁の手前に沿って進む', () => {
    const r = move([...FLOOR, ...DIAGONAL], [0, 0, 0.02], [2, 0, 0.02]);
    expect(r.kind).toBe('slid');
    expectVec(r.contact?.normal, [Math.SQRT1_2, Math.SQRT1_2, 0], 2);
    expect(r.site[0]).toBeGreaterThan(0.98);
    expect(r.site[1]).toBeLessThan(0);
    expect(r.site[0] + r.site[1]).toBeGreaterThan(0.96);
    expect(r.site[0] + r.site[1]).toBeLessThan(0.98);
    expect(r.site[2]).toBeCloseTo(0.02, 6);
    expect(r.contact?.hit).toBe(true);
  });
  it('点の間隔 0.02 の 45° の壁でも、p0 (0, 0) から (2, 0) へ 0.05 刻みで 40 回続けたポインタ移動に、壁に沿う位置が接線の投影の 2 cm 以内で追従する', () => {
    // 代表点の間に軸に平行な箱の角が来ると、止めた位置は線への垂線がクリアランスより短く、線に沿って動くと最寄りの点へ近づいて当たりになる。
    const sparse: Vec3[] = Array.from({ length: 151 }, (_, i) => i * 0.02).flatMap((x) => Array.from({ length: 13 }, (_, k): Vec3 => [x, 1.5 - x, k * 0.05]));
    const points = [...FLOOR, ...sparse];
    let at: Vec3 = [0, 0, 0.02];
    for (let k = 1; k <= 40; k++) {
      const px = k * 0.05;
      const r = move(points, at, [px, 0, 0.02]);
      at = r.site;
      // 壁の接線 (1, −1)/√2 に沿う位置。ポインタ (px, 0) の投影は px/√2(当たる前も後も)。
      expect(Math.abs((at[0] - at[1]) - px) / Math.SQRT2).toBeLessThanOrEqual(0.02);
      expect(at[0] + at[1]).toBeLessThan(1.5 - 0.5);
    }
  });
});

/** 交差を「外接箱の xy の隅のどれかで x + y > 1.5」で答える M(I の x・y はサイトと同じ)。問われた位置を控える。境の丸めで答えが揺れないよう、1 nm の幅を見る。 */
class DiagonalM extends FakeShape {
  readonly asked: Vec3[] = [];
  constructor() {
    super(modelM().parts);
  }
  override intersects(pose: ShapePose, other: ShapePort, otherPose: ShapePose): boolean {
    this.calls.intersects++;
    void other;
    void otherPose;
    this.asked.push(pose.position);
    const b = this.bounds(pose);
    return b.max[0] + b.max[1] > 1.5 + 1e-9;
  }
}

const diagonalCase = (): { readonly r: SweepResult & { readonly site: Vec3 }; readonly shape: DiagonalM } => {
  const shape = new DiagonalM();
  const B = other('B', new FakeShape([{ min: [-3, -3, 0], max: [3, 3, 1] }]), [0, 0, 0]);
  return { r: move(FLOOR, [0, 0, 0.02], [2, 0, 0.02], {}, true, shape, [B]), shape };
};

describe('UT-7051 法線が取れない(モデル同士だけの当たり)ときは d を ±15° 刻みで回した向きを探し、斜めの相手に沿って滑る', () => {
  it('止めた相手は model・normal null で、slid・(1.5, −0.5)・z 0.02', () => {
    const { r } = diagonalCase();
    expect(r.kind).toBe('slid');
    expect(r.contact?.kind).toBe('model');
    expect(r.contact?.normal).toBeNull();
    expect(r.site[0]).toBeCloseTo(1.5, 2);
    expect(r.site[1]).toBeCloseTo(-0.5, 2);
    expect(r.site[2]).toBeCloseTo(0.02, 6);
  });
  it('残りの移動が短い(p0 (0.99, 0) から p1 (1.01, 0)、|d| 0.01)ときは、PHYSICS_SLIDE_MIN_ADVANCE_M に満たなくても最後まで通れた −45° の線分を採り、slid・(1.005, −0.005)', () => {
    const shape = new DiagonalM();
    const B = other('B', new FakeShape([{ min: [-3, -3, 0], max: [3, 3, 1] }]), [0, 0, 0]);
    const r = move(FLOOR, [0.99, 0, 0.02], [1.01, 0, 0.02], {}, true, shape, [B]);
    expect(r.kind).toBe('slid');
    expect(r.site[0]).toBeCloseTo(1.005, 3);
    expect(r.site[1]).toBeCloseTo(-0.005, 3);
  });
});

describe('UT-7052 向きの探索は近い角から試し、PHYSICS_SUBSTEP_M 以上進めた候補があればそれより外側の角を試さない', () => {
  it('止めた位置から 1e-6 より離れて問われた位置は d から 50° 以内で、−45° の向きを含む', () => {
    const { r, shape } = diagonalCase();
    // 止めた位置は最初の線分(y 0)の上の、x + y が 1.5 の手前。最初の線分の上の位置(y 0)は d の向き 0° か後ろ 180° なので除く。
    const stopI = toI([1, 0, 0.02]);
    const angles = shape.asked
      .filter((p) => Math.abs(p[1]) > 1e-12)
      .map((p) => [p[0] - stopI[0], p[1] - stopI[1]] as const)
      .filter(([x, y]) => Math.hypot(x, y) > 1e-6)
      .map(([x, y]) => (Math.atan2(y, x) * 180) / Math.PI);
    expect(angles.length).toBeGreaterThan(0);
    for (const a of angles) expect(Math.abs(a)).toBeLessThanOrEqual(50);
    expect(angles.some((a) => Math.abs(a + 45) < 1)).toBe(true);
    expect(r.kind).toBe('slid');
  });
});

describe('UT-7053 投影の長さが PHYSICS_SLIDE_MIN_ADVANCE_M に満たず、向きの探索でもどの向きも進めなければ stopped で止まり、横へずれない', () => {
  it('a. 内角 (0.73, 0.73) から p1 (2, 2) は stopped・p0 のまま・normal ≈ (1, 1, 0)/√2', () => {
    const r = move([...WALL, ...wallY(1, -2, 2, 0, 2)], [0.73, 0.73, 0.02], [2, 2, 0.02]);
    expect(r.kind).toBe('stopped');
    r.site.forEach((v, a) => expect(v).toBeCloseTo([0.73, 0.73, 0.02][a]!, 9));
    expectVec(r.contact?.normal, [Math.SQRT1_2, Math.SQRT1_2, 0]);
  });
  it('b. 壁へ垂直に (0.73, 0) から p1 (2, 0) は stopped・p0 のまま(y 0)・normal ≈ (1, 0, 0)', () => {
    const r = move(WALL, [0.73, 0, 0.02], [2, 0, 0.02]);
    expect(r.kind).toBe('stopped');
    r.site.forEach((v, a) => expect(v).toBeCloseTo([0.73, 0, 0.02][a]!, 9));
    expectVec(r.contact?.normal, [1, 0, 0]);
  });
  it('UT-7053 分岐: 残りの移動が 0(p0 と p1 の xy が同じ)で通れなければ、壁ずりを試さず stopped・p0 のまま', () => {
    // 段差 0 で、落とし直した床の高さでは側面の外 0.01 の点に当たる(p0 の高さ z 0.5 では当たらない)。
    const r = move([...FLOOR, [0.26, 0, 0.3]], [0, 0, 0.5], [0, 0, 0.5], { stepHeight: 0 });
    expect(r.kind).toBe('stopped');
    r.site.forEach((v, a) => expect(v).toBeCloseTo([0, 0, 0.5][a]!, 9));
  });
});

/** 最近点を問う点の向こう側へ映して返す M(距離は同じ)。当たりの判定はそのままで、点群の法線だけが裏返る。 */
class MirroredM extends FakeShape {
  constructor() {
    super(modelM().parts);
  }
  override closestPoint(pose: ShapePose, p: Vec3, maxDistance: number): { readonly point: Vec3; readonly distance: number } | null {
    const c = super.closestPoint(pose, p, maxDistance);
    return c === null ? null : { point: [2 * p[0] - c.point[0], 2 * p[1] - c.point[1], 2 * p[2] - c.point[2]], distance: c.distance };
  }
}

describe('UT-7054 残りの移動が壁から離れる向き(d·n ≤ 0)のときは接線へ投影せず、向きの探索で壁から離れる候補を採る', () => {
  it('法線が裏返る M で壁 x 1 へ p1 (2, 1) は投影の (0.73, 1) へ行かず、壁から離れる向きの候補へ slid', () => {
    const r = move(WALL, [0, 0, 0.02], [2, 1, 0.02], {}, true, new MirroredM());
    expect(r.kind).toBe('slid');
    expectVec(r.contact?.normal, [-1, 0, 0], 2);
    // 止めた位置 (0.73, 0.365) から、d の向き(26.6°)を +75° 回した向き(101.6°)へ長さ |d| cos 75°。
    const d = Math.hypot(2 - 0.73, 1 - 0.365);
    const a = Math.atan2(1 - 0.365, 2 - 0.73) + (75 * Math.PI) / 180;
    const len = d * Math.cos((75 * Math.PI) / 180);
    expect(r.site[0]).toBeCloseTo(0.73 + len * Math.cos(a), 2);
    expect(r.site[1]).toBeCloseTo(0.365 + len * Math.sin(a), 2);
    expect(r.site[0]).toBeLessThan(0.73);
  });
});

describe('UT-7056 from の姿勢で当たったまま始まる水平の移動は、最短距離 d0 より近づく位置だけを当たりとみなし、離れる向き・沿う向きへは動ける', () => {
  // M の側面の外 0.01 の 1 点(from (0, 0, 0.02) で当たり・d0 ≈ 0.01)。
  const STUCK = [...FLOOR, [0.26, 0, 0.3] as Vec3];
  it('a. to (−0.5, 0) は free・(−0.5, 0, 0.02)・当たり無し', () => {
    const r = move(STUCK, [0, 0, 0.02], [-0.5, 0, 0.02]);
    expect(r.kind).toBe('free');
    r.site.forEach((v, a) => expect(v).toBeCloseTo([-0.5, 0, 0.02][a]!, 6));
    expect(r.contact?.hit).toBe(false);
  });
  it('b. to (0, 0.5) は free・(0, 0.5, 0.02)(沿う間は距離が d0 のままで通る)', () => {
    const r = move(STUCK, [0, 0, 0.02], [0, 0.5, 0.02]);
    expect(r.kind).toBe('free');
    r.site.forEach((v, a) => expect(v).toBeCloseTo([0, 0.5, 0.02][a]!, 6));
  });
  it('c. to (0.5, 0) は stopped・from の位置のまま・当たりが cloud', () => {
    const r = move(STUCK, [0, 0, 0.02], [0.5, 0, 0.02]);
    expect(r.kind).toBe('stopped');
    r.site.forEach((v, a) => expect(v).toBeCloseTo([0, 0, 0.02][a]!, 6));
    expect(r.contact?.kind).toBe('cloud');
  });
  it('d. 点が無ければ c は free・(0.5, 0, 0.02)(from で当たっていなければ今までどおり)', () => {
    const r = move(FLOOR, [0, 0, 0.02], [0.5, 0, 0.02]);
    expect(r.kind).toBe('free');
    r.site.forEach((v, a) => expect(v).toBeCloseTo([0.5, 0, 0.02][a]!, 6));
  });
});

describe('UT-7057 回転のドラッグは to の姿勢が壁へ食い込めば from の位置と四元数で stopped、食い込まなければ to の四元数で free', () => {
  const zRot = (deg: number): Quat => [0, 0, Math.sin((deg * Math.PI) / 360), Math.cos((deg * Math.PI) / 360)];
  const rotate = (deg: number): SweepResult => {
    const shape = modelM();
    const from = { position: toI([0.7, 0, 0.02]), quaternion: ID };
    const to = { position: toI([0.7, 0, 0.02]), quaternion: zRot(deg) };
    return sweepMove({ index: makeIndex(WALL), shape, map: buildHeightMap(shape, to.quaternion, 0.05), others: [], settings: SETTINGS }, from, to, false);
  };
  it('a. 20° は stopped・(0.7, 0, 0.02)・四元数 ID・当たりを返す', () => {
    const r = rotate(20);
    expect(r.kind).toBe('stopped');
    site(r.position).forEach((v, a) => expect(v).toBeCloseTo([0.7, 0, 0.02][a]!, 9));
    expect(r.quaternion).toEqual(ID);
    expect(r.contact?.hit).toBe(true);
  });
  it('b. 5° は free・四元数が 5° の to', () => {
    const r = rotate(5);
    expect(r.kind).toBe('free');
    expect(r.quaternion).toEqual(zRot(5));
  });
});

describe('UT-7058 Z の軸のドラッグで床へ下げると、床のクリアランスに入る to では from の高さに留まる', () => {
  it('a. to (0, 0, 0.01) は stopped・(0, 0, 0.5)(二分で詰めない)・当たりが cloud', () => {
    const r = move(FLOOR, [0, 0, 0.5], [0, 0, 0.01], {}, false);
    expect(r.kind).toBe('stopped');
    r.site.forEach((v, a) => expect(v).toBeCloseTo([0, 0, 0.5][a]!, 9));
    expect(r.contact?.kind).toBe('cloud');
  });
  it('b. to (0, 0, 0.1) は free・(0, 0, 0.1)・当たり無し', () => {
    const r = move(FLOOR, [0, 0, 0.5], [0, 0, 0.1], {}, false);
    expect(r.kind).toBe('free');
    r.site.forEach((v, a) => expect(v).toBeCloseTo([0, 0, 0.1][a]!, 9));
    expect(r.contact?.hit).toBe(false);
  });
});

describe('UT-7059 30° に回した壁(x cos30 + y sin30 = 1.5、点の間隔 0.02)でも、連続したポインタ移動に壁沿いの位置が追従し、壁を越えない', () => {
  it('p0 (0, 0) から (0.05k, 0)(k = 1〜40)へ続けると、毎回、接線 (sin30, −cos30) の向きの位置がポインタの投影と 0.02 m 以内で、角が壁の線を越えない', () => {
    const c = Math.cos(Math.PI / 6);
    const sn = Math.sin(Math.PI / 6);
    // 壁の線の上の点: 足 1.5 (cos30, sin30) から線の向き (−sin30, cos30) へ t(−2〜2 を 0.02 間隔)、z 0〜0.6 を 0.05 間隔。
    const wall: Vec3[] = Array.from({ length: 201 }, (_, i) => -2 + i * 0.02).flatMap((t) => Array.from({ length: 13 }, (_, k): Vec3 => [1.5 * c - t * sn, 1.5 * sn + t * c, k * 0.05]));
    const points = [...FLOOR, ...wall];
    // 箱 M(半幅 0.25)の、法線 (cos30, sin30) の向きの最も先の角までの長さ。
    const reach = 0.25 * (c + sn);
    let at: Vec3 = [0, 0, 0.02];
    let slid = 0;
    for (let k = 1; k <= 40; k++) {
      const px = k * 0.05;
      const r = move(points, at, [px, 0, 0.02]);
      at = r.site;
      if (r.kind === 'slid') slid++;
      // 接線の向きの位置の差(当たる前は at = ポインタなので 0、当たった後はポインタを壁沿いの線へ落とした位置)。
      expect(Math.abs((at[0] - px) * sn - at[1] * c)).toBeLessThanOrEqual(0.02);
      expect(at[0] * c + at[1] * sn + reach).toBeLessThan(1.5);
      expect(at[2]).toBeCloseTo(0.02, 6);
    }
    expect(slid).toBeGreaterThan(0);
  });
  it('b. X まわり 30° に傾けた 1 m の立方体を 0.01 間隔の床で Y へ 0.05 刻みで 40 回動かすと、毎回ポインタと 0.02 m 以内で追従し、最も低い角は床 + 0.02', () => {
    const shape = new TiltedBox({ min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] });
    const quaternion = aboutX(30);
    const index = makeIndex(plane(-0.6, 0.6, -0.9, 2.9, 0, 0.01));
    const settings: SweepSettings = { ...SETTINGS, voxel: 0.01, stepHeight: 0.03, supportRatio: 0.01 };
    const map = buildHeightMap(shape, quaternion, 0.01);
    const bottom = (p: Vec3): number => site(shape.bounds({ position: p, quaternion }).min)[2];
    // 置いたときと同じく、落とし直しで決めた z から始める。
    const o = toI([0, 0, 1]);
    let at: Vec3 = [o[0], o[1], settleZ({ index, map, others: [], settings }, o[0], o[1], o[2] + map.lowest + settings.stepHeight).z];
    expect(Math.abs(bottom(at) - 0.02)).toBeLessThanOrEqual(0.001);
    for (let k = 1; k <= 40; k++) {
      const py = k * 0.05;
      const r = sweepMove({ index, shape, map, others: [], settings }, { position: at, quaternion }, { position: [at[0], toI([0, py, 0])[1], at[2]], quaternion });
      at = r.position;
      const s = site(at);
      expect(Math.abs(s[1] - py)).toBeLessThanOrEqual(0.02);
      expect(Math.abs(s[0])).toBeLessThanOrEqual(0.02);
      expect(Math.abs(bottom(at) - 0.02)).toBeLessThanOrEqual(0.001);
    }
    // 1 cm の床の点が多く、刻み・二分の判定を 40 回重ねるので時間の上限を延ばす。
  }, 60_000);
});

describe('UT-7060 内角(x 1 と y 1 の 2 面)では点が直線に並ばないので、壁ずりは直線の当てはめをやめて止めた当たりの normal を使い、stopped で止まる', () => {
  it('wallNormal は止めた当たりの normal ≈ (1, 1, 0)/√2 をそのまま返し、(0.73, 0.73) から p1 (2, 2) は stopped・p0 のまま', () => {
    const points = [...WALL, ...wallY(1, -2, 2, 0, 2)];
    const index = makeIndex(points);
    const shape = modelM();
    // 内角へ少し押し込んだ(当たる)位置。
    const at: ShapePose = { position: toI([0.74, 0.74, 0.02]), quaternion: ID };
    const stopContact = judgeContact(index, shape, at, [], SETTINGS, true);
    expect(stopContact.kind).toBe('cloud');
    expectVec(stopContact.normal, [Math.SQRT1_2, Math.SQRT1_2, 0], 2);
    const n = wallNormal(index, shape, at, stopContact, SETTINGS);
    expect(n).toBe(stopContact.normal);
    const r = move(points, [0.73, 0.73, 0.02], [2, 2, 0.02]);
    expect(r.kind).toBe('stopped');
    r.site.forEach((v, a) => expect(v).toBeCloseTo([0.73, 0.73, 0.02][a]!, 6));
  });
});

describe('UT-7032 c・d 問い合わせの打ち切りと外接箱の近道: 床に置いた 1 m の立方体の 1 回の移動は、床の点を形に問わずに p1 へ進む', () => {
  it('c. (0, 0) から (0.05, 0) へ free で進み、形への最短の問い合わせは足元の床の点の数(441)の 1/10 未満', () => {
    const cube = new FakeShape([{ min: [-0.5, -0.5, 0], max: [0.5, 0.5, 1] }]);
    const r = move(FLOOR, [0, 0, 0.02], [0.05, 0, 0.02], {}, true, cube);
    expect(r.kind).toBe('free');
    r.site.forEach((v, a) => expect(v).toBeCloseTo([0.05, 0, 0.02][a]!, 6));
    expect(cube.calls.closest).toBeLessThan(44);
  });
  it('d. 床へ 0.01 沈んで当たったまま始まる (0, 0, 0.01) → (0.05, 0, 0.01) は p1 へ進み、形への最短の問い合わせは床の点の数(14,641)の 1/10 未満', () => {
    const cube = new FakeShape([{ min: [-0.5, -0.5, 0], max: [0.5, 0.5, 1] }]);
    const r = move(FLOOR, [0, 0, 0.01], [0.05, 0, 0.01], {}, true, cube);
    expect(r.kind).toBe('free');
    expect(r.site[0]).toBeCloseTo(0.05, 6);
    expect(r.site[1]).toBeCloseTo(0, 6);
    expect(cube.calls.closest).toBeLessThan(FLOOR.length / 10);
  });
});

describe('UT-7033 e〜g 外接箱の近道で床の点を形に問わない: 床に置いた 1 m の立方体を壁へ斜めに押す 1 回の移動は、床の点を形に問わずに壁ずりする', () => {
  it('e. (0.77, 0) から (0.82, 0.03) は slid で y へ進み、形への最短の問い合わせは床の点の数(14,641)の 1/10 未満', () => {
    const cube = new FakeShape([{ min: [-0.5, -0.5, 0], max: [0.5, 0.5, 1] }]);
    const r = move([...FLOOR, ...wallX(1.3, -2, 2, 0, 1.5)], [0.77, 0, 0.02], [0.82, 0.03, 0.02], {}, true, cube);
    expect(r.kind).toBe('slid');
    expect(r.site[0]).toBeLessThanOrEqual(0.78 + 1e-6);
    expect(r.site[1]).toBeGreaterThan(0.01);
    expect(cube.calls.closest).toBeLessThan(FLOOR.length / 10);
  });
  it('f. 止めた当たりの判定と同じ走査で集めた点の wallNormal は、走査し直した wallNormal と同じ法線(斜めの壁)', () => {
    const points = [...FLOOR, ...wallX(0, -2, 2, 0, 1.5).map((p) => [1.2 + p[1] * 0.3, p[1], p[2]] as Vec3)];
    const index = makeIndex(points);
    const cube = new FakeShape([{ min: [-0.5, -0.5, 0], max: [0.5, 0.5, 1] }]);
    const at: ShapePose = { position: toI([0.69, 0, 0.02]), quaternion: ID };
    const wide: WideCollect = { z: cube.bounds(at).min[2], clearance: SETTINGS.clearance + SETTINGS.voxel, found: [] };
    const stopContact = judgeContact(index, cube, at, [], SETTINGS, true, PHYSICS_CONTACTS_MAX, wide);
    expect(stopContact).toEqual(judgeContact(index, cube, at, [], SETTINGS, true));
    expect(stopContact.kind).toBe('cloud');
    const merged = wallNormal(index, cube, at, stopContact, SETTINGS, wide.found);
    expect(merged).not.toBeNull();
    expect(merged).toEqual(wallNormal(index, cube, at, stopContact, SETTINGS));
  });
  it('g. 壁へ 5e-8 入って当たったまま始まる (0.78 + 5e-8, 0) から斜め (+0.05, +0.03) の 1 回の移動は、形への最短の問い合わせが床と壁の代表点の数の 1/10 未満', () => {
    const points = [...FLOOR, ...wallX(1.3, -2, 2, 0, 1.5)];
    const p0: Vec3 = [1.3 - 0.5 - 0.02 + 5e-8, 0, 0.02];
    const start = judgeContact(makeIndex(points), new FakeShape([{ min: [-0.5, -0.5, 0], max: [0.5, 0.5, 1] }]), { position: toI(p0), quaternion: ID }, [], SETTINGS, false);
    expect(start.hit).toBe(true);
    expect(start.nearest!).toBeCloseTo(0.02, 6);
    const cube = new FakeShape([{ min: [-0.5, -0.5, 0], max: [0.5, 0.5, 1] }]);
    const r = move(points, p0, [p0[0] + 0.05, 0.03, 0.02], {}, true, cube);
    expect(r.kind).toBe('slid');
    expect(r.site[1]).toBeGreaterThan(0.01);
    expect(cube.calls.closest).toBeLessThan(points.length / 10);
  });
  it('補. wallNormal を単体で呼ぶ(collected なし)と、底と同じ高さの床の点は走査に入っても壁の線に入れない', () => {
    const index = makeIndex(WALL);
    const shape = modelM();
    // 底を床の高さ(z 0)に置き、壁 x 1 の手前で止める。
    const at: ShapePose = { position: toI([0.74, 0, 0]), quaternion: ID };
    const stopContact = judgeContact(index, shape, at, [], SETTINGS, true);
    expect(stopContact.kind).toBe('cloud');
    expectVec(wallNormal(index, shape, at, stopContact, SETTINGS), [1, 0, 0], 6);
  });
});

// ---- 規則 B の使い回し(単体試験仕様 test-unit/model-physics-5.yml) ----

/** 床と、M(z 0.02)の +x の側面から 0.01 の 1 点(z 0.3)。 */
const NEAR_POINT: Vec3[] = [...FLOOR, [0.26, 0, 0.3]];
const poseAt = (p: Vec3) => ({ position: toI(p), quaternion: ID });

describe('UT-7708 startContactRule は from の nearest d0 があれば d0 より近づく姿勢だけを当たりとし、無ければ当たりの有無を答え、高さマップを要らない', () => {
  const shape = modelM();
  const withMap = { index: makeIndex(NEAR_POINT), shape, map: buildHeightMap(shape, ID, 0.05), others: [], settings: SETTINGS };
  const answers = (rule: (p: ReturnType<typeof poseAt>) => boolean) => ([[0.005, 0, 0.02], [-0.005, 0, 0.02], [0, 0.1, 0.02], [0, 0, 0.02]] as const).map((p) => rule(poseAt([...p])));
  it('a. d0 ≈ 0.01 の規則は x へ +0.005 だけ当たり、−0.005・y へ +0.1・from そのものは当たりでない', () => {
    expect(answers(startContactRule(withMap, poseAt([0, 0, 0.02])))).toEqual([true, false, false, false]);
  });
  it('b. 床だけなら from で当たらず、(0, 0, 0.01) は当たり、(0, 0, 0.03) は当たりでない', () => {
    const rule = startContactRule({ index: makeIndex(FLOOR), shape, others: [], settings: SETTINGS }, poseAt([0, 0, 0.02]));
    expect([rule(poseAt([0, 0, 0.01])), rule(poseAt([0, 0, 0.03]))]).toEqual([true, false]);
  });
  it('c. 高さマップを持たない入力でも a と同じ答え', () => {
    const noMap = { index: withMap.index, shape, others: [], settings: SETTINGS };
    expect(answers(startContactRule(noMap, poseAt([0, 0, 0.02])))).toEqual([true, false, false, false]);
  });
});

describe('UT-7709 sweepMove に startHits を渡すと from で求め直さず、p0 が進んでも始めの d0 で判定し、水平でない移動では to に当たりがあるときだけ startHits を問う', () => {
  const shape = modelM();
  const input = { index: makeIndex(NEAR_POINT), shape, map: buildHeightMap(shape, ID, 0.05), others: [], settings: SETTINGS };
  const R0 = startContactRule(input, poseAt([0, 0, 0.02]));
  const go = (from: Vec3, to: Vec3, horizontal: boolean, rule?: (p: ReturnType<typeof poseAt>) => boolean) => {
    const r = sweepMove(input, poseAt(from), poseAt(to), horizontal, rule);
    return { ...r, site: site(r.position) };
  };
  const near = (v: Vec3, e: Vec3) => e.forEach((x, a) => expect(v[a]).toBeCloseTo(x, 6));
  it('a. X の軸で (−0.04, 0) → (−0.005, 0) は、R0 ありは free・(−0.005, 0, 0.02)、なしは x ≈ −0.01 で止まる', () => {
    const w = go([-0.04, 0, 0.02], [-0.005, 0, 0.02], true, R0);
    expect(w.kind).toBe('free');
    near(w.site, [-0.005, 0, 0.02]);
    const wo = go([-0.04, 0, 0.02], [-0.005, 0, 0.02], true);
    expect(wo.kind).not.toBe('free');
    expect(wo.site[0]).toBeCloseTo(-0.01, 3);
  });
  it('b. X の軸で当たったままの (−0.005, 0) → (−0.002, 0) は、R0 ありは free・(−0.002, 0, 0.02)、なしは stopped・from のまま', () => {
    const w = go([-0.005, 0, 0.02], [-0.002, 0, 0.02], true, R0);
    expect(w.kind).toBe('free');
    near(w.site, [-0.002, 0, 0.02]);
    const wo = go([-0.005, 0, 0.02], [-0.002, 0, 0.02], true);
    expect(wo.kind).toBe('stopped');
    near(wo.site, [-0.005, 0, 0.02]);
  });
  it('c. 自由移動で b と同じ from・to は、R0 ありは free・to、なしは stopped・from', () => {
    const w = go([-0.005, 0, 0.02], [-0.002, 0, 0.02], false, R0);
    expect(w.kind).toBe('free');
    near(w.site, [-0.002, 0, 0.02]);
    const wo = go([-0.005, 0, 0.02], [-0.002, 0, 0.02], false);
    expect(wo.kind).toBe('stopped');
    near(wo.site, [-0.005, 0, 0.02]);
  });
  it('d. 自由移動で to (−0.5, 0, 0.02) に当たりが無ければ規則を問わず free・to', () => {
    let calls = 0;
    const counted = (p: ReturnType<typeof poseAt>): boolean => {
      calls++;
      return R0(p);
    };
    const r = go([0, 0, 0.02], [-0.5, 0, 0.02], false, counted);
    expect(r.kind).toBe('free');
    near(r.site, [-0.5, 0, 0.02]);
    expect(calls).toBe(0);
  });
});
