// CloudView の点群のプレビューの口 setMaskJudge と、頂点のシェーダのマスクの点の印と、Viewport の配線(詳細設計 §73.16.4。単体試験仕様 test-unit/mask-6.yml の UT-9599〜UT-9603・UT-9619)。
// WebGL を持たない three の Scene の上で試す。判定は CloudPreviewJudge の judge・intersects だけを持つ偽物(呼ばれた点と箱を記録する)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BufferAttribute, PerspectiveCamera, Points, Scene, type ShaderMaterial } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { CLOUD_PREVIEW_CUT, CLOUD_PREVIEW_KEEP, type CloudPreviewJudge, type Vec3 } from '../../../src/shared/be-core.ts';
import type { AffineMatrix12 } from '../../../src/shared/bridge-api.ts';
import { ok, type Result } from '../../../src/shared/result.ts';
import { CLOUD_VERTEX_SHADER, createCloudMaterial, createSharedUniforms } from '../../../src/renderer/view/cloud-material.ts';
import { CloudView, type NodeLoader } from '../../../src/renderer/view/cloud-view.ts';
import type { LodSelection, LodSelector } from '../../../src/renderer/view/lod-selector.ts';
import type { DecodedNode } from '../../../src/renderer/view/node-decode.ts';
import { NodeTree } from '../../../src/renderer/view/node-tree.ts';

/** x 方向に 1000 ずらす(サイト = データセット + (1000, 0, 0))。 */
const MATRIX: AffineMatrix12 = [1, 0, 0, 1000, 0, 1, 0, 0, 0, 0, 1, 0];
const ROOT_BOX = { min: [0, 0, 0], max: [8, 8, 8] } as const;
const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

/** サイトの x が cutX のとき切り取り、paintX のとき 0x102030 で塗る判定。intersects は hit を返す。 */
function fakeJudge(opts: { cutX?: number; paintX?: number; hit?: boolean } = {}) {
  const seen: Vec3[] = [];
  const boxes: unknown[] = [];
  const judge = {
    judge: vi.fn((p: Vec3) => {
      seen.push([...p] as unknown as Vec3);
      if (p[0] === opts.cutX) return CLOUD_PREVIEW_CUT;
      if (p[0] === opts.paintX) return 0x102030;
      return CLOUD_PREVIEW_KEEP;
    }),
    intersects: vi.fn((box: unknown) => {
      boxes.push(box);
      return opts.hit ?? true;
    }),
  };
  return { judge: judge as unknown as CloudPreviewJudge, calls: judge, seen, boxes };
}

/** ノード 'r'(根)と 'r0'(子。箱は 0〜4)を選ぶ。selected は試験が替える。 */
function harness(options: { readonly maskPointsPerFrame?: number } = {}) {
  const resolves = new Map<string, (r: Result<DecodedNode>) => void>();
  const loadNode = vi.fn<NodeLoader['loadNode']>((_d, name) => new Promise((resolve) => resolves.set(name, resolve)));
  const loader: NodeLoader = { loadNode, loadProxy: () => new Promise(() => undefined) };
  let selected: LodSelection[] = [{ dataset: 3, name: 'r', points: 3, priority: 1 }];
  const selector: Pick<LodSelector, 'select'> = { select: () => ({ selected, proxies: [] }) };
  const scene = new Scene();
  const changed = vi.fn();
  const view = new CloudView(scene, loader, { stats: () => undefined, changed }, { selector, ...options });
  view.setDatasets([3]);
  view.addPrepared(3, {
    rootBox: ROOT_BOX,
    matrix: MATRIX,
    tree: new NodeTree({ nodes: [{ name: 'r', points: 3, offset: 0, size: 10 }, { name: 'r0', points: 3, offset: 10, size: 10 }], proxies: [] }, null),
    pointBytes: 24,
  });
  const camera = new PerspectiveCamera();
  const points = (name: string): Points | null => {
    let found: Points | null = null;
    scene.traverse((o) => {
      if (o instanceof Points && o.name === `3/${name}`) found = o;
    });
    return found;
  };
  const mask = (name: string): BufferAttribute | undefined => points(name)?.geometry.getAttribute('svMask') as BufferAttribute | undefined;
  /** ノードを読み終えて、描ける印を付ける。 */
  const load = async (name: string, positions: number[]): Promise<void> => {
    resolves.get(name)!(ok({ points: positions.length / 3, positions: new Float32Array(positions), colors: new Uint8Array(positions.length) }));
    await flush();
    view.flushUploads();
  };
  const select = (names: string[]): void => {
    selected = names.map((name) => ({ dataset: 3, name, points: 3, priority: 1 }));
    view.update(camera, 100);
  };
  return { view, scene, loadNode, changed, points, mask, load, select, update: () => view.update(camera, 100) };
}

describe('UT-9599 setMaskJudge は見えているノードの点をサイト座標で判定して svMask(rgba の 8 ビット・正規化)を付け、世代ごとに 1 回だけ判定する', () => {
  it('UT-9599 a. 切り取り・塗り・そのまま。サイトの座標 = 行列 ×(位置 + ノードの隅)。判定し直さない', async () => {
    const h = harness();
    h.update();
    await h.load('r', [0, 0, 0, 1, 0, 0, 2, 0, 0]);
    const j = fakeJudge({ cutX: 1000, paintX: 1001 });
    expect(h.view.maskJudgeApplied).toBe(false);
    h.view.setMaskJudge(j.judge);
    expect(h.view.maskJudgeApplied).toBe(true);
    // 当て替えは次の描画の前(flushUploads)に行い、描き直しを求める。
    expect(h.changed).toHaveBeenCalled();
    h.view.flushUploads();
    expect(j.seen).toEqual([
      [1000, 0, 0],
      [1001, 0, 0],
      [1002, 0, 0],
    ]);
    const attr = h.mask('r')!;
    expect(attr.itemSize).toBe(4);
    expect(attr.normalized).toBe(true);
    expect([...(attr.array as Uint8Array)]).toEqual([0, 0, 0, 0, 0x10, 0x20, 0x30, 128, 0, 0, 0, 255]);
    // ノードの箱はサイト座標で渡す。
    expect(j.boxes).toEqual([{ min: [1000, 0, 0], max: [1008, 8, 8] }]);
    // 同じ世代のうちは、描くたび・選び直すたびに判定し直さない。
    h.update();
    h.view.flushUploads();
    h.view.flushUploads();
    expect(j.calls.judge).toHaveBeenCalledTimes(3);
    // 判定を替えると世代が進み、もう一度判定する(属性は同じ物を書き直す)。
    const j2 = fakeJudge({ paintX: 1002 });
    h.view.setMaskJudge(j2.judge);
    h.view.flushUploads();
    expect(j2.calls.judge).toHaveBeenCalledTimes(3);
    expect(h.mask('r')).toBe(attr);
    expect([...(attr.array as Uint8Array)]).toEqual([0, 0, 0, 255, 0, 0, 0, 255, 0x10, 0x20, 0x30, 128]);
  });
  it('UT-9599 b. 1 回の描画で判定する点の数に上限があり、残りは次の描画で(描き直しを求める)。見えていないノードは判定しない', async () => {
    const h = harness({ maskPointsPerFrame: 3 });
    h.select(['r', 'r0']);
    await h.load('r', [0, 0, 0, 1, 0, 0, 2, 0, 0]);
    await h.load('r0', [0, 0, 0, 1, 0, 0, 2, 0, 0]);
    const j = fakeJudge({ cutX: 1000 });
    h.view.setMaskJudge(j.judge);
    h.changed.mockClear();
    h.view.flushUploads();
    expect(j.calls.judge).toHaveBeenCalledTimes(3);
    expect(h.changed).toHaveBeenCalled();
    h.view.flushUploads();
    expect(j.calls.judge).toHaveBeenCalledTimes(6);
    expect(h.mask('r')).toBeDefined();
    expect(h.mask('r0')).toBeDefined();
    // r0 を選ばなくなる(見えない)と、新しい判定では r0 を判定しない。また見えたら判定する。
    h.select(['r']);
    const j2 = fakeJudge({ cutX: 1000 });
    h.view.setMaskJudge(j2.judge);
    h.view.flushUploads();
    h.view.flushUploads();
    expect(j2.calls.judge).toHaveBeenCalledTimes(3);
    h.select(['r', 'r0']);
    h.view.flushUploads();
    expect(j2.calls.judge).toHaveBeenCalledTimes(6);
  });
});

describe('UT-9600 ノードの箱が judge.intersects に当たらなければ点を見ずに属性を付けない。どの点もそのままでも付けない', () => {
  it('UT-9600', async () => {
    const h = harness();
    h.update();
    await h.load('r', [0, 0, 0, 1, 0, 0]);
    const miss = fakeJudge({ cutX: 1000, hit: false });
    h.view.setMaskJudge(miss.judge);
    h.view.flushUploads();
    expect(miss.calls.intersects).toHaveBeenCalledTimes(1);
    expect(miss.calls.judge).not.toHaveBeenCalled();
    expect(h.mask('r')).toBeUndefined();
    const keep = fakeJudge();
    h.view.setMaskJudge(keep.judge);
    h.view.flushUploads();
    expect(keep.calls.judge).toHaveBeenCalledTimes(2);
    expect(h.mask('r')).toBeUndefined();
    // 当たっていたノードが当たらなくなったら属性を外す。
    h.view.setMaskJudge(fakeJudge({ cutX: 1000 }).judge);
    h.view.flushUploads();
    expect(h.mask('r')).toBeDefined();
    h.view.setMaskJudge(fakeJudge({ hit: false }).judge);
    h.view.flushUploads();
    expect(h.mask('r')).toBeUndefined();
  });
});

describe('UT-9601 判定を置いた後に新しく載せたノードは、見せる前(flushUploads)に判定する', () => {
  it('UT-9601', async () => {
    const h = harness();
    const j = fakeJudge({ paintX: 1001 });
    h.view.setMaskJudge(j.judge);
    h.update();
    await h.load('r', [0, 0, 0, 1, 0, 0]);
    expect(h.points('r')!.visible).toBe(true);
    expect([...(h.mask('r')!.array as Uint8Array)]).toEqual([0, 0, 0, 255, 0x10, 0x20, 0x30, 128]);
    expect(j.calls.judge).toHaveBeenCalledTimes(2);
  });
});

describe('UT-9602 setMaskJudge(null) で全部のノードの属性を外し、属性の無いノードは今と同じに描く(既定の svMask は (0, 0, 0, 1))', () => {
  it('UT-9602 a. 外す・付け直すときは同じ属性を使い直し、捨てるときは外した属性も一緒に捨てる', async () => {
    const h = harness();
    h.update();
    await h.load('r', [0, 0, 0, 1, 0, 0]);
    h.view.setMaskJudge(fakeJudge({ cutX: 1000 }).judge);
    h.view.flushUploads();
    const attr = h.mask('r')!;
    const changed = h.changed.mock.calls.length;
    h.view.setMaskJudge(null);
    expect(h.view.maskJudgeApplied).toBe(false);
    expect(h.mask('r')).toBeUndefined();
    expect(h.changed.mock.calls.length).toBeGreaterThan(changed);
    h.view.setMaskJudge(fakeJudge({ cutX: 1001 }).judge);
    h.view.flushUploads();
    // GPU の写しを増やさないよう、外した属性を使い直す。
    expect(h.mask('r')).toBe(attr);
    expect([...(attr.array as Uint8Array)]).toEqual([0, 0, 0, 255, 0, 0, 0, 0]);
    h.view.setMaskJudge(null);
    // 捨てるときは外した属性も形と一緒に捨てる(GPU の写しを残さない)。
    const geometry = h.points('r')!.geometry;
    const disposed: string[] = [];
    geometry.addEventListener('dispose', () => disposed.push(Object.keys(geometry.attributes).join(',')));
    h.view.reset();
    expect(disposed).toEqual(['position,color,svMask']);
  });
  it('UT-9602 b. 材質の既定の svMask は (0, 0, 0, 1)(そのまま)。判定が無ければ flushUploads は今と同じ', async () => {
    const m = createCloudMaterial(createSharedUniforms()) as ShaderMaterial;
    expect((m.defaultAttributeValues as Record<string, unknown>)['svMask']).toEqual([0, 0, 0, 1]);
    expect(m.defaultAttributeValues.color).toEqual([1, 1, 1]);
    m.dispose();
    const h = harness();
    h.update();
    await h.load('r', [0, 0, 0]);
    expect(h.mask('r')).toBeUndefined();
    h.changed.mockClear();
    expect(h.view.flushUploads()).toBe(0);
    expect(h.changed).not.toHaveBeenCalled();
  });
});

describe('UT-9603 頂点のシェーダは svMask を宣言し、スペースクリアの除去の後で a < 0.25 の点を描かず、a < 0.75 の点を svMask.rgb(色のモードより後、作成・編集中のマゼンタより前)で塗る', () => {
  it('UT-9603', () => {
    const src = CLOUD_VERTEX_SHADER;
    expect(src).toContain('attribute vec4 svMask;');
    const order = ['vColor = uColorMode == 1 ? uDatasetColor : uColorMode == 2 ? uMonoColor : color;', 'uHideCount > 0 && svHidden(hideP)', 'if (svMask.a < 0.25) {', 'if (svMask.a < 0.75) vColor = svMask.rgb;', 'if (uHideEditInside || uHideEditHighlight)', 'if (uHideEditHighlight && inEdit) vColor = vec3(1.0, 0.0, 1.0);'];
    const at = order.map((t) => src.indexOf(t));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((x, y) => x - y)).toEqual(at);
    const cut = /if \(svMask\.a < 0\.25\) \{([\s\S]*?)\n  \}/.exec(src)![1]!;
    expect(cut).toContain('gl_Position = vec4(2.0, 2.0, 2.0, 1.0);');
    expect(cut).toContain('gl_PointSize = 0.0;');
    expect(cut).toContain('return;');
  });
});

describe('UT-9619 Viewport は controller と cloudJudge を読む新しい effect で setMaskJudge へ渡して描き直しを求め、試験の口に当てたかを足す', () => {
  it('UT-9619', () => {
    const v = readFileSync(join(process.cwd(), 'src/renderer/app/viewport.ts'), 'utf8');
    expect(v).toMatch(/effect\(\(\) => \{\s*const c = this\.controller\(\);\s*const judge = this\.#maskPreview\.cloudJudge\(\);\s*untracked\(\(\) => \{\s*c\?\.view\.setMaskJudge\(judge\);\s*this\.#engine\?\.requestRender\(\);\s*\}\);\s*\}\);/);
    expect(v.match(/setMaskJudge\(/g)).toHaveLength(1);
    expect(v).toContain('cloudPreview: { ...this.#maskPreview.probeCloud(), applied: this.controller()?.view.maskJudgeApplied ?? false },');
  });
});

describe('UT-9637 判定を替えると、全部のノードの前の世代の印をすぐ外し(属性は使い直すので残す)、見えていないノードは見えて判定し直すまで素のまま描く', () => {
  it('UT-9637', async () => {
    const h = harness();
    h.select(['r', 'r0']);
    await h.load('r', [0, 0, 0, 1, 0, 0]);
    await h.load('r0', [0, 0, 0, 1, 0, 0]);
    h.view.setMaskJudge(fakeJudge({ cutX: 1000 }).judge);
    h.view.flushUploads();
    const kept = h.mask('r0')!;
    expect(kept).toBeDefined();
    // r0 を見えなくしてから判定を替える: r0 は前の切り取りの印を持ったまま残さない。
    h.select(['r']);
    const j2 = fakeJudge({ paintX: 1001 });
    h.view.setMaskJudge(j2.judge);
    expect(h.mask('r0')).toBeUndefined();
    expect(h.mask('r')).toBeUndefined();
    h.view.flushUploads();
    // 見えている r は次の描画の前に判定し直し、見えていない r0 は判定しない(点を見ない)。
    expect([...(h.mask('r')!.array as Uint8Array)]).toEqual([0, 0, 0, 255, 0x10, 0x20, 0x30, 128]);
    expect(h.mask('r0')).toBeUndefined();
    expect(j2.calls.judge).toHaveBeenCalledTimes(2);
    // 見えたら判定し直し、外した属性を使い直す(GPU の写しを増やさない)。
    h.select(['r', 'r0']);
    h.view.flushUploads();
    expect(h.mask('r0')).toBe(kept);
    expect([...(kept.array as Uint8Array)]).toEqual([0, 0, 0, 255, 0x10, 0x20, 0x30, 128]);
  });
});
