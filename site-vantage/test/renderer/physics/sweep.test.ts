// ドラッグの 1 回の移動の拘束(詳細設計 §65.11。単体試験仕様 test-unit/model-physics-2.yml)。偽の ShapePort と手で並べた代表点の索引で、入力と期待はサイト座標で書く。
import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../../../src/shared/node-box.ts';
import { buildHeightMap } from '../../../src/renderer/physics/height-map.ts';
import { type SweepResult, type SweepSettings, sweepMove } from '../../../src/renderer/physics/sweep.ts';
import { FLOOR, ID, SETTINGS, makeIndex, modelM, plane, site, toI, wallX, wallY } from './physics-fakes.ts';

const BIG_FLOOR = plane(-5.2, 5.2, -1, 1, 0, 0.1);

function move(points: readonly Vec3[], p0: Vec3, p1: Vec3, settings: Partial<SweepSettings> = {}, horizontal = true): SweepResult & { readonly site: Vec3 } {
  const shape = modelM();
  const r = sweepMove({ index: makeIndex(points), shape, quaternion: ID, map: buildHeightMap(shape, ID, 0.05), others: [], settings: { ...SETTINGS, ...settings } }, toI(p0), toI(p1), horizontal);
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

describe('UT-7033 壁ずりが入なら残りを x だけ・y だけに分けて遠くまで進めたほうを採り、切なら止まる', () => {
  it('a. slide 真は x ≈ 0.73・y 1', () => {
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
  it('c. y 0.6 の壁を足して p1 (2, 2) は x ≈ 0.73・y ≈ 0.33', () => {
    const r = move([...WALL, ...wallY(0.6, -2, 2, 0, 2)], [0, 0, 0.02], [2, 2, 0.02]);
    expect(r.site[0]).toBeCloseTo(0.73, 2);
    expect(r.site[1]).toBeCloseTo(0.33, 2);
    expect(r.contact?.hit).toBe(true);
  });
  it('d. x 1 と y 1 の角では p0 のまま', () => {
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

describe('UT-7035 大きな移動を刻んで途中の壁をすり抜けず、自由移動・Z の軸は止めずに当たりだけを返す', () => {
  it('a. x 1 の 1 枚の壁で p1 (3, 0) は x ≈ 0.73', () => {
    expect(move(WALL, [0, 0, 0.02], [3, 0, 0.02]).site[0]).toBeCloseTo(0.73, 2);
  });
  it('b. x 5 の壁で p1 (10, 0) は x ≈ 4.73(刻みは 64 個)', () => {
    const r = move([...BIG_FLOOR, ...wallX(5, -1, 1, 0, 2)], [0, 0, 0.02], [10, 0, 0.02]);
    expect(r.site[0]).toBeCloseTo(4.73, 2);
  });
  it('c. 天井 z 1.3 で Z の軸の (0, 0, 1) はそのまま返し、当たりが cloud', () => {
    const r = move([...FLOOR, ...plane(-1, 1, -1, 1, 1.3)], [0, 0, 0.02], [0, 0, 1], {}, false);
    expect(r.site).toEqual([0, 0, 1]);
    expect(r.contact?.kind).toBe('cloud');
  });
  it('d. 自由移動の (3, 0, 0.02) はそのまま返し、その位置の当たり無し', () => {
    const r = move(WALL, [0, 0, 0.02], [3, 0, 0.02], {}, false);
    r.site.forEach((v, a) => expect(v).toBeCloseTo([3, 0, 0.02][a]!, 9));
    expect(r.contact?.hit).toBe(false);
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
