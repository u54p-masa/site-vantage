// LOD の選択(詳細設計 §1.5、機能設計 §4.6)。WebGL を持たない three のカメラの上で試す。
import { Box3, Frustum, Matrix4, OrthographicCamera, PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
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
