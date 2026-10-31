// renderer/view/cloud-view.ts の点の間隔・共有の uniform・階の範囲の配線(詳細設計 §4.23・§5.14。test-unit/app-floors.yml の UT-762)と、
// 読み込みと GPU へ載せる数・データセットの重みの配線・GPU のメモリ不足(test-unit/app-cloud-lod.yml の UT-966〜UT-969)。
// WebGL を持たない three の Scene と、偽の port の上の実物の ReaderClient で試す。LodSelector は呼ばれた引数を記録する偽物。
import { OrthographicCamera, PerspectiveCamera, Scene, type Points, type ShaderMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { CloudView, gpuOutOfMemory } from '../../../src/renderer/view/cloud-view.ts';
import { datasetWeights, type LodSelector } from '../../../src/renderer/view/lod-selector.ts';
import { controllerHarness } from './view-harness.ts';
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
    view.flushUploads();
    expect([spacing('r'), spacing('r0')]).toEqual([0.5, 0.5]);
    // b. r00 が済む(固定のままでも書き換える)
    reply(requests[2]!.id, data);
    await flush();
    view.flushUploads();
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

const prepared = (names: readonly string[]) => ({ box: { min: [0, 0, 0] as [number, number, number], max: [8, 8, 8] as [number, number, number] }, nodes: names.map((name) => ({ name, points: 1 })), colorDivisor: 1, spacing: 1 });
const NODE_DATA = { points: 1, positions: new Float32Array(3), colors: new Uint8Array(3) };

describe('UT-966 ノードの読み込みは同時に 16 まで、読み込んだノードは描くたびに 20 ずつ描ける印を付け、印の無いノードは描かず数えない', () => {
  it('UT-966 a〜d', async () => {
    const { port, sent, reply } = fakePort();
    const client = new ReaderClient(port);
    const names = ['r', ...Array.from({ length: 29 }, (_, i) => `r${i % 8}${Math.floor(i / 8)}`)];
    const selector: Pick<LodSelector, 'select'> = { select: () => names.map((name) => ({ dataset: 0, name, points: 1, priority: 1 })) };
    const stats: [number, number][] = [];
    let changed = 0;
    const view = new CloudView(new Scene(), () => client, { stats: (d, l) => void stats.push([d, l]), failed: () => undefined, changed: () => void changed++ }, selector);
    view.setSummary(SUMMARY);
    view.addPrepared(0, prepared(names));
    view.setActive(true);
    const camera = new PerspectiveCamera(60, 1, 0.1, 100);
    view.update(camera, 200);
    const requests = () => sent.filter((m): m is RequestMessage<'cloudNode'> => m.t === 'req' && m.op === 'cloudNode');
    // a. 同時に 16
    expect(requests()).toHaveLength(16);
    // b. 16 が済むと残りの 14 を求め、それも済む(まだ描かない)
    for (const r of requests()) reply(r.id, NODE_DATA);
    await flush();
    expect(requests()).toHaveLength(30);
    for (const r of requests().slice(16)) reply(r.id, NODE_DATA);
    await flush();
    expect([view.pendingUploads, stats.at(-1)]).toEqual([30, [0, 0]]);
    // c. 1 回目は 20、残りがあるので次の描画を求める
    changed = 0;
    expect(view.flushUploads()).toBe(20);
    expect([view.pendingUploads, stats.at(-1), changed]).toEqual([10, [20, 0], 1]);
    // d. 2 回目は 10、残りが無いので求めない。3 回目は何もしない
    changed = 0;
    expect([view.flushUploads(), view.flushUploads()]).toEqual([10, 0]);
    expect([view.pendingUploads, stats.at(-1), changed]).toEqual([0, [30, 0], 0]);
  });
});

describe('UT-967 CloudView はデータセットの重みをカメラの位置が変わった選び直しと準備の後に求め直して LodSelector へ渡し、オルソでは null を渡す', () => {
  it('UT-967 a〜e', () => {
    const weights: (ReadonlyMap<number, number> | null)[] = [];
    const selector: Pick<LodSelector, 'select'> = {
      select: (_v, _t, _b, _c = null, _crop = null, w = null) => {
        weights.push(w);
        return [];
      },
    };
    const view = new CloudView(new Scene(), () => null, { stats: () => undefined, failed: () => undefined, changed: () => undefined }, selector);
    const ds = (position: number) => ({ ...SUMMARY.datasets[0]!, position });
    const pano = (dataset: number, position: [number, number, number], hidden = false) => ({ key: `${dataset}/${position[0]}`, dataset, index: 0, name: '0', position, quaternion: [1, 0, 0, 0] as [number, number, number, number], footprint: position, hidden, hasNvr: true, floor: null });
    view.setSummary({ ...SUMMARY, datasets: [ds(0), ds(1)], panoramas: [pano(0, [2, 0, 0]), pano(1, [5, 0, 0]), pano(1, [0.5, 0, 0], true)] });
    view.addPrepared(0, prepared(['r']));
    view.addPrepared(1, prepared(['r']));
    view.setActive(true);
    const camera = new PerspectiveCamera(60, 1, 0.1, 100);
    const expected = (eye: [number, number, number]) => [...datasetWeights(eye, [{ dataset: 0, position: [2, 0, 0] }, { dataset: 1, position: [5, 0, 0] }], [0, 1]).entries()];
    // a. 原点(hidden の地点は数えない)
    view.update(camera, 200);
    expect([...weights[0]!.entries()]).toEqual(expected([0, 0, 0]));
    expect([...weights[0]!.entries()]).toEqual([[0, 50 / 70], [1, 20 / 70]]);
    // b. 向きだけ変えた選び直しは求め直さない(同じもの)
    camera.lookAt(0, 1, 0);
    view.update(camera, 200);
    expect(weights[1]).toBe(weights[0]);
    // c. 位置が変わったら求め直す
    camera.position.set(4, 0, 0);
    view.update(camera, 200);
    expect([...weights[2]!.entries()]).toEqual(expected([4, 0, 0]));
    // d. 準備の後は同じ位置でも求め直す
    view.addPrepared(1, prepared(['r']));
    view.update(camera, 200);
    expect(weights[3]).not.toBe(weights[2]);
    expect([...weights[3]!.entries()]).toEqual(expected([4, 0, 0]));
    // e. オルソは null
    view.update(new OrthographicCamera(-1, 1, 1, -1, -10, 10), 200);
    expect(weights[4]).toBeNull();
  });
});

describe('UT-968 描いた後の GL のエラーが OUT_OF_MEMORY のときだけ GPU のメモリが足りないとみなす', () => {
  it('UT-968', () => {
    const gl = (error: number): Pick<WebGLRenderingContext, 'getError' | 'OUT_OF_MEMORY'> => ({ OUT_OF_MEMORY: 0x0505, getError: () => error });
    expect([0x0505, 0, 0x0500].map((e) => gpuOutOfMemory(gl(e)))).toEqual([true, false, false]);
  });
});

describe('UT-969 WebGL のコンテキストが失われたら上限を 1 段下げて知らせを出し、戻っても上限を変えない', () => {
  it('UT-969 a〜c', () => {
    const h = controllerHarness();
    // a. 既定 8,000,000 から
    h.canvas.dispatchEvent(new Event('webglcontextlost'));
    expect([h.settings.budget(), h.settings.gpuLowered()]).toEqual([4_000_000, 4_000_000]);
    // b. 戻る
    h.canvas.dispatchEvent(new Event('webglcontextrestored'));
    expect([h.settings.budget(), h.settings.gpuLowered()]).toEqual([4_000_000, 4_000_000]);
    // c. 最小 2,000,000 からは下げない
    h.settings.setBudget(2_000_000);
    h.canvas.dispatchEvent(new Event('webglcontextlost'));
    expect([h.settings.budget(), h.settings.gpuLowered()]).toEqual([2_000_000, null]);
  });
});
