// renderer/view/mesh-tiled/tile-lod.ts の段の選び方(詳細設計 §19.5.3・§19.9)。箱・カメラ・視野の内外・予算・段の列を直接渡す。
// 既定の芯は R の [0, 10] × [0, 10] × [0, 3](長い辺 10 m)で、カメラは芯の箱の +X の面から x 方向へ離して置く。
import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../../../../src/shared/node-box.ts';
import type { TileBox } from '../../../../src/shared/tile-grid.ts';
import { distanceRatio, levelFor, selectLevels, type LodInput, type LodLevelSize, type LodTile, type TileLevel } from '../../../../src/renderer/view/mesh-tiled/tile-lod.ts';

const CORE: TileBox = { min: [0, 0, 0], max: [10, 10, 3] };
const BIG = { faces: 1e12, bytes: 1e15 };
const lv = (faces: number, vertices = 0): LodLevelSize => ({ faces, vertices });

function tile(over: Partial<LodTile> & { name: string }): LodTile {
  return { core: CORE, bbox: CORE, current: null, readable: true, inView: true, levels: [lv(400), lv(100), lv(25)], ...over };
}

/** r が指定の値になるタイル(芯を x 方向へずらし、カメラは原点)。 */
function atRatio(name: string, r: number, over: Partial<LodTile> = {}): LodTile {
  const x0 = r * 10;
  const box: TileBox = { min: [x0, -5, -1], max: [x0 + 10, 5, 2] };
  return tile({ name, core: box, bbox: box, ...over });
}

const levels = (input: LodInput): Record<string, TileLevel | null> => Object.fromEntries([...selectLevels(input)].map(([k, v]) => [k, v.level]));

describe('UT-2529 初めて選ぶタイルは r < 1.0 で段 0、1.0 ≤ r < 3.0 で段 1、3.0 以上で段 2、カメラが箱の中なら段 0', () => {
  it('カメラの x が 19.9・20・39.9・40・5(y 5・z 1.5)で 0・1・1・2・0', () => {
    const got = [19.9, 20, 39.9, 40, 5].map((x) => levels({ tiles: [tile({ name: 'A1' })], camera: [x, 5, 1.5], budget: BIG })['A1']);
    expect(got).toEqual([0, 1, 1, 2, 0]);
  });
});

describe('UT-2530 細かい側から粗い側へは境 × 1.1 以上で移り、粗い側から細かい側へは境未満で移る', () => {
  it('a. 今 0 で r 1.05・1.1 → 0・1 b. 今 1 で 0.99・1.0 → 0・1 c. 今 1 で 3.2・3.3 → 1・2 d. 今 2 で 3.0・2.99 → 2・1', () => {
    expect([levelFor(1.05, 0), levelFor(1.1, 0)]).toEqual([0, 1]);
    expect([levelFor(0.99, 1), levelFor(1.0, 1)]).toEqual([0, 1]);
    expect([levelFor(3.2, 1), levelFor(3.3, 1)]).toEqual([1, 2]);
    expect([levelFor(3.0, 2), levelFor(2.99, 2)]).toEqual([2, 1]);
  });
  it('selectLevels でも今の段を見る(カメラ x 21 は r 1.1)', () => {
    expect(levels({ tiles: [tile({ name: 'A1', current: 0 })], camera: [20.5, 5, 1.5], budget: BIG })['A1']).toBe(0);
    expect(levels({ tiles: [tile({ name: 'A1', current: 0 })], camera: [21, 5, 1.5], budget: BIG })['A1']).toBe(1);
  });
});

const four = (over: (name: string) => Partial<LodTile> = () => ({})): LodTile[] =>
  (
    [
      ['A1', 0.1],
      ['B1', 0.2],
      ['A2', 0.3],
      ['B2', 0.4],
    ] as const
  ).map(([n, r]) => atRatio(n, r, over(n)));

describe('UT-2531 予算を超える選び方では r の大きい順に 1 段ずつ粗くし、段 2 だけでも超えれば r の大きい順に視野の外を描かない', () => {
  it('a. 面の予算 1,300 は r 0.4 だけ段 1', () => {
    expect(levels({ tiles: four(), camera: [0, 0, 0], budget: { faces: 1300, bytes: BIG.bytes } })).toEqual({ A1: 0, B1: 0, A2: 0, B2: 1 });
  });
  it('b. 1,000 は r 0.4・0.3 が段 1 で、0.2・0.1 は段 0 のまま', () => {
    expect(levels({ tiles: four(), camera: [0, 0, 0], budget: { faces: 1000, bytes: BIG.bytes } })).toEqual({ A1: 0, B1: 0, A2: 1, B2: 1 });
  });
  it('c. 60 は全部が段 2(合計 100)の後に、視野の外の r 0.4・0.3 を描かない(合計 50)', () => {
    const tiles = four((n) => ({ inView: n === 'A1' || n === 'B1' }));
    // 視野の外は初めから段 2 なので、視野の中の 2 つも段 2 になってから描かないにする。
    expect(levels({ tiles, camera: [0, 0, 0], budget: { faces: 60, bytes: BIG.bytes } })).toEqual({ A1: 2, B1: 2, A2: null, B2: null });
    const inView = four();
    expect(levels({ tiles: inView, camera: [0, 0, 0], budget: { faces: 100, bytes: BIG.bytes } })).toEqual({ A1: 2, B1: 2, A2: 2, B2: 2 });
  });
});

describe('UT-2532 GPU の量は頂点 × 28 + 面 × 12 バイトで数え、面の数と両方を予算に当てる', () => {
  const two = (): LodTile[] => [atRatio('A1', 0.1, { levels: [lv(200, 100), lv(50, 25), lv(10, 5)] }), atRatio('B1', 0.2, { levels: [lv(200, 100), lv(50, 25), lv(10, 5)] })];
  it('a. GPU の予算 10,400 は 2 つとも段 0', () => {
    expect(levels({ tiles: two(), camera: [0, 0, 0], budget: { faces: BIG.faces, bytes: 10_400 } })).toEqual({ A1: 0, B1: 0 });
  });
  it('b. 10,399 は r の大きい方が粗くなる', () => {
    expect(levels({ tiles: two(), camera: [0, 0, 0], budget: { faces: BIG.faces, bytes: 10_399 } })).toEqual({ A1: 0, B1: 1 });
  });
});

describe('UT-2533 同じ入力なら同じ出力で、同じ r は名前の順で決め、視野の外は段 2、読めないタイルは描かない', () => {
  it('a. r が同じ B1 と A2 で予算を 1 段ぶんだけ超える入力を、並びを入れ替えて 2 回選んでも同じ一方(名前の順で先の A2)だけが粗くなる', () => {
    const t = [atRatio('B1', 0.5), atRatio('A2', 0.5)];
    const budget = { faces: 500, bytes: BIG.bytes };
    const x = levels({ tiles: t, camera: [0, 0, 0], budget });
    const y = levels({ tiles: [t[1]!, t[0]!], camera: [0, 0, 0], budget });
    expect(x).toEqual({ A2: 1, B1: 0 });
    expect(y).toEqual(x);
  });
  it('b. 視野の外の r 0.5 のタイルは段 2、c. 読めない印のタイルは描かない', () => {
    expect(levels({ tiles: [atRatio('A1', 0.5, { inView: false })], camera: [0, 0, 0], budget: BIG })).toEqual({ A1: 2 });
    const sel = selectLevels({ tiles: [atRatio('A1', 0.5, { readable: false })], camera: [0, 0, 0], budget: BIG });
    expect(sel.get('A1')).toEqual({ level: null, r: Infinity });
  });
});

describe('UT-2534 面の選択のモードでカーソルが当たったタイルは段 0 に固定し、予算の調整でも粗くしない', () => {
  it('UT-2531 の b で r 0.4 を固定すると r 0.4 は段 0 のまま、代わりに r 0.3・0.2 が段 1', () => {
    expect(levels({ tiles: four(), camera: [0, 0, 0], budget: { faces: 1000, bytes: BIG.bytes }, pinned: 'B2' })).toEqual({ A1: 0, B1: 1, A2: 1, B2: 0 });
  });
});

describe('UT-W1340 tile-lod.ts の分岐(初めての選び・ヒステリシスの両向き・視野・2 つの予算・固定・同じ r)', () => {
  const all = (input: LodInput): void => {
    for (const v of selectLevels(input).values()) expect([0, 1, 2, null]).toContain(v.level);
  };
  it('タイル 0・1・多数で、どの出力も 0〜2 か描かない', () => {
    expect(selectLevels({ tiles: [], camera: [0, 0, 0], budget: BIG }).size).toBe(0);
    all({ tiles: [tile({ name: 'A1' })], camera: [0, 0, 0], budget: BIG });
    const many = Array.from({ length: 50 }, (_, i) => atRatio(`A${i + 1}`, i * 0.1, { inView: i % 3 !== 0, current: (i % 3) as TileLevel }));
    all({ tiles: many, camera: [0, 0, 0], budget: { faces: 3000, bytes: 1e6 } });
  });
  it('全部が読めない・予算が 0 は描かない(視野の中は段 2 のまま残る)', () => {
    expect(levels({ tiles: [tile({ name: 'A1', readable: false }), tile({ name: 'B1', readable: false })], camera: [0, 0, 0], budget: BIG })).toEqual({ A1: null, B1: null });
    expect(levels({ tiles: four((n) => ({ inView: n !== 'A1' })), camera: [0, 0, 0], budget: { faces: 0, bytes: 0 } })).toEqual({ A1: null, B1: 2, A2: 2, B2: 2 });
  });
  it('段 1 を持たないタイルは段 2 を、段 2 も無ければ段 0 を使い、どの段も無ければ描かない', () => {
    expect(levels({ tiles: [atRatio('A1', 2, { levels: [lv(10), null, lv(5)] })], camera: [0, 0, 0], budget: BIG })).toEqual({ A1: 2 });
    expect(levels({ tiles: [atRatio('A1', 5, { levels: [lv(10), null, null] })], camera: [0, 0, 0], budget: BIG })).toEqual({ A1: 0 });
    expect(levels({ tiles: [atRatio('A1', 5, { levels: [null, null, null] })], camera: [0, 0, 0], budget: BIG })).toEqual({ A1: null });
    // 粗くできない(段 1・2 が無い)タイルは予算で動かない。
    expect(levels({ tiles: [atRatio('A1', 0.1, { levels: [lv(10), null, null] })], camera: [0, 0, 0], budget: { faces: 1, bytes: BIG.bytes } })).toEqual({ A1: 0 });
  });
  it('視野の外だけで予算を超える組は、固定したタイルを描かないにしない', () => {
    expect(levels({ tiles: four(() => ({ inView: false })), camera: [0, 0, 0], budget: { faces: 30, bytes: BIG.bytes }, pinned: 'B2' })).toEqual({ A1: null, B1: null, A2: null, B2: 0 });
  });
  it('長い辺 0 の芯は、カメラが箱の上なら r 0、離れれば Infinity', () => {
    const flat: TileBox = { min: [0, 0, 0], max: [0, 0, 3] };
    expect(distanceRatio([0, 0, 1] as Vec3, { core: flat, bbox: flat })).toBe(0);
    expect(distanceRatio([1, 0, 1] as Vec3, { core: flat, bbox: flat })).toBe(Infinity);
  });
});
