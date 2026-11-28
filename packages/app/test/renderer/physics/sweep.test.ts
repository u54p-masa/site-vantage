// ドラッグの 1 回の移動の拘束(詳細設計 §65.11。単体試験仕様 test-unit/model-physics-2.yml)。偽の ShapePort と手で並べた代表点の索引で、入力と期待はサイト座標で書く。
import { describe, expect, it, vi } from 'vitest';
import type { Vec3 } from '../../../src/shared/node-box.ts';
import { buildHeightMap } from '../../../src/renderer/physics/height-map.ts';
import { type Settled, settleZ } from '../../../src/renderer/physics/drop.ts';
import { type StartContactRule, type SweepResult, type SweepSettings, horizontalBase, startContactRule, sweepMove, wallNormal } from '../../../src/renderer/physics/sweep.ts';
import { type ContactModel, type GroundRef, type Quat, type ShapePort, type ShapePose, type WideCollect, judgeContact } from '../../../src/renderer/physics/contact.ts';
import { PHYSICS_CONTACTS_MAX, PHYSICS_TOWARDS_CENTROID_MIN_M } from '../../../src/renderer/physics/physics-constants.ts';
import { FLOOR, FakeShape, ID, O, SETTINGS, TiltedBox, aboutX, makeIndex, modelM, other, plane, site, toI, wallX, wallY } from './physics-fakes.ts';

// 落とし直しの引数と答えを見るため、drop.ts の settleZ を本物へ素通しする spy に包む(UT-7740・UT-7741)。
// 判定に渡る除外範囲を見るため、contact.ts の judgeContact も本物へ素通しする spy に包む(UT-7729 c)。
vi.mock('../../../src/renderer/physics/contact.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/renderer/physics/contact.ts')>();
  return { ...actual, judgeContact: vi.fn(actual.judgeContact) };
});
vi.mock('../../../src/renderer/physics/drop.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/renderer/physics/drop.ts')>();
  return { ...actual, settleZ: vi.fn(actual.settleZ) };
});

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
  it('d. 落ちた穴の底(支持 −0.3)の範囲より上の穴の壁の点に当たれば段差の乗り越えへ進み、free・z 0.02', () => {
    const pit = [...plane(-0.2, 0.3, -0.2, 0.3, -0.3), [0.31, 0, -0.15] as Vec3];
    const r = move(pit, [0, 0, 0.02], [0.05, 0, 0.02]);
    expect(r.kind).toBe('free');
    expect(r.site[2]).toBeCloseTo(0.02, 6);
  });
  it('e. 底 0.12 では通れても、割合なしで落とし直した z 0.07 で相手 B に当たれば x < 0.05 で止まり当たりを返す', () => {
    const B = other('B', new FakeShape([{ min: [0.285, -0.05, 0], max: [0.4, 0.05, 0.1] }]), [0, 0, 0]);
    const r = move([[0.075, 0.025, 0.05]], [0, 0, 0.02], [0.05, 0, 0.02], {}, true, modelM(), [B]);
    expect(r.site[0]).toBeLessThan(0.05);
    expect(r.contact?.hit).toBe(true);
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
  it('UT-7053 分岐: 接線が PHYSICS_SLIDE_MIN_ADVANCE_M に満たず押し出さない k = 0 の 1 本も +y の相手 B で進めず、向きの探索でも進めなければ stopped', () => {
    const B = other('B', new FakeShape([{ min: [-1, 0.2525, 0], max: [0.9, 0.6, 1] }]), [0, 0, 0]);
    const r = move(WALL, [0, 0, 0.02], [2, 0.005, 0.02], {}, true, modelM(), [B]);
    expect(r.kind).toBe('stopped');
    expect(r.site[0]).toBeCloseTo(0.73, 2);
    expect(r.site[1]).toBeLessThan(0.0025);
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
  // 当たりが残る水平の移動は壁ずりしない(詳細設計 §65.21.2)ので、相手の側へ進む斜めの移動は stopped・from のまま(mmview2 の同じ試験と同じ)。
  it('g. 壁へ 5e-8 入って当たったまま始まる (0.78 + 5e-8, 0) から斜め (+0.05, +0.03) の 1 回の移動は、相手の側へ進むので stopped・from のままで、形への最短の問い合わせが床と壁の代表点の数の 1/10 未満', () => {
    const points = [...FLOOR, ...wallX(1.3, -2, 2, 0, 1.5)];
    const p0: Vec3 = [1.3 - 0.5 - 0.02 + 5e-8, 0, 0.02];
    const start = judgeContact(makeIndex(points), new FakeShape([{ min: [-0.5, -0.5, 0], max: [0.5, 0.5, 1] }]), { position: toI(p0), quaternion: ID }, [], SETTINGS, false);
    expect(start.hit).toBe(true);
    expect(start.nearest!).toBeCloseTo(0.02, 6);
    const cube = new FakeShape([{ min: [-0.5, -0.5, 0], max: [0.5, 0.5, 1] }]);
    const r = move(points, p0, [p0[0] + 0.05, 0.03, 0.02], {}, true, cube);
    expect(r.kind).toBe('stopped');
    r.site.forEach((v, a) => expect(Math.abs(v - p0[a]!)).toBeLessThanOrEqual(1e-9));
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

describe('UT-7708 startContactRule の値の hits は、from の nearest d0 があれば d0 より近づく姿勢だけを当たりとし、無ければ当たりの有無を答え、高さマップを要らない', () => {
  const shape = modelM();
  const withMap = { index: makeIndex(NEAR_POINT), shape, map: buildHeightMap(shape, ID, 0.05), others: [], settings: SETTINGS };
  const answers = (rule: StartContactRule) => ([[0.005, 0, 0.02], [-0.005, 0, 0.02], [0, 0.1, 0.02], [0, 0, 0.02]] as const).map((p) => rule.hits(poseAt([...p])));
  it('a. d0 ≈ 0.01 の規則は x へ +0.005 だけ当たり、−0.005・y へ +0.1・from そのものは当たりでない', () => {
    expect(answers(startContactRule(withMap, poseAt([0, 0, 0.02])))).toEqual([true, false, false, false]);
  });
  it('b. 床だけなら from で当たらず、(0, 0, 0.01) は当たり、(0, 0, 0.03) は当たりでない', () => {
    const rule = startContactRule({ index: makeIndex(FLOOR), shape, others: [], settings: SETTINGS }, poseAt([0, 0, 0.02]));
    expect([rule.hits(poseAt([0, 0, 0.01])), rule.hits(poseAt([0, 0, 0.03]))]).toEqual([true, false]);
  });
  it('c. 高さマップを持たない入力でも a と同じ答え', () => {
    const noMap = { index: withMap.index, shape, others: [], settings: SETTINGS };
    expect(answers(startContactRule(noMap, poseAt([0, 0, 0.02])))).toEqual([true, false, false, false]);
  });
});

describe('UT-7709 sweepMove に startRule を渡すと from で求め直さず、p0 が進んでも始めの d0 で判定し、水平でない移動では to の当たりを規則の worse で読む', () => {
  const shape = modelM();
  const input = { index: makeIndex(NEAR_POINT), shape, map: buildHeightMap(shape, ID, 0.05), others: [], settings: SETTINGS };
  const R0 = startContactRule(input, poseAt([0, 0, 0.02]));
  const go = (from: Vec3, to: Vec3, horizontal: boolean, rule?: StartContactRule) => {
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
  it('d. 自由移動で to (−0.5, 0, 0.02) に当たりが無ければ規則の hits を問わず free・to', () => {
    let calls = 0;
    const counted: StartContactRule = {
      ...R0,
      hits: (p, g) => {
        calls++;
        return R0.hits(p, g);
      },
    };
    const r = go([0, 0, 0.02], [-0.5, 0, 0.02], false, counted);
    expect(r.kind).toBe('free');
    near(r.site, [-0.5, 0, 0.02]);
    expect(calls).toBe(0);
  });
});

// ---- 接地の除外範囲・当たりが残る水平の移動(単体試験仕様 test-unit/model-physics-6.yml) ----

/** サイトの z の支持の接地(I)。 */
const G = (z: number): GroundRef => ({ support: z - O[2] });
/** 戻りの接地のサイトの z(無ければ null)。 */
const groundSite = (r: { readonly ground: GroundRef | null }): number | null => (r.ground === null ? null : r.ground.support + O[2]);
/** M の側面の外 0.01・支持 + stepHeight 以下の低い点と、より上の高い点。 */
const LOW: Vec3 = [0.26, 0, 0.05];
const HIGH: Vec3 = [0.26, 0, 0.3];
const zRotQ = (deg: number): Quat => [0, 0, Math.sin((deg * Math.PI) / 360), Math.cos((deg * Math.PI) / 360)];

interface MoveOptions {
  readonly ground?: GroundRef | null;
  readonly settings?: Partial<SweepSettings>;
  readonly horizontal?: boolean;
  readonly shape?: FakeShape;
  readonly others?: readonly ContactModel[];
  readonly rule?: StartContactRule;
  /** to の四元数(省けば ID)。 */
  readonly toQuat?: Quat;
}

function moveG(points: readonly Vec3[], p0: Vec3, p1: Vec3, o: MoveOptions = {}): SweepResult & { readonly site: Vec3 } {
  const shape = o.shape ?? modelM();
  const toQuat = o.toQuat ?? ID;
  const input = { index: makeIndex(points), shape, map: buildHeightMap(shape, toQuat, 0.05), others: o.others ?? [], settings: { ...SETTINGS, ...o.settings } };
  const r = sweepMove(input, { position: toI(p0), quaternion: ID }, { position: toI(p1), quaternion: toQuat }, o.horizontal ?? true, o.rule, o.ground);
  return { ...r, site: site(r.position) };
}

const ruleOf = (points: readonly Vec3[], from: Vec3, ground: GroundRef | null | undefined, horizontal: boolean, extra: { readonly shape?: FakeShape; readonly others?: readonly ContactModel[]; readonly settings?: Partial<SweepSettings> } = {}): StartContactRule =>
  startContactRule({ index: makeIndex(points), shape: extra.shape ?? modelM(), others: extra.others ?? [], settings: { ...SETTINGS, ...extra.settings } }, poseAt(from), ground, horizontal);

const contactsSite = (r: SweepResult): Vec3[] => (r.contact?.contacts ?? []).map(site);

describe('UT-7723 startContactRule の excludes・embedded・towards・maxSupport と hits の接地の読み方は、接地の有無・範囲を当てた始めの判定・horizontal で決まる', () => {
  const P0: Vec3 = [0, 0, 0.02];
  it('a. 床・接地なし・horizontal 真は excludes 真・embedded 偽・towards null・maxSupport null', () => {
    expect(ruleOf(FLOOR, P0, null, true)).toMatchObject({ excludes: true, embedded: false, towards: null, maxSupport: null });
  });
  it('b. 床と低い点・{support: 0}・horizontal 真は excludes 真・embedded 偽で、接地ありの hits は当たり無し、接地なしは当たり', () => {
    const rule = ruleOf([...FLOOR, LOW], P0, G(0), true);
    expect(rule).toMatchObject({ excludes: true, embedded: false });
    expect(rule.hits(poseAt([0.005, 0, 0.02]), G(0))).toBe(false);
    expect(rule.hits(poseAt([0.005, 0, 0.02]))).toBe(true);
  });
  it('c. 床と高い点・{support: 0}・horizontal 偽は excludes 偽・embedded 偽・towards null・maxSupport null で、hits は接地を読まない', () => {
    const rule = ruleOf([...FLOOR, HIGH], P0, G(0), false);
    expect(rule).toMatchObject({ excludes: false, embedded: false, towards: null, maxSupport: null });
    expect(rule.hits(poseAt([0.005, 0, 0.02]), G(0))).toBe(true);
    expect(rule.hits(poseAt([-0.005, 0, 0.02]))).toBe(false);
  });
  it('d. c を horizontal 真にすると embedded 真・towards (1, 0, 0)・maxSupport 0 + 1e-6', () => {
    const rule = ruleOf([...FLOOR, HIGH], P0, G(0), true);
    expect(rule.embedded).toBe(true);
    rule.towards!.forEach((v, a) => expect(v).toBeCloseTo([1, 0, 0][a]!, 12));
    expect(rule.maxSupport! + O[2]).toBeCloseTo(1e-6, 12);
  });
  it('e. 床・接地なし・from (0, 0, 0.005)・horizontal 真は excludes 偽(接地が null で当たる)・embedded 真・towards null・maxSupport (0.005 − 0.02) + 1e-6', () => {
    const rule = ruleOf(FLOOR, [0, 0, 0.005], null, true);
    expect(rule).toMatchObject({ excludes: false, embedded: true, towards: null });
    expect(rule.maxSupport! + O[2]).toBeCloseTo(0.005 - 0.02 + 1e-6, 12);
  });
});

describe('UT-7724 startContactRule の d0 は範囲を当てて当たれば範囲なし・collect 偽で求め直し、点群とモデルの両方に当たっても collect 偽の最短にそろえ、worse は r.hit かつ d0 無し・nearest 無し・nearest < d0 − 1 μm のどれかで真', () => {
  const P0: Vec3 = [0, 0, 0.02];
  const FAR_HIGH: Vec3 = [0.265, 0, 0.3];
  const B = (): ContactModel => other('B', new FakeShape([{ min: [0.24, -0.1, 0], max: [0.5, 0.1, 1] }]), [0, 0, 0]);
  it('a. 床と低い点と (0.265, 0, 0.3)・horizontal 偽で、hits((0.003, 0, 0.02)) は当たり、hits((−0.003, 0, 0.02)) は当たり無し(d0 は低い点の 0.01)', () => {
    const rule = ruleOf([...FLOOR, LOW, FAR_HIGH], P0, G(0), false);
    expect(rule.hits(poseAt([0.003, 0, 0.02]))).toBe(true);
    expect(rule.hits(poseAt([-0.003, 0, 0.02]))).toBe(false);
  });
  const points = [...FLOOR, FAR_HIGH];
  const d0 = judgeContact(makeIndex(points), modelM(), poseAt(P0), [B()], SETTINGS, false).nearest!;
  const rule = ruleOf(points, P0, G(0), true, { others: [B()] });
  const res = (hit: boolean, nearest: number | null) => ({ hit, kind: null, contacts: [], models: [], normal: null, nearest });
  it('b. 床と (0.265, 0, 0.3) と M に重なる相手 B・horizontal 真は excludes 偽', () => {
    expect(rule.excludes).toBe(false);
    expect(d0).toBeCloseTo(0.015, 6);
  });
  it('c〜f. b の規則の worse は hit 偽で偽、nearest null で真、d0 − 1e-6 で偽、d0 − 1.1e-6 で真', () => {
    expect(rule.worse(res(false, null))).toBe(false);
    expect(rule.worse(res(true, null))).toBe(true);
    expect(rule.worse(res(true, d0 - 1e-6))).toBe(false);
    expect(rule.worse(res(true, d0 - 1.1e-6))).toBe(true);
  });
  it('g. 床だけで作った規則(d0 無し)の worse は {hit 真, nearest 0.5} で真', () => {
    expect(ruleOf(FLOOR, P0, null, true).worse(res(true, 0.5))).toBe(true);
  });
  it('UT-7724 分岐: 接地なしで点群とモデルの両方に当たる水平の規則も、d0 を collect 偽の点群の最短にそろえる(d0 − 1e-6 は悪化でない)', () => {
    const r = ruleOf(points, P0, null, true, { others: [B()] });
    expect(r.worse(res(true, d0 - 1e-6))).toBe(false);
    expect(r.worse(res(true, d0 - 1.1e-6))).toBe(true);
  });
});

describe('UT-7725 当たりが残る水平の移動の向き n_c は、直線なら法線を重心の側へ、直線でなければ中心から重心へ、重心が中心から 1 mm 以内・接触点なしなら無しで、モデルだけの接触点からも求め、帯の下限は中心の深さで切る', () => {
  const P0: Vec3 = [0, 0, 0.02];
  const at3 = (pts: readonly Vec3[]) => pts.map((p): Vec3 => [p[0], p[1], 0.3]);
  const embedded = (pts: readonly Vec3[], extra: Parameters<typeof ruleOf>[4] = {}, from: Vec3 = P0) => ruleOf([...FLOOR, ...pts], from, G(0), true, extra);
  it('a. x 0.26・y [−0.4, 0.4] の壁は (1, 0, 0)', () => {
    const t = embedded(at3(wallX(0.26, -0.4, 0.4, 0, 0))).towards!;
    t.forEach((v, a) => expect(v).toBeCloseTo([1, 0, 0][a]!, 12));
  });
  it('b. x [0.255, 0.265]・y [0.095, 0.105] の塊は (0.26, 0.1) を正規化した向き', () => {
    const blob: Vec3[] = [];
    for (let i = 0; i <= 5; i++) for (let j = 0; j <= 5; j++) blob.push([0.255 + 0.002 * i, 0.095 + 0.002 * j, 0.3]);
    const t = embedded(blob).towards!;
    const l = Math.hypot(0.26, 0.1);
    t.forEach((v, a) => expect(v).toBeCloseTo([0.26 / l, 0.1 / l, 0][a]!, 6));
  });
  it('c. (±0.26, y0, 0.3) の重心が中心から 2⁻¹⁰ なら null、0.0011 なら (0, 1, 0)', () => {
    expect(embedded([[0.26, 2 ** -10, 0.3], [-0.26, 2 ** -10, 0.3]]).towards).toBeNull();
    const t = embedded([[0.26, 0.0011, 0.3], [-0.26, 0.0011, 0.3]]).towards!;
    t.forEach((v, a) => expect(v).toBeCloseTo([0, 1, 0][a]!, 12));
  });
  it('d. 点なしで UT-7724 b の B に重なれば、モデルの重なりの中心から (1, 0, 0)', () => {
    const B = other('B', new FakeShape([{ min: [0.24, -0.1, 0], max: [0.5, 0.1, 1] }]), [0, 0, 0]);
    const rule = embedded([], { others: [B] });
    expect(rule.embedded).toBe(true);
    rule.towards!.forEach((v, a) => expect(v).toBeCloseTo([1, 0, 0][a]!, 12));
  });
  it('e. 外接箱が索引の範囲から出た M(outside stop)は towards null・embedded 真・maxSupport あり', () => {
    const rule = embedded([], {}, [0, 5.1, 0.02]);
    expect(rule).toMatchObject({ embedded: true, towards: null });
    expect(rule.maxSupport).not.toBeNull();
  });
  it('f. x [−0.005, 0.005] の板で壁 x 0.015 と、(−0.0001, 0.4, 0.3) は当たり(中心の深さより深い)、(0.0001, 0.4, 0.3) は当たり無し', () => {
    const plate = (): FakeShape => new FakeShape([{ min: [-0.005, -0.25, 0], max: [0.005, 0.25, 0.5] }]);
    const wall = wallX(0.015, -1, 1, 0, 0.6);
    for (const [x, hit] of [[-0.0001, true], [0.0001, false]] as const) {
      const rule = embedded([...wall, [x, 0.4, 0.3]], { shape: plate() });
      expect(rule.embedded).toBe(true);
      expect(rule.hits(poseAt([0, 0.3, 0.02]))).toBe(hit);
    }
  });
  it('g. PHYSICS_TOWARDS_CENTROID_MIN_M は 0.001', () => {
    expect(PHYSICS_TOWARDS_CENTROID_MIN_M).toBe(0.001);
  });
});

describe('UT-7726 当たりが残る水平の移動の hits は、towards への変位が 1 μm ちょうどなら進んでいないとして帯つきの距離の規則で読み、超えれば当たり、towards が無ければ距離の規則だけで読む', () => {
  const wall = ruleOf([...FLOOR, ...wallX(0.26, -0.4, 0.4, 0.3, 0.3)], [0, 0, 0.02], G(0), true);
  const none = ruleOf([...FLOOR, [0.26, 2 ** -10, 0.3], [-0.26, 2 ** -10, 0.3]], [0, 0, 0.02], G(0), true);
  it('a〜d. 壁の規則は x +1e-6 で当たり無し、+1.5e-6 で当たり、x −0.1・y +0.1 は当たり無し', () => {
    expect(wall.towards).not.toBeNull();
    expect(wall.hits(poseAt([1e-6, 0, 0.02]))).toBe(false);
    expect(wall.hits(poseAt([1.5e-6, 0, 0.02]))).toBe(true);
    expect(wall.hits(poseAt([-0.1, 0, 0.02]))).toBe(false);
    expect(wall.hits(poseAt([0, 0.1, 0.02]))).toBe(false);
  });
  it('e・f. 向き無しの規則は x +0.005 で当たり(d0 0.01 より近い)、y +0.1 で当たり無し', () => {
    expect(none).toMatchObject({ embedded: true, towards: null });
    expect(none.hits(poseAt([0.005, 0, 0.02]))).toBe(true);
    expect(none.hits(poseAt([0, 0.1, 0.02]))).toBe(false);
  });
});

describe('UT-7727 horizontalBase は接地があれば from の z と supportedZ の大きいほう、無ければ from のままで、四元数は変えない', () => {
  const q = zRotQ(30);
  const shape = modelM();
  const map = buildHeightMap(shape, q, 0.05);
  const base = (z: number, ground: GroundRef | null, settings: Partial<SweepSettings> = {}) => horizontalBase({ map, settings: { ...SETTINGS, ...settings } }, { position: toI([0.3, -0.2, z]), quaternion: q }, ground);
  const check = (r: ShapePose, z: number) => {
    const p = site(r.position);
    expect(p[0]).toBe(0.3);
    expect(p[1]).toBe(-0.2);
    expect(p[2]).toBeCloseTo(z, 9);
    expect(r.quaternion).toBe(q);
  };
  it('a. 接地なし・from z 0.005 は z 0.005', () => check(base(0.005, null), 0.005));
  it('b. {support: 0}・from z 0.02 は z 0.02', () => check(base(0.02, G(0)), 0.02));
  it('c. {support: 0}・from z 0.005 は z 0.02(上げる)', () => check(base(0.005, G(0)), 0.02));
  it('d. {support: 0}・from z 0.05 は z 0.05(上げない)', () => check(base(0.05, G(0)), 0.05));
  it('e. clearance 0.05・{support: 0}・from z 0.02 は z 0.05', () => check(base(0.02, G(0), { clearance: 0.05 }), 0.05));
  it('UT-7727 分岐: 接地を渡さなければ from のまま', () => {
    const from = { position: toI([0, 0, 0.005]), quaternion: q };
    expect(horizontalBase({ map, settings: SETTINGS }, from)).toBe(from);
  });
});

describe('UT-7728 水平の sweepMove は側面の低い物を当たりに数えずに進み、戻りの ground に採った位置の接地を返し、留まれば from の接地、outside なら null、水平でない移動はいつも from の接地', () => {
  const LOWS = [...FLOOR, LOW];
  it('a. to (−0.5, 0) は free・ground {support: 0}', () => {
    const r = moveG(LOWS, [0, 0, 0.02], [-0.5, 0, 0.02], { ground: G(0) });
    expect(r.kind).toBe('free');
    expect(groundSite(r)).toBeCloseTo(0, 9);
  });
  it('b. 低い点をまたぐ to (1, 0) は free・(1, 0, 0.02)・当たり無し・ground {support: 0}', () => {
    const r = moveG(LOWS, [0, 0, 0.02], [1, 0, 0.02], { ground: G(0) });
    expect(r.kind).toBe('free');
    r.site.forEach((v, a) => expect(v).toBeCloseTo([1, 0, 0.02][a]!, 6));
    expect(r.contact?.hit).toBe(false);
    expect(groundSite(r)).toBeCloseTo(0, 9);
  });
  it('c. from (0, 0, 0.005) から to (0.1, 0) は free・z 0.02・ground {support: 0}(底を上げて読む)', () => {
    const r = moveG(LOWS, [0, 0, 0.005], [0.1, 0, 0.005], { ground: G(0) });
    expect(r.kind).toBe('free');
    expect(r.site[2]).toBeCloseTo(0.02, 6);
    expect(groundSite(r)).toBeCloseTo(0, 9);
  });
  const WALL1 = [...FLOOR, ...wallX(1, -2, 2, 0, 2)];
  it('d. 床と壁で (0.73, 0, 0.02)・{support: −0.001} から to (0.8, 0) は stopped・from のまま・ground {support: −0.001}', () => {
    const r = moveG(WALL1, [0.73, 0, 0.02], [0.8, 0, 0.02], { ground: G(-0.001) });
    expect(r.kind).toBe('stopped');
    r.site.forEach((v, a) => expect(v).toBeCloseTo([0.73, 0, 0.02][a]!, 9));
    expect(groundSite(r)).toBeCloseTo(-0.001, 9);
  });
  it('e. outside free で範囲の外の to (−6, 0) は outside・ground null', () => {
    const r = moveG([...plane(-5.2, 5.2, -1, 1, 0), ...wallX(1, -2, 2, 0, 2)], [0.73, 0, 0.02], [-6, 0, 0.02], { ground: G(-0.001), settings: { outside: 'free' } });
    expect(r.kind).toBe('outside');
    expect(r.ground).toBeNull();
  });
  it('f. Z の軸の to (0.73, 0, 0.3) は free、回転で壁へ食い込む to は stopped で、どちらも ground {support: −0.001}', () => {
    const up = moveG(WALL1, [0.73, 0, 0.02], [0.73, 0, 0.3], { ground: G(-0.001), horizontal: false });
    expect(up.kind).toBe('free');
    expect(groundSite(up)).toBeCloseTo(-0.001, 9);
    const rot = moveG(WALL1, [0.73, 0, 0.02], [0.73, 0, 0.02], { ground: G(-0.001), horizontal: false, toQuat: zRotQ(20) });
    expect(rot.kind).toBe('stopped');
    expect(groundSite(rot)).toBeCloseTo(-0.001, 9);
  });
  it('UT-7728 分岐: 水平でない移動で outside free の範囲の外の to は outside・ground null', () => {
    const r = moveG(BIG_FLOOR, [4, 0, 0.02], [6, 0, 0.3], { ground: G(0), horizontal: false, settings: { outside: 'free' } });
    expect(r.kind).toBe('outside');
    expect(r.ground).toBeNull();
  });
});

describe('UT-7729 水平の移動の範囲の当て方: 落とす前は from の接地、落ちた位置はその落とし直しの支持で from の接地に依らず、fallback に落ちた位置には当てない', () => {
  const PTS = [...FLOOR, [0.76, 0, 0.05] as Vec3];
  for (const [label, ground] of [['a. 接地なし', null], ['b. {support: 0}', G(0)]] as const) {
    it(`${label} は free・(0.5, 0, 0.02)・当たり無し・ground {support: 0}`, () => {
      const r = moveG(PTS, [0.45, 0, 0.02], [0.5, 0, 0.02], { ground });
      expect(r.kind).toBe('free');
      r.site.forEach((v, a) => expect(v).toBeCloseTo([0.5, 0, 0.02][a]!, 6));
      expect(r.contact?.hit).toBe(false);
      expect(groundSite(r)).toBeCloseTo(0, 9);
    });
  }
  it('c. 床が x ≤ 0.2 だけで、落下先の側面の外の点 (0.81, 0, −0.95) があっても、段差の乗り越えが下限 p0 の底で留めて通すので止まらず free で、落下先の位置には範囲を当てない', () => {
    const judge = vi.mocked(judgeContact);
    judge.mockClear();
    const pts = [...plane(-3, 0.2, -3, 3, 0), [0.81, 0, -0.95] as Vec3];
    const r = moveG(pts, [0, 0, 0.02], [0.6, 0, 0.02], { ground: G(0) });
    expect(r.kind).toBe('free');
    // 仕様の期待は z 0.02 だが、x 0.6 の M では点 (0.81, 0, −0.95) が足元の内側(側面から 0.04)に入り、1 の落とし直しの落下先(z −1)が当たらずに通るので z −1 になる(報告で仕様へ差し戻す)。
    // 点が側面のすぐ外にある x 0.55 付近の刻みでは、2 が下限 p0 の底 0.02 で留めて通す(z 0.02 の位置を通る)。
    expect(r.site[2]).toBeCloseTo(-1, 6);
    const edge = moveG(pts, [0, 0, 0.02], [0.555, 0, 0.02], { ground: G(0) });
    expect(edge.kind).toBe('free');
    expect(edge.site[2]).toBeCloseTo(0.02, 6);
    // 落下先(箱の底 z −1)の位置の判定には除外範囲を渡さない。
    const atFallback = judge.mock.calls.filter((c) => Math.abs(c[2].position[2] - toI([0, 0, -1])[2]) < 1e-9);
    expect(atFallback.length).toBeGreaterThan(0);
    for (const c of atFallback) expect(c[8]).toBeUndefined();
  });
});

describe('UT-7730 当たりが残る水平の移動は相手の側へ進まず、沿う・離れる向きへは動き、slide が真でも壁ずりせず、支持を上げないので段に登らない', () => {
  const W = wallX(0.26, -5, 5, 0, 0.6);
  const PTS = [...plane(-1, 1, -5.2, 5.2, 0), ...W];
  const P0: Vec3 = [0, 0, 0.02];
  it('a. X の軸で to (0.1, 0) は stopped・x ≤ 1e-6', () => {
    const r = moveG(PTS, P0, [0.1, 0, 0.02], { ground: G(0) });
    expect(r.kind).toBe('stopped');
    expect(r.site[0]).toBeLessThanOrEqual(1e-6);
  });
  it('b. Y の軸で to (0, 0.5) は free・(0, 0.5, 0.02)・当たり種類 cloud・ground {support: 0}', () => {
    const r = moveG(PTS, P0, [0, 0.5, 0.02], { ground: G(0) });
    expect(r.kind).toBe('free');
    r.site.forEach((v, a) => expect(v).toBeCloseTo([0, 0.5, 0.02][a]!, 6));
    expect(r.contact?.kind).toBe('cloud');
    expect(groundSite(r)).toBeCloseTo(0, 9);
  });
  it('c. to (−0.3, 0) は free・当たり無し', () => {
    const r = moveG(PTS, P0, [-0.3, 0, 0.02], { ground: G(0) });
    expect(r.kind).toBe('free');
    expect(r.contact?.hit).toBe(false);
  });
  it('d. XY の面で to (0.1, 0.5) は stopped(slid でない)', () => {
    expect(moveG(PTS, P0, [0.1, 0.5, 0.02], { ground: G(0) }).kind).toBe('stopped');
  });
  const stepY = (): Vec3[] => [...plane(-1, 1, -5.2, 0.39, 0), ...plane(-1, 1, 0.4, 5.2, 0.08), ...wallY(0.4, -1, 1, 0, 0.08 - 1e-9, 0.04)];
  it('e. y 0.4 より先の上面 0.08 の段へ to (0, 0.5) は stopped・z 0.02・y < 0.15', () => {
    const r = moveG([...stepY(), ...W], P0, [0, 0.5, 0.02], { ground: G(0) });
    expect(r.kind).toBe('stopped');
    expect(r.site[2]).toBeCloseTo(0.02, 6);
    expect(r.site[1]).toBeLessThan(0.15);
  });
  it('f. e の壁を外すと段に登り z 0.10・ground {support: 0.08}', () => {
    const r = moveG(stepY(), P0, [0, 0.5, 0.02], { ground: G(0) });
    expect(r.site[2]).toBeCloseTo(0.1, 6);
    expect(groundSite(r)).toBeCloseTo(0.08, 6);
  });
  it('g. outside stop で (0, 4.8, 0.02) から範囲の外の to (0, 5.5) は stopped(slid でない)', () => {
    expect(moveG(PTS, [0, 4.8, 0.02], [0, 5.5, 0.02], { ground: G(0) }).kind).toBe('stopped');
  });
});

describe('UT-7731 止めた・滑った・段に乗った結果の当たりは、その位置を判定した接地の範囲で求め、通れなかった試しはその判定に当てた接地を持つ', () => {
  const WALL2 = [...FLOOR, ...wallX(1, -2, 2, 0, 2)];
  const above = (r: SweepResult, z: number) => {
    const pts = contactsSite(r);
    expect(pts.length).toBeGreaterThan(0);
    for (const p of pts) expect(p[2]).toBeGreaterThan(z + 1e-6);
  };
  it('a. X の軸で to (2, 0)・slide 偽は stopped・x ≈ 0.73・ground {support: 0}・接触点がどれも z 0.10 より上', () => {
    const r = moveG(WALL2, [0, 0, 0.02], [2, 0, 0.02], { ground: G(0), settings: { slide: false } });
    expect(r.kind).toBe('stopped');
    expect(r.site[0]).toBeCloseTo(0.73, 2);
    expect(groundSite(r)).toBeCloseTo(0, 9);
    above(r, 0.1);
  });
  it('b. XY の面で to (2, 1)・slide 真は slid・ground {support: 0}・接触点がどれも z 0.10 より上', () => {
    const r = moveG(WALL2, [0, 0, 0.02], [2, 1, 0.02], { ground: G(0) });
    expect(r.kind).toBe('slid');
    expect(groundSite(r)).toBeCloseTo(0, 9);
    above(r, 0.1);
  });
  it('c. 上面 0.08 の段の上の壁(x 1.2)へ X の軸で to (2, 0) は stopped・x ≈ 0.93・z 0.10・ground {support: 0.08}、接触点は z 0.13 の壁の点を含み、どれも z 0.10 より上', () => {
    const pts = [...FLOOR.filter((p) => p[0] < 0.5), ...plane(0.5, 3, -2, 2, 0.08), ...wallX(0.5, -2, 2, 0, 0.08 - 1e-9, 0.04), ...wallX(1.2, -2, 2, 0.08, 2)];
    const r = moveG(pts, [0, 0, 0.02], [2, 0, 0.02], { ground: G(0), settings: { slide: false } });
    expect(r.kind).toBe('stopped');
    expect(r.site[0]).toBeCloseTo(0.93, 2);
    expect(r.site[2]).toBeCloseTo(0.1, 6);
    expect(groundSite(r)).toBeCloseTo(0.08, 6);
    // 止めた当たりは通れなかった試しの位置と from の接地 {support: 0} で求めるので、z 0.13 の壁の点を含み、どれも z 0.10 より上。
    expect(contactsSite(r).some((p) => Math.abs(p[0] - 1.2) < 1e-6 && Math.abs(p[2] - 0.13) < 1e-6)).toBe(true);
    above(r, 0.1);
  });
});

describe('UT-7732 水平でない移動は from の接地で試す姿勢の範囲を作るので、床の上で側面の低い物に寄せたまま回せ、接地が無ければ低い物に近づく回転で止まる', () => {
  const LOWS = [...FLOOR, LOW];
  it('a. {support: 0} は free・to の四元数・ground {support: 0}', () => {
    const r = moveG(LOWS, [0, 0, 0.02], [0, 0, 0.02], { ground: G(0), horizontal: false, toQuat: zRotQ(10) });
    expect(r.kind).toBe('free');
    expect(r.quaternion).toEqual(zRotQ(10));
    expect(groundSite(r)).toBeCloseTo(0, 9);
  });
  it('b. 接地なしは stopped・from の四元数', () => {
    const r = moveG(LOWS, [0, 0, 0.02], [0, 0, 0.02], { horizontal: false, toQuat: zRotQ(10) });
    expect(r.kind).toBe('stopped');
    expect(r.quaternion).toEqual(ID);
  });
});

describe('UT-7740 当たりが残る水平の移動の落とし直しは settleZ に maxSupport を渡し、1 は割合あり、2 は割合なし・下限 minZ で落とす', () => {
  const settle = vi.mocked(settleZ);
  const W = wallX(0.26, -5, 5, 0, 0.6);
  const calls = () => settle.mock.calls.map((c, i) => ({ options: c[4] ?? {}, result: settle.mock.results[i]!.value as Settled }));
  it('a. UT-7730 b の移動の 1 の落とし直しは maxSupport 1e-6 で割合あり', () => {
    settle.mockClear();
    moveG([...plane(-1, 1, -5.2, 5.2, 0), ...W], [0, 0, 0.02], [0, 0.5, 0.02], { ground: G(0) });
    const cs = calls();
    expect(cs.length).toBeGreaterThan(0);
    for (const c of cs) {
      expect(c.options.maxSupport! + O[2]).toBeCloseTo(1e-6, 12);
      expect(c.options.requireRatio).toBeUndefined();
    }
  });
  it('b. UT-7730 e の段の縁の 2 の落とし直しは maxSupport 1e-6・requireRatio 偽・minZ = from の z で、段の鍵 0.08 を選ばない', () => {
    settle.mockClear();
    const pts = [...plane(-1, 1, -5.2, 0.39, 0), ...plane(-1, 1, 0.4, 5.2, 0.08), ...wallY(0.4, -1, 1, 0, 0.08 - 1e-9, 0.04), ...W];
    moveG(pts, [0, 0, 0.02], [0, 0.5, 0.02], { ground: G(0) });
    const second = calls().filter((c) => c.options.requireRatio === false);
    expect(second.length).toBeGreaterThan(0);
    for (const c of second) {
      expect(c.options.maxSupport! + O[2]).toBeCloseTo(1e-6, 12);
      expect(c.options.minZ).toBe(toI([0, 0, 0.02])[2]);
      expect(c.result.support === null ? null : c.result.support + O[2]).not.toBeCloseTo(0.08, 6);
    }
  });
});

describe('UT-7741 接地の控えが無く床にめり込んだ所から水平にドラッグすると、支持の上限が始めの底 − クリアランスなので床を支持に選ばず、床の上へ戻らずに落下先へ落ちる', () => {
  it('落とし直しの maxSupport が (0.005 − 0.02) + 1e-6 で、床の鍵 0 を選ばず(support null)、返す位置は落下先(既定の箱の底 z −1)', () => {
    const settle = vi.mocked(settleZ);
    settle.mockClear();
    const r = moveG(FLOOR, [0, 0, 0.005], [0.1, 0, 0.005]);
    const cs = settle.mock.calls.map((c, i) => ({ options: c[4] ?? {}, result: settle.mock.results[i]!.value as Settled }));
    expect(cs.length).toBeGreaterThan(0);
    for (const c of cs) {
      expect(c.options.maxSupport! + O[2]).toBeCloseTo(0.005 - 0.02 + 1e-6, 12);
      expect(c.result.support).toBeNull();
    }
    expect(r.kind).toBe('free');
    expect(r.site[2]).toBeCloseTo(-1, 6);
  });
});
