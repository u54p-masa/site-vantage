// CloudView の天井の高さ(詳細設計 §12.5・§12.6)。WebGL を持たない three の Scene の上で試す(cloud-view.test.ts が 50KB を超えるので分ける)。
import { BufferGeometry, PerspectiveCamera, Points, Scene, type ShaderMaterial } from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { AffineMatrix12 } from '../../../src/shared/bridge-api.ts';
import { nodeBox } from '../../../src/shared/node-box.ts';
import { ok, type Result } from '../../../src/shared/result.ts';
import { nodeCeilingPlane } from '../../../src/renderer/view/ceiling.ts';
import { CloudView, type NodeLoader } from '../../../src/renderer/view/cloud-view.ts';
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

describe('UT-1028 setCeiling は全ノードの係数を書き、足したノードにも書き、点の配列を作り直さない', () => {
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
    const planeOf = (name: string) => pointsOf(name).material.uniforms['uCeilingPlane']!.value.toArray() as number[];
    const expectPlane = (name: string, height: number) => nodeCeilingPlane(MATRIX, nodeBox(ROOT_BOX, name).min, height).forEach((v, i) => expect(planeOf(name)[i]).toBeCloseTo(v, 9));
    const position = pointsOf('r').geometry.getAttribute('position');

    // a. 高さ 5。
    view.setCeiling(5);
    expect(view.sharedUniforms.uCeiling.value).toBe(true);
    for (const name of ['r', 'r0']) expectPlane(name, 5);
    update();
    expect(select.mock.lastCall![4]).toBe(5);
    // b. 後から足すノード。
    selected = cloud.map((c) => ({ dataset: 0, name: c.name, points: 10 }));
    update();
    await resolveAll();
    expectPlane('r1', 5);
    // c. カメラを動かして選び直しても係数は変わらない。
    const before = planeOf('r');
    camera.position.set(100, 50, 20);
    update();
    expect(planeOf('r')).toEqual(before);
    // d. 切る。
    view.setCeiling(null);
    expect(view.sharedUniforms.uCeiling.value).toBe(false);
    update();
    expect(select.mock.lastCall![4]).toBeNull();
    expect(pointsOf('r').geometry.getAttribute('position')).toBe(position);
  });
});
