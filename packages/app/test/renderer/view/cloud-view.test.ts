// CloudView(詳細設計 §5.5・§5.7、機能設計 §4.6.2・§4.7)。WebGL を持たない three の Scene の上で試す。
import { BufferGeometry, Group, PerspectiveCamera, Points, Scene, Matrix4, OrthographicCamera, type ShaderMaterial } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { err, ok, type Result } from '../../../src/shared/result.ts';
import { IVION_CAPABILITIES, type AffineMatrix12, type CloudReadNodeRequest, type CloudReadRequest, type DatasetOpened, type SiteVantageBridge } from '../../../src/shared/bridge-api.ts';
import { BridgeService } from '../../../src/renderer/services/bridge.service.ts';
import { NodeDecoderService, type DecoderWorker } from '../../../src/renderer/services/node-decoder.service.ts';
import { NoticeService } from '../../../src/renderer/services/notice.service.ts';
import { SiteService, type SiteViewPort } from '../../../src/renderer/services/site.service.ts';
import { CloudView, type CloudStats, type NodeLoader } from '../../../src/renderer/view/cloud-view.ts';
import type { CropBox } from '../../../src/shared/crop.ts';
import { nodeBox } from '../../../src/shared/node-box.ts';
import { cropNodeMatrix } from '../../../src/renderer/view/crop-box.ts';
import { MAX_NODE_LOADS, MAX_NODE_UPLOADS, NODE_RETRY_AFTER_MS } from '../../../src/renderer/view/constants.ts';
import { LodSelector, type LodTree } from '../../../src/renderer/view/lod-selector.ts';
import { handleWorkerRequest, type DecodedNode, type WorkerGeneration, type WorkerRequest } from '../../../src/renderer/view/node-decode.ts';
import { NodeTree } from '../../../src/renderer/view/node-tree.ts';
import type { HierarchyChunk } from '../../../src/shared/potree-hierarchy.ts';

const IDENTITY: AffineMatrix12 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const ROOT_BOX = { min: [0, 0, 0], max: [8, 8, 8] } as const;
const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

const decoded = (points: number): DecodedNode => ({ points, positions: new Float32Array(points * 3), colors: new Uint8Array(points * 3) });

function deferredLoader() {
  type Node = { dataset: number; name: string; signal: AbortSignal; resolve: (r: Result<DecodedNode>) => void; plan: Parameters<NodeLoader['loadNode']>[2] };
  type Proxy = { name: string; signal: AbortSignal; resolve: (r: Result<{ cloud: HierarchyChunk; visibility: HierarchyChunk | null }>) => void };
  const nodes: Node[] = [];
  const proxies: Proxy[] = [];
  const loader: NodeLoader = {
    loadNode: (dataset, name, plan, signal) => new Promise((resolve) => nodes.push({ dataset, name, signal, resolve, plan })),
    loadProxy: (_d, name, _p, signal) => new Promise((resolve) => proxies.push({ name, signal, resolve })),
  };
  return { loader, nodes, proxies };
}

/** 選ぶノードを固定する選択。 */
function fixedSelector(result: { selected: { dataset: number; name: string; points: number }[]; proxies?: { dataset: number; name: string }[] }): Pick<LodSelector, 'select'> {
  return { select: () => ({ selected: result.selected.map((s) => ({ ...s, priority: 1 })), proxies: result.proxies ?? [] }) };
}

function harness(chunk: HierarchyChunk, selector: Pick<LodSelector, 'select'>, options: { now?: () => number; inFlightBytes?: number; retainedBytes?: number; visibility?: HierarchyChunk; datasets?: readonly number[]; pointBytes?: number } = {}) {
  const { loader, nodes, proxies } = deferredLoader();
  const stats: CloudStats[] = [];
  const scene = new Scene();
  const view = new CloudView(scene, loader, { stats: (s) => stats.push(s), changed: () => undefined }, { selector, now: options.now, inFlightBytes: options.inFlightBytes, retainedBytes: options.retainedBytes });
  const datasets = options.datasets ?? [0];
  view.setDatasets(datasets);
  const tree = new NodeTree(chunk, options.visibility ?? null);
  for (const d of datasets) view.addPrepared(d, { rootBox: ROOT_BOX, matrix: IDENTITY, tree, pointBytes: options.pointBytes ?? 24 });
  const camera = new PerspectiveCamera();
  return { view, nodes, proxies, stats, tree, camera, update: () => view.update(camera, 100), last: () => stats[stats.length - 1]! };
}

const rows = (n: number, points = 10) => Array.from({ length: n }, (_, i) => ({ name: i === 0 ? 'r' : `r${i - 1}`, points, offset: i * 10, size: 10 }));

describe('CloudView の読み込み', () => {
  it('32 本で止め、部分可視のノードは 2 本に数える', () => {
    const cloud = rows(8).concat(Array.from({ length: 60 }, (_, i) => ({ name: `r0${(i % 8).toString()}${Math.floor(i / 8)}`, points: 10, offset: 0, size: 10 })));
    const h = harness({ nodes: cloud, proxies: [] }, fixedSelector({ selected: cloud.map((c) => ({ dataset: 0, name: c.name, points: 10 })) }));
    h.update();
    expect(h.nodes.length).toBe(MAX_NODE_LOADS);

    const partial = rows(20);
    const vis = partial.map((c) => ({ ...c, visibility: 0, size: 1 }));
    const p = harness({ nodes: partial, proxies: [] }, fixedSelector({ selected: partial.map((c) => ({ dataset: 0, name: c.name, points: 10 })) }), { visibility: { nodes: vis, proxies: [] } });
    p.update();
    expect(p.nodes.length).toBe(MAX_NODE_LOADS / 2);
  });

  it('選ばれなくなった読み込みは取り消し、結果を捨てて予算を返す', async () => {
    let selected = [{ dataset: 0, name: 'r', points: 10 }];
    const h = harness({ nodes: rows(1), proxies: [] }, { select: () => ({ selected: selected.map((s) => ({ ...s, priority: 1 })), proxies: [] }) });
    h.update();
    expect(h.view.inFlightBytes).toBeGreaterThan(0);
    selected = [];
    h.update();
    expect(h.nodes[0]!.signal.aborted).toBe(true);
    h.nodes[0]!.resolve(ok(decoded(10)));
    await flush();
    expect(h.view.pendingUploads).toBe(0);
    expect(h.view.inFlightBytes).toBe(0);
  });

  it('予算を超える読み込みは出さず、返ったら出す', async () => {
    const cloud = rows(2);
    const h = harness({ nodes: cloud, proxies: [] }, fixedSelector({ selected: cloud.map((c) => ({ dataset: 0, name: c.name, points: 10 })) }), { inFlightBytes: 10 + 240 + 150 });
    h.update();
    expect(h.nodes.length).toBe(1);
    h.nodes[0]!.resolve(err('network'));
    await flush();
    expect(h.nodes.length).toBe(2);
  });

  it('載せる列を抜けるまで予約を持ち、1 描画 20 ノードずつ見せる', async () => {
    const cloud = rows(8).concat(Array.from({ length: 22 }, (_, i) => ({ name: `r0${i % 8}${Math.floor(i / 8)}`, points: 10, offset: 0, size: 10 })));
    const h = harness({ nodes: cloud, proxies: [] }, fixedSelector({ selected: cloud.map((c) => ({ dataset: 0, name: c.name, points: 10 })) }));
    h.update();
    for (const n of h.nodes) n.resolve(ok(decoded(10)));
    await flush();
    expect(h.view.pendingUploads).toBe(30);
    expect(h.view.inFlightBytes).toBe(30 * (10 + 240 + 150));
    expect(h.view.flushUploads()).toBe(MAX_NODE_UPLOADS);
    expect(h.view.pendingUploads).toBe(10);
    expect(h.last().drawn).toBe(200);
    h.view.flushUploads();
    expect(h.view.inFlightBytes).toBe(0);
  });

  it('Points をノードの箱の最小の角(r7)に置き、Group に行列を当てる(頂点へ焼き込まない)', async () => {
    const h = harness({ nodes: [{ name: 'r', points: 2, offset: 0, size: 1 }, { name: 'r7', points: 2, offset: 1, size: 1 }], proxies: [] }, fixedSelector({ selected: [{ dataset: 0, name: 'r7', points: 2 }] }));
    h.view.addPrepared(0, { rootBox: ROOT_BOX, matrix: [1, 0, 0, 100, 0, 1, 0, 200, 0, 0, 1, 300], tree: h.tree, pointBytes: 24 });
    h.update();
    h.nodes[0]!.resolve(ok(decoded(2)));
    await flush();
    h.view.flushUploads();
    const group = h.view.root.children[0]!;
    const points = group.children[0] as Points;
    expect(points.position.toArray()).toEqual([4, 4, 4]);
    expect(group.matrixAutoUpdate).toBe(false);
    expect(group.matrix.elements[12]).toBe(100);
    expect(h.view.bounds()).toEqual({ min: [100, 200, 300], max: [108, 208, 308] });
  });
});

describe('CloudView の世代', () => {
  it('データセットを消すと読み込みを取り消し、古い結果を捨て、登録待ちも捨てる', async () => {
    const cloud = rows(2);
    const h = harness({ nodes: cloud, proxies: [] }, fixedSelector({ selected: cloud.map((c) => ({ dataset: 0, name: c.name, points: 10 })) }));
    h.update();
    h.nodes[0]!.resolve(ok(decoded(10)));
    await flush();
    expect(h.view.pendingUploads).toBe(1);
    h.view.setHidden(new Set([0]));
    expect(h.view.pendingUploads).toBe(0);
    expect(h.nodes[1]!.signal.aborted).toBe(true);
    h.nodes[1]!.resolve(ok(decoded(10)));
    await flush();
    expect(h.view.pendingUploads).toBe(0);
    expect(h.view.inFlightBytes).toBe(0);
    expect(h.view.root.children[0]!.children.length).toBe(0);
  });

  it('読み込み済みのノードは消しても捨てず、出し直すと描く', async () => {
    const h = harness({ nodes: rows(1), proxies: [] }, fixedSelector({ selected: [{ dataset: 0, name: 'r', points: 10 }] }));
    h.update();
    h.nodes[0]!.resolve(ok(decoded(10)));
    await flush();
    h.view.flushUploads();
    h.view.setHidden(new Set([0]));
    expect(h.last().drawn).toBe(0);
    expect(h.view.root.children[0]!.children.length).toBe(1);
    h.view.setHidden(new Set());
    h.update();
    expect(h.last().drawn).toBe(10);
    expect(h.nodes.length).toBe(1);
  });

  it('サイトを閉じると全部捨て、後から届いた結果は捨てる', async () => {
    const h = harness({ nodes: rows(2), proxies: [] }, fixedSelector({ selected: [{ dataset: 0, name: 'r', points: 10 }, { dataset: 0, name: 'r0', points: 10 }] }));
    h.update();
    h.nodes[0]!.resolve(ok(decoded(10)));
    await flush();
    h.view.setDatasets([]);
    h.nodes[1]!.resolve(ok(decoded(10)));
    await flush();
    expect(h.view.pendingUploads).toBe(0);
    expect(h.view.inFlightBytes).toBe(0);
    expect(h.view.root.children.length).toBe(0);
  });
});

describe('CloudView の失敗', () => {
  it('ノードの失敗は読めた点を残し、30 秒は読み直さず、手動の再試行で読み直す', async () => {
    let now = 0;
    const h = harness({ nodes: rows(2), proxies: [] }, fixedSelector({ selected: [{ dataset: 0, name: 'r', points: 10 }, { dataset: 0, name: 'r0', points: 10 }] }), { now: () => now });
    h.update();
    h.nodes[0]!.resolve(ok(decoded(10)));
    h.nodes[1]!.resolve(err('server'));
    await flush();
    h.view.flushUploads();
    expect(h.last()).toMatchObject({ drawn: 10, failed: 1, failedKind: 'server' });
    h.update();
    expect(h.nodes.length).toBe(2);
    now = NODE_RETRY_AFTER_MS;
    h.update();
    expect(h.nodes.length).toBe(3);
    h.nodes[2]!.resolve(err('server'));
    await flush();
    h.view.retryFailed();
    expect(h.last().failed).toBe(0);
    h.update();
    expect(h.nodes.length).toBe(4);
    h.nodes[3]!.resolve(ok(decoded(10)));
    await flush();
    expect(h.last().failed).toBe(0);
    expect(h.last().failedKind).toBeNull();
  });

  it('aborted は失敗に数えない。busy は画面に出さず少し止める', async () => {
    let now = 0;
    const h = harness({ nodes: rows(2), proxies: [] }, fixedSelector({ selected: [{ dataset: 0, name: 'r', points: 10 }] }), { now: () => now });
    h.update();
    h.nodes[0]!.resolve(err('busy'));
    await flush();
    expect(h.last().failed).toBe(0);
    expect(h.nodes.length).toBe(1);
    now = 1000;
    h.update();
    expect(h.nodes.length).toBe(2);
    h.nodes[1]!.resolve(err('aborted'));
    await flush();
    expect(h.last().failed).toBe(0);
  });

  it('全不可視は読まず、可視性の木に無いノードは invalid の失敗', () => {
    const cloud = rows(2);
    const h = harness({ nodes: cloud, proxies: [] }, fixedSelector({ selected: [{ dataset: 0, name: 'r', points: 0 }, { dataset: 0, name: 'r0', points: 10 }] }), { visibility: { nodes: [{ ...cloud[0]!, visibility: 2 }], proxies: [] } });
    h.update();
    expect(h.nodes.length).toBe(0);
    expect(h.last()).toMatchObject({ failed: 1, failedKind: 'invalid' });
  });

  it('loader の拒否は invalid', async () => {
    const stats: CloudStats[] = [];
    const view = new CloudView(new Scene(), { loadNode: () => Promise.reject(new Error('x')), loadProxy: () => Promise.reject(new Error('x')) }, { stats: (s) => stats.push(s), changed: () => undefined }, { selector: fixedSelector({ selected: [{ dataset: 0, name: 'r', points: 1 }] }) });
    view.setDatasets([0]);
    view.addPrepared(0, { rootBox: ROOT_BOX, matrix: IDENTITY, tree: new NodeTree({ nodes: rows(1, 1), proxies: [] }, null), pointBytes: 24 });
    view.update(new PerspectiveCamera(), 100);
    await flush();
    expect(stats[stats.length - 1]).toMatchObject({ failed: 1, failedKind: 'invalid' });
  });
});

describe('CloudView の proxy', () => {
  it('選択が当たった proxy を読み、木を広げ、点数に数えない', async () => {
    const h = harness({ nodes: [{ name: 'r', points: 1, offset: 0, size: 1 }], proxies: [{ name: 'r0', offset: 100, size: 22 }] }, fixedSelector({ selected: [], proxies: [{ dataset: 0, name: 'r0' }] }));
    h.update();
    expect(h.proxies.length).toBe(1);
    expect(h.view.inFlightBytes).toBe(44);
    h.proxies[0]!.resolve(ok({ cloud: { nodes: [{ name: 'r0', points: 9, offset: 1, size: 1 }], proxies: [] }, visibility: null }));
    await flush();
    expect(h.tree.nodes.get('r0')).toMatchObject({ proxy: false, points: 9 });
    expect(h.view.inFlightBytes).toBe(0);
  });

  it('proxy の失敗は件数に数え、世代違いは木へ入れない', async () => {
    const h = harness({ nodes: [], proxies: [{ name: 'r', offset: 0, size: 22 }] }, fixedSelector({ selected: [], proxies: [{ dataset: 0, name: 'r' }] }));
    h.update();
    h.proxies[0]!.resolve(err('network'));
    await flush();
    expect(h.last().failed).toBe(1);
    const g = harness({ nodes: [], proxies: [{ name: 'r', offset: 0, size: 22 }] }, fixedSelector({ selected: [], proxies: [{ dataset: 0, name: 'r' }] }));
    g.update();
    g.view.setHidden(new Set([0]));
    g.proxies[0]!.resolve(ok({ cloud: { nodes: [{ name: 'r', points: 9, offset: 1, size: 1 }], proxies: [] }, visibility: null }));
    await flush();
    expect(g.tree.nodes.get('r')!.proxy).toBe(true);
  });
});

describe('CloudView の保持の予算', () => {
  it('選択していないノードを古い順に捨て、それでも超えるなら新しい読み込みを止める', async () => {
    let selected = [{ dataset: 0, name: 'r', points: 10 }];
    const cloud = rows(3);
    const h = harness({ nodes: cloud, proxies: [] }, { select: () => ({ selected: selected.map((s) => ({ ...s, priority: 1 })), proxies: [] }) }, { retainedBytes: 3 * 128 + 600 });
    h.update();
    h.nodes[0]!.resolve(ok(decoded(10)));
    await flush();
    h.view.flushUploads();
    // r0 の見積もり 300 を足しても 600 に収まる。
    selected = [{ dataset: 0, name: 'r0', points: 10 }];
    h.update();
    h.nodes[1]!.resolve(ok(decoded(10)));
    await flush();
    h.view.flushUploads();
    // r を選択から外した状態で r1 を読む: 古い r を捨てて入れる。
    selected = [{ dataset: 0, name: 'r0', points: 10 }, { dataset: 0, name: 'r1', points: 10 }];
    h.update();
    expect(h.nodes.length).toBe(3);
    expect(h.view.root.children[0]!.children.map((c) => c.name)).toEqual(['0/r0']);
    h.nodes[2]!.resolve(ok(decoded(10)));
    await flush();
    h.view.flushUploads();
    // 選んでいる 2 つで 600。次のノードの分は捨てられないので止める。
    selected = [{ dataset: 0, name: 'r0', points: 10 }, { dataset: 0, name: 'r1', points: 10 }, { dataset: 0, name: 'r', points: 10 }];
    h.update();
    expect(h.nodes.length).toBe(3);
    expect(h.last().drawn).toBe(20);
  });
});

describe('UT-376 保持の合計・捨てたノードの数・予約できずに待った回数を読み取りの口で返す', () => {
  it('保持は載せたノードと木のバイト、捨てたノードは累計で数える', async () => {
    let selected = [{ dataset: 0, name: 'r', points: 10 }];
    const h = harness({ nodes: rows(3), proxies: [] }, { select: () => ({ selected: selected.map((s) => ({ ...s, priority: 1 })), proxies: [] }) }, { retainedBytes: 3 * 128 + 600 });
    expect([h.view.retainedBytes, h.view.evictedNodes, h.view.deferredRequests]).toEqual([3 * 128, 0, 0]);
    h.update();
    h.nodes[0]!.resolve(ok(decoded(10)));
    await flush();
    h.view.flushUploads();
    expect(h.view.retainedBytes).toBe(3 * 128 + 300);
    selected = [{ dataset: 0, name: 'r0', points: 10 }];
    h.update();
    h.nodes[1]!.resolve(ok(decoded(10)));
    await flush();
    h.view.flushUploads();
    expect([h.view.retainedBytes, h.view.evictedNodes]).toEqual([3 * 128 + 600, 0]);
    // r1 を入れるために選択外の r を捨てる。
    selected = [{ dataset: 0, name: 'r0', points: 10 }, { dataset: 0, name: 'r1', points: 10 }];
    h.update();
    expect([h.view.retainedBytes, h.view.evictedNodes]).toEqual([3 * 128 + 300, 1]);
  });

  it('予約できずに要求を出さなかった回数を数え、予約できた要求は数えない', () => {
    // 1 ノードの見積もりは 10 + 240 + 150 = 400。2 つ目は予約できない。
    const cloud = rows(2);
    const h = harness({ nodes: cloud, proxies: [] }, fixedSelector({ selected: cloud.map((c) => ({ dataset: 0, name: c.name, points: 10 })) }), { inFlightBytes: 500 });
    h.update();
    expect([h.nodes.length, h.view.inFlightBytes, h.view.deferredRequests]).toEqual([1, 400, 1]);
    h.update();
    expect([h.nodes.length, h.view.deferredRequests]).toEqual([1, 2]);
  });
});

describe('LodSelector', () => {
  function cam(position: [number, number, number]): PerspectiveCamera {
    const c = new PerspectiveCamera(90, 1, 0.01, 1000);
    c.up.set(0, 0, 1);
    c.position.set(...position);
    c.lookAt(position[0] + 1, position[1], position[2]);
    c.updateMatrixWorld();
    return c;
  }
  const n = (points: number, proxy = false) => ({ points, proxy });
  const tree = (nodes: Record<string, { points: number; proxy: boolean }>, min: [number, number, number], max: [number, number, number]): LodTree => ({ dataset: 0, matrix: createIdentity(), rootBox: { min, max }, nodes: new Map(Object.entries(nodes)) });
  const createIdentity = () => new (cam([0, 0, 0]).matrix.constructor as new () => import('three').Matrix4)();

  it('視野の外は選ばず、カメラが箱の中のノードを最優先にする', () => {
    const inside = tree({ r: n(1) }, [-1, -1, -1], [1, 1, 1]);
    const behind = { ...tree({ r: n(1) }, [-12, -1, -1], [-10, 1, 1]), dataset: 1 };
    const ahead = { ...tree({ r: n(1) }, [3, -1, -1], [5, 1, 1]), dataset: 2 };
    const r = new LodSelector().select({ camera: cam([0, 0, 0]), height: 200 }, [ahead, behind, inside], 100);
    expect(r.selected.map((s) => s.dataset)).toEqual([0, 2]);
    expect(r.selected[0]!.priority).toBe(Infinity);
  });

  it('外接球の中でも箱の外なら最優先にしない', () => {
    const t = tree({ r: n(1) }, [1, -2, -2], [5, 2, 2]);
    expect(new LodSelector().select({ camera: cam([1 - 0.5, 0, 0]), height: 200 }, [t], 100).selected[0]!.priority).not.toBe(Infinity);
  });

  it('足すと上限を超えたらそこでやめ、後ろの小さいノードで埋めない', () => {
    const t = tree({ r: n(10), r0: n(100), r1: n(1), r4: n(1) }, [-8, -8, -8], [8, 8, 8]);
    const r = new LodSelector().select({ camera: cam([0, 0, 0]), height: 200 }, [t], 50);
    expect(r.selected.reduce((a, s) => a + s.points, 0)).toBeLessThanOrEqual(50);
  });

  it('50 px 未満の子は候補に入れず、根は必ず入れる。段の上限は 8', () => {
    const small = tree({ r: n(1), r0: n(1) }, [100, -0.1, -0.1], [100.2, 0.1, 0.1]);
    expect(new LodSelector().select({ camera: cam([0, 0, 0]), height: 200 }, [small], 100).selected.map((s) => s.name)).toEqual(['r']);
    const deep: Record<string, { points: number; proxy: boolean }> = { r: n(1) };
    let name = 'r';
    for (let i = 0; i < 10; i++) deep[(name += '7')] = n(1);
    const r = new LodSelector().select({ camera: cam([7.995, 7.995, 7.995]), height: 200 }, [tree(deep, [0, 0, 0], [8, 8, 8])], 100);
    expect(Math.max(...r.selected.map((s) => s.name.length - 1))).toBe(8);
  });

  it('proxy は点数に数えず分けて返し、全不可視は点数 0 のまま子を探す', () => {
    const t = tree({ r: n(0), r7: n(5), r0: n(0, true) }, [0, -8, -8], [16, 8, 8]);
    const r = new LodSelector().select({ camera: cam([-1, 0, 0]), height: 400 }, [t], 5);
    expect(r.proxies.map((p) => p.name)).toEqual(['r0']);
    expect(r.selected.map((s) => s.name)).toEqual(['r', 'r7']);
  });
});

// ---- ケースの ID を名乗る試験(test-unit/renderer-view.yml・renderer-tree.yml) ----

afterEach(() => void vi.restoreAllMocks());

const named = (names: readonly string[], points = 10) => names.map((name, i) => ({ name, points, offset: i * 10, size: 10 }));
const sel = (names: readonly string[], points = 10, dataset = 0) => names.map((name) => ({ dataset, name, points }));
const held = (view: CloudView, index = 0): Points[] => view.root.children[index]!.children as Points[];
const mutableSelector = (get: () => { dataset: number; name: string; points: number }[], proxies: () => { dataset: number; name: string }[] = () => []): Pick<LodSelector, 'select'> => ({
  select: () => ({ selected: get().map((s) => ({ ...s, priority: 1 })), proxies: proxies() }),
});

describe('CloudView の読み込みの本数(UT-242・UT-243)', () => {
  it('UT-242 読み込みは選択の順に 32 本までで、点数 0 と読み直しの待ちを頼まない', async () => {
    let now = 0;
    const names = rows(40).map((r) => r.name);
    let selected = sel(['r2']);
    const h = harness({ nodes: named(names), proxies: [] }, mutableSelector(() => selected), { now: () => now });
    h.update();
    h.nodes[0]!.resolve(err('server'));
    await flush();
    expect(h.last().failed).toBe(1);
    h.nodes.length = 0;
    now = 1;
    // r0 は点数 0、r2 は読み直しの待ち。
    selected = names.map((name) => ({ dataset: 0, name, points: name === 'r0' ? 0 : 10 }));
    h.update();
    const wanted = names.filter((n) => n !== 'r0' && n !== 'r2');
    expect(h.nodes.map((n) => n.name)).toEqual(wanted.slice(0, 32));
    h.nodes[0]!.resolve(ok(decoded(10)));
    await flush();
    expect(h.nodes.length).toBe(33);
    expect(h.nodes[32]!.name).toBe(wanted[32]);

    const partial = rows(20);
    const p = harness({ nodes: partial, proxies: [] }, fixedSelector({ selected: partial.map((c) => ({ dataset: 0, name: c.name, points: 10 })) }), { visibility: { nodes: partial.map((c) => ({ ...c, visibility: 0, size: 1 })), proxies: [] } });
    p.update();
    expect(p.nodes.length).toBe(16);
    expect(p.nodes.every((n) => n.plan.mask !== null)).toBe(true);
    p.nodes[0]!.resolve(ok(decoded(10)));
    await flush();
    expect(p.nodes.length).toBe(17);
  });

  it('UT-243 選ばれなくなったノードの読み込みを取り消す', async () => {
    let selected = sel(['r']);
    const h = harness({ nodes: rows(1), proxies: [] }, mutableSelector(() => selected));
    h.update();
    selected = [];
    h.update();
    expect(h.nodes[0]!.signal.aborted).toBe(true);
    h.nodes[0]!.resolve(ok(decoded(10)));
    await flush();
    h.view.flushUploads();
    expect(held(h.view).length).toBe(0);
  });
});

describe('CloudView の失敗の扱い(UT-244・UT-245・UT-W65)', () => {
  it('UT-244 ノードの失敗は読めた点を残し、30 秒は読み直さず、子を選択の対象のままにする', async () => {
    let now = 0;
    let selected = sel(['r', 'r0', 'r1']);
    const h = harness({ nodes: named(['r', 'r0', 'r1', 'r10']), proxies: [] }, mutableSelector(() => selected), { now: () => now });
    h.update();
    h.nodes[0]!.resolve(ok(decoded(10)));
    h.nodes[1]!.resolve(ok(decoded(10)));
    h.nodes[2]!.resolve(err('server'));
    await flush();
    h.view.flushUploads();
    expect(held(h.view).map((p) => p.name)).toEqual(['0/r', '0/r0']);
    expect(h.last().failed).toBe(1);
    selected = sel(['r', 'r0', 'r1', 'r10']);
    now = 29_999;
    h.update();
    expect(h.nodes.map((n) => n.name)).toEqual(['r', 'r0', 'r1', 'r10']);
    expect(h.last().failed).toBe(1);
    h.nodes[3]!.resolve(err('aborted'));
    await flush();
    expect(h.last().failed).toBe(1);
    now = 30_000;
    h.update();
    expect(h.nodes.filter((n) => n.name === 'r1').length).toBe(2);
    expect(held(h.view).map((p) => p.name)).toEqual(['0/r', '0/r0']);
  });

  it('UT-245 状態行の再試行で失敗の表を空にして読み直す', async () => {
    const h = harness({ nodes: named(['r', 'r1']), proxies: [] }, fixedSelector({ selected: sel(['r1']) }), { now: () => 0 });
    h.update();
    h.nodes[0]!.resolve(err('server'));
    await flush();
    expect(h.last().failed).toBe(1);
    h.update();
    expect(h.nodes.length).toBe(1);
    h.view.retryFailed();
    h.update();
    expect(h.nodes.map((n) => n.name)).toEqual(['r1', 'r1']);
    h.nodes[1]!.resolve(ok(decoded(10)));
    await flush();
    expect(h.last().failed).toBe(0);
  });

  it('UT-W65 NodeLoader の拒否と取り消しの競合', async () => {
    // a. 成功の結果が取り消しの後に届く
    let selected = sel(['r']);
    const a = harness({ nodes: rows(1), proxies: [] }, mutableSelector(() => selected));
    a.update();
    selected = [];
    a.update();
    a.nodes[0]!.resolve(ok(decoded(10)));
    await flush();
    expect(held(a.view).length).toBe(0);
    expect(a.view.pendingUploads).toBe(0);

    // c. 取り消しの後に失敗が届く
    selected = sel(['r']);
    const c = harness({ nodes: rows(1), proxies: [] }, mutableSelector(() => selected));
    c.update();
    selected = [];
    c.update();
    c.nodes[0]!.resolve(err('server'));
    await flush();
    expect(c.last().failed).toBe(0);

    // d. busy は件数に数えず、止める時間が過ぎた次の選び直しで頼む
    let now = 0;
    const d = harness({ nodes: rows(1), proxies: [] }, fixedSelector({ selected: sel(['r']) }), { now: () => now });
    d.update();
    d.nodes[0]!.resolve(err('busy'));
    await flush();
    expect(d.last().failed).toBe(0);
    now = 1000;
    d.update();
    expect(d.nodes.length).toBe(2);

    // b. マスクの後の points が 0 の結果は Points を作らず、頼み直さない
    const b = harness({ nodes: rows(1), proxies: [] }, fixedSelector({ selected: sel(['r']) }));
    b.update();
    b.nodes[0]!.resolve(ok(decoded(0)));
    await flush();
    b.view.flushUploads();
    expect(held(b.view).length).toBe(0);
    b.update();
    expect(b.nodes.length).toBe(1);
    expect(b.view.inFlightBytes).toBe(0);
  });
});

describe('CloudView の表示の切り替えと捨て方(UT-246〜UT-250)', () => {
  it('UT-246 データセットを消すと読み込みを取り消し、読み込み済みは捨てない', async () => {
    const selected = [...sel(['r', 'r0'], 10, 0), ...sel(['r', 'r0'], 10, 1)];
    const h = harness({ nodes: named(['r', 'r0']), proxies: [] }, fixedSelector({ selected }), { datasets: [0, 1] });
    h.update();
    expect(h.nodes.length).toBe(4);
    h.nodes.find((n) => n.dataset === 0 && n.name === 'r')!.resolve(ok(decoded(10)));
    await flush();
    h.view.flushUploads();
    h.view.setHidden(new Set([0]));
    const count = h.nodes.length;
    expect(h.nodes.find((n) => n.dataset === 0 && n.name === 'r0')!.signal.aborted).toBe(true);
    expect(h.nodes.find((n) => n.dataset === 1 && n.name === 'r0')!.signal.aborted).toBe(false);
    h.update();
    expect(h.nodes.length).toBe(count);
    expect(h.view.root.children[0]!.visible).toBe(false);
    expect(h.view.root.children[1]!.visible).toBe(true);
    expect(held(h.view, 0).map((p) => p.name)).toEqual(['0/r']);
    h.view.setHidden(new Set());
    h.update();
    expect(h.nodes.filter((n) => n.dataset === 0 && n.name === 'r').length).toBe(1);
    expect(h.last().drawn).toBe(10);
  });

  it('UT-247 reset で全部捨て、古い世代の結果を足さない', async () => {
    const dispose = vi.spyOn(BufferGeometry.prototype, 'dispose');
    const h = harness({ nodes: rows(3), proxies: [] }, fixedSelector({ selected: sel(['r', 'r0', 'r1']) }));
    h.update();
    h.nodes[0]!.resolve(ok(decoded(10)));
    await flush();
    h.view.flushUploads();
    h.nodes[1]!.resolve(ok(decoded(10)));
    await flush();
    expect(h.view.pendingUploads).toBe(1);
    h.view.reset();
    expect(h.nodes[2]!.signal.aborted).toBe(true);
    expect(h.view.pendingUploads).toBe(0);
    expect(dispose).toHaveBeenCalledTimes(2);
    expect(h.view.root.children.length).toBe(0);
    h.nodes[2]!.resolve(ok(decoded(10)));
    await flush();
    expect(h.view.root.children.length).toBe(0);
    expect(h.view.pendingUploads).toBe(0);
    expect(h.last().drawn).toBe(0);
    expect(h.view.inFlightBytes).toBe(0);
  });

  it('UT-248 捨てたノードのジオメトリを解放し、保持が上限の 2 倍を超えない', async () => {
    const dispose = vi.spyOn(BufferGeometry.prototype, 'dispose');
    const names = rows(100).map((r) => r.name);
    let at = 0;
    const h = harness({ nodes: named(names, 100), proxies: [] }, mutableSelector(() => sel(names.slice(at, at + 3), 100)));
    h.view.setBudget(1000);
    let loaded = 0;
    for (at = 0; at < 98; at++) {
      h.update();
      expect(held(h.view).reduce((sum, p) => sum + p.geometry.getAttribute('position').count, 0)).toBeLessThanOrEqual(2000);
      for (const n of h.nodes.splice(0)) {
        n.resolve(ok(decoded(100)));
        loaded++;
      }
      await flush();
      h.view.flushUploads();
    }
    expect(loaded).toBe(100);
    expect(dispose.mock.calls.length).toBe(loaded - held(h.view).length);
    expect(dispose.mock.calls.length).toBeGreaterThan(0);
  });

  it('UT-249 1 描画で見せるのは 20 ノードまで', async () => {
    const names = rows(25).map((r) => r.name);
    const h = harness({ nodes: named(names), proxies: [] }, fixedSelector({ selected: sel(names) }));
    h.update();
    for (const n of h.nodes) n.resolve(ok(decoded(10)));
    await flush();
    expect(held(h.view).filter((p) => p.visible).length).toBe(0);
    h.view.flushUploads();
    expect(held(h.view).filter((p) => p.visible).length).toBe(20);
    h.view.flushUploads();
    expect(held(h.view).filter((p) => p.visible).length).toBe(25);
  });

  it('UT-250 setDatasets は Group に行列を当て、Points を箱の最小の角に置く', async () => {
    const h = harness({ nodes: [], proxies: [] }, fixedSelector({ selected: sel(['r0'], 2) }));
    h.view.addPrepared(0, { rootBox: { min: [10, 20, 30], max: [18, 28, 38] }, matrix: [1, 0, 0, 100, 0, 1, 0, 200, 0, 0, 1, 300], tree: new NodeTree({ nodes: named(['r', 'r0'], 2), proxies: [] }, null), pointBytes: 24 });
    h.update();
    h.nodes[0]!.resolve(ok(decoded(2)));
    await flush();
    const group = h.view.root.children[0] as Group;
    expect(group.matrixAutoUpdate).toBe(false);
    expect([group.matrix.elements[12], group.matrix.elements[13], group.matrix.elements[14]]).toEqual([100, 200, 300]);
    expect((group.children[0] as Points).position.toArray()).toEqual([10, 20, 30]);
  });
});

describe('CloudView の予約(UT-356・UT-357・UT-359)', () => {
  it('UT-356 予約は取り消し・失敗・世代違い・GPU へ載せた時点で 1 回だけ返す', async () => {
    // a. 取り消しの直後に応答も届く
    let selected = sel(['r']);
    const a = harness({ nodes: rows(1), proxies: [] }, mutableSelector(() => selected));
    a.update();
    expect(a.view.inFlightBytes).toBeGreaterThan(0);
    selected = [];
    a.update();
    a.nodes[0]!.resolve(ok(decoded(10)));
    await flush();
    expect(a.view.inFlightBytes).toBe(0);

    // b. 失敗
    const b = harness({ nodes: rows(1), proxies: [] }, fixedSelector({ selected: sel(['r']) }));
    b.update();
    b.nodes[0]!.resolve(err('server'));
    await flush();
    expect(b.view.inFlightBytes).toBe(0);

    // c. 応答の後に世代を進める / d. GPU へ載せる。2 本持ち、片方を返しても残りの分だけが残る(二重に返さない)。
    const c = harness({ nodes: rows(2), proxies: [] }, fixedSelector({ selected: sel(['r', 'r0']) }));
    c.update();
    const whole = c.view.inFlightBytes;
    c.nodes[0]!.resolve(ok(decoded(10)));
    await flush();
    expect(c.view.inFlightBytes).toBe(whole);
    c.view.setHidden(new Set([0]));
    expect(c.view.inFlightBytes).toBe(whole / 2);
    c.nodes[1]!.resolve(ok(decoded(10)));
    await flush();
    expect(c.view.inFlightBytes).toBe(0);

    const d = harness({ nodes: rows(2), proxies: [] }, fixedSelector({ selected: sel(['r', 'r0']) }));
    d.update();
    const both = d.view.inFlightBytes;
    d.nodes[0]!.resolve(ok(decoded(10)));
    await flush();
    d.view.flushUploads();
    expect(d.view.inFlightBytes).toBe(both / 2);
    d.nodes[1]!.resolve(ok(decoded(10)));
    await flush();
    d.view.flushUploads();
    d.view.flushUploads();
    expect(d.view.inFlightBytes).toBe(0);
  });

  it('UT-357 予約できなければ要求を出さずに待つ', async () => {
    const MIB = 1024 ** 2;
    const nodes = rows(5).map((r) => ({ ...r, points: 1, size: 400 * MIB }));
    const h = harness({ nodes, proxies: [] }, fixedSelector({ selected: nodes.map((n) => ({ dataset: 0, name: n.name, points: 1 })) }));
    h.update();
    expect(h.nodes.length).toBe(2);
    h.nodes[0]!.resolve(ok(decoded(1)));
    await flush();
    // GPU へ載せるまで予約は残る。
    expect(h.nodes.length).toBe(2);
    h.view.flushUploads();
    expect(h.nodes.length).toBe(3);
    expect(h.last().failed).toBe(0);
  });

  it('UT-359 選択中だけで 4 GiB を超えるなら新しい読み込みを止めて描いている分を保つ', async () => {
    const POINTS = 70_000_000; // 保持は 1 ノード 2.1e9 バイト(2 ノードで 4 GiB の手前、3 ノードで超える)。
    const big = (points: number): DecodedNode => ({ points, positions: new Float32Array(3), colors: new Uint8Array(3) });
    let selected = sel(['r'], POINTS);
    const nodes = named(['r', 'r0', 'r1'], POINTS);
    const h = harness({ nodes, proxies: [] }, mutableSelector(() => selected), { inFlightBytes: 64 * 1024 ** 3 });
    const load = async (index: number): Promise<void> => {
      h.nodes[index]!.resolve(ok(big(POINTS)));
      await flush();
      h.view.flushUploads();
    };
    h.update();
    await load(0);
    selected = sel(['r', 'r0'], POINTS);
    h.update();
    await load(1);
    // 3 つ目を足すと超える。選択中の 2 つは捨てられないので、要求を出さない。
    selected = sel(['r', 'r0', 'r1'], POINTS);
    h.update();
    expect(h.nodes.length).toBe(2);
    expect(held(h.view).map((p) => p.name)).toEqual(['0/r', '0/r0']);
    expect(h.last().failed).toBe(0);
    expect(h.last().drawn).toBe(2 * POINTS);
    // 上限を下げて r0 が選択から外れると、解放が進んで読み込みを再開する。
    h.view.setBudget(2 * POINTS);
    selected = sel(['r', 'r1'], POINTS);
    h.update();
    expect(h.nodes.slice(2).map((n) => n.name)).toEqual(['r1']);
    expect(held(h.view).map((p) => p.name)).toEqual(['0/r']);
    expect(h.last().failed).toBe(0);
  });
});

// ---- 実物の SiteService・BridgeService・NodeDecoderService をつないだ経路(IPC と worker だけが偽物) ----

const flushAll = async (): Promise<void> => {
  for (let i = 0; i < 3; i++) await new Promise<void>((resolve) => setImmediate(resolve));
};

/** 22 バイトのレコードを並べる(機能設計の階層の形)。[先頭のバイト, 子のマスク, 点数, offset, size]。 */
function hierarchyBytes(list: readonly (readonly [number, number, number, number, number])[]): Uint8Array {
  const out = new Uint8Array(list.length * 22);
  const view = new DataView(out.buffer);
  list.forEach(([type, mask, points, offset, size], i) => {
    view.setUint8(i * 22, type);
    view.setUint8(i * 22 + 1, mask);
    view.setUint32(i * 22 + 2, points, true);
    view.setBigUint64(i * 22 + 6, BigInt(offset), true);
    view.setBigUint64(i * 22 + 14, BigInt(size), true);
  });
  return out;
}

/** 実データ(kke)の属性。1 点の実サイズは 16 + 8 + 2 = 26 バイト。 */
const ATTRIBUTES = [{ name: 'position', size: 12 }, { name: 'rgb', size: 6 }, { name: 'normal_oct16', size: 2 }];
const BYTES_PER_POINT = 26;

class ManualWorker implements DecoderWorker {
  readonly decodes: WorkerRequest[] = [];
  #generation = 0;
  #listener: ((event: Event) => void) | null = null;
  readonly addEventListener = ((type: string, listener: (event: Event) => void): void => {
    if (type === 'message') this.#listener = listener;
  }) as DecoderWorker['addEventListener'];
  readonly terminate = (): void => undefined;
  readonly postMessage = ((message: WorkerRequest | WorkerGeneration): void => {
    if ('setGeneration' in message) {
      this.#generation = message.setGeneration;
      return;
    }
    if (message.task.type === 'hierarchy') this.#reply(message);
    else this.decodes.push(message);
  }) as DecoderWorker['postMessage'];

  #reply(request: WorkerRequest): void {
    const { response } = handleWorkerRequest(request, this.#generation);
    this.#listener?.({ data: response } as unknown as Event);
  }

  /** 先頭の復号を処理して応答を返す。 */
  finishDecode(): void {
    this.#reply(this.decodes.shift()!);
  }
}

interface PendingRead<R> {
  readonly request: R;
  readonly resolve: (result: Result<Uint8Array>) => void;
}

/** 読めたデータセットが SiteService を通って CloudView へ入る状態を作る。 */
async function realStack(root: { cloud: Uint8Array; visibility: Uint8Array | null }, selector: Pick<LodSelector, 'select'>, options: { cancelAnswers?: boolean; datasets?: readonly number[] } = {}) {
  const worker = new ManualWorker();
  const nodeReads: PendingRead<CloudReadNodeRequest>[] = [];
  const chunkReads: PendingRead<CloudReadRequest>[] = [];
  const datasets = options.datasets ?? [1];
  const cancelled: number[] = [];
  const opened: DatasetOpened = {
    metadata: { points: 100, boundingBox: ROOT_BOX, scale: [0.001, 0.001, 0.001], offset: [0, 0, 0], spacing: 1, attributes: ATTRIBUTES, firstChunkSize: root.cloud.byteLength, colorDivisor: 256 },
    contentBox: ROOT_BOX,
    visibility: root.visibility === null ? null : { firstChunkSize: root.visibility.byteLength },
    matrix: IDENTITY,
  };
  const api: Pick<SiteVantageBridge, 'sitesList' | 'siteOpen' | 'siteClose' | 'datasetOpen' | 'cloudReadHierarchy' | 'cloudReadNode' | 'cloudCancel'> = {
    sitesList: async () => ok({ sites: [] }),
    siteOpen: async () => ok({ handle: 7, datasets: datasets.map((id) => ({ id, label: `d${id}`, streamable: true })), recordKey: 'i', capabilities: IVION_CAPABILITIES }),
    siteClose: async () => ok(undefined),
    datasetOpen: async () => ok(opened),
    cloudReadHierarchy: (request) => {
      if (request.offset === 0) return Promise.resolve(ok((request.layer === 'cloud' ? root.cloud : root.visibility!).slice()));
      return new Promise((resolve) => chunkReads.push({ request, resolve }));
    },
    cloudReadNode: (request) => new Promise((resolve) => nodeReads.push({ request, resolve })),
    cloudCancel: async (ids) => {
      cancelled.push(...ids);
      // メインは切った要求を aborted で返す(設定で止められる)。
      if (options.cancelAnswers !== false) for (const r of [...nodeReads, ...chunkReads]) if (ids.includes(r.request.requestId)) r.resolve(err('aborted'));
      return ok(undefined);
    },
  };
  const decoder = new NodeDecoderService(() => worker, 1);
  const site = new SiteService({
    bridge: new BridgeService(api as unknown as SiteVantageBridge),
    notices: new NoticeService(),
    decode: (input, signal, onStart) => decoder.decode(input, signal, onStart),
    parseHierarchy: (bytes, rootName, visibility, signal) => decoder.parseHierarchy(bytes, rootName, visibility, signal),
    clearDecoders: () => decoder.clearQueue(),
  });
  const stats: CloudStats[] = [];
  const changed = vi.fn();
  const view = new CloudView(new Scene(), site.nodeLoader, { stats: (s) => stats.push(s), changed }, { selector });
  const trees = new Map<number, NodeTree>();
  const port: SiteViewPort = {
    setDatasets: (ids) => view.setDatasets(ids),
    addPrepared: (id, prepared) => {
      trees.set(id, prepared.tree);
      view.addPrepared(id, prepared);
    },
    setHidden: (hidden) => view.setHidden(hidden),
    retryFailed: () => view.retryFailed(),
    dropDataset: (id) => view.dropDataset(id),
  };
  site.attachView(port);
  site.selectionChanged({ id: 'i', kind: 'ivion', url: 'https://example.test', name: 'i', auth: 'loggedIn', connectivity: 'online', reason: null, lastOnlineAt: null });
  await site.openSite({ id: 1, name: 's', description: '' });
  await flushAll();
  const camera = new PerspectiveCamera();
  const read = (name: string, layer: 'cloud' | 'visibility' = 'cloud'): PendingRead<CloudReadNodeRequest> => {
    const offset = OFFSETS[name]! + (layer === 'visibility' ? 1 : 0);
    return nodeReads.find((r) => r.request.layer === layer && r.request.offset === offset)!;
  };
  return { site, view, worker, nodeReads, chunkReads, cancelled, stats, changed, trees, camera, read, update: () => view.update(camera, 100), last: () => stats[stats.length - 1]! };
}

/** ノード名 → 点群の offset(可視性の層は + 1)。 */
const OFFSETS: Readonly<Record<string, number>> = { r: 100, r0: 200, r1: 300, r2: 400, r3: 500 };
const NODE_POINTS = 4;

/** r と子 r0〜r3 の根の塊。vis を渡すと同じ形の可視性の塊も作る(上位 4 bit が可視性)。 */
const rootChunk = (visibility: number | null): Uint8Array =>
  hierarchyBytes(['r', 'r0', 'r1', 'r2', 'r3'].map((name, i) => [(visibility ?? 0) << 4 | (i === 0 ? 0 : 1), i === 0 ? 0b1111 : 0, NODE_POINTS, OFFSETS[name]! + (visibility === null ? 0 : 1), visibility === null ? 50 : NODE_POINTS]));
const pointsBody = (): Result<Uint8Array> => ok(new Uint8Array(NODE_POINTS * BYTES_PER_POINT));

describe('CloudView の proxy と SiteService(UT-352)', () => {
  const proxyRoot = (offset: number, typeHigh: number): Uint8Array => hierarchyBytes([[typeHigh << 4, 0b1, 5, 0, 50], [typeHigh << 4 | 2, 0, 0, offset, 22]]);

  it('UT-352 proxy は 2 つの塊がそろってから木へ入れる', async () => {
    const s = await realStack({ cloud: proxyRoot(600, 0), visibility: proxyRoot(700, 1) }, mutableSelector(() => [], () => [{ dataset: 1, name: 'r0' }]));
    s.update();
    expect(s.chunkReads.map((r) => [r.request.layer, r.request.offset])).toEqual([['cloud', 600], ['visibility', 700]]);
    s.changed.mockClear();
    // 点群の塊を先に返す: 片方だけの間は木が広がらない。
    s.chunkReads[0]!.resolve(ok(hierarchyBytes([[1, 0, 9, 800, 50]])));
    await flushAll();
    expect(s.trees.get(1)!.nodes.get('r0')!.proxy).toBe(true);
    expect(s.changed).not.toHaveBeenCalled();
    s.chunkReads[1]!.resolve(ok(hierarchyBytes([[0x11, 0, 9, 0, 0]])));
    await flushAll();
    expect(s.trees.get(1)!.nodes.get('r0')).toMatchObject({ proxy: false, points: 9 });
    expect(s.changed).toHaveBeenCalled();
    expect(s.view.inFlightBytes).toBe(0);

    // 可視性の塊の失敗は失敗の件数に入り、木を広げない。
    const f = await realStack({ cloud: proxyRoot(600, 0), visibility: proxyRoot(700, 1) }, mutableSelector(() => [], () => [{ dataset: 1, name: 'r0' }]));
    f.update();
    f.chunkReads[0]!.resolve(ok(hierarchyBytes([[1, 0, 9, 800, 50]])));
    f.chunkReads[1]!.resolve(err('server'));
    await flushAll();
    expect(f.last()).toMatchObject({ failed: 1, failedKind: 'server' });
    expect(f.trees.get(1)!.nodes.get('r0')!.proxy).toBe(true);
    expect(f.view.inFlightBytes).toBe(0);
  });

  /** 木の今の形から選ぶ(未読の proxy は proxies、実ノードは selected)。LodSelector と同じく、木が広がれば次の選び直しで実ノードになる。 */
  const treeSelector = (): Pick<LodSelector, 'select'> => ({
    select: (_view, trees) => {
      const selected: { dataset: number; name: string; points: number; priority: number }[] = [];
      const proxies: { dataset: number; name: string }[] = [];
      for (const t of trees) {
        for (const [name, n] of t.nodes) {
          if (n.proxy) proxies.push({ dataset: t.dataset, name });
          else selected.push({ dataset: t.dataset, name, points: n.points, priority: 1 });
        }
      }
      return { selected, proxies };
    },
  });

  it('UT-364 読んだ proxy は直後の読み込みの出し直しで失敗にせず、選び直しで実ノードとして読む', async () => {
    for (const withVisibility of [false, true]) {
      const s = await realStack({ cloud: proxyRoot(600, 0), visibility: withVisibility ? proxyRoot(700, 1) : null }, treeSelector());
      s.update();
      expect(s.chunkReads.map((r) => r.request.offset)).toEqual(withVisibility ? [600, 700] : [600]);
      s.chunkReads[0]!.resolve(ok(hierarchyBytes([[1, 0, 9, 800, 50]])));
      if (withVisibility) s.chunkReads[1]!.resolve(ok(hierarchyBytes([[0x11, 0, 9, 0, 0]])));
      await flushAll();
      expect(s.trees.get(1)!.nodes.get('r0')).toMatchObject({ proxy: false, points: 9 });
      // proxy の読み込みの終わりで出し直す時点では選択はまだ古い(r0 が proxy のまま)。これを invalid にしない。
      expect(s.last()).toMatchObject({ failed: 0, failedKind: null });
      // changed を受けた選び直しで r0 を実ノードとして読む。
      s.update();
      expect(s.nodeReads.some((r) => r.request.layer === 'cloud' && r.request.offset === 800)).toBe(true);
      expect(s.last().failed).toBe(0);
    }
  });

  it('UT-W102 proxy の点群と可視性の塊の片方が失敗すればもう片方を切る', async () => {
    for (const [failed, other] of [[0, 1], [1, 0]] as const) {
      const s = await realStack({ cloud: proxyRoot(600, 0), visibility: proxyRoot(700, 1) }, mutableSelector(() => [], () => [{ dataset: 1, name: 'r0' }]));
      s.update();
      const remaining = s.chunkReads[other]!;
      s.chunkReads[failed]!.resolve(err('server'));
      await flushAll();
      expect(s.cancelled).toEqual([remaining.request.requestId]);
      expect(s.last()).toMatchObject({ failed: 1, failedKind: 'server' });
      expect(s.trees.get(1)!.nodes.get('r0')!.proxy).toBe(true);
      expect(s.view.inFlightBytes).toBe(0);
    }
  });
});

describe('CloudView の部分可視(UT-97・UT-W101)', () => {
  const partial = (): Pick<LodSelector, 'select'> => fixedSelector({ selected: sel(['r0'], NODE_POINTS, 1) });
  const stackPartial = (): ReturnType<typeof realStack> => realStack({ cloud: rootChunk(null), visibility: rootChunk(0) }, partial());

  it('UT-97 マスクの失敗と長さの不一致はノードの失敗で、点を描かない', async () => {
    const a = await stackPartial();
    a.update();
    a.read('r0').resolve(pointsBody());
    a.read('r0', 'visibility').resolve(err('server'));
    await flushAll();
    expect(a.worker.decodes.length).toBe(0);
    expect(a.last()).toMatchObject({ failed: 1, failedKind: 'server' });
    expect(held(a.view).length).toBe(0);

    for (const length of [NODE_POINTS - 1, NODE_POINTS + 1]) {
      const s = await stackPartial();
      s.update();
      s.read('r0').resolve(pointsBody());
      s.read('r0', 'visibility').resolve(ok(new Uint8Array(length)));
      await flushAll();
      s.worker.finishDecode();
      await flushAll();
      expect(s.last()).toMatchObject({ failed: 1, failedKind: 'invalid', drawn: 0 });
      expect(held(s.view).length).toBe(0);
      expect(s.view.pendingUploads).toBe(0);
    }
  });

  it('UT-W101 点群とマスクの片方が失敗すればもう片方を切る', async () => {
    for (const [failed, other] of [['cloud', 'visibility'], ['visibility', 'cloud']] as const) {
      const s = await stackPartial();
      s.update();
      const remaining = s.read('r0', other);
      s.read('r0', failed).resolve(err('server'));
      await flushAll();
      expect(s.cancelled).toEqual([remaining.request.requestId]);
      expect(s.last()).toMatchObject({ failed: 1, failedKind: 'server' });
      expect(s.view.inFlightBytes).toBe(0);
    }
  });
});

describe('CloudView の世代(UT-360・UT-362)', () => {
  const stackAll = (selected: () => { dataset: number; name: string; points: number }[], cancelAnswers?: boolean): ReturnType<typeof realStack> => realStack({ cloud: rootChunk(null), visibility: null }, mutableSelector(selected), { cancelAnswers });

  it('UT-360 レンダラは応答・worker へ渡す前・結果・GPU の前に世代を照合して捨てる', async () => {
    const disposed = vi.spyOn(BufferGeometry.prototype, 'dispose');
    const selected = () => sel(['r'], NODE_POINTS, 1);
    const clean = (s: Awaited<ReturnType<typeof stackAll>>): void => {
      expect(s.view.inFlightBytes).toBe(0);
      expect(s.last().failed).toBe(0);
      expect(held(s.view).length).toBe(0);
      expect(s.view.pendingUploads).toBe(0);
    };

    // a. IPC の応答の前
    const a = await stackAll(selected, false);
    a.update();
    a.site.setVisible(1, false);
    a.read('r').resolve(pointsBody());
    await flushAll();
    expect(a.worker.decodes.length).toBe(0);
    clean(a);

    // b. worker へ渡す前(点群は届いていて、マスクの応答の前に世代が進む)
    const b = await realStack({ cloud: rootChunk(null), visibility: rootChunk(0) }, mutableSelector(() => sel(['r0'], NODE_POINTS, 1)), { cancelAnswers: false });
    b.update();
    b.read('r0').resolve(pointsBody());
    await flushAll();
    b.site.setVisible(1, false);
    b.read('r0', 'visibility').resolve(ok(new Uint8Array(NODE_POINTS)));
    await flushAll();
    expect(b.worker.decodes.length).toBe(0);
    clean(b);

    // c. worker の結果の前
    const c = await stackAll(selected);
    c.update();
    c.read('r').resolve(pointsBody());
    await flushAll();
    expect(c.worker.decodes.length).toBe(1);
    c.site.setVisible(1, false);
    c.worker.finishDecode();
    await flushAll();
    clean(c);

    // d. GPU へ載せる列の中
    const d = await stackAll(selected);
    d.update();
    d.read('r').resolve(pointsBody());
    await flushAll();
    d.worker.finishDecode();
    await flushAll();
    expect(d.view.pendingUploads).toBe(1);
    disposed.mockClear();
    d.site.setVisible(1, false);
    d.view.flushUploads();
    expect(disposed).toHaveBeenCalledTimes(1);
    clean(d);
  });

  /** r は載せ済み、r0 は登録待ち、r1 は取得中、r2 は復号中、r3 は worker の待ち行列の状態を作る。 */
  async function busyState() {
    let selected = sel(['r'], NODE_POINTS, 1);
    const s = await stackAll(() => selected);
    s.update();
    s.read('r').resolve(pointsBody());
    await flushAll();
    s.worker.finishDecode();
    await flushAll();
    s.view.flushUploads();
    selected = sel(['r', 'r0', 'r1', 'r2', 'r3'], NODE_POINTS, 1);
    s.update();
    s.read('r0').resolve(pointsBody());
    await flushAll();
    s.worker.finishDecode();
    await flushAll();
    s.read('r2').resolve(pointsBody());
    s.read('r3').resolve(pointsBody());
    await flushAll();
    expect(s.worker.decodes.length).toBe(1);
    expect(s.view.pendingUploads).toBe(1);
    return { s, deselect: () => (selected = sel(['r'], NODE_POINTS, 1)) };
  }

  it('UT-362 データセットを消すと世代を進めて待ち行列と登録待ちを捨て、選択から外れただけなら世代を変えない', async () => {
    // a. データセットを消す
    const { s: a } = await busyState();
    const running = a.read('r1').request.requestId;
    a.site.setVisible(1, false);
    expect(a.view.pendingUploads).toBe(0);
    expect(a.cancelled).toContain(running);
    await flushAll();
    a.worker.finishDecode();
    await flushAll();
    // 待ち行列の r3 は worker へ渡らない。
    expect(a.worker.decodes.length).toBe(0);
    expect(held(a.view).map((p) => p.name)).toEqual(['1/r']);
    expect(a.view.inFlightBytes).toBe(0);

    // b. 選択から外れただけ(機能設計 §4.7): 未返却の要求を切り、worker の待ち行列から外す。復号中の結果と登録待ちと保持は残す。
    const { s: b, deselect } = await busyState();
    const unreturned = b.read('r1').request.requestId;
    deselect();
    b.update();
    expect(b.cancelled).toEqual([unreturned]);
    await flushAll();
    expect(b.view.pendingUploads).toBe(1);
    b.worker.finishDecode();
    await flushAll();
    // 待ち行列の r3 は worker へ渡らない。復号中だった r2 は登録待ちへ進む。
    expect(b.worker.decodes.length).toBe(0);
    expect(b.view.pendingUploads).toBe(2);
    expect(held(b.view).map((p) => p.name).sort()).toEqual(['1/r', '1/r0', '1/r2']);
  });
});

describe('UT-840 CloudView.setCrop は全ノードの K を書き直し、後から足すノードにも今の箱の K を書く', () => {
  it('a〜d', async () => {
    const cloud = rows(3);
    let selected = cloud.slice(0, 2).map((c) => ({ dataset: 0, name: c.name, points: 10 }));
    const select = vi.fn<LodSelector['select']>(() => ({ selected: selected.map((s) => ({ ...s, priority: 1 })), proxies: [] }));
    const h = harness({ nodes: cloud, proxies: [] }, { select });
    h.update();
    for (const n of h.nodes.splice(0)) n.resolve(ok(decoded(10)));
    await flush();
    h.view.flushUploads();
    const pointsOf = (name: string) => h.view.root.getObjectByName(`0/${name}`) as Points<BufferGeometry, ShaderMaterial>;
    const kOf = (name: string) => [...pointsOf(name).material.uniforms['uCropMatrix']!.value.elements];
    const expected = (box: CropBox, name: string) => {
      const k = cropNodeMatrix(box, IDENTITY, nodeBox(ROOT_BOX, name).min);
      return [k[0], k[4], k[8], 0, k[1], k[5], k[9], 0, k[2], k[6], k[10], 0, k[3], k[7], k[11], 1];
    };
    const box: CropBox = { center: [3, 4, 5], size: [2, 3, 4], yaw: 0.3 };
    const position = pointsOf('r').geometry.getAttribute('position');
    h.view.setCrop(box);
    expect(h.view.sharedUniforms.uCrop.value).toBe(true);
    for (const name of ['r', 'r0']) {
      const k = kOf(name);
      expected(box, name).forEach((v, i) => expect(k[i]).toBeCloseTo(v!, 12));
    }
    expect(pointsOf('r').geometry.getAttribute('position')).toBe(position);
    // 選択へ有向の箱が渡る。
    h.update();
    expect(select.mock.lastCall![3]).toMatchObject({ center: box.center, half: [1, 1.5, 2] });
    // b. 後から足すノード。
    selected = cloud.map((c) => ({ dataset: 0, name: c.name, points: 10 }));
    h.update();
    for (const n of h.nodes.splice(0)) n.resolve(ok(decoded(10)));
    await flush();
    const k1 = kOf('r1');
    expected(box, 'r1').forEach((v, i) => expect(k1[i]).toBeCloseTo(v!, 12));
    // c. カメラを動かしても K は変わらない。
    const before = kOf('r');
    h.camera.position.set(100, 50, 20);
    h.update();
    expect(kOf('r')).toEqual(before);
    // d. 切る。
    h.view.setCrop(null);
    expect(h.view.sharedUniforms.uCrop.value).toBe(false);
    h.update();
    expect(select.mock.lastCall![3]).toBeNull();
  });
});

describe('CloudView.dropDataset(版の変わったデータセットの開き直し。詳細設計 §8.10.4)', () => {
  it('そのデータセットの読み込みを切り、描いたノードを捨て、木を外す。他のデータセットは残し、addPrepared で読み直す', async () => {
    const h = harness({ nodes: rows(1), proxies: [] }, fixedSelector({ selected: [{ dataset: 0, name: 'r', points: 10 }, { dataset: 1, name: 'r', points: 10 }, { dataset: 0, name: 'r0', points: 10 }] }), { datasets: [0, 1] });
    h.update();
    const first = h.nodes.find((n) => n.dataset === 0 && n.name === 'r')!;
    first.resolve(ok(decoded(10)));
    h.nodes.find((n) => n.dataset === 1)!.resolve(ok(decoded(10)));
    await flush();
    h.view.flushUploads();
    expect(h.last().drawn).toBe(20);
    h.view.dropDataset(0);
    expect(h.last().drawn).toBe(10);
    expect(h.view.root.children[0]!.children.length).toBe(0);
    expect(h.view.root.children[1]!.children.length).toBe(1);
    expect(h.view.preparedCount).toBe(1);
    h.view.dropDataset(9);
    h.view.addPrepared(0, { rootBox: ROOT_BOX, matrix: IDENTITY, tree: h.tree, pointBytes: 24 });
    const before = h.nodes.length;
    h.update();
    expect(h.nodes.length).toBeGreaterThan(before);
    expect(h.nodes.slice(before).every((n) => n.dataset === 0)).toBe(true);
  });
});

describe('UT-977 CloudView は読み込み途中の予算・保持の写し・描いているノードを渡し、update は両方のカメラを受ける', () => {
  it('a〜d', async () => {
    const h = harness({ nodes: rows(3), proxies: [] }, fixedSelector({ selected: [{ dataset: 0, name: 'r0', points: 10 }] }));
    h.update();
    // a. 体積の予約で表示の空きが減る(同じ予算)。
    const used = h.view.loadBudget.used;
    expect(used).toBe(h.view.inFlightBytes);
    expect(h.view.loadBudget.reserve(100)).toBe(true);
    expect(h.view.inFlightBytes).toBe(used + 100);
    h.view.loadBudget.release(100);
    // マスクで 2 点を落とした 8 点のノード。
    const d: DecodedNode = { points: 8, positions: Float32Array.from({ length: 24 }, (_, i) => i), colors: new Uint8Array(24) };
    h.nodes[0]!.resolve({ ok: true, value: d });
    await flush();
    h.view.flushUploads();
    // b. 写しを書き換えても Points の位置は変わらない。未読は null。
    const copy = h.view.retainedPositions(0, 'r0')!;
    expect([...copy]).toEqual([...d.positions]);
    copy[0] = 999;
    expect(h.view.retainedPositions(0, 'r0')![0]).toBe(0);
    expect(h.view.retainedPositions(0, 'r1')).toBeNull();
    // c. 描いているノード。
    const drawn = h.view.volumeDrawnNodes();
    expect(drawn).toHaveLength(1);
    expect(drawn[0]!.offset).toEqual([0, 0, 0]);
    expect(drawn[0]!.box).toEqual({ min: [0, 0, 0], max: [4, 4, 4] });
    expect(drawn[0]!.positions).toHaveLength(24);
    expect(drawn[0]!.matrix.elements).toEqual(new Matrix4().elements);
    // d. 正射影のカメラで選び直せる。
    const ortho = new OrthographicCamera(-10, 10, 10, -10, 0.1, 100);
    expect(() => h.view.update(ortho, 100)).not.toThrow();
  });
});

describe('描いているノード(詳細設計 §13.5.2)', () => {
  it('UT-1119 drawnNodes は見せているノードを参照で返し、drawnVersion は組が変わるたびに進む', async () => {
    let selected = [
      { dataset: 0, name: 'r', points: 2 },
      { dataset: 0, name: 'r7', points: 2 },
      { dataset: 1, name: 'r', points: 2 },
    ];
    const chunk = { nodes: [{ name: 'r', points: 2, offset: 0, size: 1 }, { name: 'r7', points: 2, offset: 1, size: 1 }, { name: 'r1', points: 2, offset: 2, size: 1 }], proxies: [] };
    const h = harness(chunk, { select: () => ({ selected: selected.map((s) => ({ ...s, priority: 1 })), proxies: [] }) }, { datasets: [0, 1] });
    h.view.addPrepared(1, { rootBox: ROOT_BOX, matrix: [1, 0, 0, 100, 0, 1, 0, 200, 0, 0, 1, 300], tree: h.tree, pointBytes: 24 });
    h.update();
    const data = new Map<string, DecodedNode>();
    const load = async () => {
      for (const n of h.nodes.splice(0)) {
        const d = decoded(2);
        data.set(`${n.dataset}/${n.name}`, d);
        n.resolve(ok(d));
      }
      await flush();
      h.view.flushUploads();
    };
    await load();
    // a. 読む。
    const a = h.view.drawnNodes();
    expect(a).toHaveLength(3);
    const r7 = a.find((n) => n.min[0] === 4)!;
    expect(r7.positions).toBe(data.get('0/r7')!.positions);
    expect(r7.colors).toBe(data.get('0/r7')!.colors);
    expect(r7.box).toEqual({ min: [4, 4, 4], max: [8, 8, 8] });
    expect(r7.count).toBe(2);
    const d1 = a.find((n) => n.transform[12] === 100)!;
    expect(Array.from(d1.transform)).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 100, 200, 300, 1]);
    let v = h.view.drawnVersion;
    const advanced = () => {
      const next = h.view.drawnVersion;
      const moved = next > v;
      v = next;
      return moved;
    };
    // b. 片方のデータセットの表示を切る。
    h.view.setHidden(new Set([1]));
    expect(advanced()).toBe(true);
    expect(h.view.drawnNodes().every((n) => n.transform[12] !== 100)).toBe(true);
    // c. 選び直しでノードを外す。
    selected = selected.filter((s) => !(s.dataset === 0 && s.name === 'r7'));
    h.update();
    expect(advanced()).toBe(true);
    expect(h.view.drawnNodes()).toHaveLength(1);
    // d. ノードを載せる。
    selected = [...selected, { dataset: 0, name: 'r1', points: 2 }];
    h.update();
    await load();
    expect(advanced()).toBe(true);
    // e. 捨てる(選びから外したノードを保持の予算で捨てる)。
    selected = [{ dataset: 0, name: 'r', points: 2 }];
    h.view.setBudget(2);
    h.update();
    expect(advanced()).toBe(true);
    // g. 組が変わらない選び直しとカメラの移動。
    h.camera.position.set(1, 2, 3);
    h.update();
    h.update();
    expect(advanced()).toBe(false);
    // f. reset。
    h.view.reset();
    expect(advanced()).toBe(true);
    expect(h.view.drawnNodes()).toEqual([]);
  });
});

describe('UT-6516 CloudView.updateViews は複数のカメラで選び直し、update は 1 つのカメラの updateViews と同じ', () => {
  it('selector が受ける view は [{ camera, height }] と [a, b]、範囲を入れているときは limits に maxDistance', () => {
    const select = vi.fn<LodSelector['select']>(() => ({ selected: [], proxies: [] }));
    const h = harness({ nodes: rows(1), proxies: [] }, { select });
    h.view.update(h.camera, 120);
    expect(select.mock.lastCall![0]).toEqual([{ camera: h.camera, height: 120 }]);
    const a = { camera: new PerspectiveCamera(), height: 100 };
    const b = { camera: new OrthographicCamera(), height: 50 };
    h.view.updateViews([a, b]);
    expect(select.mock.lastCall![0]).toEqual([a, b]);
    expect(select.mock.lastCall![4]).toEqual(h.view.lodLimits);
    expect(select.mock.lastCall![4]).not.toHaveProperty('maxDistance');
    // 範囲は平行投影を含んでも limits に入れて渡す(選ぶ側が透視のカメラごとに当てる)。
    h.view.setRangeFar(30);
    h.view.updateViews([a, b]);
    expect(select.mock.lastCall![4]).toMatchObject({ maxDistance: 30 });
    h.view.update(b.camera, 50);
    expect(select.mock.lastCall![4]).toMatchObject({ maxDistance: 30 });
  });
});

describe('UT-6524 CloudView.pushCrop・popCrop は描く間だけ uCrop と uCropMatrix を替え、選び直しの箱は替えない(§58.15)', () => {
  it('UT-6524 箱 A のノードで pushCrop(B)・popCrop、pushCrop(null)・popCrop、同じ参照は何もしない', async () => {
    const cloud = rows(2);
    const select = vi.fn<LodSelector['select']>(() => ({ selected: cloud.map((c) => ({ dataset: 0, name: c.name, points: 10, priority: 1 })), proxies: [] }));
    const h = harness({ nodes: cloud, proxies: [] }, { select });
    h.update();
    for (const n of h.nodes.splice(0)) n.resolve(ok(decoded(10)));
    await flush();
    h.view.flushUploads();
    const pointsOf = (name: string) => h.view.root.getObjectByName(`0/${name}`) as Points<BufferGeometry, ShaderMaterial>;
    const kOf = (name: string) => [...pointsOf(name).material.uniforms['uCropMatrix']!.value.elements];
    const expectK = (box: CropBox) => {
      for (const name of ['r', 'r0']) {
        const k = cropNodeMatrix(box, IDENTITY, nodeBox(ROOT_BOX, name).min);
        const want = [k[0], k[4], k[8], 0, k[1], k[5], k[9], 0, k[2], k[6], k[10], 0, k[3], k[7], k[11], 1];
        const got = kOf(name);
        want.forEach((v, i) => expect(got[i]).toBeCloseTo(v!, 12));
      }
    };
    const A: CropBox = { center: [3, 4, 5], size: [2, 3, 4], yaw: 0.3 };
    const B: CropBox = { center: [1, 1, 1], size: [1, 1, 1], yaw: -0.5 };
    h.view.setCrop(A);
    expectK(A);
    h.view.pushCrop(B);
    expect(h.view.sharedUniforms.uCrop.value).toBe(true);
    expectK(B);
    expect(h.view.crop).toBe(A);
    // 選び直しの箱は A のまま
    h.update();
    expect(select.mock.lastCall![3]).toMatchObject({ center: A.center, half: [1, 1.5, 2] });
    h.view.popCrop();
    expect(h.view.sharedUniforms.uCrop.value).toBe(true);
    expectK(A);
    h.view.pushCrop(null);
    expect(h.view.sharedUniforms.uCrop.value).toBe(false);
    expect(h.view.crop).toBe(A);
    h.view.popCrop();
    expect(h.view.sharedUniforms.uCrop.value).toBe(true);
    expectK(A);
    // 同じ参照は書き直さない(pop も何もしない)
    const before = pointsOf('r').material.uniforms['uCropMatrix']!.value;
    const version = [...before.elements];
    h.view.pushCrop(A);
    h.view.popCrop();
    expect(kOf('r')).toEqual(version);
    // 余分な pop は何もしない
    h.view.popCrop();
    expect(h.view.sharedUniforms.uCrop.value).toBe(true);
    // クロップしていない表示へ箱を当てて戻す
    h.view.setCrop(null);
    h.view.pushCrop(B);
    expect(h.view.sharedUniforms.uCrop.value).toBe(true);
    expectK(B);
    h.view.popCrop();
    expect(h.view.sharedUniforms.uCrop.value).toBe(false);
    expect(h.view.crop).toBeNull();
  });
});
