// renderer/view/cloud-view.ts の点の間隔・共有の uniform の配線(詳細設計 §4.23・§5.14。test-unit/app-floors.yml の UT-762)と、
// 読み込みと GPU へ載せる数・データセットの重みの配線・GPU のメモリ不足(test-unit/app-cloud-lod.yml の UT-966〜UT-969)。
// 点群を消したデータセットの外し方(詳細設計 §4.45。test-unit/app-cloud-dataset-visibility.yml の UT-998〜UT-1003)。
// 点の色の選び方とデータセットの色の当て方(詳細設計 §4.48。test-unit/app-cloud-color-mode.yml の UT-1033〜UT-1035)。
// 点群のプレビューの当て方(詳細設計 §4.53。test-unit/app-cloud-process-preview.yml の UT-1075)。
// WebGL を持たない three の Scene と、偽の port の上の実物の ReaderClient で試す。LodSelector は呼ばれた引数を記録する偽物。
import { BufferAttribute, Color, OrthographicCamera, PerspectiveCamera, Scene, type Group, type Points, type ShaderMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { CloudPreviewJudge } from '@bundle-editor/core/geometry';
import { CloudView, gpuOutOfMemory } from '../../../src/renderer/view/cloud-view.ts';
import { datasetWeights, LodSelector, OVERLAP_DATASET_WEIGHT_MAX, type LodTree } from '../../../src/renderer/view/lod-selector.ts';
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
  bundle: { path: '/s.bundle', fileName: 's.bundle', size: 1, serial: '1', siteName: '', kind: 'bundle' },
  datasets: [{ position: 0, folder: 'd', displayName: 'd', panoramaFormat: 'equirect', rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [0, 0, 0], points: 3, hasMap: false, mapFloor: null }],
  panoramas: [],
  floors: [],
  warnings: [],
};

describe('UT-762 描いているノードが変わるたびに点の間隔を求め直して材質の s を書き換え、点の大きさの別と固定の px の変更は共有の uniform だけ書き換え、階の選択ではノードを選び直さない', () => {
  it('UT-762 a〜d', async () => {
    const { port, sent, reply } = fakePort();
    const client = new ReaderClient(port);
    let calls = 0;
    const selector: Pick<LodSelector, 'select'> = {
      select: () => {
        calls++;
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
    const data = { points: 1, positions: new Float32Array(3), colors: new Uint8Array(3), overlapGeneration: 0, overlapMarks: null };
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
    const callsBefore = calls;
    view.setPointSize('attenuated', 4);
    for (const p of points().values()) {
      const u = (p.material as ShaderMaterial).uniforms;
      expect([u['uAttenuated']!.value, u['uFixedPx']!.value]).toEqual([true, 4]);
    }
    expect(calls).toBe(callsBefore);
    expect([...points().values()].map((p) => p.material)).toEqual(materials);
    // d. 階の選択の口を持たず、階の範囲の uniform も無い(読み込み済みのノードはそのまま)
    expect('setClip' in view).toBe(false);
    const u = (points().get('0/r')!.material as ShaderMaterial).uniforms;
    for (const name of ['uClip', 'uZMin', 'uZMax']) expect(name in u).toBe(false);
    expect(points().size).toBe(3);
  });
});

const prepared = (names: readonly string[]) => ({ box: { min: [0, 0, 0] as [number, number, number], max: [8, 8, 8] as [number, number, number] }, nodes: names.map((name) => ({ name, points: 1 })), colorDivisor: 1, spacing: 1 });
const NODE_DATA = { points: 1, positions: new Float32Array(3), colors: new Uint8Array(3), overlapGeneration: 0, overlapMarks: null };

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
      select: (_v, _t, _b, _crop = null, w = null) => {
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
    const expected = (eye: [number, number, number]) => [...datasetWeights(eye, [{ dataset: 0, position: [2, 0, 0] }, { dataset: 1, position: [5, 0, 0] }], [0, 1], 150).entries()];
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

// ---- 点群を消したデータセット(UT-998〜UT-1003) ----

/** 位置 0〜n-1 のデータセット(x 方向に dx ずつずらす)と、各データセットの地点 1 つ。 */
function summaryN(n: number, dx = 0): BundleSummary {
  const ds = (position: number) => ({ ...SUMMARY.datasets[0]!, position, folder: `d${position}`, translation: [position * dx, 0, 0] as [number, number, number] });
  const pano = (dataset: number) => ({ key: `${dataset}/p`, dataset, index: 0, name: 'p', position: [dataset + 1, 0, 0] as [number, number, number], quaternion: [1, 0, 0, 0] as [number, number, number, number], footprint: [dataset + 1, 0, 0] as [number, number, number], hidden: false, hasNvr: true, floor: null });
  return { ...SUMMARY, datasets: Array.from({ length: n }, (_, i) => ds(i)), panoramas: Array.from({ length: n }, (_, i) => pano(i)) };
}

/** 渡された木ごとに根 'r' だけを選ぶ偽物(呼ばれた木のデータセット・上限・重みを記録する)。 */
function rootSelector() {
  const calls: { datasets: number[]; budget: number; weights: ReadonlyMap<number, number> | null; limits: unknown }[] = [];
  const selector: Pick<LodSelector, 'select'> = {
    select: (_v, trees: readonly LodTree[], budget, _crop = null, weights = null, limits) => {
      calls.push({ datasets: trees.map((t) => t.dataset), budget, weights, limits });
      return trees.map((t) => ({ dataset: t.dataset, name: 'r', points: 1, priority: 1 }));
    },
  };
  return { selector, calls };
}

/** n 個のデータセットの根を読み込み、描ける印まで付けた CloudView。 */
async function loadedRoots(n: number, dx = 0, budget = 8_000_000) {
  const { port, sent, reply } = fakePort();
  const client = new ReaderClient(port);
  const { selector, calls } = rootSelector();
  const stats: [number, number][] = [];
  const scene = new Scene();
  const view = new CloudView(scene, () => client, { stats: (d, l) => void stats.push([d, l]), failed: () => undefined, changed: () => undefined }, selector);
  view.setSummary(summaryN(n, dx));
  for (let i = 0; i < n; i++) view.addPrepared(i, prepared(['r']));
  view.setBudget(budget);
  view.setActive(true);
  const camera = new PerspectiveCamera(60, 1, 0.1, 100);
  camera.position.set(4, 4, 20);
  const requests = () => sent.filter((m): m is RequestMessage<'cloudNode'> => m.t === 'req' && m.op === 'cloudNode');
  view.update(camera, 200);
  for (const r of requests()) reply(r.id, { ...NODE_DATA, positions: new Float32Array([0, 0, 0]) });
  await flush();
  view.flushUploads();
  const nodes = (): Map<string, Points> => {
    const out = new Map<string, Points>();
    scene.traverse((o) => {
      if ((o as Points).isPoints === true) out.set(o.name, o as Points);
    });
    return out;
  };
  const groups = () => view.root.children as Group[];
  const drawn = () => [...nodes().entries()].filter(([, p]) => p.visible && (p.parent as Group).visible).map(([k]) => k).sort();
  return { view, camera, calls, stats, requests, reply, nodes, groups, drawn };
}

describe('UT-998 消したデータセットの木は LodSelector に渡さず(上限はそのまま)、データセットの重みも出しているデータセットだけで求め、実物の LodSelector の選ぶノードに消したデータセットが無い', () => {
  it('UT-998 1・2 偽の LodSelector', async () => {
    const h = await loadedRoots(3);
    const base = h.calls.length;
    const eye: [number, number, number] = [4, 4, 20];
    const spots = [0, 1, 2].map((d) => ({ dataset: d, position: [d + 1, 0, 0] as [number, number, number] }));
    // 1. 1 を消して選び直す(同じカメラの位置でも重みは求め直す)
    h.view.setHidden(new Set([1]));
    h.view.update(h.camera, 200);
    const c1 = h.calls[base]!;
    expect([c1.datasets, c1.budget]).toEqual([[0, 2], 8_000_000]);
    expect([...c1.weights!.entries()]).toEqual([...datasetWeights(eye, spots, [0, 2], 150).entries()]);
    // 2. 出し直すと 3 つとも渡す
    h.view.setHidden(new Set());
    h.view.update(h.camera, 200);
    const c2 = h.calls[base + 1]!;
    expect(c2.datasets).toEqual([0, 1, 2]);
    expect([...c2.weights!.keys()]).toEqual([0, 1, 2]);
  });

  it('UT-998 3 実物の LodSelector が選んで頼むノードのデータセット', () => {
    const { port, sent } = fakePort();
    const client = new ReaderClient(port);
    const view = new CloudView(new Scene(), () => client, { stats: () => undefined, failed: () => undefined, changed: () => undefined }, new LodSelector());
    view.setSummary(summaryN(3));
    for (let i = 0; i < 3; i++) view.addPrepared(i, prepared(['r', 'r0', 'r1']));
    view.setActive(true);
    const camera = new PerspectiveCamera(60, 1, 0.1, 100);
    camera.position.set(4, 4, 10);
    const asked = () => new Set(sent.filter((m): m is RequestMessage<'cloudNode'> => m.t === 'req' && m.op === 'cloudNode').map((r) => `${r.args.dataset}/${r.args.node}`));
    view.setHidden(new Set([0, 2]));
    view.update(camera, 200);
    expect(asked()).toEqual(new Set(['1/r', '1/r0', '1/r1']));
    view.setHidden(new Set([1]));
    view.update(camera, 200);
    expect(asked()).toEqual(new Set(['1/r', '1/r0', '1/r1', '0/r', '0/r0', '0/r1', '2/r', '2/r0', '2/r1']));
  });
});

describe('UT-999 消したデータセットは Group ごと隠して点数から外し、読み込み済みのノードは捨てず、出し直すと読み込み直さずにすぐ描く', () => {
  it('UT-999 1〜3', async () => {
    const h = await loadedRoots(2);
    expect(h.drawn()).toEqual(['0/r', '1/r']);
    expect(h.stats.at(-1)).toEqual([2, 0]);
    const asked = h.requests().length;
    const node1 = h.nodes().get('1/r')!;
    // 1. 消した時点で(選び直しを待たずに)隠し、点数を出し直す
    h.view.setHidden(new Set([1]));
    expect(h.groups().map((g) => g.visible)).toEqual([true, false]);
    expect(h.drawn()).toEqual(['0/r']);
    expect(h.stats.at(-1)).toEqual([1, 0]);
    // 2. 選び直してもノードは残る(同じ Points が Group の下にあり、頼み直さない)
    h.view.update(h.camera, 200);
    expect([h.nodes().get('1/r'), node1.visible, h.requests().length]).toEqual([node1, false, asked]);
    expect(h.stats.at(-1)).toEqual([1, 0]);
    // 3. 出し直すと最初の選び直しで頼まずに描く
    h.view.setHidden(new Set());
    h.view.update(h.camera, 200);
    expect([h.drawn(), h.requests().length, h.view.pendingUploads]).toEqual([['0/r', '1/r'], asked, 0]);
    expect(h.stats.at(-1)).toEqual([2, 0]);
  });
});

describe('UT-1000 床の点の候補(pickNodes)に消したデータセットのノードを入れない', () => {
  it('UT-1000 1・2', async () => {
    const h = await loadedRoots(3, 100);
    const datasets = () => h.view.pickNodes().map((p) => p.matrix.elements[12]! / 100);
    expect(datasets()).toEqual([0, 1, 2]);
    // 1. 消した時点で外す
    h.view.setHidden(new Set([0, 2]));
    expect(datasets()).toEqual([1]);
    h.view.update(h.camera, 200);
    expect(datasets()).toEqual([1]);
    // 2. 出し直すと戻る
    h.view.setHidden(new Set([2]));
    h.view.update(h.camera, 200);
    expect(datasets()).toEqual([0, 1]);
  });
});

describe('UT-1001 点の強調は消したデータセットのノードを判定に送らず、強調済みなら元の色へ戻す', () => {
  it('UT-1001 1・2', async () => {
    const h = await loadedRoots(2, 100);
    const asked: number[] = [];
    const request = (_p: Float32Array, _min: unknown, _r: readonly number[], translation: readonly number[]) => {
      asked.push(translation[0]! / 100);
      return Promise.resolve(new Uint8Array([1]));
    };
    const original = (k: string) => h.nodes().get(k)!.userData['originalColor'] as BufferAttribute | undefined;
    // 1. 両方を強調する
    h.view.highlight(request);
    await flush();
    expect(asked).toEqual([0, 1]);
    const before1 = original('1/r')!;
    expect([original('0/r') instanceof BufferAttribute, before1 instanceof BufferAttribute]).toEqual([true, true]);
    // 2. 1 を消して強調し直すと、0 だけ送り、1 は元の色へ戻す
    asked.length = 0;
    h.view.setHidden(new Set([1]));
    h.view.highlight(request);
    await flush();
    expect(asked).toEqual([0]);
    expect([original('1/r'), h.nodes().get('1/r')!.geometry.getAttribute('color')]).toEqual([undefined, before1]);
    expect(original('0/r')).toBeInstanceOf(BufferAttribute);
  });
});

describe('UT-1002 消した時点でそのデータセットの読み込みを取り消し、消す前に届いて載せる列に待っているノードには描ける印を付けても描かない', () => {
  it('UT-1002 1・2', async () => {
    const { port, sent, reply } = fakePort();
    const client = new ReaderClient(port);
    const { selector } = rootSelector();
    const stats: [number, number][] = [];
    const scene = new Scene();
    const view = new CloudView(scene, () => client, { stats: (d, l) => void stats.push([d, l]), failed: () => undefined, changed: () => undefined }, selector);
    view.setSummary(summaryN(3));
    for (let i = 0; i < 3; i++) view.addPrepared(i, prepared(['r']));
    view.setActive(true);
    const camera = new PerspectiveCamera(60, 1, 0.1, 100);
    view.update(camera, 200);
    const requests = sent.filter((m): m is RequestMessage<'cloudNode'> => m.t === 'req' && m.op === 'cloudNode');
    expect(stats.at(-1)).toEqual([0, 3]);
    // 1. 0 と 1 が届いて載せる列に待つ間に 1・2 を消す(2 は読み込み中で取り消す)
    reply(requests[0]!.id, NODE_DATA);
    reply(requests[1]!.id, NODE_DATA);
    await flush();
    view.setHidden(new Set([1, 2]));
    expect(stats.at(-1)).toEqual([0, 0]);
    reply(requests[2]!.id, NODE_DATA);
    await flush();
    expect(stats.at(-1)![1]).toBe(0);
    // 2. 描ける印は 0 と 1 に付けるが、描くのは 0 だけ。2 は控えに入らない
    expect(view.flushUploads()).toBe(2);
    const visible = new Map<string, boolean>();
    scene.traverse((o) => {
      if ((o as Points).isPoints === true) visible.set(o.name, o.visible);
    });
    expect([...visible.entries()].sort()).toEqual([['0/r', true], ['1/r', false]]);
    expect(stats.at(-1)).toEqual([1, 0]);
  });
});

describe('UT-1003 消したデータセットのノードは選ばれないので、控えの点が上限の 2 倍を超えたらほかの選ばれていないノードと同じく古い順に捨て、超えなければ残す', () => {
  it('UT-1003 1・2', async () => {
    // 1. 上限 1(2 倍は 2)で 3 点を控えている: 1 を消すと選ばれない 1/r を捨てる
    const a = await loadedRoots(3, 0, 1);
    const n1 = a.nodes().get('1/r')!;
    a.view.setHidden(new Set([1]));
    a.view.update(a.camera, 200);
    expect([...a.nodes().keys()].sort()).toEqual(['0/r', '2/r']);
    expect(n1.parent).toBeNull();
    // 出し直すと読み込み直す
    const asked = a.requests().length;
    a.view.setHidden(new Set());
    a.view.update(a.camera, 200);
    expect(a.requests().slice(asked).map((r) => `${r.args.dataset}/${r.args.node}`)).toEqual(['1/r']);
    // 2. 上限 2(2 倍は 4)なら 2 つ消しても捨てない
    const b = await loadedRoots(3, 0, 2);
    b.view.setHidden(new Set([0, 1]));
    b.view.update(b.camera, 200);
    expect([...b.nodes().keys()].sort()).toEqual(['0/r', '1/r', '2/r']);
    expect(b.drawn()).toEqual(['2/r']);
  });
});

// ---- 点の色の選び方とデータセットの色(UT-1033〜UT-1035) ----

const datasetColorOf = (p: Points): number[] => ((p.material as ShaderMaterial).uniforms['uDatasetColor']!.value as Color).toArray();
const rgbOf = (hex: string): number[] => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255);

describe('UT-1033 setColorMode は共有の uColorMode だけを書き換え、選び直さず、読み込み直さず、材質を作り直さない', () => {
  it('UT-1033', async () => {
    const h = await loadedRoots(2);
    const calls = h.calls.length;
    const asked = h.requests().length;
    const materials = [...h.nodes().values()].map((p) => p.material);
    const modes = () => [...h.nodes().values()].map((p) => (p.material as ShaderMaterial).uniforms['uColorMode']!.value as number);
    expect(modes()).toEqual([0, 0]);
    h.view.setColorMode('dataset');
    expect(modes()).toEqual([1, 1]);
    expect(h.view.sharedUniforms.uColorMode.value).toBe(1);
    h.view.setColorMode('rgb');
    expect(modes()).toEqual([0, 0]);
    expect([h.calls.length, h.requests().length, h.view.pendingUploads]).toEqual([calls, asked, 0]);
    expect([...h.nodes().values()].map((p) => p.material)).toEqual(materials);
  });
});

describe('UT-1034 setDatasetColors は色の替わったデータセットの材質の uDatasetColor だけを書き換え、ノードを読み直さず、作る材質には今の表の色(表に無い位置は既定の色)を当てる', () => {
  it('UT-1034 1・2 読み込み済みの材質', async () => {
    const h = await loadedRoots(3);
    h.view.setDatasetColors(new Map([[0, '#112233'], [1, '#445566'], [2, '#778899']]));
    const calls = h.calls.length;
    const asked = h.requests().length;
    const before = new Map([...h.nodes().entries()].map(([k, p]) => [k, { material: p.material, geometry: p.geometry, color: (p.material as ShaderMaterial).uniforms['uDatasetColor']!.value as Color }]));
    expect([...h.nodes().entries()].map(([k, p]) => [k, datasetColorOf(p)])).toEqual([['0/r', rgbOf('#112233')], ['1/r', rgbOf('#445566')], ['2/r', rgbOf('#778899')]]);
    // 1. 1 の色だけを替える
    h.view.setDatasetColors(new Map([[0, '#112233'], [1, '#ff0000'], [2, '#778899']]));
    expect([...h.nodes().entries()].map(([k, p]) => [k, datasetColorOf(p)])).toEqual([['0/r', rgbOf('#112233')], ['1/r', [1, 0, 0]], ['2/r', rgbOf('#778899')]]);
    // 2. 読み込み直し・選び直し・材質と geometry の作り直しが無い
    expect([h.calls.length, h.requests().length, h.view.pendingUploads]).toEqual([calls, asked, 0]);
    for (const [k, p] of h.nodes()) {
      const b = before.get(k)!;
      expect([p.material, p.geometry, (p.material as ShaderMaterial).uniforms['uDatasetColor']!.value]).toEqual([b.material, b.geometry, b.color]);
    }
  });

  it('UT-1034 3 読み込んで作る材質', async () => {
    const { port, sent, reply } = fakePort();
    const client = new ReaderClient(port);
    const { selector } = rootSelector();
    const scene = new Scene();
    const view = new CloudView(scene, () => client, { stats: () => undefined, failed: () => undefined, changed: () => undefined }, selector);
    view.setSummary(summaryN(2));
    view.setDatasetColors(new Map([[0, '#112233']]));
    for (let i = 0; i < 2; i++) view.addPrepared(i, prepared(['r']));
    view.setActive(true);
    view.update(new PerspectiveCamera(60, 1, 0.1, 100), 200);
    for (const r of sent.filter((m): m is RequestMessage<'cloudNode'> => m.t === 'req' && m.op === 'cloudNode')) reply(r.id, NODE_DATA);
    await flush();
    const colors = new Map<string, number[]>();
    scene.traverse((o) => {
      if ((o as Points).isPoints === true) colors.set(o.name, datasetColorOf(o as Points));
    });
    expect([...colors.entries()]).toEqual([['0/r', rgbOf('#112233')], ['1/r', rgbOf('#d55e00')]]);
  });
});

describe('UT-1035 点の強調は強調の点を 1・ほかを 0 にした aHighlight を足し、元の色へ戻すときに外す', () => {
  it('UT-1035', async () => {
    const h = await loadedRoots(1);
    const node = h.nodes().get('0/r')!;
    node.geometry.setAttribute('position', new BufferAttribute(new Float32Array(9), 3));
    node.geometry.setAttribute('color', new BufferAttribute(new Uint8Array(9), 3, true));
    expect(node.geometry.getAttribute('aHighlight')).toBeUndefined();
    h.view.highlight(() => Promise.resolve(new Uint8Array([0, 1, 0])));
    await flush();
    const mark = node.geometry.getAttribute('aHighlight') as BufferAttribute;
    expect([mark.itemSize, [...(mark.array as Float32Array)]]).toEqual([1, [0, 1, 0]]);
    h.view.highlight(null);
    expect(node.geometry.getAttribute('aHighlight')).toBeUndefined();
  });
});

describe('UT-1075 点群のプレビューは描いているノードの色を差し替え用に作って印 aPreview を付け(元の配列は残す)、強調を止め、描くときに当て、null で元へ戻す', () => {
  /** サイトの x 0〜2 を切り取り・2〜4 を赤で塗る判定(y・z は 0〜2)と、どれとも交わらない判定。 */
  const box = (x0: number, x1: number) => {
    const polygon = [
      [x0, 0],
      [x1, 0],
      [x1, 2],
      [x0, 2],
    ] as const;
    const b = { min: [x0, 0, 0] as [number, number, number], max: [x1, 2, 2] as [number, number, number] };
    return { polygon, zBottom: 0, zTop: 2, box: b, sphere: { center: [0, 0, 0] as [number, number, number], radius: 1 }, panorama: { method: 'none' as const, strengthDeg: 1, fillColor: '#808080' } };
  };
  const judgeOf = (x0: number): CloudPreviewJudge =>
    new CloudPreviewJudge(
      [
        { id: 'c', name: 'c', pointCloud: { method: 'cut', strengthCm: 5, fillColor: '#808080' }, ...box(x0, x0 + 2) },
        { id: 'f', name: 'f', pointCloud: { method: 'fill', strengthCm: 5, fillColor: '#ff0000' }, ...box(x0 + 2, x0 + 4) },
      ],
      [null, { kind: 'color', rgb: [255, 0, 0] }],
    );
  const shape = (n: Points) => [n.geometry.getAttribute('color') instanceof BufferAttribute ? Array.from((n.geometry.getAttribute('color') as BufferAttribute).array as ArrayLike<number>) : null, n.geometry.getAttribute('aPreview') === undefined ? null : [...((n.geometry.getAttribute('aPreview') as BufferAttribute).array as Float32Array)]];
  const setNode = (n: Points) => {
    n.geometry.setAttribute('position', new BufferAttribute(new Float32Array([1, 1, 1, 3, 1, 1, 7, 7, 7]), 3));
    const original = new BufferAttribute(new Uint8Array([255, 255, 255, 0, 0, 255, 0, 255, 0]), 3, true);
    n.geometry.setAttribute('color', original);
    return original;
  };

  it('UT-1075 1. 当てる・同じ世代は作り直さない・交わらない判定は元へ・null で元へ', async () => {
    const h = await loadedRoots(1);
    const node = h.nodes().get('0/r')!;
    const original = setNode(node);
    h.view.setCloudPreview(judgeOf(0));
    expect(shape(node)).toEqual([[1, 1, 1, 1, 0, 0, 0, 1, 0], [2, 1, 0]]);
    expect(node.userData['previewOriginalColor']).toBe(original);
    const applied = node.geometry.getAttribute('color');
    h.view.update(h.camera, 200);
    expect(node.geometry.getAttribute('color')).toBe(applied);
    h.view.setCloudPreview(judgeOf(100));
    expect([node.geometry.getAttribute('color'), node.geometry.getAttribute('aPreview'), node.userData['previewOriginalColor']]).toEqual([original, undefined, undefined]);
    h.view.setCloudPreview(judgeOf(0));
    h.view.setCloudPreview(null);
    expect([node.geometry.getAttribute('color'), node.geometry.getAttribute('aPreview'), node.userData['previewGeneration']]).toEqual([original, undefined, undefined]);
  });

  it('UT-1075 2. 当てる前に強調を外して元の色から作り、当てている間の強調の要求は判定へ送らない', async () => {
    const h = await loadedRoots(1);
    const node = h.nodes().get('0/r')!;
    const original = setNode(node);
    h.view.highlight(() => Promise.resolve(new Uint8Array([1, 1, 1])));
    await flush();
    expect(node.geometry.getAttribute('aHighlight')).toBeDefined();
    h.view.setCloudPreview(judgeOf(0));
    expect(node.geometry.getAttribute('aHighlight')).toBeUndefined();
    expect(shape(node)).toEqual([[1, 1, 1, 1, 0, 0, 0, 1, 0], [2, 1, 0]]);
    let asked = 0;
    h.view.highlight(() => {
      asked++;
      return Promise.resolve(new Uint8Array([1, 1, 1]));
    });
    await flush();
    expect([asked, node.geometry.getAttribute('aHighlight')]).toEqual([0, undefined]);
    h.view.setCloudPreview(null);
    expect(node.geometry.getAttribute('color')).toBe(original);
  });

  it('UT-1075 3. 描いていないノードは描くときに当てる(消したデータセットを出し直した選び直し)', async () => {
    const h = await loadedRoots(2);
    for (const n of h.nodes().values()) setNode(n);
    h.view.setHidden(new Set([1]));
    h.view.update(h.camera, 200);
    h.view.setCloudPreview(judgeOf(0));
    expect([shape(h.nodes().get('0/r')!)[1], shape(h.nodes().get('1/r')!)[1]]).toEqual([[2, 1, 0], null]);
    h.view.setHidden(new Set());
    h.view.update(h.camera, 200);
    expect(shape(h.nodes().get('1/r')!)[1]).toEqual([2, 1, 0]);
  });
});

describe('UT-1530 setQuality の値は次の選び直しで select と datasetWeights の半径へ渡り、範囲を変えると同じカメラの位置でも重みを求め直す', () => {
  it('UT-1530 a〜c', async () => {
    const h = await loadedRoots(2);
    const spots = [0, 1].map((d) => ({ dataset: d, position: [d + 1, 0, 0] as [number, number, number] }));
    const base = h.calls.length;
    // a. 既定はバランスの値
    h.view.update(h.camera, 200);
    expect(h.calls[base]!.limits).toEqual({ range: 150, maxDepth: 8, minNodePixels: 50 });
    const before = h.calls[base]!.weights;
    // b. 範囲を変える: 地点はカメラ (4, 4, 20) から 20 m 超で、範囲 20 では 1 つも数えないが、距離 10 m 超なので重みは同じ値でも作り直す
    h.view.setQuality({ range: 20, maxDepth: 3, minNodePixels: 0 });
    expect(h.calls.length).toBe(base + 1);
    h.view.update(h.camera, 200);
    const c = h.calls[base + 1]!;
    expect(c.limits).toEqual({ range: 20, maxDepth: 3, minNodePixels: 0 });
    expect(c.weights).not.toBe(before);
    expect([...c.weights!.entries()]).toEqual([...datasetWeights([4, 4, 20], spots, [0, 1], 20).entries()]);
    // c. 範囲が同じ値の設定では求め直さない
    h.view.setQuality({ range: 20, maxDepth: 4, minNodePixels: 10 });
    h.view.update(h.camera, 200);
    expect(h.calls[base + 2]!.weights).toBe(c.weights);
  });
});

describe('UT-1939 withPlainNodes は描けるノードを見せ、強調の色を外して draw を呼び、元へ戻す', () => {
  it('UT-1939 見え方と色の差し替えと復元', async () => {
    const { port, sent, reply } = fakePort();
    const client = new ReaderClient(port);
    const selector: Pick<LodSelector, 'select'> = { select: () => [{ dataset: 0, name: 'r', points: 1, priority: 1 }] };
    const scene = new Scene();
    const view = new CloudView(scene, () => client, { stats: () => undefined, failed: () => undefined, changed: () => undefined }, selector);
    view.setSummary(SUMMARY);
    view.addPrepared(0, { box: { min: [0, 0, 0], max: [8, 8, 8] }, nodes: [{ name: 'r', points: 1 }], spacing: 1, scale: [1, 1, 1], offset: [0, 0, 0] } as never);
    view.setActive(true);
    expect(view.settled).toBe(true);
    const camera = new PerspectiveCamera(60, 1, 0.1, 100);
    camera.position.set(4, 4, 20);
    camera.lookAt(4, 4, 4);
    camera.updateMatrixWorld();
    view.update(camera, 100);
    expect(view.settled).toBe(false);
    for (let i = 0; i < 20 && sent.length === 0; i++) await Promise.resolve();
    const req = sent.find((m): m is RequestMessage => m.t === 'req' && m.op === 'cloudNode')!;
    reply(req.id, { offset: [0, 0, 0], pointCount: 1, position: new Float32Array(3), color: new Uint8Array(3) });
    for (let i = 0; i < 50; i++) await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
    view.flushUploads();
    expect(view.settled).toBe(true);
    let found: Points | null = null;
    view.root.traverse((o) => {
      if (o.type === 'Points') found = o as Points;
    });
    const p = found as unknown as Points;
    const original = p.geometry.getAttribute('color');
    const painted = new BufferAttribute(new Uint8Array(3), 3, true);
    const mark = new BufferAttribute(new Uint8Array(1), 1);
    p.userData['originalColor'] = original;
    p.geometry.setAttribute('color', painted);
    p.geometry.setAttribute('aHighlight', mark);
    p.visible = false;
    const seen: unknown[] = [];
    view.withPlainNodes(() => seen.push(p.visible, p.geometry.getAttribute('color') === original, p.geometry.getAttribute('aHighlight')));
    expect(seen).toEqual([true, true, undefined]);
    expect([p.visible, p.geometry.getAttribute('color') === painted, p.geometry.getAttribute('aHighlight') === mark]).toEqual([false, true, true]);
    view.setHidden(new Set([0]));
    view.withPlainNodes(() => seen.push(p.visible));
    expect(seen[seen.length - 1]).toBe(false);
    expect(() =>
      view.withPlainNodes(() => {
        throw new Error('x');
      }),
    ).toThrow('x');
    expect(p.visible).toBe(false);
  });
});

describe('UT-2058 CloudView は重なりの整理が ON の間だけ、データセットの重みに上限を付ける', () => {
  it('UT-2058 OFF は上限なし、ON は OVERLAP_DATASET_WEIGHT_MAX。切り替えると同じカメラの位置でも求め直す', async () => {
    const h = await loadedRoots(3);
    const eye: [number, number, number] = [1, 0, 0.5];
    h.camera.position.set(...eye);
    const spots = [0, 1, 2].map((d) => ({ dataset: d, position: [d + 1, 0, 0] as [number, number, number] }));
    const weightsNow = () => {
      h.view.update(h.camera, 200);
      return [...h.calls.at(-1)!.weights!.entries()];
    };
    const plain = (max: number) => [...datasetWeights(eye, spots, [0, 1, 2], 150, max).entries()];
    expect(plain(OVERLAP_DATASET_WEIGHT_MAX)).not.toEqual(plain(Infinity));
    expect(weightsNow()).toEqual(plain(Infinity));
    h.view.setOverlapEnabled(true);
    expect(weightsNow()).toEqual(plain(OVERLAP_DATASET_WEIGHT_MAX));
    h.view.setOverlapEnabled(false);
    expect(weightsNow()).toEqual(plain(Infinity));
  });
});
