// CloudView のドールハウスと点の大きさの方式(詳細設計 §12.12.2・§12.13)。WebGL を持たない three の Scene の上で試す。
import { BufferGeometry, PerspectiveCamera, Points, Scene, type ShaderMaterial } from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { AffineMatrix12 } from '../../../src/shared/bridge-api.ts';
import { ok, type Result } from '../../../src/shared/result.ts';
import { CloudView, type NodeLoader } from '../../../src/renderer/view/cloud-view.ts';
import type { LodSelector } from '../../../src/renderer/view/lod-selector.ts';
import type { DecodedNode } from '../../../src/renderer/view/node-decode.ts';
import { NodeTree } from '../../../src/renderer/view/node-tree.ts';

const MATRIX: AffineMatrix12 = [1, 0, 0, 10, 0, 1, 0, 20, 0, 0, 1, 0];
const ROOT_BOX = { min: [0, 0, 0], max: [8, 8, 8] } as const;
const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

describe('UT-1068 ノードを足すと法線の属性を置き、setDollhouse は点の配列と選択を作り直さずに共有の値だけを替える', () => {
  it('a〜d', async () => {
    const normals = new Int8Array([0, 0, 127, 127, 0, 0]);
    const data: Record<string, DecodedNode> = {
      r: { points: 2, positions: new Float32Array(6), colors: new Uint8Array(6), normals },
      r0: { points: 2, positions: new Float32Array(6), colors: new Uint8Array(6), normals: null },
    };
    const pending: { name: string; resolve: (r: Result<DecodedNode>) => void }[] = [];
    const loader: NodeLoader = { loadNode: (_d, name) => new Promise((resolve) => pending.push({ name, resolve })), loadProxy: () => new Promise(() => undefined) };
    const cloud = [
      { name: 'r', points: 2, offset: 0, size: 10 },
      { name: 'r0', points: 2, offset: 10, size: 10 },
    ];
    const select = vi.fn<LodSelector['select']>(() => ({ selected: cloud.map((c) => ({ dataset: 0, name: c.name, points: 2, priority: 1 })), proxies: [] }));
    const changed = vi.fn();
    const view = new CloudView(new Scene(), loader, { stats: () => undefined, changed }, { selector: { select } });
    view.setDatasets([0]);
    view.addPrepared(0, { rootBox: ROOT_BOX, matrix: MATRIX, tree: new NodeTree({ nodes: cloud, proxies: [] }, null), pointBytes: 26 });
    view.update(new PerspectiveCamera(), 100);
    for (const p of pending.splice(0)) p.resolve(ok(data[p.name]!));
    await flush();
    view.flushUploads();
    const pointsOf = (name: string) => view.root.getObjectByName(`0/${name}`) as Points<BufferGeometry, ShaderMaterial>;
    // a. 法線を持つノード。
    const n = pointsOf('r').geometry.getAttribute('normal');
    expect(n.array).toBe(normals);
    expect(n.normalized).toBe(true);
    expect(pointsOf('r').material.uniforms['uNormals']!.value).toBe(true);
    // b. 法線の無いノード。
    expect(pointsOf('r0').geometry.getAttribute('normal')).toBeUndefined();
    expect(pointsOf('r0').material.uniforms['uNormals']!.value).toBe(false);
    // c. setDollhouse は共有の値だけ。
    const geometry = pointsOf('r').geometry;
    const selects = select.mock.calls.length;
    view.setDollhouse(true);
    expect(view.sharedUniforms.uDollhouse.value).toBe(true);
    expect(view.dollhouse).toBe(true);
    view.setDollhouse(false);
    expect(view.sharedUniforms.uDollhouse.value).toBe(false);
    expect(pointsOf('r').geometry).toBe(geometry);
    expect(select.mock.calls.length).toBe(selects);
    // d. cullNodes が法線を添える。
    pointsOf('r').visible = true;
    pointsOf('r0').visible = true;
    const nodes = view.cullNodes();
    expect(nodes.map((x) => x.normals)).toEqual([normals, null]);
    expect(nodes[0]!.transform[12]).toBe(10);
  });
});

describe('UT-1073 CloudView が方式と描く面の高さを書く', () => {
  it('b・c', () => {
    const view = new CloudView(new Scene(), { loadNode: () => new Promise(() => undefined), loadProxy: () => new Promise(() => undefined) }, { stats: () => undefined, changed: () => undefined });
    view.setPointSizeMode('attenuated', 0.7);
    expect(view.sharedUniforms.uAttenuated.value).toBe(true);
    expect(view.sharedUniforms.uAttenuatedSize.value).toBeCloseTo(0.7 / 23, 12);
    view.setPointSizeMode('fixed', 0.7);
    expect(view.sharedUniforms.uAttenuated.value).toBe(false);
    view.syncViewport(600);
    expect(view.sharedUniforms.uViewportHeight.value).toBe(600);
    view.syncViewport(0);
    expect(view.sharedUniforms.uViewportHeight.value).toBe(1);
  });
});
