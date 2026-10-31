// renderer/view/cloud-view.ts の点の間隔・共有の uniform・階の範囲の配線(詳細設計 §4.23・§5.14。test-unit/app-floors.yml の UT-762)。
// WebGL を持たない three の Scene と、偽の port の上の実物の ReaderClient で試す。LodSelector は呼ばれた引数を記録する偽物。
import { PerspectiveCamera, Scene, type Points, type ShaderMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { CloudView } from '../../../src/renderer/view/cloud-view.ts';
import type { LodSelector } from '../../../src/renderer/view/lod-selector.ts';
import { ReaderClient, type ClientPort } from '../../../src/renderer/services/reader-client.service.ts';
import type { RequestMessage, ToReader } from '../../../src/shared/protocol.ts';
import type { BundleSummary } from '../../../src/shared/summary.ts';

const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
};

function fakePort() {
  const sent: ToReader[] = [];
  let listener: ((event: { data: unknown }) => void) | null = null;
  const port: ClientPort = {
    postMessage: (m) => void sent.push(m),
    addEventListener: ((type: string, l: (event: { data: unknown }) => void) => {
      if (type === 'message') listener = l;
    }) as ClientPort['addEventListener'],
    close: () => undefined,
  };
  const reply = (id: number, value: unknown) => listener?.({ data: { t: 'res', id, ok: true, value } });
  return { port, sent, reply };
}

const SUMMARY: BundleSummary = {
  bundle: { path: '/s.bundle', fileName: 's.bundle', size: 1, serial: '1', siteName: '' },
  datasets: [{ position: 0, folder: 'd', displayName: 'd', panoramaFormat: 'equirect', rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [0, 0, 0], points: 3, hasMap: false, mapFloor: null }],
  panoramas: [],
  floors: [],
  warnings: [],
};

describe('UT-762 描いているノードが変わるたびに点の間隔を求め直して材質の s を書き換え、点の大きさの別と固定の px の変更は共有の uniform だけ書き換え、階の選択は LodSelector と uniform に範囲を渡す', () => {
  it('UT-762 a〜d', async () => {
    const { port, sent, reply } = fakePort();
    const client = new ReaderClient(port);
    const clips: unknown[] = [];
    const selector: Pick<LodSelector, 'select'> = {
      select: (_view, _trees, _budget, clip = null) => {
        clips.push(clip);
        return ['r', 'r0', 'r00'].map((name) => ({ dataset: 0, name, points: 1, priority: 1 }));
      },
    };
    const scene = new Scene();
    const view = new CloudView(scene, () => client, { stats: () => undefined, failed: () => undefined, changed: () => undefined }, selector);
    view.setSummary(SUMMARY);
    view.addPrepared(0, { box: { min: [0, 0, 0], max: [8, 8, 8] }, nodes: ['r', 'r0', 'r00'].map((name) => ({ name, points: 1 })), colorDivisor: 1, spacing: 1 });
    view.setActive(true);
    const camera = new PerspectiveCamera(60, 1, 0.1, 100);
    camera.position.set(4, 4, 20);
    view.update(camera, 200);
    const requests = sent.filter((m): m is RequestMessage<'cloudNode'> => m.t === 'req' && m.op === 'cloudNode');
    expect(requests.map((r) => r.args.node)).toEqual(['r', 'r0', 'r00']);
    const data = { points: 1, positions: new Float32Array(3), colors: new Uint8Array(3) };
    const points = (): Map<string, Points> => {
      const out = new Map<string, Points>();
      scene.traverse((o) => {
        if ((o as Points).isPoints === true) out.set(o.name, o as Points);
      });
      return out;
    };
    const spacing = (name: string) => (points().get(`0/${name}`)!.material as ShaderMaterial).uniforms['uSpacing']!.value as number;
    // a. r・r0 が済む
    reply(requests[0]!.id, data);
    reply(requests[1]!.id, data);
    await flush();
    expect([spacing('r'), spacing('r0')]).toEqual([0.5, 0.5]);
    // b. r00 が済む(固定のままでも書き換える)
    reply(requests[2]!.id, data);
    await flush();
    expect([spacing('r'), spacing('r0'), spacing('r00')]).toEqual([0.25, 0.25, 0.25]);
    // c. 別と固定の px は共有の uniform だけ
    const materials = [...points().values()].map((p) => p.material);
    const calls = clips.length;
    view.setPointSize('adaptive', 4);
    for (const p of points().values()) {
      const u = (p.material as ShaderMaterial).uniforms;
      expect([u['uAdaptive']!.value, u['uFixedPx']!.value]).toEqual([true, 4]);
    }
    expect(clips).toHaveLength(calls);
    expect([...points().values()].map((p) => p.material)).toEqual(materials);
    // d. F2 [3, 6) を選び、続けて全階
    view.setClip({ zMin: 3, zMax: 6 });
    view.update(camera, 200);
    const u = (points().get('0/r')!.material as ShaderMaterial).uniforms;
    expect([u['uClip']!.value, u['uZMin']!.value, u['uZMax']!.value]).toEqual([true, 3, 6]);
    view.setClip(null);
    view.update(camera, 200);
    expect(clips.slice(calls)).toEqual([{ zMin: 3, zMax: 6 }, null]);
    expect(u['uClip']!.value).toBe(false);
    expect(points().size).toBe(3);
  });
});
