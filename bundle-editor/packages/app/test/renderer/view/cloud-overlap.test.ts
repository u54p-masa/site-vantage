// renderer/view/cloud-overlap.ts・cloud-material.ts・cloud-view.ts・point-pick.ts の重なりの整理(詳細設計 §4.73。test-unit/app-cloud-overlap-winner.yml の UT-1880〜UT-1882)。
import { Matrix4, NearestFilter, PerspectiveCamera, RedFormat, Scene, UnsignedByteType, type Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { CLOUD_VERTEX_SHADER, createCloudMaterial, createSharedUniforms } from '../../../src/renderer/view/cloud-material.ts';
import { OVERLAP_GLSL, createOverlapTexture, overlapKeeps, type OverlapData } from '../../../src/renderer/view/cloud-overlap.ts';
import { CloudView } from '../../../src/renderer/view/cloud-view.ts';
import { pickFloorPoint, type PickNode } from '../../../src/renderer/view/point-pick.ts';
import type { LodSelector } from '../../../src/renderer/view/lod-selector.ts';
import { ReaderClient, type ClientPort } from '../../../src/renderer/services/reader-client.service.ts';
import type { ToReader } from '../../../src/shared/protocol.ts';
import type { BundleSummary } from '../../../src/shared/summary.ts';

const grid = { origin: [0, 0, 0] as const, interval: 1, dims: [2, 1, 1] as const };
const data: OverlapData = { grid, winners: Uint8Array.from([0, 3]) };

describe('UT-1880 overlapKeeps は範囲の外・勝者なし・自分が勝者なら真、ほかは偽で、pickFloorPoint は偽の点を拾わない', () => {
  it('UT-1880 引き方', () => {
    expect(overlapKeeps(data, 0, 0.5, 0.5, 0.5)).toBe(true);
    expect(overlapKeeps(data, 2, 1.5, 0.5, 0.5)).toBe(true);
    expect(overlapKeeps(data, 0, 1.5, 0.5, 0.5)).toBe(false);
    expect(overlapKeeps(data, 3, 1.5, 0.5, 0.5)).toBe(false);
    expect(overlapKeeps(data, 0, 5, 0.5, 0.5)).toBe(true);
  });
  it('UT-1880 拾わない', () => {
    const camera = new PerspectiveCamera(60, 1, 0.01, 1000);
    camera.position.set(0, 0, 10);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();
    const near = [0, 0, 5];
    const far = [0, 0, 0];
    const node = (keep: PickNode['keep']): PickNode => ({ box: { min: [-1, -1, -1], max: [1, 1, 6] }, offset: [0, 0, 0], matrix: new Matrix4(), positions: Float32Array.from([...near, ...far]), keep });
    const center: [number, number] = [50, 50];
    expect(pickFloorPoint([node(null)], camera, center, 100, 100)).toEqual([0, 0, 5]);
    expect(pickFloorPoint([node((_x, _y, z) => z < 1)], camera, center, 100, 100)).toEqual([0, 0, 0]);
    expect(pickFloorPoint([node(() => false)], camera, center, 100, 100)).toBeNull();
  });
});

describe('UT-1881 頂点シェーダは uOverlapOn のときだけ勝者でない点を切り取り、テクスチャは R8・NEAREST', () => {
  it('UT-1881 原文', () => {
    expect(CLOUD_VERTEX_SHADER).toContain(OVERLAP_GLSL);
    expect(CLOUD_VERTEX_SHADER).toContain('if (overlapDrops(world.xyz)) outside = true;');
    for (const line of [
      'if (!uOverlapOn) return false;',
      'ivec3 c = ivec3(floor((world - uOverlapOrigin) / uOverlapInterval));',
      'if (any(lessThan(c, ivec3(0))) || any(greaterThanEqual(c, uOverlapDims))) return false;',
      'int winner = int(texelFetch(uOverlapGrid, c, 0).r * 255.0 + 0.5);',
      'return winner != 0 && winner != uOverlapSelf;',
    ]) expect(OVERLAP_GLSL).toContain(line);
  });
  it('UT-1881 テクスチャ', () => {
    const t = createOverlapTexture({ grid: { origin: [0, 0, 0], interval: 1, dims: [3, 2, 1] }, winners: new Uint8Array(6) });
    expect([t.format, t.type, t.minFilter, t.magFilter, t.generateMipmaps, t.unpackAlignment, t.image.width, t.image.height, t.image.depth]).toEqual([RedFormat, UnsignedByteType, NearestFilter, NearestFilter, false, 1, 3, 2, 1]);
    t.dispose();
  });
  it('UT-1881 uniform の既定と材質の自分の番号', () => {
    const shared = createSharedUniforms();
    expect(new Set(Object.keys(shared).filter((k) => k.startsWith('uOverlap')))).toEqual(new Set(['uOverlapOn', 'uOverlapGrid', 'uOverlapOrigin', 'uOverlapInterval', 'uOverlapDims']));
    expect([shared.uOverlapOn.value, shared.uOverlapGrid.value]).toEqual([false, null]);
    const m = createCloudMaterial(shared, 1, [0, 0, 0], 4);
    expect(m.uniforms['uOverlapSelf']!.value).toBe(5);
    for (const k of ['uOverlapOn', 'uOverlapGrid', 'uOverlapOrigin', 'uOverlapInterval', 'uOverlapDims']) expect(m.uniforms[k]).toBe(shared[k]);
  });
});

const summary = {
  bundle: { path: '/s.bundle', fileName: 's.bundle', size: 1, serial: '1', siteName: '' },
  datasets: [{ position: 0, folder: 'a', displayName: 'a', panoramaFormat: 'equirect', rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [0, 0, 0], points: 1, hasMap: false, mapFloor: null }],
  panoramas: [],
  floors: [],
  warnings: [],
} as unknown as BundleSummary;

function view(): CloudView {
  return new CloudView(new Scene(), () => null, { stats: () => undefined, failed: () => undefined, changed: () => undefined });
}

describe('UT-1882 CloudView は ON かつ格子があるときだけ当て、大きさが同じならテクスチャを使い回し、reset で捨てる', () => {
  it('UT-1882 uniform の切り替え', () => {
    const v = view();
    const u = v.sharedUniforms;
    v.setOverlapEnabled(true);
    expect(u.uOverlapOn.value).toBe(false);
    v.setOverlapData(data);
    expect(u.uOverlapOn.value).toBe(true);
    expect(u.uOverlapInterval.value).toBe(1);
    expect((u.uOverlapDims.value as Vector3).toArray()).toEqual([2, 1, 1]);
    expect((u.uOverlapOrigin.value as Vector3).toArray()).toEqual([0, 0, 0]);
    v.setOverlapEnabled(false);
    expect(u.uOverlapOn.value).toBe(false);
    const off = view();
    off.setOverlapData(data);
    expect(off.sharedUniforms.uOverlapOn.value).toBe(false);
  });
  it('UT-1882 同じ大きさは使い回し、違えば作り直す。reset で外す', () => {
    const v = view();
    v.setOverlapEnabled(true);
    const u = v.sharedUniforms;
    v.setOverlapData(data);
    const first = u.uOverlapGrid.value!;
    const dispose = vi.spyOn(first, 'dispose');
    const version = first.version;
    const next = Uint8Array.from([1, 1]);
    v.setOverlapData({ grid, winners: next });
    expect(u.uOverlapGrid.value).toBe(first);
    expect(first.image.data).toBe(next);
    expect(first.version).toBe(version + 1);
    expect(dispose).not.toHaveBeenCalled();
    v.setOverlapData({ grid: { ...grid, dims: [1, 2, 1] }, winners: next });
    expect(u.uOverlapGrid.value).not.toBe(first);
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(first.image.data).toBe(next);
    const second = u.uOverlapGrid.value!;
    const disposeSecond = vi.spyOn(second, 'dispose');
    v.reset();
    expect([u.uOverlapGrid.value, u.uOverlapOn.value]).toEqual([null, false]);
    expect(disposeSecond).toHaveBeenCalledTimes(1);
  });
  it('UT-1882 pickNodes は ON で格子があるときだけ keep を添え、自分のデータセットで判定する', async () => {
    const sent: ToReader[] = [];
    let listener: ((event: { data: unknown }) => void) | null = null;
    const port: ClientPort = {
      postMessage: (m) => void sent.push(m),
      addEventListener: ((type: string, l: (event: { data: unknown }) => void) => {
        if (type === 'message') listener = l;
      }) as ClientPort['addEventListener'],
      close: () => undefined,
    };
    const client = new ReaderClient(port);
    const selector: Pick<LodSelector, 'select'> = { select: () => [{ dataset: 0, name: 'r', points: 1, priority: 1 }] };
    const v = new CloudView(new Scene(), () => client, { stats: () => undefined, failed: () => undefined, changed: () => undefined }, selector);
    v.setSummary(summary);
    v.addPrepared(0, { box: { min: [0, 0, 0], max: [2, 2, 2] }, nodes: [{ name: 'r', points: 1 }], colorDivisor: 1, spacing: 1 });
    v.setActive(true);
    const camera = new PerspectiveCamera(60, 1, 0.1, 100);
    camera.position.set(1, 1, 20);
    v.update(camera, 200);
    const req = sent.find((m) => m.t === 'req' && m.op === 'cloudNode')!;
    (listener as unknown as (event: { data: unknown }) => void)({ data: { t: 'res', id: req.id, ok: true, value: { points: 1, positions: new Float32Array(3), colors: new Uint8Array(3) } } });
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
    v.flushUploads();
    v.update(camera, 200);
    expect(v.pickNodes().map((n) => n.keep ?? null)).toEqual([null]);
    v.setOverlapEnabled(true);
    expect(v.pickNodes().map((n) => n.keep ?? null)).toEqual([null]);
    v.setOverlapData({ grid, winners: Uint8Array.from([1, 2]) });
    const keep = v.pickNodes()[0]!.keep!;
    expect(keep(0.5, 0, 0)).toBe(true);
    expect(keep(1.5, 0, 0)).toBe(false);
    v.setOverlapEnabled(false);
    expect(v.pickNodes().map((n) => n.keep ?? null)).toEqual([null]);
  });
});
