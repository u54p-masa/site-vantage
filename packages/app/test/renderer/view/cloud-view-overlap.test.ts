// CloudView の重なりの整理の口 setOverlapJudge・setOverlapOn・overlapStats と、drawnNodes の印(詳細設計 §74.4.3・§74.4.4。単体試験仕様 test-unit/overlap-2.yml の UT-9775〜UT-9778)。
// WebGL を持たない three の Scene の上で試す。bundle-editor の cloud-overlap.test.ts の UT-1882(入切を uniform だけで替える・拾う所に入のときだけ印を添える)を元にした。
// データセット 1 と 2 は恒等の行列。格子は 1 m の升で、升 0(x が 0〜1)はデータセット 1、升 1(x が 1〜2)はデータセット 2 の勝ち。
import { PerspectiveCamera, Points, Scene, type BufferAttribute } from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { AffineMatrix12 } from '../../../src/shared/bridge-api.ts';
import { OVERLAP_MARK, type OverlapGrid } from '../../../src/shared/overlap-grid.ts';
import { WinnerTable, plainWinnerWire } from '../../../src/shared/overlap-table.ts';
import { ok, type Result } from '../../../src/shared/result.ts';
import { OVERLAP_ATTRIBUTE, type OverlapJudge } from '../../../src/renderer/view/cloud-overlap.ts';
import { CloudView, type NodeLoader } from '../../../src/renderer/view/cloud-view.ts';
import type { LodSelection, LodSelector } from '../../../src/renderer/view/lod-selector.ts';
import type { DecodedNode } from '../../../src/renderer/view/node-decode.ts';
import { NodeTree } from '../../../src/renderer/view/node-tree.ts';

const IDENTITY: AffineMatrix12 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const GRID: OverlapGrid = { origin: [0, 0, 0], interval: 1, dims: [8, 8, 8] };
const { none, winner, drop } = OVERLAP_MARK;
const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};
const judgeOf = (generation: number, entries: Parameters<typeof WinnerTable.build>[0]): OverlapJudge => ({ generation, grid: GRID, table: new WinnerTable(plainWinnerWire(WinnerTable.build(entries).wire)) });
/** 升 0 はデータセット 1、升 1 はデータセット 2 の勝ち。 */
const JUDGE = judgeOf(1, [
  [0, 1],
  [1, 2],
]);
/** x が 0.5・1.5 の 2 点(どちらも y = z = 0.5)。 */
const TWO = [0.5, 0.5, 0.5, 1.5, 0.5, 0.5];

/** データセット 1 と 2 のノード 'r'(根)と 'r0'(子)。sel は選ぶ「データセット/名前」の並び。 */
function harness(options: { readonly overlapPointsPerFrame?: number } = {}) {
  const resolves = new Map<string, (r: Result<DecodedNode>) => void>();
  const loadNode = vi.fn<NodeLoader['loadNode']>((d, name) => new Promise((resolve) => resolves.set(`${d}/${name}`, resolve)));
  const loader: NodeLoader = { loadNode, loadProxy: () => new Promise(() => undefined) };
  let selected: LodSelection[] = [];
  const selector: Pick<LodSelector, 'select'> = { select: () => ({ selected, proxies: [] }) };
  const scene = new Scene();
  const changed = vi.fn();
  const view = new CloudView(scene, loader, { stats: () => undefined, changed }, { selector, ...options });
  view.setDatasets([1, 2]);
  for (const d of [1, 2]) {
    view.addPrepared(d, {
      rootBox: { min: [0, 0, 0], max: [8, 8, 8] },
      matrix: IDENTITY,
      tree: new NodeTree({ nodes: [{ name: 'r', points: 2, offset: 0, size: 10 }, { name: 'r0', points: 2, offset: 10, size: 10 }], proxies: [] }, null),
      pointBytes: 24,
    });
  }
  const camera = new PerspectiveCamera();
  const points = (k: string): Points => {
    let found: Points | null = null;
    scene.traverse((o) => {
      if (o instanceof Points && o.name === k) found = o;
    });
    return found!;
  };
  const marks = (k: string): number[] | null => {
    const a = points(k).geometry.getAttribute(OVERLAP_ATTRIBUTE) as BufferAttribute | undefined;
    return a === undefined ? null : [...(a.array as Uint8Array)];
  };
  /** ノードを読み終えて、描ける印を付ける。count は点の数として渡す値(既定は位置の数)。 */
  const load = async (k: string, positions: number[], count = positions.length / 3): Promise<void> => {
    resolves.get(k)!(ok({ points: count, positions: new Float32Array(positions), colors: new Uint8Array(positions.length) }));
    await flush();
    view.flushUploads();
  };
  const select = (keys: string[], points = 2): void => {
    selected = keys.map((k) => ({ dataset: Number(k[0]), name: k.slice(2), points, priority: 1 }));
    view.update(camera, 100);
  };
  return { view, changed, points, marks, load, select };
}

describe('UT-9775 setOverlapJudge は前の印を外さずに置き、次の描画から見えているノードを点の上限ずつ当て直す。null なら全部の印を外す', () => {
  it('UT-9775 a. 新しい表でも前の印で描き、上限ずつ当て直す', async () => {
    const h = harness({ overlapPointsPerFrame: 2 });
    h.view.setOverlapOn(true);
    h.select(['1/r', '2/r']);
    await h.load('1/r', TWO);
    await h.load('2/r', TWO);
    h.view.setOverlapJudge(JUDGE);
    h.view.flushUploads();
    h.view.flushUploads();
    expect([h.marks('1/r'), h.marks('2/r')]).toEqual([
      [winner, drop],
      [drop, winner],
    ]);
    h.changed.mockClear();
    // 勝ちを入れ替えた表: 置いた時点では前の印のまま(ちらつかない)。描き直しを求める。
    h.view.setOverlapJudge(
      judgeOf(2, [
        [0, 2],
        [1, 1],
      ]),
    );
    expect(h.changed).toHaveBeenCalled();
    expect([h.marks('1/r'), h.marks('2/r')]).toEqual([
      [winner, drop],
      [drop, winner],
    ]);
    // 1 回の描画で 2 点まで: 1 つ目のノードだけ当て直し、残りがあるので描き直しを求める。
    h.changed.mockClear();
    h.view.flushUploads();
    expect([h.marks('1/r'), h.marks('2/r')]).toEqual([
      [drop, winner],
      [drop, winner],
    ]);
    expect(h.changed).toHaveBeenCalled();
    h.changed.mockClear();
    h.view.flushUploads();
    expect(h.marks('2/r')).toEqual([winner, drop]);
    expect(h.changed).not.toHaveBeenCalled();
    h.view.setOverlapJudge(null);
    expect([h.marks('1/r'), h.marks('2/r')]).toEqual([null, null]);
    expect(h.view.overlapStats).toEqual({ applied: false, marked: 0, dropped: 0 });
  });
  it('UT-9775 b. 既定の上限は 1,000,000 点(点の数 1,000,000 のノードを 1 回の描画に 1 つずつ)', async () => {
    const h = harness();
    h.view.setOverlapOn(true);
    h.select(['1/r', '2/r'], 1_000_000);
    await h.load('1/r', TWO, 1_000_000);
    await h.load('2/r', TWO, 1_000_000);
    h.view.setOverlapJudge(JUDGE);
    h.view.flushUploads();
    expect([h.marks('1/r'), h.marks('2/r')]).toEqual([[winner, drop], null]);
    h.view.flushUploads();
    expect(h.marks('2/r')).toEqual([drop, winner]);
  });
  it('UT-9775 c. 捨てるときは外した印の属性も形と一緒に捨てる', async () => {
    const h = harness();
    h.view.setOverlapOn(true);
    h.view.setOverlapJudge(JUDGE);
    h.select(['1/r']);
    await h.load('1/r', TWO);
    h.view.setOverlapJudge(null);
    const geometry = h.points('1/r').geometry;
    const disposed: string[] = [];
    geometry.addEventListener('dispose', () => disposed.push(Object.keys(geometry.attributes).join(',')));
    h.view.reset();
    expect(disposed).toEqual(['position,color,svOverlap']);
  });
});

describe('UT-9776 setOverlapOn は共有の uOverlapOn だけを書き、切の間は印を作らない。入にすると今の世代でない見えているノードを当てる', () => {
  it('UT-9776', async () => {
    const h = harness();
    const u = h.view.sharedUniforms;
    expect(u['uOverlapOn']!.value).toBe(false);
    h.select(['1/r']);
    await h.load('1/r', TWO);
    h.view.setOverlapJudge(JUDGE);
    h.view.flushUploads();
    expect(h.marks('1/r')).toBeNull();
    h.changed.mockClear();
    h.view.setOverlapOn(true);
    expect(u['uOverlapOn']!.value).toBe(true);
    expect(h.changed).toHaveBeenCalled();
    h.view.flushUploads();
    expect(h.marks('1/r')).toEqual([winner, drop]);
    // 切: 印は付けたまま(描き分けは uniform で消える)。入に戻しても同じ世代は当て直さない。
    const get = vi.spyOn(JUDGE.table, 'get');
    h.view.setOverlapOn(false);
    expect(u['uOverlapOn']!.value).toBe(false);
    expect(h.marks('1/r')).toEqual([winner, drop]);
    h.view.setOverlapOn(true);
    h.view.flushUploads();
    expect(get).not.toHaveBeenCalled();
    // 切の間に来た表は当てず、入にした後の描画で当てる。
    h.view.setOverlapOn(false);
    h.view.setOverlapJudge(judgeOf(2, [[0, 2]]));
    h.view.flushUploads();
    expect(h.marks('1/r')).toEqual([winner, drop]);
    h.view.setOverlapOn(true);
    h.view.flushUploads();
    expect(h.marks('1/r')).toEqual([drop, none]);
    get.mockRestore();
  });
});

describe('UT-9777 表が来る前に見せていたノードにも来た後の描画で印が付き、見せる前のノードは上限によらず当てる。overlapStats は見えているノードだけを数える', () => {
  it('UT-9777 a. 表が来る前から見せていたノードに、来た後の描画で印が付く', async () => {
    const h = harness();
    h.view.setOverlapOn(true);
    h.select(['1/r']);
    await h.load('1/r', TWO);
    expect(h.marks('1/r')).toBeNull();
    h.view.setOverlapJudge(JUDGE);
    h.view.flushUploads();
    expect(h.marks('1/r')).toEqual([winner, drop]);
  });
  it('UT-9777 b. 載せて見せる前のノードは、1 回の描画の上限(ここでは 0 点)によらず当てる', async () => {
    const h = harness({ overlapPointsPerFrame: 0 });
    h.view.setOverlapOn(true);
    h.view.setOverlapJudge(JUDGE);
    h.select(['1/r', '2/r']);
    await h.load('1/r', TWO);
    await h.load('2/r', TWO);
    expect([h.marks('1/r'), h.marks('2/r')]).toEqual([
      [winner, drop],
      [drop, winner],
    ]);
  });
  it('UT-9777 c. overlapStats は入で表のあるとき、見えているノードの印(勝ちと負けの点の数・負けの点の数)。隠したデータセットのノードは数えない', async () => {
    const h = harness();
    expect(h.view.overlapStats).toEqual({ applied: false, marked: 0, dropped: 0 });
    h.select(['1/r', '2/r']);
    await h.load('1/r', [0.5, 0.5, 0.5, 1.5, 0.5, 0.5, 1.6, 0.5, 0.5]);
    await h.load('2/r', [0.5, 0.5, 0.5, 5.5, 0.5, 0.5]);
    h.view.setOverlapJudge(JUDGE);
    expect(h.view.overlapStats).toEqual({ applied: false, marked: 0, dropped: 0 });
    h.view.setOverlapOn(true);
    h.view.flushUploads();
    // データセット 1: 勝ち 1・負け 2。データセット 2: 負け 1・なし 1。
    expect(h.view.overlapStats).toEqual({ applied: true, marked: 4, dropped: 3 });
    h.view.setHidden(new Set([2]));
    expect(h.view.overlapStats).toEqual({ applied: true, marked: 3, dropped: 2 });
    h.view.setHidden(new Set());
    h.select(['1/r', '2/r']);
    h.view.setOverlapOn(false);
    expect(h.view.overlapStats).toEqual({ applied: false, marked: 0, dropped: 0 });
  });
});

describe('UT-9778 drawnNodes は入のとき印のあるノードにだけ drops を添える', () => {
  it('UT-9778', async () => {
    const h = harness();
    h.select(['1/r', '2/r']);
    await h.load('1/r', TWO);
    await h.load('2/r', [5.5, 0.5, 0.5]);
    h.view.setOverlapJudge(JUDGE);
    h.view.setOverlapOn(true);
    h.view.flushUploads();
    const drops = () => h.view.drawnNodes().map((n) => (n.drops === undefined ? 'none' : [...n.drops!]));
    expect(drops()).toEqual([[winner, drop], 'none']);
    expect(h.view.drawnNodes()[0]!.drops).toBe(h.points('1/r').geometry.getAttribute(OVERLAP_ATTRIBUTE).array);
    h.view.setOverlapOn(false);
    expect(drops()).toEqual(['none', 'none']);
    h.view.setOverlapOn(true);
    h.view.setOverlapJudge(null);
    expect(drops()).toEqual(['none', 'none']);
    // ドールハウスの cullNodes と部材の drawnNodeEntries には添えない。
    h.view.setOverlapJudge(JUDGE);
    h.view.flushUploads();
    expect(h.view.cullNodes().map((n) => n.drops)).toEqual([undefined, undefined]);
    expect(h.view.drawnNodeEntries().map((e) => e.node.drops)).toEqual([undefined, undefined]);
  });
});
