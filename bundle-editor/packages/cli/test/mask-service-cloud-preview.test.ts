// mask-service の点群のプレビューの塗り方 cloudPreview(詳細設計 §3.5.2・§4.51。test-unit/app-cloud-process-preview.yml の UT-1065)。
// worker を主スレッドでつなぎ、core の collectCloudPreview に直に通した塗り方と、行の base64 を戻した値を照らす。
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Bundle, collectCloudPreview } from '@bundle-editor/core';
import type { CloudPreviewPaintLine, Volume, VolumePaint } from '@bundle-editor/core/geometry';
import { makeMaskBundle, makeTempDir, type TempDir } from '../../core/test/synth/index.ts';
import { parseServiceLine } from '../src/mask-service/service.ts';
import { cloudPaintLine, MaskServiceWorker, type FromWorker, type ToWorker } from '../src/mask-service/worker.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

let tmp: TempDir;
let bundlePath: string;
beforeAll(async () => {
  tmp = await makeTempDir('be-mask-cloud-preview-');
  bundlePath = await tmp.write('site.bundle', (await makeMaskBundle()).bytes);
});
afterAll(async () => {
  await tmp.dispose();
});

/** サイト座標の柱(合成 bundle K の d0 の点はサイトの x −1〜15・y −5〜11)。 */
const vol = (id: string, pointCloud: Volume['pointCloud'], points: readonly (readonly [number, number])[]): Volume => ({
  id,
  name: id,
  shape: { type: 'polygon', points: points.map((p) => [p[0], p[1]] as const) },
  zBottom: -5,
  zTop: 11,
  pointCloud,
  panorama: { method: 'none' },
});
const SQUARE = [
  [5, -1],
  [12, -1],
  [12, 6],
  [5, 6],
] as const;
const BOWTIE = [
  [0, 0],
  [1, 1],
  [1, 0],
  [0, 1],
] as const;

function connect() {
  const received: FromWorker[] = [];
  let listener: ((m: ToWorker) => void) | null = null;
  new MaskServiceWorker({ postMessage: (m) => received.push(m), onMessage: (l) => (listener = l) }, { bundlePath, role: 'urgent' });
  const run = async (id: number, args: unknown): Promise<FromWorker> => {
    listener!({ t: 'run', id, op: 'cloudPreview', args });
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      const res = received.find((m) => m.t === 'res' && m.id === id);
      if (res !== undefined) return res;
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    throw new Error('応答が無い');
  };
  return { run };
}

const bytesOf = (a: Float64Array | Uint32Array): Buffer => Buffer.from(a.buffer, a.byteOffset, a.byteLength);

describe('UT-1065 cloudPreview は正規化できないボリュームを invalid に分け、残りを collectCloudPreview に通した塗り方を行の形(表は base64)で返す', () => {
  it('UT-1065 1. 行の形の変換は、べた塗りが色・ぼかすとモザイクが格子と表のバイト列、切り取りは出さない', () => {
    const grid = { size: 0.1, bx: 0, by: 0, bz: 0, nx: 1, ny: 1, nz: 2 };
    const table = { capacity: 2, keys: new Float64Array([1, -1]), colors: new Uint32Array([0x010203, 0]) };
    const voxel: VolumePaint = { kind: 'voxel', grid, table };
    expect([cloudPaintLine('c', null), cloudPaintLine('f', { kind: 'color', rgb: [1, 2, 3] }), cloudPaintLine('v', voxel)]).toEqual([
      [],
      [{ id: 'f', kind: 'color', rgb: [1, 2, 3] }],
      [{ id: 'v', kind: 'voxel', grid, capacity: 2, keys: bytesOf(table.keys).toString('base64'), colors: bytesOf(table.colors).toString('base64') }],
    ]);
  });

  it('UT-1065 2. worker の応答は core の塗り方と一致し、自己交差のボリュームは invalid', async () => {
    const volumes = [vol('b', { method: 'blur', strengthCm: 30 }, SQUARE), vol('x', { method: 'mosaic', strengthCm: 30 }, BOWTIE), vol('a', { method: 'fill', fillColor: 'average' }, SQUARE)];
    const w = connect();
    const res = await w.run(1, { volumes: volumes.map((volume) => ({ id: volume.id, volume })) });
    expect(res).toMatchObject({ t: 'res', id: 1, ok: true });
    const value = (res as unknown as { value: { paints: CloudPreviewPaintLine[]; invalid: string[] } }).value;
    expect(value.invalid).toEqual(['x']);
    const bundle = await Bundle.open(bundlePath);
    try {
      const expected = await collectCloudPreview(bundle, [volumes[0]!, volumes[2]!]);
      expect(value.paints).toEqual(expected.flatMap((p) => cloudPaintLine(p.id, p.paint)));
      expect(value.paints.map((p) => [p.id, p.kind])).toEqual([
        ['b', 'voxel'],
        ['a', 'color'],
      ]);
    } finally {
      await bundle.close();
    }
  });

  it('UT-1065 3. 行の op として cloudPreview を受ける', () => {
    expect(parseServiceLine(JSON.stringify({ t: 'req', id: 4, op: 'cloudPreview', args: { volumes: [] } }))).toEqual({ id: 4, op: 'cloudPreview', args: { volumes: [] } });
  });
});
