// 点の材質と CloudView のクロップの奥行き(詳細設計 §10.15.4)。WebGL を持たない three の Scene の上で試す(2026-11-07 に天井の高さの試験 cloud-view-ceiling.test.ts を置き換えた)。
import { BufferGeometry, PerspectiveCamera, Points, Scene, type ShaderMaterial } from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { AffineMatrix12 } from '../../../src/shared/bridge-api.ts';
import { nodeBox } from '../../../src/shared/node-box.ts';
import { ok, type Result } from '../../../src/shared/result.ts';
import { createCloudMaterial, createSharedUniforms, setDepthPlane } from '../../../src/renderer/view/cloud-material.ts';
import { CloudView, type NodeLoader } from '../../../src/renderer/view/cloud-view.ts';
import { depthNodePlane, type DepthSlab } from '../../../src/renderer/view/crop-mode.ts';
import type { LodSelector } from '../../../src/renderer/view/lod-selector.ts';
import type { DecodedNode } from '../../../src/renderer/view/node-decode.ts';
import { NodeTree } from '../../../src/renderer/view/node-tree.ts';

const MATRIX: AffineMatrix12 = [0.8, -0.6, 0, 1000, 0.6, 0.8, 0, 2000, 0, 0, 1, 50];
const ROOT_BOX = { min: [0, 0, 0], max: [8, 8, 8] } as const;
const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};
const decoded = (points: number): DecodedNode => ({ points, positions: new Float32Array(points * 3), colors: new Uint8Array(points * 3) });
const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ name: i === 0 ? 'r' : `r${i - 1}`, points: 10, offset: i * 10, size: 10 }));

describe('UT-7530 材質は共有の uDepth・uDepthRange とノードごとの uDepthPlane で奥行きの範囲の外の点を捨てる', () => {
  it('1〜3', () => {
    const shared = createSharedUniforms();
    const a = createCloudMaterial(shared);
    const b = createCloudMaterial(shared);
    expect(a.uniforms.uDepth).toBe(b.uniforms.uDepth);
    expect(a.uniforms.uDepthRange).toBe(shared.uDepthRange);
    expect(shared.uDepth.value).toBe(false);
    expect(a.uniforms.uDepthPlane).not.toBe(b.uniforms.uDepthPlane);
    setDepthPlane(a, [1, 2, 3, 4]);
    expect(a.uniforms.uDepthPlane.value.toArray()).toEqual([1, 2, 3, 4]);
    expect(b.uniforms.uDepthPlane.value.toArray()).toEqual([0, 0, 0, 0]);
    // 判定は uDepth が真で d = dot(P.xyz, position) + P.w が near 未満か far 超の点を、クロップの外と同じ形で捨てる。
    const vs = a.vertexShader;
    const depth = /if \(uDepth && \(dot\(uDepthPlane\.xyz, position\) \+ uDepthPlane\.w < uDepthRange\.x \|\| dot\(uDepthPlane\.xyz, position\) \+ uDepthPlane\.w > uDepthRange\.y\)\) \{([\s\S]*?)\}/.exec(vs);
    expect(depth).not.toBeNull();
    const discard = (body: string) => body.replace(/\/\/.*\n/g, '').replace(/\s+/g, ' ').trim();
    const crop = /if \(any\(greaterThan\(abs\(q\), vec3\(1\.0\)\)\)\) \{([\s\S]*?)\}/.exec(vs);
    expect(discard(depth![1]!)).toBe(discard(crop![1]!));
    expect(vs).not.toMatch(/uCeiling/);
  });
});

describe('UT-7531 CloudView.setDepth は全ノードの係数を書き、足したノードにも書き、選び直さず、点の配列を作り直さない', () => {
  it('a〜e', async () => {
    const nodes: { resolve: (r: Result<DecodedNode>) => void }[] = [];
    const loader: NodeLoader = { loadNode: () => new Promise((resolve) => nodes.push({ resolve })), loadProxy: () => new Promise(() => undefined) };
    const cloud = rows(3);
    let selected = cloud.slice(0, 2).map((c) => ({ dataset: 0, name: c.name, points: 10 }));
    const select = vi.fn<LodSelector['select']>(() => ({ selected: selected.map((s) => ({ ...s, priority: 1 })), proxies: [] }));
    const view = new CloudView(new Scene(), loader, { stats: () => undefined, changed: () => undefined }, { selector: { select } });
    view.setDatasets([0]);
    view.addPrepared(0, { rootBox: ROOT_BOX, matrix: MATRIX, tree: new NodeTree({ nodes: cloud, proxies: [] }, null), pointBytes: 24 });
    const camera = new PerspectiveCamera();
    const update = () => view.update(camera, 100);
    const resolveAll = async () => {
      for (const n of nodes.splice(0)) n.resolve(ok(decoded(10)));
      await flush();
      view.flushUploads();
    };
    update();
    await resolveAll();
    const pointsOf = (name: string) => view.root.getObjectByName(`0/${name}`) as Points<BufferGeometry, ShaderMaterial>;
    const planeOf = (name: string) => pointsOf(name).material.uniforms['uDepthPlane']!.value.toArray() as number[];
    const expectPlane = (name: string, slab: DepthSlab) => depthNodePlane(slab, MATRIX, nodeBox(ROOT_BOX, name).min).forEach((v, i) => expect(planeOf(name)[i]).toBeCloseTo(v, 9));
    const position = pointsOf('r').geometry.getAttribute('position');
    const slab: DepthSlab = { origin: [1000, 2000, 60], dir: [0.6, 0.8, 0], near: 2, far: 9 };
    // a. 当てる。選び直さない。
    const calls = select.mock.calls.length;
    view.setDepth(slab);
    expect(select).toHaveBeenCalledTimes(calls);
    expect(view.sharedUniforms.uDepth.value).toBe(true);
    expect(view.sharedUniforms.uDepthRange.value.toArray()).toEqual([2, 9]);
    for (const name of ['r', 'r0']) expectPlane(name, slab);
    expect(view.depth).toBe(slab);
    // b. 後から足すノード。
    selected = cloud.map((c) => ({ dataset: 0, name: c.name, points: 10 }));
    update();
    await resolveAll();
    expectPlane('r1', slab);
    // c. 選び直しの引数に奥行きを渡さない(LOD は奥行きで絞らない)。
    expect(select.mock.lastCall).toHaveLength(5);
    // d. 視点が動いたスラブで書き直す。
    const moved: DepthSlab = { ...slab, origin: [1010, 2000, 60] };
    view.setDepth(moved);
    for (const name of ['r', 'r0', 'r1']) expectPlane(name, moved);
    // e. 切る。
    view.setDepth(null);
    expect(view.sharedUniforms.uDepth.value).toBe(false);
    expect(view.depth).toBeNull();
    expect(pointsOf('r').geometry.getAttribute('position')).toBe(position);
  });
});

describe('UT-7532 CloudView.pushDepth・popDepth は描く間だけ奥行きのスラブを替え(null は切らない)、depth の getter と setDepth のスラブは替えない', () => {
  it('a〜d', async () => {
    const nodes: { resolve: (r: Result<DecodedNode>) => void }[] = [];
    const loader: NodeLoader = { loadNode: () => new Promise((resolve) => nodes.push({ resolve })), loadProxy: () => new Promise(() => undefined) };
    const cloud = rows(1);
    const select = vi.fn<LodSelector['select']>(() => ({ selected: [{ dataset: 0, name: 'r', points: 10, priority: 1 }], proxies: [] }));
    const view = new CloudView(new Scene(), loader, { stats: () => undefined, changed: () => undefined }, { selector: { select } });
    view.setDatasets([0]);
    view.addPrepared(0, { rootBox: ROOT_BOX, matrix: MATRIX, tree: new NodeTree({ nodes: cloud, proxies: [] }, null), pointBytes: 24 });
    view.update(new PerspectiveCamera(), 100);
    for (const n of nodes.splice(0)) n.resolve(ok(decoded(10)));
    await flush();
    view.flushUploads();
    const plane = () => (view.root.getObjectByName('0/r') as Points<BufferGeometry, ShaderMaterial>).material.uniforms['uDepthPlane']!.value.toArray() as number[];
    const primary: DepthSlab = { origin: [1000, 2000, 60], dir: [1, 0, 0], near: 1, far: 5 };
    const pane: DepthSlab = { origin: [1000, 2000, 60], dir: [0, 1, 0], near: 2, far: 8 };
    view.setDepth(primary);
    const before = plane();
    // a. 副ペインのスラブへ替える。
    view.pushDepth(pane);
    expect(view.sharedUniforms.uDepthRange.value.toArray()).toEqual([2, 8]);
    depthNodePlane(pane, MATRIX, nodeBox(ROOT_BOX, 'r').min).forEach((v, i) => expect(plane()[i]).toBeCloseTo(v, 9));
    expect(view.depth).toBe(primary);
    // b. 戻す。
    view.popDepth();
    expect(plane()).toEqual(before);
    expect(view.sharedUniforms.uDepth.value).toBe(true);
    expect(view.sharedUniforms.uDepthRange.value.toArray()).toEqual([1, 5]);
    // c. null は描く間だけ切らない。
    view.pushDepth(null);
    expect(view.sharedUniforms.uDepth.value).toBe(false);
    view.popDepth();
    expect(view.sharedUniforms.uDepth.value).toBe(true);
    // d. 空の積みの popDepth は何もしない。setDepth は積みを捨てる。
    view.popDepth();
    expect(view.sharedUniforms.uDepth.value).toBe(true);
    view.pushDepth(pane);
    view.setDepth(null);
    view.popDepth();
    expect(view.sharedUniforms.uDepth.value).toBe(false);
  });
});
