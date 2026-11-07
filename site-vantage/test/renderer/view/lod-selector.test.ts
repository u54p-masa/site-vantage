// LOD の選択(詳細設計 §1.5、機能設計 §4.6)。WebGL を持たない three のカメラの上で試す。
import { Box3, Frustum, Matrix4, OrthographicCamera, PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { OrientedBox } from '../../../src/renderer/view/crop-box.ts';
import { LodSelector, type LodCamera, type LodTree } from '../../../src/renderer/view/lod-selector.ts';
import { NodeTree } from '../../../src/renderer/view/node-tree.ts';

type Vec = readonly [number, number, number];
interface PlainBox { readonly min: Vec; readonly max: Vec }

function view(position: Vec, target: Vec, fov = 60, height = 1000): LodCamera {
  const camera = new PerspectiveCamera(fov, 1, 0.1, 1e7);
  camera.up.set(0, 0, 1);
  camera.position.set(...position);
  camera.lookAt(...target);
  return { camera, height };
}

function tree(nodes: Readonly<Record<string, number | 'proxy'>>, rootBox: PlainBox, dataset = 0, matrix = new Matrix4()): LodTree {
  return { dataset, matrix, rootBox, nodes: new Map(Object.entries(nodes).map(([name, v]) => [name, v === 'proxy' ? { points: 0, proxy: true } : { points: v, proxy: false }])) };
}

const select = new LodSelector();
const names = (r: { selected: readonly { name: string }[] }): string[] => r.selected.map((s) => s.name);
const sum = (r: { selected: readonly { points: number }[] }): number => r.selected.reduce((a, s) => a + s.points, 0);
const BIG = 1e9;

/** 投影の倍率 H / 2 / tan(θ / 2)。 */
const projScale = (height: number, fov: number): number => height / 2 / Math.tan((fov * Math.PI) / 360);

/** 視野が狭く、r は視錐台に交わるが r0 の外接球は外になる配置。 */
const NARROW = { root: { min: [-10, -10, -30], max: [10, 10, -10] } as PlainBox, view: (): LodCamera => view([8, 8, 0], [8, 8, -1], 5) };

describe('lod-selector', () => {
  it('UT-230 LOD は視錐台の外を選ばず、子を候補にする下限は 50 px', () => {
    expect(names(select.select(NARROW.view(), [tree({ r: 1, r0: 1 }, NARROW.root)], BIG))).toEqual(['r']);
    const root: PlainBox = { min: [-10, -10, -110], max: [10, 10, -90] };
    const r = Math.hypot(10, 10, 10) / 2;
    const d = Math.hypot(5, 5, 105);
    const heightFor = (px: number): number => (2 * px * d) / r;
    const nodes = { r: 1, r0: 1 };
    expect(names(select.select(view([0, 0, 0], [0, 0, -1], 90, heightFor(49.5)), [tree(nodes, root)], BIG))).toEqual(['r']);
    expect(names(select.select(view([0, 0, 0], [0, 0, -1], 90, heightFor(50.5)), [tree(nodes, root)], BIG))).toEqual(['r', 'r0']);
  });

  it('UT-231 重みは外接球の 画面上の半径 + 1 ÷ 距離 で、カメラが箱の中のときだけ最優先', () => {
    const s = projScale(1000, 60);
    // a. 画面上の半径が異なる兄弟(r0 が近い)。
    const a = select.select(view([0, 0, -100], [0, 0, 0]), [tree({ r: 1, r1: 1, r0: 1 }, { min: [-10, -10, -10], max: [10, 10, 10] })], BIG);
    expect(names(a)).toEqual(['r', 'r0', 'r1']);
    const rChild = Math.hypot(10, 10, 10) / 2;
    const d0 = Math.hypot(5, 5, 95);
    const d1 = Math.hypot(5, 5, 105);
    expect(a.selected[1]!.priority).toBeCloseTo((rChild / d0) * s + 1 / d0);
    expect(a.selected[2]!.priority).toBeCloseTo((rChild / d1) * s + 1 / d1);
    // b. 画面上の半径が同じで距離が違う(遠いほうを先に入れても近いほうが先)。
    const near = tree({ r: 1 }, { min: [-1, -1, 9], max: [1, 1, 11] }, 0);
    const far = tree({ r: 1 }, { min: [-2, -2, 18], max: [2, 2, 22] }, 1);
    const b = select.select(view([0, 0, 0], [0, 0, 1]), [far, near], BIG);
    expect(b.selected.map((x) => x.dataset)).toEqual([0, 1]);
    const rNear = Math.sqrt(3);
    expect(b.selected[0]!.priority).toBeCloseTo((rNear / 10) * s + 1 / 10);
    expect(b.selected[1]!.priority).toBeCloseTo(((2 * rNear) / 20) * s + 1 / 20);
    // c. カメラを含む箱と、より大きく映る箱。
    const small = tree({ r: 1 }, { min: [-1, -1, -1], max: [1, 1, 1] }, 0);
    const huge = tree({ r: 1 }, { min: [-25, -25, 5], max: [25, 25, 55] }, 1);
    const c = select.select(view([0, 0, 0], [0, 0, 1]), [huge, small], BIG);
    expect(c.selected[0]).toMatchObject({ dataset: 0, priority: Infinity });
    expect(Number.isFinite(c.selected[1]!.priority)).toBe(true);
    // d. 箱の外で外接球の中。
    const d = select.select(view([1.1, 0, 0], [0, 0, 0]), [small], BIG);
    expect(d.selected[0]!.priority).toBeCloseTo((Math.sqrt(3) / 1.1) * s + 1 / 1.1);
  });

  it('UT-232 点の合計は上限を超えず、足すと超えるノードを取り出したら選ぶのをやめる', () => {
    const t = tree({ r: 1000, r0: 500, r1: 400 }, { min: [-10, -10, -10], max: [10, 10, 10] });
    const run = (budget: number): string[] => names(select.select(view([0, 0, -50], [0, 0, 0]), [t], budget));
    expect(run(1900)).toEqual(['r', 'r0', 'r1']);
    expect(run(1899)).toEqual(['r', 'r0']);
    expect(run(1400)).toEqual(['r']);
    expect(run(999)).toEqual([]);
  });

  it('UT-233 複数のデータセットを行列で移して評価し、重みは全データセットで同じ', () => {
    const box: PlainBox = { min: [-1, -1, -1], max: [1, 1, 1] };
    const v = (): LodCamera => view([0, 0, 100], [0, 0, 0]);
    const behind = select.select(v(), [tree({ r: 1 }, box, 0), tree({ r: 1 }, box, 1, new Matrix4().makeTranslation(0, 0, 1000))], BIG);
    expect(behind.selected.map((s) => s.dataset)).toEqual([0]);
    const both = select.select(v(), [tree({ r: 1 }, box, 0), tree({ r: 1 }, box, 1)], BIG);
    expect(both.selected.map((s) => s.dataset)).toEqual([0, 1]);
    expect(both.selected[0]!.priority).toBe(both.selected[1]!.priority);
  });

  it('UT-234 全不可視のノードは点数 0 で読まず、子の探索を続ける', () => {
    const nt = new NodeTree(
      { nodes: [{ name: 'r', points: 50, offset: 0, size: 1 }, { name: 'r0', points: 100, offset: 1, size: 1 }], proxies: [] },
      { nodes: [{ name: 'r', points: 50, offset: 0, size: 1, visibility: 2 }, { name: 'r0', points: 100, offset: 1, size: 1, visibility: 1 }], proxies: [] },
    );
    const t: LodTree = { dataset: 0, matrix: new Matrix4(), rootBox: { min: [-1, -1, -1], max: [1, 1, 1] }, nodes: nt.nodes };
    const r = select.select(view([0, 0, -5], [0, 0, 0]), [t], 100);
    expect(names(r)).toContain('r0');
    expect(sum(r)).toBe(100);
    // r は点数 0 で、読む計画が skip(通信しない)。
    expect(r.selected.find((s) => s.name === 'r')?.points ?? 0).toBe(0);
    expect(nt.planNode('r')).toEqual({ kind: 'skip' });
  });

  it('UT-235 木に無い子を候補にしない', () => {
    const box: PlainBox = { min: [-1, -1, -1], max: [1, 1, 1] };
    const v = (): LodCamera => view([0, 0, -5], [0, 0, 0]);
    expect(names(select.select(v(), [tree({ r: 1, r3: 1 }, box)], BIG))).toEqual(['r', 'r3']);
    expect(select.select(v(), [tree({ r0: 1 }, box)], BIG)).toEqual({ selected: [], proxies: [] });
  });

  it('UT-236 段の上限は 8 で、超えるノードは読まず子も足さない', () => {
    const nodes = Object.fromEntries(Array.from({ length: 11 }, (_, k) => [`r${'0'.repeat(k)}`, 1]));
    const r = select.select(view([0.5, 0.5, 0.5], [0.5, 0.5, 0]), [tree(nodes, { min: [0, 0, 0], max: [1024, 1024, 1024] })], BIG);
    expect(names(r)).toEqual(Array.from({ length: 9 }, (_, k) => `r${'0'.repeat(k)}`));
  });

  it('UT-237 未読の proxy は点数に足さず、proxies へ入れて次へ進む', () => {
    const r = select.select(view([0, 0, -100], [0, 0, 0]), [tree({ r: 100, r0: 'proxy', r1: 50 }, { min: [-10, -10, -10], max: [10, 10, 10] })], 150);
    expect(names(r)).toEqual(['r', 'r1']);
    expect(sum(r)).toBe(150);
    expect(r.proxies).toEqual([{ dataset: 0, name: 'r0' }]);
    // 視錐台の外の proxy。
    expect(select.select(NARROW.view(), [tree({ r: 1, r0: 'proxy' }, NARROW.root)], BIG).proxies).toEqual([]);
    // 段が 8 を超える proxy。
    const chain: Record<string, number | 'proxy'> = Object.fromEntries(Array.from({ length: 9 }, (_, k) => [`r${'0'.repeat(k)}`, 1]));
    chain[`r${'0'.repeat(9)}`] = 'proxy';
    expect(select.select(view([0.5, 0.5, 0.5], [0.5, 0.5, 0]), [tree(chain, { min: [0, 0, 0], max: [1024, 1024, 1024] })], BIG).proxies).toEqual([]);
  });

  it('UT-267 視錐台の判定は外接球で行う', () => {
    // 薄い箱の上を水平に見る: r0 の箱は視錐台の外で、外接球だけが交わる。
    const root: PlainBox = { min: [-10, -10, -0.1], max: [10, 10, 0.1] };
    const v = view([-5, -20, 4], [-5, 0, 4], 10);
    v.camera.updateMatrixWorld();
    const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(v.camera.projectionMatrix, v.camera.matrixWorldInverse));
    expect(frustum.intersectsBox(new Box3(new Vector3(-10, -10, -0.1), new Vector3(0, 0, 0)))).toBe(false);
    expect(names(select.select(v, [tree({ r: 1, r0: 1 }, root)], BIG))).toEqual(['r', 'r0']);
  });

  it('UT-W62 LOD の同じ重みは入れた順で、カメラの位置の分母が 0 にならない', () => {
    const box: PlainBox = { min: [-1, -1, -1], max: [1, 1, 1] };
    const a = select.select(view([0, 0, -5], [0, 0, 0]), [tree({ r: 1 }, box, 3), tree({ r: 1 }, box, 1)], BIG);
    expect(a.selected.map((s) => s.dataset)).toEqual([3, 1]);
    const b = select.select(view([0, 0, 0], [0, 0, 1]), [tree({ r: 1 }, box)], BIG);
    expect(b.selected[0]).toMatchObject({ name: 'r', priority: Infinity });
    expect(select.select(view([0, 0, -5], [0, 0, 0]), [], BIG)).toEqual({ selected: [], proxies: [] });
    const eight = tree(Object.fromEntries(['r', 'r0', 'r1', 'r2', 'r3', 'r4', 'r5', 'r6'].map((n) => [n, 1])), { min: [-10, -10, -10], max: [10, 10, 10] });
    const d = select.select(view([-30, -20, -100], [0, 0, 0]), [eight], BIG);
    expect(d.selected.length).toBe(8);
    const weights = d.selected.map((s) => s.priority);
    expect(weights).toEqual([...weights].sort((x, y) => y - x));
    expect(new Set(weights).size).toBe(8);
  });
});

/** クロップの有向の箱(軸に沿う)。 */
const cropOf = (center: Vec, half: Vec): OrientedBox => ({ center, axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], half });

describe('UT-841 LOD はクロップの有向の箱と交わらないノードを選ばず、子も proxy も扱わない', () => {
  const root: PlainBox = { min: [0, 0, 0], max: [8, 8, 8] };
  const nodes = { r: 1, r0: 1, r1: 1, r2: 1, r20: 1, r3: 'proxy' } as const;
  const v = (): LodCamera => view([4, 4, 30], [4, 4, 0], 90, 3000);
  it('a. 箱を渡す b. 渡さない', () => {
    // 箱は x 0.1〜3.9・y 0.1〜3.7 で、r0・r1(y 0〜4)に入り、r2・r3(y 4〜8)に届かない。
    const a = select.select(v(), [tree(nodes, root)], BIG, cropOf([2, 1.9, 4], [1.9, 1.8, 5]));
    expect(names(a).sort()).toEqual(['r', 'r0', 'r1']);
    expect(a.proxies).toEqual([]);
    const b = select.select(v(), [tree(nodes, root)], BIG);
    expect(names(b).sort()).toEqual(['r', 'r0', 'r1', 'r2', 'r20']);
    expect(b.proxies).toEqual([{ dataset: 0, name: 'r3' }]);
  });
});

describe('UT-842 上限の打ち切りはクロップの判定より先で、点の合計は交わるノードで数える', () => {
  // 下から見上げるので r0(z 0〜4・箱の外・500 点)が r1(z 4〜8・箱の内・50 点)より先に出る。
  const root: PlainBox = { min: [0, 0, 0], max: [8, 8, 8] };
  const nodes = { r: 100, r0: 500, r1: 50 };
  const crop = cropOf([2, 2, 6], [1.9, 1.9, 1.9]);
  const v = (): LodCamera => view([2, 2, -22], [2, 2, 8], 90, 3000);
  it('a. 上限 150 b. 上限 600', () => {
    expect(names(select.select(v(), [tree(nodes, root)], 150, crop))).toEqual(['r']);
    const b = select.select(v(), [tree(nodes, root)], 600, crop);
    expect(names(b)).toEqual(['r', 'r1']);
    expect(sum(b)).toBe(150);
  });
});

describe('UT-843 site_transform の回転で軸に沿った箱なら交わるが有向の箱では外れるノードを選ばない', () => {
  it('z 軸まわり 45° のデータセット', () => {
    const m = new Matrix4().makeRotationZ(Math.PI / 4);
    const root: PlainBox = { min: [-1, -1, -1], max: [1, 1, 1] };
    const crop = cropOf([1.2, 1.2, 0], [0.1, 0.1, 0.1]);
    // 移した箱の軸に沿う囲みは [−√2, √2]² で箱が入る。
    const aabb = new Box3().setFromCenterAndSize(new Vector3(), new Vector3(2, 2, 2)).applyMatrix4(m);
    expect(aabb.containsPoint(new Vector3(1.2, 1.2, 0))).toBe(true);
    const v = view([0, 0, 10], [0, 0, 0], 90, 1000);
    expect(names(select.select(v, [tree({ r: 1 }, root, 0, m)], BIG, crop))).toEqual([]);
    expect(names(select.select(v, [tree({ r: 1 }, root, 0, m)], BIG, cropOf([0.5, 0.5, 0], [0.1, 0.1, 0.1])))).toEqual(['r']);
  });
});

describe('UT-1025 天井より上だけのノードは選ばず、子も探さない', () => {
  const root: PlainBox = { min: [0, 0, 0], max: [20, 20, 20] };
  const nodes = { r: 1, r0: 1, r1: 1, r10: 1 };
  const v = (): LodCamera => view([10, 10, 80], [10, 10, 0], 90, 5000);
  it('a. 天井 9 b. 天井 10 c. null', () => {
    expect(names(select.select(v(), [tree(nodes, root)], BIG, null, 9)).sort()).toEqual(['r', 'r0']);
    expect(names(select.select(v(), [tree(nodes, root)], BIG, null, 10)).sort()).toEqual(['r', 'r0', 'r1', 'r10']);
    expect(select.select(v(), [tree(nodes, root)], BIG, null, null)).toEqual(select.select(v(), [tree(nodes, root)], BIG));
  });
  it('d. 回った S で最小の角は天井より上だが最も低い点は下のノード', () => {
    const m = new Matrix4().makeRotationY(Math.PI / 6);
    const box: PlainBox = { min: [0, 0, 10], max: [10, 10, 20] };
    expect(new Vector3(0, 0, 10).applyMatrix4(m).z).toBeGreaterThan(6);
    const r = select.select(view([12, 5, 100], [12, 5, 10], 90, 3000), [tree({ r: 1 }, box, 0, m)], BIG, null, 6);
    expect(names(r)).toEqual(['r']);
  });
});

describe('UT-1026 クロップと天井の両方が効くときは両方を満たすノードだけを選ぶ', () => {
  const root: PlainBox = { min: [0, 0, 0], max: [8, 8, 8] };
  // 箱は x 0.1〜3.9 で r0〜r3 に入り、r4〜r7(x 4〜8)に届かない。天井 3.9 は r1(z 4〜8)より下。
  const crop = cropOf([2, 4, 4], [1.9, 3.9, 5]);
  const v = (): LodCamera => view([4, 4, 40], [4, 4, 0], 90, 5000);
  it('a. 箱の中・下 b. 箱の中・上だけ c. 箱の外・下', () => {
    const real = select.select(v(), [tree({ r: 1, r0: 1, r1: 1, r10: 1, r4: 1, r40: 1 }, root)], BIG, crop, 3.9);
    expect(names(real).sort()).toEqual(['r', 'r0']);
    const proxies = select.select(v(), [tree({ r: 1, r0: 1, r1: 'proxy', r4: 'proxy' }, root)], BIG, crop, 3.9);
    expect(names(proxies).sort()).toEqual(['r', 'r0']);
    expect(proxies.proxies).toEqual([]);
  });
});

describe('UT-W607 lod-selector.ts の天井の判定と proxy の分岐', () => {
  const root: PlainBox = { min: [0, 0, 0], max: [8, 8, 8] };
  const nodes = { r: 1, r0: 'proxy', r1: 'proxy' } as const;
  const v = (): LodCamera => view([4, 4, 40], [4, 4, 0], 90, 5000);
  const proxyNames = (ceiling: number | null) => select.select(v(), [tree(nodes, root)], BIG, null, ceiling).proxies.map((p) => p.name).sort();
  it('上だけの proxy は読まず、跨ぐ・下の proxy は読む。null では判定を通らない', () => {
    expect(proxyNames(3.9)).toEqual(['r0']);
    expect(proxyNames(6)).toEqual(['r0', 'r1']);
    expect(proxyNames(null)).toEqual(['r0', 'r1']);
  });
  it('視錐台の外で天井の上のノード', () => {
    expect(names(select.select(NARROW.view(), [tree({ r: 1, r0: 1 }, NARROW.root)], BIG, null, -50))).toEqual([]);
    expect(names(select.select(NARROW.view(), [tree({ r: 1, r0: 1 }, NARROW.root)], BIG, null, 100))).toEqual(['r']);
  });
});

describe('UT-978 LOD は正射影では画面上の半径を外接球の半径 ÷ 1 px の長さで求め、距離の項とカメラの包含を使わない', () => {
  /** 上から見下ろす正射影(top − bottom = 20 m、画面 200 px で 1 px = 0.1 m)。 */
  const ortho = (zoom = 1, z = 100): LodCamera => {
    const camera = new OrthographicCamera(-10, 10, 10, -10, 0.1, 1000);
    camera.up.set(0, 1, 0);
    camera.position.set(0, 0, z);
    camera.lookAt(0, 0, z - 1);
    camera.zoom = zoom;
    camera.updateProjectionMatrix();
    return { camera: camera as unknown as LodCamera['camera'], height: 200 };
  };
  /** r0 の外接球の半径が r になる根の箱(r0 は各辺が半分)。 */
  const rootFor = (r: number): PlainBox => {
    const edge = (2 * r) / Math.sqrt(3);
    return { min: [-edge, -edge, -edge], max: [edge, edge, edge] };
  };
  it('a. 49.5 px と 50.5 px', () => {
    expect(names(select.select(ortho(), [tree({ r: 1, r0: 1 }, rootFor(4.95))], BIG))).toEqual(['r']);
    expect(names(select.select(ortho(), [tree({ r: 1, r0: 1 }, rootFor(5.05))], BIG))).toEqual(['r', 'r0']);
  });
  it('b. 距離の違う同じ大きさの 2 ノードは重みが同じで入れた順', () => {
    const near = tree({ r: 1 }, { min: [-1, -1, 0], max: [1, 1, 2] }, 0);
    const far = tree({ r: 1 }, { min: [-1, -1, -50], max: [1, 1, -48] }, 1);
    const r = select.select(ortho(), [far, near], BIG);
    expect(r.selected.map((s) => s.dataset)).toEqual([1, 0]);
    expect(r.selected[0]!.priority).toBe(r.selected[1]!.priority);
  });
  it('c. カメラを含む箱より大きく映る箱が先で priority は有限', () => {
    const containing = tree({ r: 1 }, { min: [-1, -1, 99], max: [1, 1, 101] }, 0);
    const bigger = tree({ r: 1 }, { min: [-5, -5, 0], max: [5, 5, 10] }, 1);
    const r = select.select(ortho(), [containing, bigger], BIG);
    expect(r.selected[0]!.dataset).toBe(1);
    for (const s of r.selected) expect(Number.isFinite(s.priority)).toBe(true);
  });
  it('d. 直方体の視野の外は選ばない e. zoom 2 で 2 倍', () => {
    expect(names(select.select(ortho(), [tree({ r: 1 }, { min: [50, 50, 0], max: [52, 52, 2] })], BIG))).toEqual([]);
    const one = select.select(ortho(1), [tree({ r: 1 }, rootFor(4.95))], BIG).selected[0]!.priority;
    const two = select.select(ortho(2), [tree({ r: 1 }, rootFor(4.95))], BIG).selected[0]!.priority;
    expect(two).toBeCloseTo(2 * one, 9);
    expect(names(select.select(ortho(2), [tree({ r: 1, r0: 1 }, rootFor(4.95))], BIG))).toEqual(['r', 'r0']);
  });
});

describe('UT-6515 LodSelector.select は複数のカメラの和で選び、重みは最大、視野はどれかで真、カメラ 1 つの配列は今の結果と同じ', () => {
  // 根 (-20,-10,-10)〜(20,10,10)。r0 は x の低い側、r4 は x の高い側(どちらも y・z の低い側)。
  const root: PlainBox = { min: [-20, -10, -10], max: [20, 10, 10] };
  const nodes = { r: 1, r0: 1, r4: 1 };
  /** r0 の中心の真上から狭い視野で見下ろす透視(r4 は視野の外)。 */
  const persp = (): LodCamera => view([-10, -5, 30], [-10, -5, -5], 10);
  /** r4 の中心の真上から見下ろす平行投影(幅 6 m。r0 は視野の外)。 */
  const ortho = (): LodCamera => {
    const camera = new OrthographicCamera(-3, 3, 3, -3, 0.1, 1000);
    camera.up.set(0, 1, 0);
    camera.position.set(10, -5, 100);
    camera.lookAt(10, -5, 99);
    camera.updateProjectionMatrix();
    return { camera, height: 200 };
  };
  const priorityOf = (r: { selected: readonly { name: string; priority: number }[] }, name: string): number => r.selected.find((s) => s.name === name)!.priority;

  it('a. それぞれのカメラでは片方の子だけ、和では両方の子', () => {
    expect(names(select.select(persp(), [tree(nodes, root)], BIG)).sort()).toEqual(['r', 'r0']);
    expect(names(select.select(ortho(), [tree(nodes, root)], BIG)).sort()).toEqual(['r', 'r4']);
    expect(names(select.select([persp(), ortho()], [tree(nodes, root)], BIG)).sort()).toEqual(['r', 'r0', 'r4']);
  });

  it('b. priority は各カメラでの値の大きいほう', () => {
    const p = select.select(persp(), [tree(nodes, root)], BIG);
    const o = select.select(ortho(), [tree(nodes, root)], BIG);
    const u = select.select([persp(), ortho()], [tree(nodes, root)], BIG);
    expect(priorityOf(u, 'r')).toBeCloseTo(Math.max(priorityOf(p, 'r'), priorityOf(o, 'r')), 9);
    // r0 と r4 は同じ大きさなので、平行投影での値はどちらも o の r4 と同じ。
    expect(priorityOf(u, 'r0')).toBeCloseTo(Math.max(priorityOf(p, 'r0'), priorityOf(o, 'r4')), 9);
    const radius = Math.hypot(20, 10, 10) / 2;
    const d4 = Math.hypot(20, 0, 35);
    const persp4 = (radius / d4) * projScale(1000, 10) + 1 / d4;
    expect(priorityOf(u, 'r4')).toBeCloseTo(Math.max(persp4, priorityOf(o, 'r4')), 6);
  });

  it('c. カメラ 1 つの配列は単体の select と同じ(範囲・天井を入れても)', () => {
    const t = [tree(nodes, root)];
    expect(select.select([persp()], t, BIG)).toEqual(select.select(persp(), t, BIG));
    expect(select.select([ortho()], t, BIG)).toEqual(select.select(ortho(), t, BIG));
    const limits = { maxDepth: 8, minNodePixels: 50, maxDistance: 20 };
    expect(select.select([persp()], t, BIG, null, 0, limits)).toEqual(select.select(persp(), t, BIG, null, 0, limits));
  });

  it('d. 範囲は透視のカメラごとに当て、平行投影には当てない', () => {
    // 透視から r4 は遠く(範囲の外)、r0 は範囲の内。平行投影は範囲を無視して r4 を見る。
    const limits = { maxDepth: 8, minNodePixels: 50, maxDistance: 25 };
    expect(names(select.select(persp(), [tree(nodes, root)], BIG, null, null, limits)).sort()).toEqual(['r', 'r0']);
    expect(names(select.select([persp(), ortho()], [tree(nodes, root)], BIG, null, null, limits)).sort()).toEqual(['r', 'r0', 'r4']);
    // 範囲を極端に狭くすると透視では何も選ばないが、平行投影の分は残る。
    const tight = { ...limits, maxDistance: 0.1 };
    expect(names(select.select(persp(), [tree(nodes, root)], BIG, null, null, tight))).toEqual([]);
    expect(names(select.select([persp(), ortho()], [tree(nodes, root)], BIG, null, null, tight)).sort()).toEqual(['r', 'r4']);
  });
});

describe('UT-6525 LodSelector.select はカメラごとのクロップの箱で判定し、どれかのカメラで視野に入り箱と交わるノードだけを選ぶ(§58.15)', () => {
  // 根 0〜80。r0 は y 0〜40(左)、r2 は y 40〜80(右)。どちらも x・z の低い側。
  const root: PlainBox = { min: [0, 0, 0], max: [80, 80, 80] };
  const nodes = { r: 1, r0: 1, r2: 1 };
  const t = () => [tree(nodes, root)];
  /** 左の子だけを含む箱(y 1〜37)と右の子だけを含む箱(y 43〜79)。 */
  const LEFT = cropOf([20, 19, 40], [19, 18, 50]);
  const RIGHT = cropOf([20, 61, 40], [19, 18, 50]);
  /** 全体を見る透視。 */
  const all = (crop?: OrientedBox | null): LodCamera => ({ ...view([40, 40, 300], [40, 40, 0], 90, 3000), ...(crop === undefined ? {} : { crop }) });
  /** (x, y) の真上から幅 2 m で見下ろす平行投影。 */
  const above = (x: number, y: number, crop: OrientedBox | null): LodCamera => {
    const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 1000);
    camera.up.set(0, 1, 0);
    camera.position.set(x, y, 300);
    camera.lookAt(x, y, 299);
    camera.updateProjectionMatrix();
    return { camera, height: 3000, crop };
  };
  const pick = (cams: readonly LodCamera[], crop: OrientedBox | null = null) => names(select.select(cams, t(), BIG, crop)).sort();

  it('UT-6525 a 箱 null のカメラがあれば両方の子、両方に左だけの箱なら左だけ', () => {
    expect(pick([all(LEFT), all(null)])).toEqual(['r', 'r0', 'r2']);
    expect(pick([all(LEFT), all({ ...LEFT })])).toEqual(['r', 'r0']);
    expect(pick([all(LEFT), all(RIGHT)])).toEqual(['r', 'r0', 'r2']);
    expect(pick([all(RIGHT)])).toEqual(['r', 'r2']);
  });
  it('UT-6525 b undefined のカメラは引数の箱を使う', () => {
    expect(pick([all(), all(RIGHT)], LEFT)).toEqual(['r', 'r0', 'r2']);
    expect(pick([all(), all({ ...LEFT })], LEFT)).toEqual(['r', 'r0']);
    expect(pick([all(), all(null)], LEFT)).toEqual(['r', 'r0', 'r2']);
    expect(pick([all()], LEFT)).toEqual(['r', 'r0']);
    // 1 つのカメラで crop を省くと従来と同じ
    expect(select.select(all(), t(), BIG, LEFT)).toEqual(select.select(view([40, 40, 300], [40, 40, 0], 90, 3000), t(), BIG, LEFT));
  });
  it('UT-6525 c 視野と箱は同じカメラで満たす(右を見る箱なしのカメラと、全体を見る左の箱のカメラ)', () => {
    expect(pick([above(20, 70, null), all(LEFT)])).toEqual(['r', 'r0', 'r2']);
    // 左を見る箱なしのカメラでは、右の子は全体を見るカメラの左の箱で外れる
    expect(pick([above(20, 10, null), all(LEFT)])).toEqual(['r', 'r0']);
    // 子を探さない: 根が箱と交わらなければ何も選ばない
    const far = cropOf([500, 500, 500], [1, 1, 1]);
    expect(pick([all(far), all({ ...far })])).toEqual([]);
  });
});

describe('UT-6543 LodSelector.select はカメラごとの limits(範囲・段の上限・最小ノードサイズ)を見て、どれかのカメラが見れば候補に残す(ペインごとの表示設定)', () => {
  const root: PlainBox = { min: [-10, -10, -110], max: [10, 10, -90] };
  const nodes = { r: 1, r0: 1 };
  const r = Math.hypot(10, 10, 10) / 2;
  const d = Math.hypot(5, 5, 105);
  const heightFor = (px: number): number => (2 * px * d) / r;
  it('a 段の上限はカメラごと: maxDepth 0 のカメラだけなら子を選ばず、上限の無いカメラが加われば選ぶ', () => {
    const limited: LodCamera = { ...view([0, 0, 0], [0, 0, -1], 90, heightFor(60)), limits: { maxDepth: 0, minNodePixels: 50 } };
    expect(names(select.select([limited], [tree(nodes, root)], BIG))).toEqual(['r']);
    expect(names(select.select([limited, view([0, 0, 0], [0, 0, -1], 90, heightFor(60))], [tree(nodes, root)], BIG))).toEqual(['r', 'r0']);
  });
  it('b 最小ノードサイズはカメラごと: 半径が足りるカメラが 1 つでもあれば子を候補にする', () => {
    const small = view([0, 0, 0], [0, 0, -1], 90, heightFor(49.5));
    const strict: LodCamera = { ...view([0, 0, 0], [0, 0, -1], 90, heightFor(60)), limits: { maxDepth: 8, minNodePixels: 70 } };
    expect(names(select.select([small, strict], [tree(nodes, root)], BIG))).toEqual(['r']);
    const loose: LodCamera = { ...strict, limits: { maxDepth: 8, minNodePixels: 50 } };
    expect(names(select.select([small, loose], [tree(nodes, root)], BIG))).toEqual(['r', 'r0']);
  });
  it('c 範囲はカメラごと: 遠いノードは maxDistance の短いカメラには見えないが、長いカメラが加われば選ぶ', () => {
    const near: LodCamera = { ...view([0, 0, 0], [0, 0, -1], 90, heightFor(60)), limits: { maxDepth: 8, minNodePixels: 50, maxDistance: 10 } };
    expect(names(select.select([near], [tree(nodes, root)], BIG))).toEqual([]);
    const far: LodCamera = { ...near, limits: { maxDepth: 8, minNodePixels: 50, maxDistance: 200 } };
    expect(names(select.select([near, far], [tree(nodes, root)], BIG))).toEqual(['r', 'r0']);
  });
});

describe('UT-5918 LodSelector.select はカメラごとの budget を持つカメラがあれば、カメラごとに自分の上限で選んで和を取る(ペインごとの上限)', () => {
  const root: PlainBox = { min: [-10, -10, -110], max: [10, 10, -90] };
  const nodes = { r: 100, r0: 100 };
  const r = Math.hypot(10, 10, 10) / 2;
  const d = Math.hypot(5, 5, 105);
  const heightFor = (px: number): number => (2 * px * d) / r;
  const cam = (): LodCamera => view([0, 0, 0], [0, 0, -1], 90, heightFor(60));
  it('a 1 つのカメラは自分の budget で選び(150 なら根だけ)、無ければ引数の budget', () => {
    expect(names(select.select([{ ...cam(), budget: 150 }], [tree(nodes, root)], BIG))).toEqual(['r']);
    expect(names(select.select([{ ...cam(), budget: 1000 }], [tree(nodes, root)], 150))).toEqual(['r', 'r0']);
    expect(names(select.select([cam()], [tree(nodes, root)], 150))).toEqual(['r']);
  });
  it('b 複数のカメラ: budget 150 と 1000 なら和で r・r0、両方 150 なら r だけ。同じノードは 1 つで、引数の budget は budget の無いカメラに使う', () => {
    const both = select.select([{ ...cam(), budget: 150 }, { ...cam(), budget: 1000 }], [tree(nodes, root)], BIG);
    expect(names(both)).toEqual(['r', 'r0']);
    expect(sum(both)).toBe(200);
    expect(names(select.select([{ ...cam(), budget: 150 }, { ...cam(), budget: 150 }], [tree(nodes, root)], BIG))).toEqual(['r']);
    expect(names(select.select([{ ...cam(), budget: 150 }, cam()], [tree(nodes, root)], 1000))).toEqual(['r', 'r0']);
    // どのカメラも budget を持たなければ従来どおり 1 つの上限で和を取る。
    expect(names(select.select([cam(), cam()], [tree(nodes, root)], 150))).toEqual(['r']);
  });
});
