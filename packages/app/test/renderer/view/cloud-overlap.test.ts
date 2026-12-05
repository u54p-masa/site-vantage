// renderer/view/cloud-overlap.ts の点の印・属性の付け外し・描画ごとの区切りと、頂点のシェーダの描き分け(詳細設計 §74.4。単体試験仕様 test-unit/overlap-2.yml の UT-9770〜UT-9774・UT-9781・UT-9985)。
// UT-9770 は bundle-editor の overlap-marks-height.test.ts(UT-2063)を、UT-9772 は bundle-editor の cloud-overlap.test.ts の UT-1881 を移した。
// 表はレンダラと同じく wire から new WinnerTable で作る(§74.1.2。build は試験の材料を作るためだけに使う)。
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { BufferAttribute, BufferGeometry, Points, type ShaderMaterial } from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { AffineMatrix12 } from '../../../src/shared/bridge-api.ts';
import { OVERLAP_HEIGHT_REACH, OVERLAP_HEIGHT_SLOT_M, OVERLAP_MARK, overlapCell, overlapHeightSlot, overlapNearMask, type OverlapGrid } from '../../../src/shared/overlap-grid.ts';
import { WinnerTable, plainWinnerWire } from '../../../src/shared/overlap-table.ts';
import { CLOUD_VERTEX_SHADER, createCloudMaterial, createSharedUniforms } from '../../../src/renderer/view/cloud-material.ts';
import {
  OVERLAP_ATTRIBUTE,
  OVERLAP_GLSL,
  OVERLAP_SYNC_POINTS_PER_FRAME,
  OVERLAP_WINNER_POINT_SCALE,
  OverlapMarker,
  detachNodeOverlap,
  disposeNodeOverlap,
  nodeOverlapDrops,
  overlapPointMarks,
  syncNodeOverlap,
  syncOverlapNodes,
  type OverlapJudge,
} from '../../../src/renderer/view/cloud-overlap.ts';

const IDENTITY: AffineMatrix12 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const { none, winner, drop } = OVERLAP_MARK;

/** レンダラと同じ形(普通の ArrayBuffer の wire)の表。 */
const tableOf = (...args: Parameters<typeof WinnerTable.build>): WinnerTable => new WinnerTable(plainWinnerWire(WinnerTable.build(...args).wire));
const judgeOf = (grid: OverlapGrid, table: WinnerTable, generation = 1): OverlapJudge => ({ generation, grid, table });

describe('UT-9770 負けの点は、勝ちの点が近い高さに無ければ消さない(overlapPointMarks)', () => {
  const grid: OverlapGrid = { origin: [0, 0, 0], interval: 100, dims: [1, 1, 1] };
  const judge = judgeOf(grid, tableOf([[0, 1, 1 << overlapHeightSlot(grid, 2)]]));
  /** z の点を 1 つずつ並べて、データセット datasetId の点の印を求める。 */
  const marksAt = (datasetId: number, zs: readonly number[]) => overlapPointMarks(judge, datasetId, IDENTITY, new Float32Array(zs.flatMap((z) => [0.1, 0.1, z])), [0, 0, 0]);
  it('UT-9770 a. 既定の 0.5 m は区間 2 つ分', () => {
    expect([OVERLAP_HEIGHT_SLOT_M, OVERLAP_HEIGHT_REACH]).toEqual([0.25, 2]);
    expect(overlapNearMask(0) >>> 0).toBe((0b111 | (1 << 30) | (1 << 31)) >>> 0);
  });
  it('UT-9770 b. 勝ちの高さから 0.5 m の内は消し、離れた高さは残す。勝ちの点は高さによらず勝ち', () => {
    expect([...marksAt(2, [2.1, 1.5, 2.6, 1.2, 3, 0.1])!]).toEqual([drop, drop, drop, none, none, none]);
    expect([...marksAt(1, [2.1, 5])!]).toEqual([winner, winner]);
  });
  it('UT-9770 c. 全部残るなら印を持たない', () => {
    expect(marksAt(2, [5, 6])).toBeNull();
  });
  it('UT-9770 d. 8 m 離れた高さは同じ区間へ折り返して消す', () => {
    expect([...marksAt(2, [10.1])!]).toEqual([drop]);
  });
});

describe('UT-9771 overlapPointMarks はサイト座標 = 行列 ×(位置 + 隅)を倍精度で求め、勝ちの値が datasetId なら 1、別のデータセットが勝ち残す格子でなければ 2', () => {
  const grid: OverlapGrid = { origin: [0, 0, 0], interval: 1, dims: [4, 1, 1] };
  it('UT-9771 a. 勝ち・負け・残す格子・勝ちなし・格子の外', () => {
    // 升 0 はデータセット 1(位置 0)の勝ち、升 1 はデータセット 2 の勝ち、升 2 はデータセット 2 の勝ちでデータセット 1 は残す格子。升 3 は勝ちなし。
    const judge = judgeOf(grid, tableOf([[0, 1], [1, 2], [2, 2]], [[0, [2]]]));
    const xs = [0.5, 1.5, 2.5, 3.5, 4.5, -0.5];
    const positions = new Float32Array(xs.flatMap((x) => [x - 0.25, 0.5, 0.5]));
    expect([...overlapPointMarks(judge, 1, IDENTITY, positions, [0.25, 0, 0])!]).toEqual([winner, drop, none, none, none, none]);
    expect([...overlapPointMarks(judge, 2, IDENTITY, positions, [0.25, 0, 0])!]).toEqual([drop, winner, winner, none, none, none]);
    // データセット 3 はどこでも負け(残す格子を持たない)。
    expect([...overlapPointMarks(judge, 3, IDENTITY, positions, [0.25, 0, 0])!]).toEqual([drop, drop, drop, none, none, none]);
  });
  it('UT-9771 b. 平行移動の大きい行列(tx = 30000)でも升が倍精度の式と合う(単精度で足すと隣の升になる点)', () => {
    const far: OverlapGrid = { origin: [30000, 0, 0], interval: 0.05, dims: [4, 1, 1] };
    const matrix: AffineMatrix12 = [1, 0, 0, 30000, 0, 1, 0, 0, 0, 0, 1, 0];
    const positions = new Float32Array([0.0499, 0.01, 0.01]);
    const site = 30000 + (positions[0] as number);
    expect(overlapCell(far, site, 0.01, 0.01)).toBe(0);
    // 単精度で 30000 + 0.0499 を求めると 30000.05078… になり、升 1 に入る。
    expect(Math.fround(Math.fround(30000) + (positions[0] as number))).toBeGreaterThan(30000.05);
    const judge = judgeOf(far, tableOf([[0, 1], [1, 2]]));
    expect([...overlapPointMarks(judge, 1, matrix, positions, [0, 0, 0])!]).toEqual([winner]);
    expect([...overlapPointMarks(judge, 2, matrix, positions, [0, 0, 0])!]).toEqual([drop]);
  });
  it('UT-9771 c. 回転と隅を当てる(z 軸まわり 90°: データセットの (x, y) がサイトの (−y, x))', () => {
    const rot: AffineMatrix12 = [0, -1, 0, 10, 1, 0, 0, 0, 0, 0, 1, 0];
    const judge = judgeOf({ origin: [0, 0, 0], interval: 1, dims: [12, 12, 1] }, tableOf([[9 + 2 * 12, 2]]));
    // 隅 (2, 0.5, 0) + 位置 (0, 0, 0.5) → サイト (10 − 0.5, 2, 0.5) = 升 (9, 2)。
    expect([...overlapPointMarks(judge, 1, rot, new Float32Array([0, 0, 0.5]), [2, 0.5, 0])!]).toEqual([drop]);
  });
  it('UT-9771 d. 表が空・点が無い・全部なしなら null', () => {
    const empty = judgeOf(grid, new WinnerTable({ keys: new Uint32Array(2), values: new Uint8Array(2), heights: new Uint32Array(2), size: 0, survivors: [] }));
    const get = vi.spyOn(empty.table, 'get');
    expect(overlapPointMarks(empty, 1, IDENTITY, new Float32Array([0.5, 0.5, 0.5]), [0, 0, 0])).toBeNull();
    expect(get).not.toHaveBeenCalled();
    const judge = judgeOf(grid, tableOf([[0, 1]]));
    expect(overlapPointMarks(judge, 1, IDENTITY, new Float32Array(0), [0, 0, 0])).toBeNull();
    expect(overlapPointMarks(judge, 1, IDENTITY, new Float32Array([1.5, 0.5, 0.5]), [0, 0, 0])).toBeNull();
  });
});

describe('UT-9772 頂点のシェーダは uOverlapOn のときだけ印を見て、マスクの切り取りの後で負けの点を描かず、点の大きさを決めた後で勝ちの点を 1.5 倍にする', () => {
  it('UT-9772 a. 原文と並び', () => {
    expect(OVERLAP_GLSL).toContain('uniform bool uOverlapOn;');
    expect(OVERLAP_GLSL).toContain('attribute float svOverlap;');
    expect(OVERLAP_GLSL).toContain('return uOverlapOn && svOverlap > 1.5;');
    expect(OVERLAP_GLSL).toContain(`return (uOverlapOn && svOverlap > 0.5 && svOverlap < 1.5) ? ${OVERLAP_WINNER_POINT_SCALE.toFixed(2)} : 1.0;`);
    expect(OVERLAP_WINNER_POINT_SCALE).toBe(1.5);
    expect(OVERLAP_ATTRIBUTE).toBe('svOverlap');
    const src = CLOUD_VERTEX_SHADER;
    expect(src).toContain(OVERLAP_GLSL);
    // 断片はコメントの行に続けず、宣言はそれぞれ行の頭から始まる(コメントに飲まれると実行時のリンクで落ちる)。
    expect(src).toMatch(/^uniform bool uOverlapOn;$/m);
    expect(src).toMatch(/^attribute float svOverlap;$/m);
    expect(src).toMatch(/^varying vec3 vColor;$/m);
    for (const gone of ['aOverlap', 'sampler3D', 'texelFetch', 'uOverlapSelf', 'uOverlapGrid']) expect(src).not.toContain(gone);
    const order = ['if (svMask.a < 0.25) {', 'if (overlapDrops()) {', 'if (svMask.a < 0.75) vColor = svMask.rgb;', 'gl_PointSize = uFixedPx * uPixelRatio;', 'gl_PointSize *= overlapPointScale();'];
    const at = order.map((t) => src.indexOf(t));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((x, y) => x - y)).toEqual(at);
    const cut = /if \(overlapDrops\(\)\) \{([\s\S]*?)\n {2}\}/.exec(src)![1]!;
    expect(cut).toContain('gl_Position = vec4(2.0, 2.0, 2.0, 1.0);');
    expect(cut).toContain('gl_PointSize = 0.0;');
    expect(cut).toContain('return;');
    // 大きさは固定 px・減衰のどちらにも掛ける(if / else を閉じた後)。
    expect(src.slice(src.indexOf('gl_PointSize = uFixedPx * uPixelRatio;'), src.indexOf('gl_PointSize *= overlapPointScale();'))).toMatch(/^gl_PointSize = uFixedPx \* uPixelRatio;\n {2}\}\n( {2}\/\/[^\n]*\n)? {2}$/);
  });
  it('UT-9772 b. uniform は共有で既定は偽、属性の既定は [0]', () => {
    const shared = createSharedUniforms();
    expect(Object.keys(shared).filter((k) => k.startsWith('uOverlap'))).toEqual(['uOverlapOn']);
    expect(shared.uOverlapOn.value).toBe(false);
    const m = createCloudMaterial(shared) as ShaderMaterial;
    expect(m.uniforms['uOverlapOn']).toBe(shared.uOverlapOn);
    expect((m.defaultAttributeValues as Record<string, unknown>)[OVERLAP_ATTRIBUTE]).toEqual([0]);
    m.dispose();
  });
});

/** x に並べた点(y = z = 0.5)を持つノード。 */
const pointsAt = (xs: readonly number[]): Points => {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(xs.flatMap((x) => [x, 0.5, 0.5])), 3));
  return new Points(g);
};

describe('UT-9773 syncNodeOverlap は印を svOverlap(1 点 1 バイト・正規化しない)に置き、世代を覚え、属性をノードごとに 1 つ使い直す', () => {
  const grid: OverlapGrid = { origin: [0, 0, 0], interval: 1, dims: [4, 1, 1] };
  const place = { datasetId: 2, min: [0, 0, 0] as const, matrix: IDENTITY };
  it('UT-9773 a. 付ける・同じ世代は作り直さない・次の世代は同じ属性を書き直す', () => {
    const p = pointsAt([0.5, 1.5, 2.5]);
    const j1 = judgeOf(grid, tableOf([[0, 1], [1, 2]]), 1);
    syncNodeOverlap(p, j1, place);
    const a = p.geometry.getAttribute(OVERLAP_ATTRIBUTE) as BufferAttribute;
    expect([a.count, a.itemSize, a.normalized, a.array.constructor]).toEqual([3, 1, false, Uint8Array]);
    expect([...(a.array as Uint8Array)]).toEqual([drop, winner, none]);
    expect(nodeOverlapDrops(p)).toBe(a.array);
    const get = vi.spyOn(j1.table, 'get');
    const version = a.version;
    syncNodeOverlap(p, j1, place);
    expect(get).not.toHaveBeenCalled();
    expect(a.version).toBe(version);
    syncNodeOverlap(p, judgeOf(grid, tableOf([[2, 1]]), 2), place);
    expect(p.geometry.getAttribute(OVERLAP_ATTRIBUTE)).toBe(a);
    expect([...(a.array as Uint8Array)]).toEqual([none, none, drop]);
    expect(a.version).toBe(version + 1);
  });
  it('UT-9773 b. 全部なし・データセットが無いなら属性を外し(残して次に使い直す)、外すと世代を忘れる', () => {
    const p = pointsAt([0.5, 1.5]);
    syncNodeOverlap(p, judgeOf(grid, tableOf([[0, 1]]), 1), place);
    const a = p.geometry.getAttribute(OVERLAP_ATTRIBUTE);
    syncNodeOverlap(p, judgeOf(grid, tableOf([[3, 1]]), 2), place);
    expect(p.geometry.getAttribute(OVERLAP_ATTRIBUTE)).toBeUndefined();
    expect(nodeOverlapDrops(p)).toBeNull();
    syncNodeOverlap(p, judgeOf(grid, tableOf([[1, 1]]), 3), place);
    expect(p.geometry.getAttribute(OVERLAP_ATTRIBUTE)).toBe(a);
    expect([...(a.array as Uint8Array)]).toEqual([none, drop]);
    syncNodeOverlap(p, judgeOf(grid, tableOf([[1, 1]]), 4), null);
    expect(p.geometry.getAttribute(OVERLAP_ATTRIBUTE)).toBeUndefined();
    // 外すと世代を忘れ、同じ世代でも当て直す。
    const j5 = judgeOf(grid, tableOf([[0, 1]]), 5);
    syncNodeOverlap(p, j5, place);
    detachNodeOverlap(p);
    expect(p.geometry.getAttribute(OVERLAP_ATTRIBUTE)).toBeUndefined();
    syncNodeOverlap(p, j5, place);
    expect([...(p.geometry.getAttribute(OVERLAP_ATTRIBUTE).array as Uint8Array)]).toEqual([drop, none]);
  });
  it('UT-9773 c. 捨てる前に外した属性を形に戻し、dispose で一緒に捨てる', () => {
    const p = pointsAt([0.5]);
    syncNodeOverlap(p, judgeOf(grid, tableOf([[0, 1]]), 1), place);
    detachNodeOverlap(p);
    disposeNodeOverlap(p);
    expect(Object.keys(p.geometry.attributes)).toEqual(['position', OVERLAP_ATTRIBUTE]);
    // 印を付けたことの無いノードには何もしない。
    const q = pointsAt([0.5]);
    disposeNodeOverlap(q);
    expect(Object.keys(q.geometry.attributes)).toEqual(['position']);
  });
});

describe('UT-9774 syncOverlapNodes は見えていて今の世代でないノードを、点の数の和が上限に届くまで当てる', () => {
  it('UT-9774', () => {
    expect(OVERLAP_SYNC_POINTS_PER_FRAME).toBe(1_000_000);
    const node = (points: number, visible = true) => {
      const value = pointsAt([0.5]);
      value.visible = visible;
      return { points, value };
    };
    const nodes = [node(2), node(5, false), node(2), node(2)];
    const judge = judgeOf({ origin: [0, 0, 0], interval: 1, dims: [1, 1, 1] }, tableOf([[0, 1]]), 7);
    const synced: number[] = [];
    const sync = (n: (typeof nodes)[number]) => {
      synced.push(nodes.indexOf(n));
      syncNodeOverlap(n.value, judge, { datasetId: 2, min: [0, 0, 0], matrix: IDENTITY });
    };
    expect(syncOverlapNodes(nodes, 7, 3, sync)).toBe(true);
    expect(synced).toEqual([0, 2]);
    expect(syncOverlapNodes(nodes, 7, 3, sync)).toBe(false);
    expect(synced).toEqual([0, 2, 3]);
    // 済んだ世代は当てない。1 つ目のノードは上限を越えても当てる。
    expect(syncOverlapNodes(nodes, 7, 3, sync)).toBe(false);
    expect(synced).toEqual([0, 2, 3]);
    expect(syncOverlapNodes([node(9)], 8, 1, () => synced.push(-1))).toBe(false);
    expect(synced.at(-1)).toBe(-1);
  });
});

describe('UT-9781 レンダラのソースは勝ちの表を作らず、SharedArrayBuffer を使わない(§74.1.2。表は wire から new WinnerTable で作るだけ)', () => {
  it('UT-9781', () => {
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []));
    const sources = files(join(process.cwd(), 'src/renderer')).map((f) => [f, readFileSync(f, 'utf8')] as const);
    expect(sources.length).toBeGreaterThan(100);
    for (const [f, text] of sources) {
      expect(text, f).not.toMatch(/WinnerTable\.build|newKeys\(|SharedArrayBuffer/);
    }
    expect(sources.some(([f]) => f.endsWith('cloud-overlap.ts'))).toBe(true);
  });
});

describe('UT-9985 OverlapMarker は要るときだけノードの列と置き場を求める(表を置くときは列を作らず、切・表なしでは置き場を求めない。§74.4.3)', () => {
  const grid: OverlapGrid = { origin: [0, 0, 0], interval: 1, dims: [4, 1, 1] };
  const place = { datasetId: 2, min: [0, 0, 0] as const, matrix: IDENTITY };
  it('a. setJudge は表を置くときノードの列を求めず、null のときだけ求めて全部の印を外す', () => {
    const m = new OverlapMarker({ value: true }, 10);
    const p = pointsAt([0.5]);
    const nodes = vi.fn(() => [p]);
    const judge = judgeOf(grid, tableOf([[0, 1]]), 1);
    m.setJudge(judge, nodes);
    expect(nodes).not.toHaveBeenCalled();
    m.sync(p, () => place);
    expect(nodeOverlapDrops(p)).not.toBeNull();
    m.setJudge(null, nodes);
    expect(nodes).toHaveBeenCalledTimes(1);
    expect(nodeOverlapDrops(p)).toBeNull();
  });
  it('b. sync は切・表なしでは置き場を求めず、入で表があれば求めて当てる', () => {
    const on = { value: false };
    const m = new OverlapMarker(on, 10);
    const p = pointsAt([0.5]);
    const placeOf = vi.fn(() => place);
    m.sync(p, placeOf);
    m.setJudge(judgeOf(grid, tableOf([[0, 1]]), 1), () => []);
    m.sync(p, placeOf);
    expect(placeOf).not.toHaveBeenCalled();
    on.value = true;
    m.sync(p, placeOf);
    expect(placeOf).toHaveBeenCalledTimes(1);
    expect([...nodeOverlapDrops(p)!]).toEqual([drop]);
  });
});
