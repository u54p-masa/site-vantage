// 1 つの姿勢の当たりの判定(詳細設計 §65.9。単体試験仕様 test-unit/model-physics.yml)。偽の ShapePort と手で並べた代表点の索引で試す。
import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../../../src/shared/node-box.ts';
import { type CloudSkip, type ContactCollect, groundSkip, judgeContact, type ContactSettings } from '../../../src/renderer/physics/contact.ts';
import type { CropBox } from '../../../src/shared/crop.ts';
import { columnTop, rangeOutwardNormal } from '../../../src/renderer/physics/occupancy-index.ts';
import { FLOOR, FakeShape, ID, SETTINGS, bitmapOf, makeIndex, modelM, other, plane, toI, wallX } from './physics-fakes.ts';

const S: ContactSettings = { clearance: SETTINGS.clearance, targets: SETTINGS.targets, outside: SETTINGS.outside };
const at = (p: Vec3) => ({ position: toI(p), quaternion: ID });

describe('UT-7022 点群の当たりは表面への距離がクリアランス未満の点で、支持の点は当たらず、接触点は近い順に 64 まで', () => {
  it('a. 床の上の M(z 0.02)は床の点だけなら当たり無し', () => {
    expect(judgeContact(makeIndex(FLOOR), modelM(), at([0, 0, 0.02]), [], S, true).hit).toBe(false);
  });
  it('b. x 0.269・z 0.3 の点は種類 cloud・接触点 1', () => {
    const r = judgeContact(makeIndex([...FLOOR, [0.269, 0, 0.3]]), modelM(), at([0, 0, 0.02]), [], S, true);
    expect(r).toMatchObject({ hit: true, kind: 'cloud' });
    expect(r.contacts).toHaveLength(1);
  });
  it('c. 側面からクリアランスちょうどの点は当たらない(未満で判定)', () => {
    const r = judgeContact(makeIndex([[0.28125, 0, 0.75]]), modelM(), at([0, 0, 0.5]), [], { ...S, clearance: 0.03125 }, true);
    expect(r.hit).toBe(false);
  });
  it('d. 200 点は接触点つきで近い順の 64 点、打ち切りでは集めない', () => {
    const near = Array.from({ length: 200 }, (_, i): Vec3 => [0.25 + 0.001 + (0.0189 * i) / 199, -0.2 + (0.4 * i) / 199, 0.3]);
    const idx = makeIndex(near);
    const shape = modelM();
    const r = judgeContact(idx, shape, at([0, 0, 0.02]), [], S, true);
    expect(r.contacts).toHaveLength(64);
    const d = r.contacts.map((p) => p[0] - 0.25);
    expect(d).toEqual([...d].sort((a, b) => a - b));
    expect(d[63]!).toBeLessThan(0.25 + 0.001 + 0.0189 * 0.33);
    const cut = judgeContact(idx, shape, at([0, 0, 0.02]), [], S, false);
    expect(cut).toMatchObject({ hit: true, kind: 'cloud', contacts: [] });
  });
  it('e. targets.cloud 偽なら当たり無し', () => {
    const r = judgeContact(makeIndex([[0.269, 0, 0.3]]), modelM(), at([0, 0, 0.02]), [], { ...S, targets: { cloud: false, models: true } }, true);
    expect(r.hit).toBe(false);
  });
});

describe('UT-7023 モデル同士は表示中・読み込み済み・範囲の中・動いていない相手のうち外接箱が重なるものにだけ交差を問う', () => {
  const idx = makeIndex([]);
  it('a. 外接箱が重なり交差を返す B は種類 model・相手 B・接触点は重なりの中心', () => {
    const B = modelM();
    const r = judgeContact(idx, modelM(), at([0, 0, 0]), [other('B', B, [0.4, 0, 0])], S, true);
    expect(r).toMatchObject({ hit: true, kind: 'model', models: ['B'] });
    expect(r.contacts).toHaveLength(1);
    // 重なりは x [0.15, 0.25]・y [−0.25, 0.25]・z [0, 0.5](I では z −1 を足す)
    [0.2, 0, -0.75].forEach((v, a) => expect(r.contacts[0]![a]).toBeCloseTo(v, 9));
  });
  it('b〜g. 非表示・読み込み中・範囲の外・重ならない・いっしょに動く相手には問わず、重なるが交わらない相手は問うが当たり無し', () => {
    const shapes = { C: modelM(), E: modelM(), F: modelM(), G: modelM(), H: modelM() };
    const me = modelM();
    // 交差は自分の形に問う。重なる G にだけ問い、交わらないと答える。
    me.intersectAnswer = false;
    const r = judgeContact(
      idx,
      me,
      at([0, 0, 0]),
      [
        other('C', shapes.C, [0.4, 0, 0], { visible: false }),
        other('D', null, [0.4, 0, 0]),
        other('E', shapes.E, [9, 0, 0]),
        other('F', shapes.F, [2, 0, 0]),
        other('G', shapes.G, [0.4, 0, 0]),
        other('H', shapes.H, [0.4, 0, 0], { moving: true }),
      ],
      S,
      true,
    );
    expect(r.hit).toBe(false);
    expect(me.calls.intersects).toBe(1);
  });
  it('h. targets.models 偽なら交差を問わない', () => {
    const me = modelM();
    const r = judgeContact(idx, me, at([0, 0, 0]), [other('B', modelM(), [0.4, 0, 0])], { ...S, targets: { cloud: true, models: false } }, true);
    expect(r.hit).toBe(false);
    expect(me.calls.intersects).toBe(0);
  });
});

describe('UT-7024 outside が stop で外接箱の 8 隅のどれかが範囲の外なら edge、判定は縁 → 点群 → モデルの順', () => {
  it('a. x の最大 5.25 は edge・接触点 0', () => {
    expect(judgeContact(makeIndex([]), modelM(), at([5, 0, 0.02]), [], S, true)).toEqual({ hit: true, kind: 'edge', contacts: [], models: [], normal: [1, 0, 0], nearest: null });
  });
  it('b. x の最大 5.0 は edge でない', () => {
    expect(judgeContact(makeIndex([]), modelM(), at([4.75, 0, 0.02]), [], S, true).kind).not.toBe('edge');
  });
  it('c. free なら edge でない', () => {
    expect(judgeContact(makeIndex([]), modelM(), at([5, 0, 0.02]), [], { ...S, outside: 'free' }, true).kind).not.toBe('edge');
  });
  it('d. 範囲の外で点群にも当たる姿勢は edge', () => {
    expect(judgeContact(makeIndex([[5.1, 0, 0.3]]), modelM(), at([5, 0, 0.02]), [], S, true).kind).toBe('edge');
  });
  it('e. 点群とモデルの両方に当たる姿勢を打ち切りでは cloud でモデルの交差を問わない', () => {
    const me = modelM();
    const r = judgeContact(makeIndex([[0.269, 0, 0.3]]), me, at([0, 0, 0.02]), [other('B', modelM(), [0.4, 0, 0.02])], S, false);
    expect(r.kind).toBe('cloud');
    expect(me.calls.intersects).toBe(0);
  });
});

describe('UT-7049 当たりの法線は collect 真のとき、点群は代表点 − 最近点の水平の平均、箱の縁は出ている面の外向き、モデル同士だけ・水平の成分が無い・collect 偽では null', () => {
  const expectVec = (v: Vec3 | null, e: Vec3): void => {
    expect(v).not.toBeNull();
    e.forEach((x, a) => expect(v![a]).toBeCloseTo(x, 9));
  };
  const wall = makeIndex([...FLOOR, ...wallX(1, -2, 2, 0, 2)]);
  it('a. 壁 x 1 の手前 (0.735, 0) は種類 cloud・normal (1, 0, 0)', () => {
    const r = judgeContact(wall, modelM(), at([0.735, 0, 0.02]), [], S, true);
    expect(r.kind).toBe('cloud');
    expectVec(r.normal, [1, 0, 0]);
  });
  it('b. a を collect 偽は当たり・normal null', () => {
    const r = judgeContact(wall, modelM(), at([0.735, 0, 0.02]), [], S, false);
    expect(r.hit).toBe(true);
    expect(r.normal).toBeNull();
  });
  it('c. 天井 z 0.53 だけに当たれば種類 cloud・normal null', () => {
    const r = judgeContact(makeIndex([...FLOOR, ...plane(-1, 1, -1, 1, 0.53)]), modelM(), at([0, 0, 0.02]), [], S, true);
    expect(r.kind).toBe('cloud');
    expect(r.normal).toBeNull();
  });
  it('d. x の最大が範囲の外の (5, 0) は種類 edge・normal (1, 0, 0)', () => {
    const r = judgeContact(makeIndex([]), modelM(), at([5, 0, 0.02]), [], S, true);
    expect(r.kind).toBe('edge');
    expectVec(r.normal, [1, 0, 0]);
  });
  it('e. x・y の最大が範囲の外の (5, 5) は種類 edge・normal (1, 1, 0)/√2', () => {
    const r = judgeContact(makeIndex([]), modelM(), at([5, 5, 0.02]), [], S, true);
    expect(r.kind).toBe('edge');
    expectVec(r.normal, [Math.SQRT1_2, Math.SQRT1_2, 0]);
  });
  it('f. モデル同士だけの当たりは種類 model・normal null', () => {
    const r = judgeContact(makeIndex([]), modelM(), at([0, 0, 0]), [other('B', modelM(), [0.4, 0, 0])], S, true);
    expect(r.kind).toBe('model');
    expect(r.normal).toBeNull();
  });
  it('UT-7049 分岐: x の最小・y の最大・y の最小の側面から出れば (−1, 0)・(0, 1)・(0, −1)、どの側面からも出なければ・上下の面だけなら null', () => {
    const idx = makeIndex([]);
    for (const [p, e] of [[[-5, 0, 0.02], [-1, 0, 0]], [[0, 5, 0.02], [0, 1, 0]], [[0, -5, 0.02], [0, -1, 0]]] as [Vec3, Vec3][]) {
      const r = judgeContact(idx, modelM(), at(p), [], S, true);
      expect(r.kind).toBe('edge');
      expectVec(r.normal, e);
    }
    // 範囲は x・y [−5.2, 5.2]・z [−2.2, 2.2](I)。
    expect(rangeOutwardNormal(idx, { min: [-1, -1, -1], max: [1, 1, 1] })).toBeNull();
    expect(rangeOutwardNormal(idx, { min: [-1, -1, -1], max: [1, 1, 3] })).toBeNull();
  });
  it('分岐: 範囲の縁は collect 偽なら normal null、yaw のある箱では回した面の外向き', () => {
    expect(judgeContact(makeIndex([]), modelM(), at([5, 0, 0.02]), [], S, false).normal).toBeNull();
    const yaw = Math.PI / 6;
    // 箱の局所の +x の面(中心から 5.2)の外へ隅が出る位置。
    const p: Vec3 = [5.1 * Math.cos(yaw), 5.1 * Math.sin(yaw), 0.02];
    const r = judgeContact(makeIndex([], { center: [0, 0, 1], size: [10, 10, 4], yaw }), modelM(), at(p), [], S, true);
    expect(r.kind).toBe('edge');
    expectVec(r.normal, [Math.cos(yaw), Math.sin(yaw), 0]);
  });
});

describe('UT-7055 当たりの nearest は当たった代表点・相手の中で最も近い距離で、collect 偽でも最短を求め、当たらなければ null、モデル同士の交差は 0', () => {
  it('a. x 0.269・z 0.3 の点は collect 真と偽のどちらも nearest ≈ 0.019', () => {
    const idx = makeIndex([...FLOOR, [0.269, 0, 0.3]]);
    for (const collect of [true, false]) expect(judgeContact(idx, modelM(), at([0, 0, 0.02]), [], S, collect).nearest).toBeCloseTo(0.019, 6);
  });
  it('b. 側面から 0.015 と 0.005 の 2 点を collect 偽で nearest ≈ 0.005(最初の当たりでなく最短)', () => {
    const r = judgeContact(makeIndex([[0.265, 0, 0.3], [0.255, 0, 0.3]]), modelM(), at([0, 0, 0.02]), [], S, false);
    expect(r.nearest).toBeCloseTo(0.005, 6);
    const rev = judgeContact(makeIndex([[0.255, 0, 0.3], [0.265, 0, 0.3]]), modelM(), at([0, 0, 0.02]), [], S, false);
    expect(rev.nearest).toBeCloseTo(0.005, 6);
  });
  it('c. 床の点だけなら当たり無し・nearest null', () => {
    const r = judgeContact(makeIndex(FLOOR), modelM(), at([0, 0, 0.02]), [], S, false);
    expect(r.hit).toBe(false);
    expect(r.nearest).toBeNull();
  });
  it('d. モデル同士の交差は種類 model・nearest 0(collect 真と偽)', () => {
    for (const collect of [true, false]) {
      const r = judgeContact(makeIndex([]), modelM(), at([0, 0, 0]), [other('B', modelM(), [0.4, 0, 0])], S, collect);
      expect(r.kind).toBe('model');
      expect(r.nearest).toBe(0);
    }
  });
});

// ---- 索引の方式 bitmap の当たりの球化(単体試験仕様 test-unit/model-physics-3.yml) ----

/** 受けた問いの上限を控える M。 */
function spyM(): { readonly shape: ReturnType<typeof modelM>; readonly limits: number[] } {
  const shape = modelM();
  const limits: number[] = [];
  const real = shape.closestPoint.bind(shape);
  shape.closestPoint = (pose, p, max) => {
    limits.push(max);
    return real(pose, p, max);
  };
  return { shape, limits };
}

describe('UT-7074 h > 0 の当たりの距離は中心から表面への最短の距離 − h√3(負は 0)で、問いの上限はクリアランス + h√3、接触点は中心。h = 0 は今のまま', () => {
  const { index, centers } = bitmapOf([[1.0, 1.0, 0.3]]);
  const c = centers[0]!;
  const LIFT = 0.025 * Math.sqrt(3);
  /** 中心から M の表面への位置のずれ (dx, dy)(M の +x の面・縦の辺から)。M の高さの中ほど。 */
  const poseFor = (dx: number, dy: number | null) => ({ position: [c[0] - 0.25 - dx, dy === null ? c[1] : c[1] - 0.25 - dy, c[2] - 0.25] as Vec3, quaternion: ID });
  it('a. +x の面から 0.04 は cloud・nearest 0', () => {
    const r = judgeContact(index, modelM(), poseFor(0.04, null), [], S, false);
    expect(r).toMatchObject({ hit: true, kind: 'cloud', nearest: 0 });
  });
  it('b. 縦の辺から (0.04, 0.04) は cloud・nearest ≈ 0.0132672、問いの上限 ≈ 0.0633013', () => {
    const { shape, limits } = spyM();
    const r = judgeContact(index, shape, poseFor(0.04, 0.04), [], S, false);
    expect(r.kind).toBe('cloud');
    expect(Math.abs(r.nearest! - (Math.hypot(0.04, 0.04) - LIFT))).toBeLessThanOrEqual(1e-6);
    expect(Math.abs(r.nearest! - 0.0132672)).toBeLessThanOrEqual(1e-6);
    expect(limits.length).toBeGreaterThan(0);
    for (const l of limits) expect(Math.abs(l - 0.0633013)).toBeLessThanOrEqual(1e-7);
    for (const l of limits) expect(Math.abs(l - (0.02 + LIFT))).toBeLessThanOrEqual(1e-12);
  });
  it('c. 縦の辺から (0.045, 0.045) は当たり無しで nearest null', () => {
    const r = judgeContact(index, modelM(), poseFor(0.045, 0.045), [], S, false);
    expect(r.hit).toBe(false);
    expect(r.nearest).toBeNull();
  });
  it('d. b を collect 真で: 接触点はボクセルの中心、normal は中心 − 最近点の水平の向き', () => {
    const r = judgeContact(index, modelM(), poseFor(0.04, 0.04), [], S, true);
    expect(r.contacts).toHaveLength(1);
    r.contacts[0]!.forEach((v, a) => expect(v).toBeCloseTo(c[a]!, 12));
    expect(r.normal![0]).toBeCloseTo(Math.SQRT1_2, 9);
    expect(r.normal![1]).toBeCloseTo(Math.SQRT1_2, 9);
    expect(r.normal![2]).toBe(0);
  });
  it('e. 同じ位置の代表点の points は、面から 0.015 で cloud・nearest 0.015、b の位置は当たり無し、上限はどちらも 0.02', () => {
    const pts = makeIndex([[c[0], c[1], c[2] + 1]]);
    const near = spyM();
    const r1 = judgeContact(pts, near.shape, poseFor(0.015, null), [], S, false);
    expect(r1.kind).toBe('cloud');
    expect(r1.nearest!).toBeCloseTo(0.015, 6);
    const far = spyM();
    expect(judgeContact(pts, far.shape, poseFor(0.04, 0.04), [], S, false).hit).toBe(false);
    for (const l of [...near.limits, ...far.limits]) expect(l).toBe(0.02);
  });
  it('f. 接地した位置(底 = columnTop の球の頂 + クリアランス)では床のボクセルに当たらない', () => {
    const floor: Vec3[] = [];
    for (let x = 0.6; x <= 1.4 + 1e-9; x += 0.05) for (let y = 0.6; y <= 1.4 + 1e-9; y += 0.05) floor.push([x, y, -1.0]);
    const f = bitmapOf(floor);
    const top = columnTop(f.index, 0.75, 0.75, 1.25, 1.25, 0.5)!;
    expect(Math.abs(top - (f.centers[0]![2] + LIFT))).toBeLessThanOrEqual(1e-12);
    const pose = { position: [1, 1, top + S.clearance] as Vec3, quaternion: ID };
    expect(judgeContact(f.index, modelM(), pose, [], S, true).hit).toBe(false);
    // 走査は包む球の外接箱で拾うので、接地の位置から 1 mm 沈めた瞬間に当たる
    expect(judgeContact(f.index, modelM(), { ...pose, position: [1, 1, top + S.clearance - 0.001] }, [], S, true).kind).toBe('cloud');
  });
  it('補. 外接箱の中でも表面がクリアランス + h√3 より遠いボクセルは、問うが null で当たり無し(離れた 2 つの箱の間)', () => {
    const shape = new FakeShape([{ min: [-0.5, -0.25, 0], max: [-0.4, 0.25, 0.5] }, { min: [0.4, -0.25, 0], max: [0.5, 0.25, 0.5] }]);
    const r = judgeContact(index, shape, { position: [c[0], c[1], c[2] - 0.25], quaternion: ID }, [], S, true);
    expect(r.hit).toBe(false);
    expect(shape.calls.closest).toBe(1);
  });
});

describe('UT-7022 f・g 問い合わせの打ち切りと外接箱の近道: collect \'hit\' は最初の当たりで止め、外接箱から遠い代表点は形に問わない', () => {
  it('f. 側面から 0.015 と 0.005 の 2 点は \'hit\' でも当たり(cloud)で、形への問い合わせは 1 回(false は 2 回)', () => {
    const idx = makeIndex([[0.265, 0, 0.3], [0.255, 0, 0.3]]);
    const first = modelM();
    expect(judgeContact(idx, first, at([0, 0, 0.02]), [], S, 'hit')).toMatchObject({ hit: true, kind: 'cloud', contacts: [], normal: null });
    expect(first.calls.closest).toBe(1);
    const full = modelM();
    expect(judgeContact(idx, full, at([0, 0, 0.02]), [], S, false).nearest).toBeCloseTo(0.005, 6);
    expect(full.calls.closest).toBe(2);
  });
  it('g. 床の上にクリアランスちょうどで置いたモデルは、床の点を形に問わずに当たり無し(真・偽・\'hit\' のどれも)', () => {
    for (const collect of [true, false, 'hit'] as const) {
      const shape = modelM();
      expect(judgeContact(makeIndex(FLOOR), shape, at([0, 0, 0.02]), [], S, collect).hit).toBe(false);
      expect(shape.calls.closest).toBe(0);
    }
  });
  it('補. { below } でモデルも相手にするとき、below より近い点が無く点群の当たりが在れば nearest = max(below, 0) でモデルを問わずに返す', () => {
    const idx = makeIndex([[0.265, 0, 0.3]]);
    for (const [below, want] of [[0.01, 0.01], [-0.001, 0]] as const) {
      const shape = modelM();
      const r = judgeContact(idx, shape, at([0, 0, 0.02]), [other('B', modelM(), [0.4, 0, 0])], S, { below });
      expect(r).toMatchObject({ hit: true, kind: 'cloud', models: [], nearest: want });
      expect(shape.calls.intersects).toBe(0);
    }
  });
  it('補. { below } でモデルも相手にするとき、点群の当たりも無ければモデルを問う(交差ありは model・nearest 0、無しは当たり無し)', () => {
    const hitModel = judgeContact(makeIndex([]), modelM(), at([0, 0, 0.02]), [other('B', modelM(), [0.4, 0, 0])], S, { below: 0.01 });
    expect(hitModel).toMatchObject({ hit: true, kind: 'model', models: ['B'], nearest: 0 });
    const shape = modelM();
    shape.intersectAnswer = false;
    expect(judgeContact(makeIndex([]), shape, at([0, 0, 0.02]), [other('B', modelM(), [0.4, 0, 0])], S, { below: 0.01 }).hit).toBe(false);
    expect(shape.calls.intersects).toBe(1);
  });
});

// ---- 足元の除く領域(単体試験仕様 test-unit/model-physics-5.yml) ----

describe('UT-7706 judgeContact は skip の中の代表点を collect のどの段でも数えず、z は下の境を含めず上を含み、側面・段差より上の点・範囲の縁・モデルには効かない', () => {
  /** xy [−0.25, 0.25]²・z (0.01, 0.12](サイト)。 */
  const skipTo = (top: number): CloudSkip => ({ min: toI([-0.25, -0.25, 0.01]), max: toI([0.25, 0.25, top]) });
  const SKIP = skipTo(0.12);
  const M = at([0, 0, 0.02]);
  // 当たりは表面までの距離で見て内外を見ない(§65.9)ので、xy の中の点は側面から 0.01 の x 0.24 に置き、skip が無ければ当たる位置にする。
  const one = (p: Vec3, collect: ContactCollect = true, skip: CloudSkip | null = SKIP) => judgeContact(makeIndex([p]), modelM(), M, [], S, collect, undefined, undefined, skip ?? undefined);
  it('a. (0.24, 0, 0.05) は collect 真・偽・hit・{below: 1} のどれでも当たり無し・nearest null', () => {
    for (const collect of [true, false, 'hit', { below: 1 }] as const) {
      const r = one([0.24, 0, 0.05], collect);
      expect(r.hit).toBe(false);
      expect(r.nearest).toBeNull();
    }
  });
  it('b. (0, 0, 0.01) は下の境なので当たり', () => {
    expect(one([0, 0, 0.01]).hit).toBe(true);
  });
  it('c. (0.24, 0, 0.12) は上の境なので当たり無し', () => {
    expect(one([0.24, 0, 0.12]).hit).toBe(false);
  });
  it('d. (0.24, 0, 0.1201) は上の境より上なので当たり', () => {
    expect(one([0.24, 0, 0.1201]).hit).toBe(true);
  });
  it('e. (0.26, 0, 0.05) は xy の外なので当たり', () => {
    expect(one([0.26, 0, 0.05]).hit).toBe(true);
  });
  it('f. bitmap は球の頂で見て、上の境を球の頂ちょうどにすると当たり無し', () => {
    const { index, centers } = bitmapOf([toI([0.025, 0.025, 0.075])]);
    const c = centers[0]!;
    const skip: CloudSkip = { min: SKIP.min, max: [SKIP.max[0], SKIP.max[1], c[2] + 0.025 * Math.sqrt(3)] };
    expect(judgeContact(index, modelM(), M, [], S, true).hit).toBe(true);
    expect(judgeContact(index, modelM(), M, [], S, true, undefined, undefined, skip).hit).toBe(false);
  });
  it('g. 範囲の縁には効かず edge', () => {
    expect(judgeContact(makeIndex([[5, 0, 0.05]]), modelM(), at([5, 0, 0.02]), [], S, true, undefined, undefined, SKIP).kind).toBe('edge');
  });
  it('h. モデルには効かず種類 model', () => {
    const r = judgeContact(makeIndex([]), modelM(), M, [other('B', modelM(), [0.1, 0, 0.02])], S, true, undefined, undefined, SKIP);
    expect(r).toMatchObject({ hit: true, kind: 'model', models: ['B'] });
  });
  it('i. skip を渡さなければ a の点は当たり', () => {
    expect(one([0.24, 0, 0.05], true, null).hit).toBe(true);
  });
});

describe('UT-7715 judgeContact の collect {below} で below より近い点が無くモデルも問うとき、点群の当たりの有無の確かめでも skip の中の点を数えない', () => {
  const SKIP: CloudSkip = { min: toI([-0.25, -0.25, 0.01]), max: toI([0.25, 0.25, 0.12]) };
  const BOTH: ContactSettings = { ...S, targets: { cloud: true, models: true } };
  const B = () => [other('B', modelM(), [1, 0, 0.02])];
  const one = (p: Vec3, skip?: CloudSkip) => judgeContact(makeIndex([p]), modelM(), at([0, 0, 0.02]), B(), BOTH, { below: 0.005 }, undefined, undefined, skip);
  it('a. (0.24, 0, 0.05)・skip ありは当たり無し', () => {
    expect(one([0.24, 0, 0.05], SKIP).hit).toBe(false);
  });
  it('b. a を skip なしは当たり・種類 cloud・nearest 0.005', () => {
    expect(one([0.24, 0, 0.05])).toMatchObject({ hit: true, kind: 'cloud', nearest: 0.005 });
  });
  it('c. (0.26, 0, 0.05)・skip ありは当たり・種類 cloud・nearest 0.005', () => {
    expect(one([0.26, 0, 0.05], SKIP)).toMatchObject({ hit: true, kind: 'cloud', nearest: 0.005 });
  });
});

// ---- 接地の除外範囲と帯(単体試験仕様 test-unit/model-physics-6.yml) ----

/** 中心 z 0 の箱(I とサイトの座標が同じになる)。 */
const BOX0: CropBox = { center: [0, 0, 0], size: [10, 10, 4], yaw: 0 };
const atI = (p: Vec3) => ({ position: p, quaternion: ID });
const STEP = { clearance: SETTINGS.clearance, stepHeight: SETTINGS.stepHeight };

describe('UT-7717 groundSkip は xy を外接箱の各辺 clearance 広げ、z を (support, support + stepHeight] にし、範囲の高さは判定する姿勢に依らず、境を倍精度のまま返す', () => {
  const M = modelM();
  const b02 = M.bounds(atI([0, 0, 0.02]));
  const near = (v: Vec3, e: Vec3) => e.forEach((x, a) => expect(v[a]).toBeCloseTo(x, 12));
  it('a. {support: 0} と z 0.02 の M は xy [−0.27, 0.27]²・z の下 0・上 0.10', () => {
    const k = groundSkip({ support: 0 }, b02, STEP);
    near(k.min, [-0.27, -0.27, 0]);
    near(k.max, [0.27, 0.27, 0.1]);
  });
  it('b. z 0.3 の M でも z は a と同じ', () => {
    const k = groundSkip({ support: 0 }, M.bounds(atI([0, 0, 0.3])), STEP);
    expect([k.min[2], k.max[2]]).toEqual([0, 0.1]);
  });
  it('c. clearance 0.05 は xy [−0.30, 0.30]²・z は a のまま', () => {
    const k = groundSkip({ support: 0 }, b02, { ...STEP, clearance: 0.05 });
    near(k.min, [-0.3, -0.3, 0]);
    near(k.max, [0.3, 0.3, 0.1]);
  });
  it('d. stepHeight 0 は z の下と上がどちらも 0', () => {
    const k = groundSkip({ support: 0 }, b02, { ...STEP, stepHeight: 0 });
    expect([k.min[2], k.max[2]]).toEqual([0, 0]);
  });
  it('e. {support: 0.1} の上は倍精度の 0.1 + 0.1(単精度へ丸めない)', () => {
    const k = groundSkip({ support: 0.1 }, b02, STEP);
    expect(k.min[2]).toBe(0.1);
    expect(k.max[2]).toBe(0.1 + 0.1);
    expect(k.max[2]).not.toBe(Math.fround(0.2));
  });
});

describe('UT-7718 接地の除外範囲を渡した judgeContact(points)は、支持ちょうどの点を数え、支持より上〜支持 + stepHeight ちょうどの点を数えず、上の境は単精度へ丸めて比べる', () => {
  const M = atI([0, 0, 0.005]);
  const one = (p: Vec3, step = STEP, support = 0, pose = M) => {
    const shape = modelM();
    return judgeContact(makeIndex([p], BOX0), shape, pose, [], S, true, undefined, undefined, groundSkip({ support }, shape.bounds(pose), step)).hit;
  };
  it('a. (0.26, 0, 0) は当たり(支持ちょうどは数える)', () => expect(one([0.26, 0, 0])).toBe(true));
  it('b. (0.26, 0, 0.0001) は当たり無し', () => expect(one([0.26, 0, 0.0001])).toBe(false));
  it('c. (0.26, 0, 0.10) は当たり無し(上の境を含む)', () => expect(one([0.26, 0, 0.1])).toBe(false));
  it('d. (0.26, 0, 0.1001) は当たり', () => expect(one([0.26, 0, 0.1001])).toBe(true));
  it('e. b を stepHeight 0 の範囲では当たり(範囲が空)', () => expect(one([0.26, 0, 0.0001], { ...STEP, stepHeight: 0 })).toBe(true));
  it('f. 支持 fround(0.1)・M (0, 0, fround(0.1) + 0.02) の (0.26, 0, fround(0.2)) は当たり無し(上の境 fround(0.1) + 0.1 を単精度へ丸めると fround(0.2))', () => {
    const s1 = Math.fround(0.1);
    expect(s1 + 0.1).not.toBe(Math.fround(0.2));
    expect(Math.fround(s1 + 0.1)).toBe(Math.fround(0.2));
    const pose = atI([0, 0, s1 + 0.02]);
    expect(judgeContact(makeIndex([[0.26, 0, Math.fround(0.2)]], BOX0), modelM(), pose, [], S, true).hit).toBe(true);
    expect(one([0.26, 0, Math.fround(0.2)], STEP, s1, pose)).toBe(false);
  });
});

describe('UT-7719 接地の除外範囲を渡した judgeContact(bitmap)は、ボクセルの z を中心でなく球の頂で比べる', () => {
  const h = 0.025;
  const M = atI([0, 0, 0.005]);
  const { index, centers } = bitmapOf([[0.225, 0, 0.025]]);
  const c = centers[0]!;
  const t = c[2] + h * Math.sqrt(3);
  const hit = (support: number, idx = index) => {
    const shape = modelM();
    return judgeContact(idx, shape, M, [], S, true, undefined, undefined, groundSkip({ support }, shape.bounds(M), STEP)).hit;
  };
  /** 上の境 support + 0.1 がちょうど t になる support。 */
  let topT = t - 0.1;
  while (topT + 0.1 > t) topT -= Number.EPSILON;
  while (topT + 0.1 < t) topT += Number.EPSILON / 4;
  it('ボクセルの中心は (0.225, 0.025, 0.025)(範囲の xy の中)で、範囲が無ければ当たり', () => {
    c.forEach((v, a) => expect(v).toBeCloseTo([0.225, 0.025, 0.025][a]!, 9));
    expect(judgeContact(index, modelM(), M, [], S, true).hit).toBe(true);
    expect(topT + 0.1).toBe(t);
  });
  it('a. 支持 t は当たり(支持ちょうど)', () => expect(hit(t)).toBe(true));
  it('b. 支持 t − 1e-6 は当たり無し', () => expect(hit(t - 1e-6)).toBe(false));
  it('c. 上の境が t ちょうどは当たり無し', () => expect(hit(topT)).toBe(false));
  it('d. c − 1e-6 は当たり', () => expect(hit(topT - 1e-6)).toBe(true));
  it('e. 支持 0 で、中心 (0.225, 0.025, 0.075)(中心は範囲の中、頂は 0.10 の上)のボクセルは当たり', () => {
    const other = bitmapOf([[0.225, 0, 0.07]]);
    const cz = other.centers[0]![2];
    expect(cz).toBeLessThanOrEqual(0.1);
    expect(cz + h * Math.sqrt(3)).toBeGreaterThan(0.1);
    expect(hit(0, other.index)).toBe(true);
  });
});

describe('UT-7720 CloudSkip.band は箱の中で深さ (点の xy − origin)·dir が (min, max] の点だけを数えず、bitmap は中心の xy で測り、band の無い skip は箱だけで除く', () => {
  const M = atI([0, 0, 0.02]);
  const band = (origin: number) => ({ origin: [origin, 0] as const, dir: [1, 0] as const, min: -1 / 256, max: 1 / 256 });
  const skipOf = (z0 = -1, withBand = true, origin = 0.2578125): CloudSkip => ({ min: [-Infinity, -Infinity, z0], max: [Infinity, Infinity, 1], ...(withBand ? { band: band(origin) } : {}) });
  const one = (x: number, skip: CloudSkip = skipOf()) => judgeContact(makeIndex([[x, 0, 0.3]], BOX0), modelM(), M, [], S, true, undefined, undefined, skip).hit;
  it('a. 深さ min ちょうどの x 0.25390625 は当たり', () => expect(one(0.25390625)).toBe(true));
  it('b. x 0.2548828125 は当たり無し', () => expect(one(0.2548828125)).toBe(false));
  it('c. 深さ max ちょうどの x 0.26171875 は当たり無し', () => expect(one(0.26171875)).toBe(false));
  it('d. x 0.2626953125 は当たり', () => expect(one(0.2626953125)).toBe(true));
  it('e. c を skip の z (0.5, 1] にすると当たり(箱の外)', () => expect(one(0.26171875, skipOf(0.5))).toBe(true));
  it('f. bitmap は中心の xy で測るので、球が帯から出ても中心が帯の中なら当たり無し', () => {
    const { index, centers } = bitmapOf([[0.275, 0, 0.3]]);
    const c = centers[0]!;
    expect(judgeContact(index, modelM(), M, [], S, true).hit).toBe(true);
    expect(judgeContact(index, modelM(), M, [], S, true, undefined, undefined, skipOf(-1, true, c[0])).hit).toBe(false);
  });
  it('g. band を外した skip では a の点も当たり無し(箱だけで除く)', () => expect(one(0.25390625, skipOf(-1, false))).toBe(false));
});
