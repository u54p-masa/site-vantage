// ノードの木と読み方の計画(詳細設計 §5.4・§5.5)。UT-96 は要求の出し方まで見るので CloudView と SiteService の nodeLoader を通す。
import { PerspectiveCamera, Scene } from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { DatasetOpened, SiteVantageBridge } from '../../../src/shared/bridge-api.ts';
import { ok, type Result } from '../../../src/shared/result.ts';
import type { BridgeService } from '../../../src/renderer/services/bridge.service.ts';
import { NoticeService } from '../../../src/renderer/services/notice.service.ts';
import { SiteService } from '../../../src/renderer/services/site.service.ts';
import { CloudView, type NodeLoader } from '../../../src/renderer/view/cloud-view.ts';
import { MAX_NODE_LOADS } from '../../../src/renderer/view/constants.ts';
import type { LodSelector } from '../../../src/renderer/view/lod-selector.ts';
import type { DecodedNode } from '../../../src/renderer/view/node-decode.ts';
import { NodeTree } from '../../../src/renderer/view/node-tree.ts';
import type { HierarchyChunk } from '../../../src/shared/potree-hierarchy.ts';

const chunk = (nodes: HierarchyChunk['nodes'], proxies: HierarchyChunk['proxies'] = []): HierarchyChunk => ({ nodes, proxies });
const flush = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

describe('node-tree', () => {
  it('UT-94 可視性の無いデータセットはマスクを取らない', () => {
    const t = new NodeTree(chunk([{ name: 'r', points: 5, offset: 0, size: 10 }]), null);
    expect(t.planNode('r')).toEqual({ kind: 'read', points: 5, cloud: { offset: 0, size: 10 }, mask: null });
  });

  it('UT-95 全可視はマスクを取らず、全不可視は通信しない', () => {
    const t = new NodeTree(
      chunk([{ name: 'r', points: 5, offset: 0, size: 10 }, { name: 'r0', points: 7, offset: 20, size: 10 }]),
      chunk([{ name: 'r', points: 5, offset: 0, size: 3, visibility: 1 }, { name: 'r0', points: 7, offset: 7, size: 1, visibility: 2 }]),
    );
    expect(t.planNode('r')).toEqual({ kind: 'read', points: 5, cloud: { offset: 0, size: 10 }, mask: null });
    expect(t.planNode('r0')).toEqual({ kind: 'skip' });
    expect(t.nodes.get('r0')).toMatchObject({ points: 0, proxy: false });
    expect(t.nodes.has('r0')).toBe(true);
  });

  it('UT-96 部分可視は点群とマスクを同時に読み、2 本に数える', async () => {
    const t = new NodeTree(chunk([{ name: 'r', points: 100, offset: 40, size: 50 }]), chunk([{ name: 'r', points: 100, offset: 3, size: 4, visibility: 0 }]));
    const plan = t.planNode('r');
    expect(plan).toEqual({ kind: 'read', points: 100, cloud: { offset: 40, size: 50 }, mask: { offset: 3, size: 4 } });

    // 2 本に数える: 部分可視だけのノードは上限の半分のノードしか出さない。
    const rows = Array.from({ length: 20 }, (_, i) => ({ name: i === 0 ? 'r' : `r${i - 1}`, points: 10, offset: i * 10, size: 10 }));
    const loads: string[] = [];
    const loader: NodeLoader = {
      loadNode: (_d, name) => {
        loads.push(name);
        return new Promise<Result<DecodedNode>>(() => undefined);
      },
      loadProxy: () => new Promise(() => undefined),
    };
    const selector: Pick<LodSelector, 'select'> = { select: () => ({ selected: rows.map((c) => ({ dataset: 0, name: c.name, points: 10, priority: 1 })), proxies: [] }) };
    const view = new CloudView(new Scene(), loader, { stats: () => undefined, changed: () => undefined }, { selector });
    view.setDatasets([0]);
    view.addPrepared(0, { rootBox: { min: [0, 0, 0], max: [8, 8, 8] }, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], tree: new NodeTree(chunk(rows), chunk(rows.map((c) => ({ ...c, size: 1, visibility: 0 })))), pointBytes: 26 });
    view.update(new PerspectiveCamera(), 100);
    expect(loads.length).toBe(MAX_NODE_LOADS / 2);

    // 同時に 2 本: 点群の応答を止めている間にマスクの要求が出る。expectedBytes は実データ(kke)の属性で 1 点 26 バイト。
    const opened: DatasetOpened = {
      metadata: { points: 100, boundingBox: { min: [0, 0, 0], max: [8, 8, 8] }, scale: [1, 1, 1], offset: [0, 0, 0], spacing: 1, attributes: [{ name: 'position', size: 12 }, { name: 'rgb', size: 6 }, { name: 'normal_oct16', size: 2 }], firstChunkSize: 22, colorDivisor: 256 },
      contentBox: { min: [0, 0, 0], max: [8, 8, 8] },
      visibility: { firstChunkSize: 22 },
      matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0],
    };
    const api = {
      sitesList: vi.fn(async () => ok({ sites: [] })),
      siteOpen: vi.fn(async () => ok({ handle: 1, datasets: [{ id: 1, label: 'd', streamable: true }] })),
      siteClose: vi.fn(async () => ok(undefined)),
      datasetOpen: vi.fn(async () => ok(opened)),
    };
    const readNode = vi.fn<BridgeService['readNode']>(() => new Promise(() => undefined));
    const s = new SiteService({
      bridge: { api: api as unknown as SiteVantageBridge, readHierarchy: async () => ok(new Uint8Array(22)), readNode },
      notices: new NoticeService(),
      decode: async () => ok({ points: 0, positions: new Float32Array(0), colors: new Uint8Array(0) }),
      parseHierarchy: async () => ok(chunk([{ name: 'r', points: 100, offset: 0, size: 1 }])),
      clearDecoders: () => undefined,
    });
    s.selectionChanged({ id: 'a', kind: 'ivion', url: 'https://a', name: 'A', auth: 'loggedIn', connectivity: 'online', reason: null, lastOnlineAt: null });
    await s.openSite({ id: 5, name: 'S', description: '' });
    await flush();
    if (plan.kind !== 'read') throw new Error('plan');
    void s.nodeLoader.loadNode(1, 'r', plan, new AbortController().signal);
    await flush();
    expect(readNode.mock.calls.map(([t]) => t)).toEqual([
      { handle: 1, datasetId: 1, layer: 'cloud', offset: 40, size: 50, expectedBytes: 100 * 26 },
      { handle: 1, datasetId: 1, layer: 'visibility', offset: 3, size: 4, expectedBytes: 100 },
    ]);
  });

  it('UT-98 可視性の木に無いノードと未知の種別は通信せず invalid の失敗', () => {
    const t = new NodeTree(
      chunk([{ name: 'r', points: 5, offset: 0, size: 10 }, { name: 'r0', points: 1, offset: 0, size: 1 }]),
      chunk([{ name: 'r', points: 5, offset: 0, size: 3, visibility: 9 }]),
    );
    expect(t.planNode('r0')).toEqual({ kind: 'invalid' });
    expect(t.planNode('r')).toEqual({ kind: 'invalid' });
  });

  it('UT-103 offset か size が MAX_SAFE_INTEGER を超えるノードは読むときに invalid で、木には残る', () => {
    // readHierarchyChunk は超えた値を null で返す(UT-85)。
    const t = new NodeTree(chunk([{ name: 'r', points: 1, offset: null, size: 1 }, { name: 'r0', points: 1, offset: 1, size: null }], [{ name: 'r1', offset: null, size: 22 }]), null);
    expect(t.planNode('r')).toEqual({ kind: 'invalid' });
    expect(t.planNode('r0')).toEqual({ kind: 'invalid' });
    expect(t.planProxy('r1')).toEqual({ kind: 'invalid' });
    expect([...t.nodes.keys()].sort()).toEqual(['r', 'r0', 'r1']);
  });

  it('UT-350 proxy の塊の実ノードが同じ名前の proxy を置き換えて木が広がる', () => {
    const t = new NodeTree(chunk([{ name: 'r', points: 1, offset: 0, size: 1 }], [{ name: 'r1', offset: 100, size: 44 }]), null);
    expect(t.nodes.get('r1')).toMatchObject({ proxy: true, points: 0 });
    t.insert(chunk([{ name: 'r1', points: 9, offset: 10, size: 1 }, { name: 'r12', points: 8, offset: 11, size: 1 }]), null);
    expect(t.nodes.get('r1')).toMatchObject({ proxy: false, points: 9 });
    expect(t.nodes.get('r12')).toMatchObject({ proxy: false, points: 8 });
    expect([...t.nodes.keys()].sort()).toEqual(['r', 'r1', 'r12']);
    expect(t.size).toBe(3);
    // 次の段の proxy も同じ手順で広がる。
    t.insert(chunk([{ name: 'r12', points: 8, offset: 11, size: 1 }], [{ name: 'r123', offset: 200, size: 22 }]), null);
    expect(t.nodes.get('r123')).toMatchObject({ proxy: true, points: 0 });
    t.insert(chunk([{ name: 'r123', points: 7, offset: 12, size: 1 }]), null);
    expect(t.nodes.get('r123')).toMatchObject({ proxy: false, points: 7 });
    expect([...t.nodes.keys()].sort()).toEqual(['r', 'r1', 'r12', 'r123']);
  });

  it('UT-351 可視性を持つ木の proxy は 2 つの層の範囲を返す', () => {
    const a = new NodeTree(chunk([], [{ name: 'r', offset: 0, size: 22 }]), null);
    expect(a.planProxy('r')).toEqual({ kind: 'read', cloud: { offset: 0, size: 22 }, visibility: null });
    const b = new NodeTree(chunk([], [{ name: 'r', offset: 100, size: 22 }]), chunk([], [{ name: 'r', offset: 200, size: 44 }]));
    expect(b.planProxy('r')).toEqual({ kind: 'read', cloud: { offset: 100, size: 22 }, visibility: { offset: 200, size: 44 } });
    const c = new NodeTree(chunk([], [{ name: 'r', offset: 0, size: 22 }]), chunk([]));
    expect(c.planProxy('r')).toEqual({ kind: 'invalid' });
    const d = new NodeTree(chunk([{ name: 'r', points: 1, offset: 0, size: 1 }]), null);
    expect(d.planProxy('r')).toEqual({ kind: 'invalid' });
    expect(d.planProxy('none')).toEqual({ kind: 'invalid' });
  });

  it('UT-W100 木の読み方の残りの分岐', () => {
    const t = new NodeTree(chunk([{ name: 'r', points: 0, offset: 0, size: 1 }, { name: 'r0', points: 1, offset: 0, size: 0 }], [{ name: 'r1', offset: 0, size: 22 }]), null);
    expect(t.planNode('r')).toEqual({ kind: 'skip' });
    expect(t.planNode('r0')).toEqual({ kind: 'invalid' });
    expect(t.planNode('none')).toEqual({ kind: 'invalid' });
    expect(t.planNode('r1')).toEqual({ kind: 'invalid' });
    const v = new NodeTree(chunk([{ name: 'r', points: 1, offset: 0, size: 1 }]), chunk([{ name: 'r', points: 1, offset: null, size: 1, visibility: 0 }]));
    expect(v.planNode('r')).toEqual({ kind: 'invalid' });
  });

  it('全可視は点群だけ、部分可視は両方、全不可視は読まず点数 0', () => {
    const t = new NodeTree(
      chunk([{ name: 'r', points: 5, offset: 0, size: 10 }, { name: 'r0', points: 6, offset: 10, size: 10 }, { name: 'r1', points: 7, offset: 20, size: 10 }]),
      chunk([{ name: 'r', points: 5, offset: 0, size: 3, visibility: 1 }, { name: 'r0', points: 6, offset: 3, size: 4, visibility: 0 }, { name: 'r1', points: 7, offset: 7, size: 1, visibility: 2 }]),
    );
    expect(t.planNode('r')).toMatchObject({ kind: 'read', mask: null });
    expect(t.planNode('r0')).toMatchObject({ kind: 'read', mask: { offset: 3, size: 4 } });
    expect(t.planNode('r1')).toEqual({ kind: 'skip' });
    expect(t.nodes.get('r1')!.points).toBe(0);
  });

  it('可視性の木に無いノード・未知の種別・安全でない範囲は invalid', () => {
    const t = new NodeTree(
      chunk([{ name: 'r', points: 5, offset: 0, size: 10 }, { name: 'r0', points: 1, offset: 0, size: 1 }, { name: 'r1', points: 1, offset: null, size: 1 }]),
      chunk([{ name: 'r', points: 5, offset: 0, size: 3, visibility: 9 }, { name: 'r1', points: 1, offset: 0, size: 1, visibility: 1 }]),
    );
    expect(t.planNode('r').kind).toBe('invalid');
    expect(t.planNode('r0').kind).toBe('invalid');
    expect(t.planNode('r1').kind).toBe('invalid');
    expect(t.planNode('none').kind).toBe('invalid');
  });

  it('proxy は点数 0 で木に残り、読んだ塊の実ノードで置き換わる(可視性あり)', () => {
    const t = new NodeTree(chunk([{ name: 'r', points: 1, offset: 0, size: 1 }], [{ name: 'r0', offset: 100, size: 22 }]), chunk([{ name: 'r', points: 1, offset: 0, size: 1, visibility: 1 }], [{ name: 'r0', offset: 200, size: 22 }]));
    expect(t.nodes.get('r0')).toMatchObject({ proxy: true, points: 0 });
    expect(t.planProxy('r0')).toEqual({ kind: 'read', cloud: { offset: 100, size: 22 }, visibility: { offset: 200, size: 22 } });
    expect(t.planNode('r0').kind).toBe('invalid');
    t.insert(chunk([{ name: 'r0', points: 9, offset: 300, size: 5 }]), chunk([{ name: 'r0', points: 9, offset: 400, size: 5, visibility: 1 }]));
    expect(t.nodes.get('r0')).toMatchObject({ proxy: false, points: 9 });
    expect(t.planProxy('r0').kind).toBe('invalid');
    expect(t.planNode('r0')).toMatchObject({ kind: 'read', points: 9 });
  });
});
