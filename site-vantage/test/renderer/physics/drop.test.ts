// 落とす(詳細設計 §65.10。単体試験仕様 test-unit/model-physics-2.yml)。偽の ShapePort と手で並べた代表点の索引で、入力と期待はサイト座標で書く。
import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../../../src/shared/node-box.ts';
import type { ContactModel, Quat, ShapePort } from '../../../src/renderer/physics/contact.ts';
import { type DropResult, drop, settleZ } from '../../../src/renderer/physics/drop.ts';
import { buildHeightMap } from '../../../src/renderer/physics/height-map.ts';
import type { OccupancyIndex } from '../../../src/renderer/physics/occupancy-index.ts';
import { classifyFace } from '../../../src/renderer/physics/surface-normal.ts';
import type { SweepSettings } from '../../../src/renderer/physics/sweep.ts';
import { FLOOR, FakeShape, ID, O, SETTINGS, TiltedBox, aboutX, makeIndex, modelM, other, plane, site, table, toI, wallX } from './physics-fakes.ts';

interface Case {
  readonly points: readonly Vec3[];
  /** 手がかりの点と法線(サイト座標。法線 null は求まらない)。手がかりを省けば今の位置から落とし直す。 */
  readonly hint?: { readonly point: Vec3; readonly normal: Vec3 | null };
  /** 今の位置(サイト座標)。 */
  readonly position?: Vec3;
  readonly shape?: ShapePort;
  readonly others?: readonly ContactModel[];
  readonly settings?: Partial<SweepSettings>;
  readonly floors?: readonly { readonly z: number; readonly inside?: boolean }[];
  readonly keepXY?: boolean;
  /** モデルの姿勢の四元数(省けば ID)。 */
  readonly quaternion?: Quat;
}

function run(c: Case): DropResult & { readonly site: Vec3 } {
  const shape = c.shape ?? modelM();
  const index = makeIndex(c.points);
  const floors = c.floors ?? [];
  const r = drop({
    index,
    shape,
    quaternion: c.quaternion ?? ID,
    position: toI(c.position ?? [0, 0, 0.5]),
    hint: c.hint === undefined ? null : { point: toI(c.hint.point), face: classifyFace(c.hint.normal) },
    map: buildHeightMap(shape, c.quaternion ?? ID, 0.05),
    others: c.others ?? [],
    settings: { ...SETTINGS, ...c.settings },
    floorBelow: (_x, _y, h) => {
      const below = floors.filter((f) => f.inside !== false && f.z <= h + O[2]).map((f) => f.z);
      return below.length === 0 ? null : Math.max(...below) - O[2];
    },
    keepXY: c.keepXY ?? false,
  });
  return { ...r, site: site(r.position) };
}

const UP: Vec3 = [0, 0, 1];
const DOWN: Vec3 = [0, 0, -1];
/** M の足元の格子の中心(x・y が −0.225〜0.225 の 0.05 間隔)。 */
const CENTERS = Array.from({ length: 10 }, (_, i) => -0.225 + 0.05 * i);
/** 足元の左から n 列の格子の中心の下に z の点。 */
const columns = (n: number, z: number): Vec3[] => CENTERS.slice(0, n).flatMap((x) => CENTERS.map((y): Vec3 => [x, y, z]));
/** 足元の全部の格子の中心の下に z の点。 */
const under = (z: number): Vec3[] => columns(10, z);
/** 上面 z の板の形(xy [−0.3, 0.3])。真下へのレイが z を返す。 */
const slab = (z: number): FakeShape => new FakeShape([{ min: [-0.3, -0.3, z - 0.05], max: [0.3, 0.3, z] }]);

describe('UT-7025 床の上向きの面と法線の無い手がかりから落とすと、底 = 支持 + クリアランスの support になる', () => {
  it.each([
    ['a. 当たり (0, 0, 0)・上向き', { point: [0, 0, 0] as Vec3, normal: UP }],
    ['b. 法線 null・点 (0, 0, 1)', { point: [0, 0, 1] as Vec3, normal: null }],
  ])('%s', (_n, hint) => {
    const r = run({ points: FLOOR, hint });
    expect(r.kind).toBe('support');
    expect(r.site[2]).toBeCloseTo(0.02, 9);
    expect(r.ratio).toBe(1);
    expect(r.contact?.hit).toBe(false);
  });
});

describe('UT-7026 天板・天井・壁の面の向きで始点を決めて落とす', () => {
  const desk = [...FLOOR, ...plane(-0.5, 0.5, -0.5, 0.5, 0.7)];
  const ceiling = plane(-3, 3, -3, 3, 2.5, 0.1);
  it('a. 天板の上向きの面は天板に乗る', () => {
    const r = run({ points: desk, hint: { point: [0, 0, 0.7], normal: UP } });
    expect(r.kind).toBe('support');
    expect(r.site[2]).toBeCloseTo(0.72, 6);
  });
  it('b. 天井の下向きの面は H 1.98 から床に乗る(天井の点を支持にしない)', () => {
    const r = run({ points: [...desk, ...ceiling], hint: { point: [0, 1.5, 2.5], normal: DOWN } });
    expect(r.kind).toBe('support');
    expect(r.site[2]).toBeCloseTo(0.02, 6);
  });
  it('c. 真下に天板のある天井の下向きの面は天板に乗る', () => {
    const r = run({ points: [...desk, ...ceiling], hint: { point: [0, 0, 2.5], normal: DOWN } });
    expect(r.site[2]).toBeCloseTo(0.72, 6);
  });
  it('d. 壁の横向きの面は半分の幅 + クリアランス離してから落とす', () => {
    const r = run({ points: [...FLOOR, ...wallX(2, -1, 1, 0, 2.5)], hint: { point: [2, 0, 1], normal: [-1, 0, 0] } });
    expect(r.site[0]).toBeCloseTo(1.73, 9);
    expect(r.site[1]).toBeCloseTo(0, 9);
    expect(r.kind).toBe('support');
    expect(r.site[2]).toBeCloseTo(0.02, 6);
  });
  it('d(再配置). xy を保つ指定では今の xy に横向きのずらし(−0.27, 0)だけを足し、上向きの面ではずらさない', () => {
    const wall = [...FLOOR, ...wallX(2, -1, 1, 0, 2.5)];
    const side = run({ points: wall, hint: { point: [2, 0, 1], normal: [-1, 0, 0] }, position: [2, 0.4, 0.5], keepXY: true });
    expect(side.site[0]).toBeCloseTo(1.73, 9);
    expect(side.site[1]).toBeCloseTo(0.4, 9);
    expect(side.site[2]).toBeCloseTo(0.02, 6);
    const up = run({ points: desk, hint: { point: [0, 0, 0.7], normal: UP }, position: [0.1, 0.2, 1], keepXY: true });
    expect([up.site[0], up.site[1]]).toEqual([0.1, 0.2].map((v) => expect.closeTo(v, 9)));
    expect(up.site[2]).toBeCloseTo(0.72, 6);
  });
  const wall = [...FLOOR, ...wallX(2, -1, 1, 0, 2.5)];
  const sideHint = { point: [2, 0, 1] as Vec3, normal: [-1, 0, 0] as Vec3 };
  it('UT-7026 (再配置 a). 基準点が面で壁に付いた位置 x 1.75 からは 1.73 になり、半分の幅ぶん動かない', () => {
    const r = run({ points: wall, hint: sideHint, position: [1.75, 0.4, 0.5], keepXY: true });
    expect(r.site[0]).toBeCloseTo(1.73, 9);
    expect(r.site[1]).toBeCloseTo(0.4, 9);
    expect(r.site[2]).toBeCloseTo(0.02, 6);
  });
  it('UT-7026 (再配置 b). 外接箱の中心が原点に無い形(x 0〜0.5)は、法線と無関係な向きへずれない', () => {
    const shape = new FakeShape([{ min: [0, -0.25, 0], max: [0.5, 0.25, 0.5] }]);
    // 面 x 0.5 が壁 x 2 からクリアランスだけ離れる x 1.48 へ寄せる。y は保つ。
    const r = run({ points: wall, shape, hint: sideHint, position: [1.6, 0.3, 0.5], keepXY: true });
    expect(r.site[0]).toBeCloseTo(1.48, 9);
    expect(r.site[1]).toBeCloseTo(0.3, 9);
    // y の法線(壁 y 2・法線 −y)でも x は動かない。
    const ry = run({ points: [...FLOOR, ...wallX(2, -1, 1, 0, 2.5).map((p): Vec3 => [p[1], p[0], p[2]])], shape, hint: { point: [0, 2, 1], normal: [0, -1, 0] }, position: [0.1, 1.9, 0.5], keepXY: true });
    expect(ry.site[0]).toBeCloseTo(0.1, 9);
    expect(ry.site[1]).toBeCloseTo(1.73, 9);
  });
  it('UT-7026 (再配置 c). すでにクリアランス以上離れている x 1.5 なら動かない', () => {
    const r = run({ points: wall, hint: sideHint, position: [1.5, 0.4, 0.5], keepXY: true });
    expect(r.site[0]).toBeCloseTo(1.5, 9);
    expect(r.site[1]).toBeCloseTo(0.4, 9);
  });
  it('UT-7026 (回した形). Z まわりに 45° 回した 1 m の立方体は、姿勢を当てた箱で壁から離す', () => {
    const cube = new FakeShape([{ min: [-0.5, -0.5, 0], max: [0.5, 0.5, 1] }]);
    const q45: Quat = [0, 0, Math.sin(Math.PI / 8), Math.cos(Math.PI / 8)];
    // 面が向き合う斜めの壁(法線 (−1, −1)/√2): 中心は当たった点から 0.5 + 0.02(軸に平行な外接箱なら 1.0 + 0.02)。
    const n = [-Math.SQRT1_2, -Math.SQRT1_2] as const;
    const diag = run({ points: FLOOR, shape: cube, quaternion: q45, hint: { point: [2, 0, 0.5], normal: [n[0], n[1], 0] } });
    expect((diag.site[0] - 2) * n[0] + diag.site[1] * n[1]).toBeCloseTo(0.52, 9);
    expect((diag.site[0] - 2) * n[1] - diag.site[1] * n[0]).toBeCloseTo(0, 9);
    // 軸の壁(法線 (−1, 0))では隅が壁に向くので 0.5√2 + 0.02 ≈ 0.727(外接箱と同じ)。
    const axis = run({ points: FLOOR, shape: cube, quaternion: q45, hint: { point: [2, 0, 0.5], normal: [-1, 0, 0] } });
    expect(2 - axis.site[0]).toBeCloseTo(0.5 * Math.SQRT2 + 0.02, 9);
    expect(axis.site[1]).toBeCloseTo(0, 9);
    // 再配置(keepXY)でも同じ箱で測る: 斜めの壁に面で付いた位置からはクリアランスだけ離れる。
    const touching: Vec3 = [2 + n[0] * 0.5, n[1] * 0.5, 0.5];
    const keep = run({ points: FLOOR, shape: cube, quaternion: q45, hint: { point: [2, 0, 0.5], normal: [n[0], n[1], 0] }, position: touching, keepXY: true });
    expect((keep.site[0] - 2) * n[0] + keep.site[1] * n[1]).toBeCloseTo(0.52, 9);
  });
});

describe('UT-7027 接している格子が足元の下面の 30% に満たない面は飛ばし、30% ちょうどなら支持にする', () => {
  const hint = { point: [0, 0, 1] as Vec3, normal: null };
  it('1 列は床に落ちる', () => {
    const r = run({ points: [...FLOOR, ...columns(1, 0.4)], hint });
    expect([r.kind, r.ratio]).toEqual(['support', 1]);
    expect(r.site[2]).toBeCloseTo(0.02, 6);
  });
  it('3 列(割合 0.3)は帯に乗る', () => {
    const r = run({ points: [...FLOOR, ...columns(3, 0.4)], hint });
    expect(r.ratio).toBeCloseTo(0.3, 12);
    expect(r.site[2]).toBeCloseTo(0.42, 6);
  });
  it('4 列(割合 0.4)は帯に乗る', () => {
    const r = run({ points: [...FLOOR, ...columns(4, 0.4)], hint });
    expect(r.ratio).toBeCloseTo(0.4, 12);
    expect(r.site[2]).toBeCloseTo(0.42, 6);
  });
});

describe('UT-7028 積み重ねの入切、脚だけの机の分母、点群とモデルの支持は高いほう', () => {
  it('a. stack 真なら下のモデルの上面に乗る', () => {
    const B = modelM();
    const r = run({ points: FLOOR, hint: { point: [0, 0, 0.5], normal: UP }, others: [other('B', B, [0, 0, 0])] });
    expect(r.kind).toBe('support');
    expect(r.site[2]).toBeCloseTo(0.52, 6);
  });
  it('b. stack 偽なら B へ真下のレイを問わず床に置き、置いた位置の当たりが model・相手 B', () => {
    const B = modelM();
    const r = run({ points: FLOOR, hint: { point: [0, 0, 0.5], normal: UP }, others: [other('B', B, [0, 0, 0])], settings: { stack: false } });
    expect(B.calls.down).toBe(0);
    expect(r.site[2]).toBeCloseTo(0.02, 6);
    expect(r.contact).toMatchObject({ hit: true, kind: 'model', models: ['B'] });
  });
  it('c. 脚だけの机は脚の下の 16 格子を分母にして割合 1', () => {
    const legs = [-0.475, -0.425, 0.425, 0.475].flatMap((x) => [-0.475, -0.425, 0.425, 0.475].map((y): Vec3 => [x, y, 0]));
    const r = run({ points: legs, shape: table(), position: [0, 0, 0.5] });
    expect(r.kind).toBe('support');
    expect(r.ratio).toBe(1);
    expect(r.site[2]).toBeCloseTo(0.02, 6);
  });
  it('d. 点群 z 0.2 と相手のモデル z 0.3 は高い 0.3 に乗る', () => {
    const r = run({ points: [...FLOOR, ...under(0.2)], hint: { point: [0, 0, 1], normal: null }, others: [other('P', slab(0.3), [0, 0, 0])] });
    expect(r.site[2]).toBeCloseTo(0.32, 6);
  });
});

describe('UT-7029 支持が無い・16 回で決まらないときの落下先、範囲の外の手がかり、down でない向き', () => {
  const hint = { point: [0, 0, 1] as Vec3, normal: null };
  it('a. 点の無い索引・boxBottom は箱の底面', () => {
    const r = run({ points: [], hint });
    expect(r.kind).toBe('fallback');
    expect(r.site[2]).toBeCloseTo(-1, 9);
  });
  it('b. floorZ は H 以下で最も高い階の床', () => {
    const r = run({ points: [], hint, settings: { fallback: 'floorZ' }, floors: [{ z: -0.5 }, { z: 0.5 }, { z: 3 }] });
    expect([r.kind, r.site[2]]).toEqual(['fallback', 0.5]);
  });
  it('c. 区画が xy を含まない階は採らない', () => {
    const r = run({ points: [], hint, settings: { fallback: 'floorZ' }, floors: [{ z: -0.5 }, { z: 0.5 }, { z: 3 }, { z: 0.8, inside: false }] });
    expect(r.site[2]).toBe(0.5);
  });
  it('d. floorZ で階が無ければ箱の底面', () => {
    expect(run({ points: [], hint, settings: { fallback: 'floorZ' } }).site[2]).toBeCloseTo(-1, 9);
  });
  it('e. 1 列の帯が 17 段あると床に届く前に 16 回で打ち切って fallback', () => {
    const bands = Array.from({ length: 17 }, (_, k) => columns(1, 0.05 * (k + 1))).flat();
    expect(run({ points: [...FLOOR, ...bands], hint }).kind).toBe('fallback');
  });
  it('f. 範囲の外の手がかりは outside で位置を変えない', () => {
    const r = run({ points: FLOOR, hint: { point: [0, 0, 3.5], normal: null }, position: [1, 2, 0.5] });
    expect(r.kind).toBe('outside');
    expect(r.site).toEqual([1, 2, 0.5]);
  });
  it('g. direction up と face は unsupported', () => {
    expect(run({ points: FLOOR, hint, settings: { direction: 'up' } }).kind).toBe('unsupported');
    expect(run({ points: FLOOR, hint, settings: { direction: 'face' } }).kind).toBe('unsupported');
  });
});

describe('UT-7030 置いた位置で当たれば置いた高さから stepHeight までを v の刻みで上へ探して当たらない最も低い刻みと 1 つ下の間を二分で詰め、どの刻みでも当たれば置いたまま当たりを返す', () => {
  const hint = { point: [0, 0, 0] as Vec3, normal: UP };
  it('a. 側面の外の 1 点は当たらない最も低い高さへ持ち上げる', () => {
    const r = run({ points: [...FLOOR, [0.26, 0, 0.03]], hint });
    expect(r.kind).toBe('support');
    expect(r.site[2]).toBeGreaterThanOrEqual(0.0473);
    expect(r.site[2]).toBeLessThanOrEqual(0.0477);
    expect(r.contact?.hit).toBe(false);
  });
  it('b. 天井 z 0.4 の部屋に入らない M は置いたまま当たりを返す', () => {
    const r = run({ points: [...FLOOR, ...plane(-1, 1, -1, 1, 0.4)], hint });
    expect(r.kind).toBe('support');
    expect(r.site[2]).toBeGreaterThanOrEqual(0.02 - 1e-9);
    expect(r.site[2]).toBeLessThanOrEqual(0.12);
    expect(r.contact?.kind).toBe('cloud');
    expect(r.contact!.contacts.length).toBeGreaterThanOrEqual(1);
  });
  it('c. a に M の真上を覆う相手 B(底 z 0.58)を足しても a と同じ z で当たり無し(stepHeight の高さで B に当たっても持ち上げる)', () => {
    const B = other('B', new FakeShape([{ min: [-0.5, -0.5, 0.58], max: [0.5, 0.5, 0.7] }]), [0, 0, 0]);
    const r = run({ points: [...FLOOR, [0.26, 0, 0.03]], hint, others: [B] });
    expect(r.kind).toBe('support');
    expect(r.site[2]).toBeGreaterThanOrEqual(0.0473);
    expect(r.site[2]).toBeLessThanOrEqual(0.0477);
    expect(r.contact?.hit).toBe(false);
  });
});

describe('UT-7031 落とすの分岐: v/2 の内外・targets.cloud 偽・手がかり無し・支持の無い格子・割合を使わない落とし直し', () => {
  const hint = { point: [0, 0, 1] as Vec3, normal: null };
  const halves = (a: number, b: number): Vec3[] => [...columns(5, a), ...CENTERS.slice(5).flatMap((x) => CENTERS.map((y): Vec3 => [x, y, b]))];
  it('a. 0.3 と 0.28 は v/2 の内で割合 1', () => {
    const r = run({ points: [...FLOOR, ...halves(0.3, 0.28)], hint });
    expect(r.site[2]).toBeCloseTo(0.32, 6);
    expect(r.ratio).toBe(1);
  });
  it('b. 0.3 と 0.27 は v/2 の外で割合 0.5', () => {
    const r = run({ points: [...FLOOR, ...halves(0.3, 0.27)], hint });
    expect(r.site[2]).toBeCloseTo(0.32, 6);
    expect(r.ratio).toBe(0.5);
  });
  it('c. targets.cloud 偽・stack 真では支持はモデルの 0.3 だけ', () => {
    const r = run({ points: [...FLOOR, ...under(0.5)], hint: { point: [0, 0, 0.6], normal: null }, settings: { targets: { cloud: false, models: true } }, others: [other('P', slab(0.3), [0, 0, 0])] });
    expect(r.site[2]).toBeCloseTo(0.32, 6);
  });
  it('d. z 0.02 の M を手がかり無しで落とし直すと上面 0.08 の台に乗る', () => {
    const r = run({ points: [...FLOOR, ...under(0.08)], position: [0, 0, 0.02] });
    expect(r.kind).toBe('support');
    expect(r.site[2]).toBeCloseTo(0.1, 6);
  });
  it('e. H より上の台だけで下に点が無ければ fallback', () => {
    expect(run({ points: under(0.15), position: [0, 0, 0.02] }).kind).toBe('fallback');
  });
  it('f. 端の 1 格子の点 0.08 は、割合なしなら 0.10、割合ありなら 0.02', () => {
    const shape = modelM();
    const input = { index: makeIndex([...FLOOR, [-0.225, -0.225, 0.08]]) as OccupancyIndex, map: buildHeightMap(shape, ID, 0.05), others: [], settings: SETTINGS };
    const h = toI([0, 0, 0.12])[2];
    expect(site([0, 0, settleZ(input, 0, 0, h, { requireRatio: false, minZ: toI([0, 0, 0.02])[2] }).z])[2]).toBeCloseTo(0.1, 6);
    expect(site([0, 0, settleZ(input, 0, 0, h).z])[2]).toBeCloseTo(0.02, 6);
  });
  it('UT-7031 分岐: v が 0 なら持ち上げの刻みは stepHeight 1 つで、二分で UT-7030 a と同じ高さへ詰める', () => {
    const r = run({ points: [...FLOOR, [0.26, 0, 0.03]], hint: { point: [0, 0, 0], normal: UP }, settings: { voxel: 0 } });
    expect(r.site[2]).toBeGreaterThanOrEqual(0.0473);
    expect(r.site[2]).toBeLessThanOrEqual(0.0477);
    expect(r.contact?.hit).toBe(false);
  });
});

describe('UT-7028 の分岐: 積み重ねの相手にしないモデル', () => {
  it('非表示の相手には真下のレイを問わない', () => {
    const B = modelM();
    const r = run({ points: FLOOR, hint: { point: [0, 0, 0.5], normal: UP }, others: [other('B', B, [0, 0, 0], { visible: false })] });
    expect(B.calls.down).toBe(0);
    expect(r.site[2]).toBeCloseTo(0.02, 6);
  });
});

describe('UT-7031 の分岐: 足元の無い形', () => {
  it('支持を探さず fallback で箱の底面', () => {
    const shape = modelM();
    shape.raycastUp = () => null;
    const r = run({ points: FLOOR, shape, hint: { point: [0, 0, 1], normal: null } });
    expect(r.kind).toBe('fallback');
    expect(r.site[2]).toBeCloseTo(-1, 9);
  });
});

describe('UT-7028 傾けたモデルの最も低い角は底面の格子の中心の間に落ちても、支持 + クリアランスに来る', () => {
  it('e. X まわり 30° に傾けた 1 m の立方体を 0.01 間隔の床へ法線 null の手がかりで落とすと、外接箱の底が 0.02 ± 0.001 で当たり無し', () => {
    const shape = new TiltedBox({ min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] });
    const quaternion = aboutX(30);
    const index = makeIndex(plane(-0.8, 0.8, -0.8, 0.8, 0, 0.01));
    const settings = { ...SETTINGS, voxel: 0.01, stepHeight: 0.03, supportRatio: 0.01 };
    const map = buildHeightMap(shape, quaternion, 0.01);
    const r = drop({ index, shape, quaternion, position: toI([0, 0, 1]), hint: { point: toI([0, 0, 1]), face: classifyFace(null) }, map, others: [], settings, keepXY: false });
    expect(r.kind).toBe('support');
    expect(site(shape.bounds({ position: r.position, quaternion }).min)[2]).toBeCloseTo(0.02, 3);
    expect(r.contact?.hit).toBe(false);
    // 落とし直しだけ(置いて確かめる持ち上げを通らない。ドラッグの 1 回の z)でも同じ。
    const z = settleZ({ index, map, others: [], settings }, 0, 0, toI([0, 0, 1])[2] + map.lowest + settings.stepHeight).z;
    expect(site(shape.bounds({ position: [0, 0, z], quaternion }).min)[2]).toBeCloseTo(0.02, 3);
  });
});
