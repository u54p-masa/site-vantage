// 落とす(詳細設計 §65.10。単体試験仕様 test-unit/model-physics-2.yml)。偽の ShapePort と手で並べた代表点の索引で、入力と期待はサイト座標で書く。
import { describe, expect, it, vi } from 'vitest';
import type { Vec3 } from '../../../src/shared/node-box.ts';
import { type ContactModel, type Quat, type ShapePort, boxesOverlap } from '../../../src/renderer/physics/contact.ts';
import { type DropResult, type SettleInput, type SupportColumn, drop, highestSupport, requiredColumns, settleZ, supportColumns, supportKeys, supportedZ, sweepSupport } from '../../../src/renderer/physics/drop.ts';
import { type HeightMap, buildHeightMap } from '../../../src/renderer/physics/height-map.ts';
import { type OccupancyIndex, forEachPointInBox, indexRange } from '../../../src/renderer/physics/occupancy-index.ts';
import { PHYSICS_INDEX_MARGIN_M, PHYSICS_SUPPORT_MIN_COLUMNS } from '../../../src/renderer/physics/physics-constants.ts';
import { classifyFace } from '../../../src/renderer/physics/surface-normal.ts';
import type { SweepSettings } from '../../../src/renderer/physics/sweep.ts';
import { BOX, FLOOR, FakeShape, ID, O, SETTINGS, TiltedBox, aboutX, bitmapOf, makeIndex, modelM, other, plane, site, table, toI, wallX } from './physics-fakes.ts';

// 走査の回数を数えるため、索引の走査を本物へ素通しする spy に包む(UT-7702 f)。
vi.mock('../../../src/renderer/physics/occupancy-index.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/renderer/physics/occupancy-index.ts')>();
  return { ...actual, forEachPointInBox: vi.fn(actual.forEachPointInBox) };
});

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
  /** 底面の格子の間隔(省けば 0.05)。 */
  readonly spacing?: number;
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
    map: buildHeightMap(shape, c.quaternion ?? ID, c.spacing ?? 0.05),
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

describe('UT-7027 接している柱が下面の柱の 30% に満たない面は飛ばし、30% ちょうどなら支持にする', () => {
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

describe('UT-7029 支持が無い・どの高さでも要る柱の数に届かないときの落下先、段の数に上限の無い走査、範囲の外の手がかり、down でない向き', () => {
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
  it('e. 1 列の帯が 17 段あっても段の数に上限なく床まで下りて support・z 0.02・割合 1・置いた位置の当たり無し', () => {
    const bands = Array.from({ length: 17 }, (_, k) => columns(1, 0.05 * (k + 1))).flat();
    const r = run({ points: [...FLOOR, ...bands], hint });
    expect([r.kind, r.ratio]).toEqual(['support', 1]);
    expect(r.site[2]).toBeCloseTo(0.02, 6);
    // 帯の列(x −0.225)は側面から 0.025 でクリアランスより遠く、当たりは表面までの距離で見て内外を見ない(§65.9)。
    expect(r.contact?.hit).toBe(false);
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
  /** M の側面に食い込み、柱の中心に掛からない相手 B(上面 0.03)。 */
  const B = (): ReturnType<typeof other> => other('B', new FakeShape([{ min: [0.24, -0.05, 0], max: [0.3, 0.05, 0.03] }]), [0, 0, 0]);
  it('a. 側面に食い込む相手 B は B の上面 0.03 より上の当たらない最も低い高さへ持ち上げる', () => {
    const r = run({ points: FLOOR, hint, others: [B()] });
    expect(r.kind).toBe('support');
    expect(r.site[2]).toBeGreaterThanOrEqual(0.03);
    expect(r.site[2]).toBeLessThanOrEqual(0.0302);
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
  it('c. a に M の真上を覆う相手 C(底 z 0.58)を足しても a と同じ z で当たり無し(stepHeight の高さで C に当たっても持ち上げる)', () => {
    const C = other('C', new FakeShape([{ min: [-0.5, -0.5, 0.58], max: [0.5, 0.5, 0.7] }]), [0, 0, 0]);
    const r = run({ points: FLOOR, hint, others: [B(), C] });
    expect(r.kind).toBe('support');
    expect(r.site[2]).toBeGreaterThanOrEqual(0.03);
    expect(r.site[2]).toBeLessThanOrEqual(0.0302);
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
  it('UT-7031 g. v が 0 なら持ち上げの刻みは stepHeight 1 つで、0.12 と 0.02 の間を二分で詰め、UT-7030 a の相手 B の上面 0.03 より上へ', () => {
    const B = other('B', new FakeShape([{ min: [0.24, -0.05, 0], max: [0.3, 0.05, 0.03] }]), [0, 0, 0]);
    const r = run({ points: FLOOR, hint: { point: [0, 0, 0], normal: UP }, settings: { voxel: 0 }, others: [B] });
    expect(r.site[2]).toBeGreaterThanOrEqual(0.03);
    expect(r.site[2]).toBeLessThanOrEqual(0.0304);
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

// ---- 支持面の走査・足元の除く領域(単体試験仕様 test-unit/model-physics-5.yml) ----

/** 手で組む高さマップ(左下の角 (−0.25, −0.25)。heights は x が速く回る)。 */
function handMap(spacing: number, nx: number, ny: number, heights: (i: number, j: number) => number): HeightMap {
  const h = new Float64Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) h[i + nx * j] = heights(i, j);
  let lowest = Infinity;
  for (const v of h) if (v < lowest) lowest = v;
  return { spacing, minX: -0.25, minY: -0.25, nx, ny, heights: h, lowest, edgeDrop: 0, height: 0.5, box: { min: [-0.25, -0.25, 0], max: [-0.25 + nx * spacing, -0.25 + ny * spacing, 0.5] } };
}

/** 共通の柱(M を xy (0, 0) に置いた 10 × 10 = 100 柱)。 */
const M_MAP = buildHeightMap(modelM(), ID, 0.05);
const M_COLS = supportColumns(M_MAP, SETTINGS);
/** 柱 (i, j) の並びの番号。 */
const colOf = (cols: ReturnType<typeof supportColumns>, i: number, j: number): number => cols.columns.findIndex((c) => c.i === i && c.j === j);
/** 鍵と持ち主の柱の組(鍵はサイトの高さ)。 */
const pairs = (k: { readonly keys: Float64Array; readonly owner: Int32Array }): [number, number][] => Array.from(k.keys, (v, n): [number, number] => [k.owner[n]!, v + O[2]]);
const settleInput = (index: OccupancyIndex, others: readonly ContactModel[] = [], map: HeightMap = M_MAP): SettleInput => ({ index, map, others, settings: SETTINGS });

describe('UT-7700 supportColumns は格子の間隔 ≥ v なら格子のまま、< v なら一辺 v の柱に束ね、右端・上端は高さマップの端で切り、off は最も低い底、下面の格子を含む柱が下面', () => {
  it('a・b. 間隔 0.05・10 × 10 は v 0.05 でも 0.02 でも一辺 0.05・100 柱・下面 100', () => {
    const map = handMap(0.05, 10, 10, () => 0);
    for (const voxel of [0.05, 0.02]) {
      const c = supportColumns(map, { voxel, stepHeight: 0.1 });
      expect([c.size, c.columns.length, c.baseCount]).toEqual([0.05, 100, 100]);
    }
  });
  it('c. 間隔 0.01・50 × 50・v 0.05 は一辺 0.05・100 柱で、どの柱も 5 × 5 の 25 格子', () => {
    const c = supportColumns(handMap(0.01, 50, 50, () => 0), { voxel: 0.05, stepHeight: 0.1 });
    expect([c.size, c.columns.length, c.baseCount]).toEqual([0.05, 100, 100]);
    // 格子 (i, j) の高さを 5 × 5 の中の番号 × 1e-4 にすると、正しく束ねていればどの柱も off 0(番号 0 の格子)、1 つでもずれれば 0 より大きい。
    const shifted = supportColumns(handMap(0.01, 50, 50, (i, j) => ((i % 5) + 5 * (j % 5)) * 1e-4), { voxel: 0.05, stepHeight: 0.1 });
    expect(shifted.columns.every((col) => col.off === 0)).toBe(true);
    // NaN の格子の無い柱は作らない: 5 × 5 のうち 1 格子だけ高さを持たせても 100 柱。
    const sparse = supportColumns(handMap(0.01, 50, 50, (i, j) => (i % 5 === (j >> 1) % 5 && j % 5 === 2 ? 0 : Number.NaN)), { voxel: 0.05, stepHeight: 0.1 });
    expect(sparse.columns.length).toBe(100);
  });
  it('d. 間隔 0.01・41 × 41・v 0.02 は一辺 0.02・21 × 21 柱で、右端の列と上端の行の柱の幅が 0.01', () => {
    const c = supportColumns(handMap(0.01, 41, 41, () => 0), { voxel: 0.02, stepHeight: 0.1 });
    expect([c.size, c.nx, c.ny, c.columns.length]).toEqual([0.02, 21, 21, 441]);
    const last = c.columns.at(-1)!;
    // 柱 20 は格子 40(x [0.40, 0.41))だけで、中心は −0.25 + 0.405。
    expect([last.i, last.j]).toEqual([20, 20]);
    expect(last.x).toBeCloseTo(0.155, 12);
    expect(last.y).toBeCloseTo(0.155, 12);
    expect(c.columns[19]!.x).toBeCloseTo(-0.25 + 0.39, 12);
  });
  it('e. 間隔 0.01・6 × 2・v 0.02 は 3 柱で、off と下面が 0・真、0.12・偽、0.05・真、下面の柱 2', () => {
    const h = [
      [0, 0, 0.15, 0.12, 0.05, 0.15],
      [0, 0, 0.13, 0.2, 0.15, 0.15],
    ];
    const c = supportColumns(handMap(0.01, 6, 2, (i, j) => h[j]![i]!), { voxel: 0.02, stepHeight: 0.1 });
    expect(c.columns.map((col) => [col.off, col.base])).toEqual([[0, true], [0.12, false], [0.05, true]]);
    expect(c.baseCount).toBe(2);
  });
});

describe('UT-7701 requiredColumns は min(下面の柱, max(ceil(下面の柱 × 割合), 3)) で、切り上げが丸めで 1 つ多くならず、PHYSICS_SUPPORT_MIN_COLUMNS は 3', () => {
  it.each([
    ['a', 100, 0.3, 30],
    ['b', 100, 0.07, 7],
    ['c', 2500, 0.01, 25],
    ['d', 625, 0.01, 7],
    ['e', 25, 0.01, 3],
    ['f', 10, 0.3, 3],
    ['g', 2, 0.5, 2],
    ['h', 1, 0.01, 1],
    ['i', 3, 1, 3],
  ])('%s. (%d, %d) は %d', (_n, base, ratio, need) => {
    expect(requiredColumns(base, ratio)).toBe(need);
  });
  it('j. PHYSICS_SUPPORT_MIN_COLUMNS は 3', () => {
    expect(PHYSICS_SUPPORT_MIN_COLUMNS).toBe(3);
  });
});

describe('UT-7702 supportKeys の点群の鍵は、柱の左・下の境を含み右・上を含まず、最も外の線の上は端の柱、寄せた量が h を超える点と柱の底ちょうどの支持は捨て、鍵 = 支持 − off、走査は 1 回', () => {
  const H = toI([0, 0, 0.1])[2];
  const keysOf = (points: readonly Vec3[]) => pairs(supportKeys(settleInput(makeIndex(points)), M_COLS, 0, 0, H));
  it('a. (−0.20, 0.02, 0.05) は左の境を含む柱 (1, 5)・鍵 0.05', () => {
    const k = keysOf([[-0.2, 0.02, 0.05]]);
    expect(k).toHaveLength(1);
    expect(k[0]![0]).toBe(colOf(M_COLS, 1, 5));
    expect(k[0]![1]).toBeCloseTo(0.05, 6);
  });
  it('b. (0.25, 0.25, 0.05) は最も外の線の上で柱 (9, 9)', () => {
    expect(keysOf([[0.25, 0.25, 0.05]]).map((p) => p[0])).toEqual([colOf(M_COLS, 9, 9)]);
  });
  it('c. (−0.25, −0.25, 0.05) は柱 (0, 0)', () => {
    expect(keysOf([[-0.25, -0.25, 0.05]]).map((p) => p[0])).toEqual([colOf(M_COLS, 0, 0)]);
  });
  it('d. (0.26, 0, 0.03) は寄せた量 0.01 > h 0 で鍵なし', () => {
    expect(keysOf([[0.26, 0, 0.03]])).toEqual([]);
  });
  it('e. z 0.10(柱の底ちょうど)は鍵なし、0.0999 は柱 (5, 7)・鍵 0.0999', () => {
    expect(keysOf([[0, 0, 0.1]])).toEqual([]);
    const k = keysOf([[0, 0.12, 0.0999]]);
    expect(k.map((p) => p[0])).toEqual([colOf(M_COLS, 5, 7)]);
    expect(k[0]![1]).toBeCloseTo(0.0999, 6);
  });
  it('f. a〜e を 1 つの索引にしても走査は 1 回', () => {
    const index = makeIndex([[-0.2, 0.02, 0.05], [0.25, 0.25, 0.05], [-0.25, -0.25, 0.05], [0.26, 0, 0.03], [0, 0, 0.1], [0, 0.12, 0.0999]]);
    const spy = vi.mocked(forEachPointInBox);
    spy.mockClear();
    const k = supportKeys(settleInput(index), M_COLS, 0, 0, H);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(k.keys).toHaveLength(4);
  });
  it('g. UT-7700 e の柱・H 0.30 で (−0.225, −0.24, 0.1) は柱 1(off 0.12)・鍵 −0.02', () => {
    const h = [
      [0, 0, 0.15, 0.12, 0.05, 0.15],
      [0, 0, 0.13, 0.2, 0.15, 0.15],
    ];
    const map = handMap(0.01, 6, 2, (i, j) => h[j]![i]!);
    const cols = supportColumns(map, { voxel: 0.02, stepHeight: 0.1 });
    const k = pairs(supportKeys(settleInput(makeIndex([[-0.225, -0.24, 0.1]]), [], map), cols, 0, 0, toI([0, 0, 0.3])[2]));
    expect(k).toHaveLength(1);
    expect(k[0]![0]).toBe(1);
    expect(k[0]![1]).toBeCloseTo(-0.02, 6);
  });
  it('h. bitmap は右端から h ちょうど外の中心のボクセルを柱 (9, 5) の鍵にし、h + 0.001 外は鍵なし', () => {
    const { index } = bitmapOf([toI([0.275, 0.025, 0.025])]);
    const at0 = pairs(supportKeys(settleInput(index), M_COLS, 0, 0, H));
    expect(at0.map((p) => p[0])).toEqual([colOf(M_COLS, 9, 5)]);
    expect(supportKeys(settleInput(index), M_COLS, -0.001, 0, H).keys).toHaveLength(0);
  });
  it('i. bitmap は球の頂で比べ、H を球の頂ちょうどにすると鍵なし、+1e-6 なら鍵 = 球の頂', () => {
    const { index, centers } = bitmapOf([toI([0.025, 0.025, 0.025])]);
    const top = centers[0]![2] + 0.025 * Math.sqrt(3);
    expect(supportKeys(settleInput(index), M_COLS, 0, 0, top).keys).toHaveLength(0);
    const k = supportKeys(settleInput(index), M_COLS, 0, 0, top + 1e-6);
    expect(Array.from(k.owner)).toEqual([colOf(M_COLS, 5, 5)]);
    expect(k.keys[0]).toBe(top);
  });
});

describe('UT-7703 supportKeys の積み重ねは、範囲と交わり xy が足元と重なり底が柱の底の最大より下の相手の、中心が外接箱の xy の中で底が柱の底より下の柱にだけレイを打ち、答えは参照と一致する', () => {
  const H = toI([0, 0, 0.5])[2];
  /** 外接箱の xy の中なら上面を返す偽の相手(y は足元を覆う)。 */
  const box = (x0: number, x1: number, z0: number, z1: number, y0 = -0.3, y1 = 0.3): FakeShape => new FakeShape([{ min: [x0, y0, z0], max: [x1, y1, z1] }]);
  const keysWith = (others: readonly ContactModel[]) => supportKeys(settleInput(makeIndex([]), others), M_COLS, 0, 0, H);
  it('a. B(x [0.10, 0.60]・z [0, 0.3])は柱 i 7〜9 の 30 柱にだけ打ち、どれも鍵 0.3', () => {
    const B = box(0.1, 0.6, 0, 0.3);
    const k = keysWith([other('B', B, [0, 0, 0])]);
    expect(B.calls.down).toBe(30);
    expect(pairs(k).map((p) => M_COLS.columns[p[0]]!.i).every((i) => i >= 7)).toBe(true);
    expect(k.keys).toHaveLength(30);
    pairs(k).forEach((p) => expect(p[1]).toBeCloseTo(0.3, 9));
  });
  it.each([
    ['b. 足元と重ならない C(x [0.30, 0.80])', () => box(0.3, 0.8, 0, 0.3)],
    ['c. 底が柱の底より上の D(x [−0.5, 0.5]・z [0.6, 1])', () => box(-0.5, 0.5, 0.6, 1)],
    ['d. 範囲と交わらない E(x [−0.5, 0.5]・z [−3, −2])', () => box(-0.5, 0.5, -3, -2)],
  ])('%s には打たず鍵なし', (_n, make) => {
    const s = make();
    const k = keysWith([other('X', s, [0, 0, 0])]);
    expect(s.calls.down).toBe(0);
    expect(k.keys).toHaveLength(0);
  });
  it('e. B の x の下限を 0.1250005 にすると、中心 0.125 が 0.5 μm 外の柱 i 7 にも打つ', () => {
    const B = box(0.1250005, 0.6, 0, 0.3);
    keysWith([other('B', B, [0, 0, 0])]);
    expect(B.calls.down).toBe(30);
  });
  it('f. a〜d を合わせると、鍵の集まりはどの相手のどの柱にも打つ参照と等しく、打った数は参照より少ない', () => {
    const make = () => [box(0.1, 0.6, 0, 0.3), box(0.3, 0.8, 0, 0.3), box(-0.5, 0.5, 0.6, 1), box(-0.5, 0.5, -3, -2)];
    const shapes = make();
    const others = shapes.map((s, n) => other(`O${n}`, s, [0, 0, 0]));
    const got = pairs(keysWith(others)).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const shot = shapes.reduce((n, s) => n + s.calls.down, 0);
    // 参照: 絞らずに、どの相手のどの柱にも柱の底から真下のレイを打ち、柱の底より下の最も高い当たりを鍵にする。
    // 相手の絞り方のうち「範囲と交わる」は判定の相手の決まり(§65.9)で、答えを変える(E は範囲の外で支持にならない)ので参照にも当てる。
    const range = indexRange(BOX, PHYSICS_INDEX_MARGIN_M);
    const refShapes = make().map((s, n) => (boxesOverlap(s.bounds(others[n]!.pose), range) ? s : null));
    const want: [number, number][] = [];
    M_COLS.columns.forEach((c: SupportColumn, k) => {
      const bottom = H + c.off;
      let best: number | null = null;
      refShapes.forEach((s, n) => {
        if (s === null) return;
        const z = s.raycastDown(others[n]!.pose, [c.x, c.y, bottom]);
        if (z !== null && z < bottom && (best === null || z > best)) best = z;
      });
      if (best !== null) want.push([k, best - c.off + O[2]]);
    });
    const refShot = refShapes.reduce((n, s) => n + (s?.calls.down ?? 0), 0);
    expect(got).toEqual(want.sort((a, b) => a[0] - b[0] || a[1] - b[1]));
    expect(shot).toBeLessThan(refShot);
  });
});

describe('UT-7704 sweepSupport は鍵を高い順に掃き、窓に鍵を持つ下面の柱が要る数以上の最も高い k を採り、柱ごとに 1 と数え、上限なしで下り、届かなければ null。規則 any は鍵の最大', () => {
  const colsOf = (n: number, nonBase: readonly number[] = []) => ({ columns: Array.from({ length: n }, (_, k): SupportColumn => ({ i: k, j: 0, x: 0, y: 0, off: 0, base: !nonBase.includes(k) })) });
  const run4 = (entries: readonly [number, number][]) => ({ keys: Float64Array.from(entries.map((e) => e[1])), owner: Int32Array.from(entries.map((e) => e[0])) });
  it('a. v 1/16 で 0.5・0.46875・0.46875 は k 0.5・窓の柱 3、3 つ目を 1e-9 下げると null', () => {
    const k = run4([[0, 0.5], [1, 0.46875], [2, 0.46875]]);
    expect(sweepSupport(k.keys, k.owner, colsOf(3), 1 / 32, 3)).toEqual({ anchor: 0.5, touching: 3 });
    const d = run4([[0, 0.5], [1, 0.46875], [2, 0.46875 - 1e-9]]);
    expect(sweepSupport(d.keys, d.owner, colsOf(3), 1 / 32, 3)).toBeNull();
  });
  it('b. 柱 0 に重なった鍵 0.5・0.49・0.48 と柱 1 の 0.2 は null(柱 0 は 1 と数える)', () => {
    const k = run4([[0, 0.5], [0, 0.49], [0, 0.48], [1, 0.2]]);
    expect(sweepSupport(k.keys, k.owner, colsOf(2), 0.025, 3)).toBeNull();
  });
  it('c. 下面でない柱 3 の 0.9 は数えず、柱 0〜2 の 0.3 で k 0.3・窓の柱 3・割合 1', () => {
    const k = run4([[3, 0.9], [0, 0.3], [1, 0.3], [2, 0.3]]);
    const cols = colsOf(4, [3]);
    const r = sweepSupport(k.keys, k.owner, cols, 0.025, 3)!;
    expect(r).toEqual({ anchor: 0.3, touching: 3 });
    expect(r.touching / cols.columns.filter((c) => c.base).length).toBe(1);
  });
  it('d. 要る数 30・下面 100 で 20 段の鍵を越えて鍵 0 まで下り、割合 1', () => {
    const entries: [number, number][] = [];
    for (let s = 1; s <= 20; s++) entries.push([2 * s - 2, s / 10], [2 * s - 1, s / 10]);
    for (let c = 0; c < 100; c++) entries.push([c, 0]);
    const k = run4(entries);
    const r = sweepSupport(k.keys, k.owner, colsOf(100), 0.025, 30)!;
    expect(r.anchor).toBe(0);
    expect(r.touching / 100).toBe(1);
  });
  it('e. 鍵 0.4 の 2 柱だけで要る数 3 なら null', () => {
    const k = run4([[0, 0.4], [1, 0.4]]);
    expect(sweepSupport(k.keys, k.owner, colsOf(2), 0.025, 3)).toBeNull();
  });
  it('f. 規則 any は下面かどうかを見ず鍵の最大: c の鍵は k 0.9、0.1(下面の柱 0)と 0.3(下面でない柱 5)は k 0.3', () => {
    const c = run4([[3, 0.9], [0, 0.3], [1, 0.3], [2, 0.3]]);
    expect(highestSupport(c.keys, c.owner, colsOf(4, [3]), 0.025)?.anchor).toBe(0.9);
    const k = run4([[0, 0.1], [5, 0.3]]);
    expect(highestSupport(k.keys, k.owner, colsOf(6, [5]), 0.025)?.anchor).toBe(0.3);
  });
  it('g. 規則 any で鍵なしは null', () => {
    expect(highestSupport(new Float64Array(0), new Int32Array(0), colsOf(3), 0.025)).toBeNull();
  });
});

/** 柱 (i, j) の中心(サイト。M を xy (0, 0) に置いたとき)。 */
const colCenter = (i: number, j: number): [number, number] => [-0.225 + 0.05 * i, -0.225 + 0.05 * j];

describe('UT-7705 落とすの支持は柱で数えるので、格子を v より細かくしても答えは変わらず、要る数の下限 3 で 1〜2 柱の浮いた点に乗らず、足元が 1 柱ならその 1 柱で乗る', () => {
  const hint = { point: [0, 0, 1] as Vec3, normal: null };
  it('a. bottomSpacing 0.01 で柱 i 0〜2 の下の帯 z 0.4 は support・z 0.42・割合 0.3', () => {
    const r = run({ points: [...FLOOR, ...columns(3, 0.4)], hint, spacing: 0.01 });
    expect(r.kind).toBe('support');
    expect(r.site[2]).toBeCloseTo(0.42, 6);
    expect(r.ratio).toBeCloseTo(0.3, 12);
  });
  it('b. a の帯を柱 i 0〜1 にすると support・z 0.02・割合 1', () => {
    const r = run({ points: [...FLOOR, ...columns(2, 0.4)], hint, spacing: 0.01 });
    expect([r.kind, r.ratio]).toEqual(['support', 1]);
    expect(r.site[2]).toBeCloseTo(0.02, 6);
  });
  it('c. supportRatio 0.01 で柱 (2, 5)・(5, 5)・(8, 5) の z 0.1 の点が 1 つ・2 つなら床(足元の点は数えない)、3 つなら z 0.12', () => {
    const pts = [colCenter(2, 5), colCenter(5, 5), colCenter(8, 5)].map(([x, y]): Vec3 => [x, y, 0.1]);
    for (const n of [1, 2]) {
      const r = run({ points: [...FLOOR, ...pts.slice(0, n)], hint, settings: { supportRatio: 0.01 } });
      expect(r.kind).toBe('support');
      expect(r.site[2]).toBeCloseTo(0.02, 6);
      expect(r.contact?.hit).toBe(false);
    }
    const r3 = run({ points: [...FLOOR, ...pts], hint, settings: { supportRatio: 0.01 } });
    expect(r3.kind).toBe('support');
    expect(r3.site[2]).toBeCloseTo(0.12, 6);
  });
  it('d. 1 柱の箱(x・y [−0.025, 0.025])は床と (0, 0, 0.1) の 1 点で z 0.12', () => {
    const shape = new FakeShape([{ min: [-0.025, -0.025, 0], max: [0.025, 0.025, 0.5] }]);
    const r = run({ points: [...FLOOR, [0, 0, 0.1]], hint, shape });
    expect(r.kind).toBe('support');
    expect(r.site[2]).toBeCloseTo(0.12, 6);
  });
});

describe('UT-7707 支持に置いた直後と持ち上げは、外接箱を各辺クリアランス広げた xy の、支持より上〜支持 + stepHeight の点を当たりに数えず、それより上の点は側面でも当たり、fallback では除かない', () => {
  const hint = { point: [0, 0, 1] as Vec3, normal: null };
  /** 別々の 20 柱(j 0・2 の行の 10 柱ずつ)の中心の z 0.03 の点。 */
  const sparse: Vec3[] = [0, 2].flatMap((j) => Array.from({ length: 10 }, (_, i): Vec3 => [...colCenter(i, j), 0.03]));
  const contactsSite = (r: DropResult): Vec3[] => (r.contact?.contacts ?? []).map(site);
  it('a. 床と 20 柱の z 0.03 の点は support・z 0.02・当たり無し', () => {
    const r = run({ points: [...FLOOR, ...sparse], hint });
    expect(r.kind).toBe('support');
    expect(r.site[2]).toBeCloseTo(0.02, 6);
    expect(r.contact?.hit).toBe(false);
  });
  it('b. a に (0.24, 0, 0.13) を足すと z 0.02 で種類 cloud、接触点に (0.24, 0, 0.13) を含む', () => {
    const r = run({ points: [...FLOOR, ...sparse, [0.24, 0, 0.13]], hint });
    expect(r.site[2]).toBeCloseTo(0.02, 6);
    expect(r.contact?.kind).toBe('cloud');
    expect(contactsSite(r).some((p) => Math.abs(p[0] - 0.24) < 1e-6 && Math.abs(p[1]) < 1e-6 && Math.abs(p[2] - 0.13) < 1e-6)).toBe(true);
  });
  it('c. a に側面の 0.01 外の壁(x 0.26)を足すと z 0.02 で当たり、接触点は z 0.15 以上の壁の点を含み z 0.05・0.10 の点を含まない', () => {
    const r = run({ points: [...FLOOR, ...sparse, ...wallX(0.26, -0.2, 0.2, 0, 0.3)], hint });
    expect(r.site[2]).toBeCloseTo(0.02, 6);
    expect(r.contact?.hit).toBe(true);
    const pts = contactsSite(r);
    expect(pts.some((p) => p[2] >= 0.15 - 1e-6)).toBe(true);
    expect(pts.some((p) => Math.abs(p[2] - 0.05) < 1e-6 || Math.abs(p[2] - 0.1) < 1e-6)).toBe(false);
  });
  it('d. (0, 0, −0.99) の 1 点だけの索引は fallback で、足元の点を数えて持ち上げ、当たり無し', () => {
    // 当たりは表面までの距離で見て内外を見ない(§65.9)ので、足元の点は置いた底 −1 からクリアランスより近い 0.01 上に置く(持ち上げの先は −0.97)。
    const r = run({ points: [[0, 0, -0.99]], hint });
    expect(r.kind).toBe('fallback');
    expect(r.site[2]).toBeGreaterThanOrEqual(-0.97 - 1e-9);
    expect(r.site[2]).toBeLessThanOrEqual(-0.97 + 0.05 / 256);
    expect(r.contact?.hit).toBe(false);
  });
});

describe('UT-7712 supportKeys は柱が 1 つも無ければ点群を走査せずレイも打たず、鍵と持ち主の柱を空で返す', () => {
  it('高さが全部 NaN の高さマップの柱(0 本)では keys・owner とも空、走査 0 回、真下のレイ 0 本', () => {
    const map = handMap(0.05, 10, 10, () => Number.NaN);
    const cols = supportColumns(map, SETTINGS);
    expect(cols.columns).toHaveLength(0);
    const B = new FakeShape([{ min: [0.1, -0.3, 0], max: [0.6, 0.3, 0.3] }]);
    const spy = vi.mocked(forEachPointInBox);
    spy.mockClear();
    const k = supportKeys(settleInput(makeIndex([[0, 0, 0.05]]), [other('B', B, [0, 0, 0])], map), cols, 0, 0, toI([0, 0, 0.5])[2]);
    expect([k.keys.length, k.owner.length]).toEqual([0, 0]);
    expect(spy).toHaveBeenCalledTimes(0);
    expect(B.calls.down).toBe(0);
  });
});

describe('UT-7713 supportKeys の点群は、足元の矩形の左・右・下・上の外の点を矩形の縁へ寄せて端の柱に入れ、右端・上端の線ちょうどの値は最後の柱になる', () => {
  const H = toI([0, 0, 0.1])[2];
  it.each([
    ['a', [-0.275, 0.025], [0, 5]],
    ['b', [0.275, 0.025], [9, 5]],
    ['c', [0.025, -0.275], [5, 0]],
    ['d', [0.025, 0.275], [5, 9]],
    ['e', [-0.275, -0.275], [0, 0]],
    ['f', [0.275, 0.275], [9, 9]],
  ] as const)('%s. bitmap の中心 (%s) のボクセルは柱 (%s) に鍵 1 つ(球の頂)', (_n, xy, ij) => {
    const { index, centers } = bitmapOf([toI([xy[0], xy[1], 0.025])]);
    const k = supportKeys(settleInput(index), M_COLS, 0, 0, H);
    expect(Array.from(k.owner)).toEqual([colOf(M_COLS, ij[0], ij[1])]);
    expect(k.keys[0]).toBeCloseTo(centers[0]![2] + 0.025 * Math.sqrt(3), 12);
  });
  it('g. points で I の x が右端の線 fround(minX + width)・y が柱 5 の中の点は柱 (9, 5)・鍵 0.05', () => {
    const xEdge = Math.fround(M_COLS.minX + M_COLS.width);
    const k = pairs(supportKeys(settleInput(makeIndex([[xEdge, 0.025, 0.05]])), M_COLS, 0, 0, H));
    expect(k.map((p) => p[0])).toEqual([colOf(M_COLS, 9, 5)]);
    expect(k[0]![1]).toBeCloseTo(0.05, 6);
  });
  it('h. x・y とも右端・上端の線ちょうどの点は柱 (9, 9)・鍵 0.05', () => {
    const xEdge = Math.fround(M_COLS.minX + M_COLS.width);
    const yEdge = Math.fround(M_COLS.minY + M_COLS.depth);
    const k = pairs(supportKeys(settleInput(makeIndex([[xEdge, yEdge, 0.05]])), M_COLS, 0, 0, H));
    expect(k.map((p) => p[0])).toEqual([colOf(M_COLS, 9, 9)]);
    expect(k[0]![1]).toBeCloseTo(0.05, 6);
  });
});

describe('UT-7714 supportKeys の積み重ねは、真下のレイが当たらない柱と当たりが柱の底より下でない柱を鍵にせず、相手が重なる柱は相手の順に関わらず最も高い当たりを鍵にする', () => {
  const H = toI([0, 0, 0.5])[2];
  const keysWith = (others: readonly ContactModel[]) => supportKeys(settleInput(makeIndex([]), others), M_COLS, 0, 0, H);
  it('a. 部品の間に隙間のある相手は 100 柱に打ち、柱 i 0〜2・7〜9 の 60 柱が鍵 0.3、柱 i 3〜6 は鍵なし', () => {
    const s = new FakeShape([{ min: [-0.3, -0.3, 0], max: [-0.1, 0.3, 0.3] }, { min: [0.1, -0.3, 0], max: [0.3, 0.3, 0.3] }]);
    const k = pairs(keysWith([other('B', s, [0, 0, 0])]));
    expect(s.calls.down).toBe(100);
    expect(k).toHaveLength(60);
    const is = new Set(k.map((p) => M_COLS.columns[p[0]]!.i));
    expect([...is].sort((a, b) => a - b)).toEqual([0, 1, 2, 7, 8, 9]);
    k.forEach((p) => expect(p[1]).toBeCloseTo(0.3, 9));
  });
  it('b. 真下のレイがいつも始点の z を返す相手(柱の底より下でない)は 100 柱に打って鍵なし', () => {
    const s = new FakeShape([{ min: [-0.3, -0.3, 0], max: [0.3, 0.3, 0.3] }]);
    s.raycastDown = (_pose, from) => {
      s.calls.down++;
      return from[2];
    };
    const k = keysWith([other('B', s, [0, 0, 0])]);
    expect(s.calls.down).toBe(100);
    expect(k.keys).toHaveLength(0);
  });
  it('c. 上面 0.3 と 0.2 の 2 相手は、どちらの順でも 100 柱に鍵 0.3', () => {
    const top = (z: number) => new FakeShape([{ min: [-0.3, -0.3, 0], max: [0.3, 0.3, z] }]);
    for (const zs of [[0.3, 0.2], [0.2, 0.3]]) {
      const k = pairs(keysWith(zs.map((z, n) => other(`B${n}`, top(z), [0, 0, 0]))));
      expect(k).toHaveLength(100);
      k.forEach((p) => expect(p[1]).toBeCloseTo(0.3, 9));
    }
  });
});

describe('UT-7716 requiredColumns は下面の柱が 0 本のとき 1 を返す', () => {
  it.each([
    ['a', 0, 0.3],
    ['b', -1, 0.3],
    ['c', 0, 1],
  ])('%s. (%d, %d) は 1', (_n, base, ratio) => {
    expect(requiredColumns(base, ratio)).toBe(1);
  });
});

// ---- 接地の除外範囲(単体試験仕様 test-unit/model-physics-6.yml) ----

describe('UT-7721 settleZ の maxSupport は点群・積み重ねの鍵のうち上限を超えるものだけを外し、上限ちょうどは残し、全部外れれば落下先、Settled.support は採った鍵で下限で上げても変えない', () => {
  const k = Math.fround(toI([0, 0, 0.08])[2]);
  const H = toI([0, 0, 0.18])[2];
  const raised = settleInput(makeIndex([...FLOOR, ...under(0.08)]));
  const zSite = (z: number) => z + O[2];
  it('a・b. maxSupport なしと k は z 0.10・support k', () => {
    for (const options of [{}, { maxSupport: k }]) {
      const r = settleZ(raised, 0, 0, H, options);
      expect(zSite(r.z)).toBeCloseTo(0.1, 6);
      expect(r.support).toBe(k);
    }
  });
  it('c. k − 1e-9 は z 0.02・support 0', () => {
    const r = settleZ(raised, 0, 0, H, { maxSupport: k - 1e-9 });
    expect(zSite(r.z)).toBeCloseTo(0.02, 6);
    expect(zSite(r.support!)).toBeCloseTo(0, 9);
  });
  it('d. −0.001 は落下先・support null', () => {
    const r = settleZ(raised, 0, 0, H, { maxSupport: toI([0, 0, -0.001])[2] });
    expect(r).toMatchObject({ kind: 'fallback', support: null });
  });
  it('e. 足元を覆う上面 0.3 の相手(stack 真)・H 0.5 は maxSupport 0.3 で z 0.32・support 0.3、0.3 − 1e-9 で落下先', () => {
    const input = settleInput(makeIndex([]), [other('P', slab(0.3), [0, 0, 0])]);
    const h = toI([0, 0, 0.5])[2];
    const top = toI([0, 0, 0.3])[2];
    const r = settleZ(input, 0, 0, h, { maxSupport: top });
    expect(zSite(r.z)).toBeCloseTo(0.32, 6);
    expect(zSite(r.support!)).toBeCloseTo(0.3, 9);
    expect(settleZ(input, 0, 0, h, { maxSupport: top - 1e-9 })).toMatchObject({ kind: 'fallback', support: null });
  });
  it('f. 床だけ・requireRatio 偽・minZ 0.05 は z 0.05・support 0', () => {
    const r = settleZ(settleInput(makeIndex(FLOOR)), 0, 0, H, { requireRatio: false, minZ: toI([0, 0, 0.05])[2] });
    expect(zSite(r.z)).toBeCloseTo(0.05, 9);
    expect(zSite(r.support!)).toBeCloseTo(0, 9);
  });
  it('g. supportedZ(map, settings, k) は a の z と等しい', () => {
    expect(supportedZ(M_MAP, SETTINGS, k)).toBe(settleZ(raised, 0, 0, H).z);
  });
});

describe('UT-7722 drop の ground は support のときだけ {support} で持ち上げても変えず、他の種類は null。置いた位置の判定は側面の低い点を数えず、支持 + stepHeight より上の点は数える', () => {
  const hint = { point: [0, 0, 0] as Vec3, normal: UP };
  const groundSite = (r: DropResult) => (r.ground === null ? null : r.ground.support + O[2]);
  it('a. 床は support・ground {support: 0}', () => {
    const r = run({ points: FLOOR, hint });
    expect(r.kind).toBe('support');
    expect(groundSite(r)).toBeCloseTo(0, 9);
  });
  it('b〜d. 点の無い索引(boxBottom)・範囲の外の手がかり・direction up は ground null', () => {
    expect(run({ points: [], hint })).toMatchObject({ kind: 'fallback', ground: null });
    expect(run({ points: FLOOR, hint: { point: [0, 0, 3.5], normal: UP } })).toMatchObject({ kind: 'outside', ground: null });
    expect(run({ points: FLOOR, hint, settings: { direction: 'up' } })).toMatchObject({ kind: 'unsupported', ground: null });
  });
  it('e. UT-7030 a の床と相手 B は持ち上げた z で ground {support: 0}', () => {
    const B = other('B', new FakeShape([{ min: [0.24, -0.05, 0], max: [0.3, 0.05, 0.03] }]), [0, 0, 0]);
    const r = run({ points: FLOOR, hint, others: [B] });
    expect(r.site[2]).toBeGreaterThanOrEqual(0.03);
    expect(groundSite(r)).toBeCloseTo(0, 9);
  });
  it('f. 床と低い点は z 0.02・当たり無し', () => {
    const r = run({ points: [...FLOOR, [0.26, 0, 0.05]], hint });
    expect(r.site[2]).toBeCloseTo(0.02, 6);
    expect(r.contact?.hit).toBe(false);
  });
  it('g. 床と (0.26, 0, 0.11) は z 0.02・当たり・接触点に (0.26, 0, 0.11)', () => {
    const r = run({ points: [...FLOOR, [0.26, 0, 0.11]], hint });
    expect(r.site[2]).toBeCloseTo(0.02, 6);
    expect(r.contact?.hit).toBe(true);
    expect((r.contact?.contacts ?? []).map(site).some((p) => Math.abs(p[0] - 0.26) < 1e-6 && Math.abs(p[2] - 0.11) < 1e-6)).toBe(true);
  });
  it('h. clearance 0.05 で床と (0.26, 0, 0.12) は z 0.05・当たり(範囲は支持から測り、底から測らない)', () => {
    const r = run({ points: [...FLOOR, [0.26, 0, 0.12]], hint, settings: { clearance: 0.05 } });
    expect(r.site[2]).toBeCloseTo(0.05, 6);
    expect(r.contact?.hit).toBe(true);
  });
});
