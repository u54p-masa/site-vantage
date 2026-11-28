// reader/cloud-store.ts・ReaderService の cloudPrepare・cloudNode(詳細設計 §4.21。test-unit/app-reader.yml の UT-464〜UT-466)。
import { promises as fsp } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WORK_DIR_PREFIX } from '@bundle-editor/core';
import { TREE_T, makePotree, type MakePotreeOptions } from '../../../core/test/synth/potree.ts';
import { readCloudExtras } from '../../src/reader/cloud-store.ts';
import type { CloudNodeData, CloudPrepared } from '../../src/shared/protocol.ts';
import { errorOf, openViewer, valueOf, type Opened } from './helpers.ts';

let opened: Opened | null = null;
afterEach(async () => {
  await opened?.dispose();
  opened = null;
});

const BOX = { min: [0, 0, 0], max: [8, 8, 8] } as const;
const ownDirs = async (): Promise<string[]> => (await fsp.readdir(tmpdir())).filter((n) => n.startsWith(`${WORK_DIR_PREFIX}app-${process.pid}-`));

describe('UT-464 cloudPrepare は作業領域に octree.bin を解凍し、根の箱・実ノードの名前と点数・色の倍率・根の段の点の間隔を返す', () => {
  it('UT-464 rgbMax・spacing 3 通り', async () => {
    const clouds: MakePotreeOptions[] = [
      { tree: TREE_T, boundingBox: BOX, rgbMax: [255, 255, 255], spacing: 0.25 },
      { tree: TREE_T, boundingBox: BOX, rgbMax: [255, 256, 255], spacing: 0 },
      { tree: TREE_T, boundingBox: BOX, spacing: null },
    ];
    opened = await openViewer({ siteModel: null, datasets: clouds.map((cloud, i) => ({ folder: `c${i}`, panoramas: [{ name: '00000' }], cloud })) });
    const before = await ownDirs();
    const results: CloudPrepared[] = [];
    for (let i = 0; i < 3; i++) results.push(await valueOf<CloudPrepared>(opened.reader.request('cloudPrepare', { dataset: i }).response));
    const synth = makePotree({ tree: TREE_T, boundingBox: BOX });
    for (const r of results) {
      expect(r.box).toEqual({ min: [0, 0, 0], max: [8, 8, 8] });
      expect(new Set(r.nodes.map((n) => `${n.name}:${n.points}`))).toEqual(new Set(synth.nodes.map((n) => `${n.name}:${n.pointCount}`)));
    }
    expect(results.map((r) => r.colorDivisor)).toEqual([1, 256, 256]);
    // 正の数でなければ根の箱の最長の辺 8 ÷ 128。
    expect(results.map((r) => r.spacing)).toEqual([0.25, 0.0625, 0.0625]);
    const dirs = (await ownDirs()).filter((n) => !before.includes(n));
    expect(dirs).toHaveLength(1);
    const stat = await fsp.stat(join(tmpdir(), dirs[0]!, 'cloud-0', 'octree.bin'));
    expect(stat.size).toBe(synth.octree.length);
  });
});

describe('UT-465 cloudNode は位置を「整数 × scale + offset − ノードの箱の最小の角」の float32、色を倍率で割った uint8 で返す', () => {
  it('UT-465 a・b', async () => {
    const tree = (color: readonly [number, number, number]) => ({
      name: 'r',
      points: [{ position: [12345, 2000, 7000] as const, color, others: {} }],
      children: [{ name: 'r7', points: [{ position: [5000, 6000, 7000] as const, color, others: {} }] }],
    });
    const base = { scale: [0.001, 0.001, 0.001] as const, offset: [100000, 200000, 0] as const, boundingBox: { min: [100000, 200000, 0], max: [100008, 200008, 8] }, attributes: ['position', 'rgb'] as const };
    opened = await openViewer({
      siteModel: null,
      datasets: [
        { folder: 'a', panoramas: [{ name: '00000' }], cloud: { ...base, tree: tree([200, 0, 255]), rgbMax: [255, 255, 255] } },
        { folder: 'b', panoramas: [{ name: '00000' }], cloud: { ...base, tree: tree([51200, 0, 65280]), rgbMax: [65535, 65535, 65535] } },
      ],
    });
    const node = async (dataset: number, name: string) => {
      await valueOf(opened!.reader.request('cloudPrepare', { dataset }).response);
      return valueOf<CloudNodeData>(opened!.reader.request('cloudNode', { dataset, node: name }, 'cloudNode').response);
    };
    const ar = await node(0, 'r');
    const ar7 = await node(0, 'r7');
    expect(ar.points).toBe(1);
    expect(ar7.points).toBe(1);
    expect(ar.positions).toBeInstanceOf(Float32Array);
    expect(ar.colors).toBeInstanceOf(Uint8Array);
    [12.345, 2, 7].forEach((v, i) => expect(Math.abs(ar.positions[i]! - v)).toBeLessThanOrEqual(1e-5));
    [1, 2, 3].forEach((v, i) => expect(Math.abs(ar7.positions[i]! - v)).toBeLessThanOrEqual(1e-5));
    expect([...ar.colors]).toEqual([200, 0, 255]);
    expect([...(await node(1, 'r')).colors]).toEqual([200, 0, 255]);
  });
});

describe('UT-466 点群の失敗は応答とは別に CLOUD_UNREADABLE を 1 データセット 1 回だけ出し、boundingBox が無ければ POTREE_FORMAT', () => {
  it('UT-466 a〜c', async () => {
    opened = await openViewer({
      siteModel: null,
      datasets: [
        { folder: 'd0', panoramas: [{ name: '00000' }], cloud: { tree: TREE_T, boundingBox: null } },
        { folder: 'd1', panoramas: [{ name: '00000' }], cloud: { tree: TREE_T, boundingBox: BOX, undecompressable: 'r1' } },
        { folder: 'd2', panoramas: [{ name: '00000' }], cloud: { tree: TREE_T, boundingBox: BOX } },
      ],
    });
    const { reader } = opened;
    expect((await errorOf(reader.request('cloudPrepare', { dataset: 0 }).response)).code).toBe('POTREE_FORMAT');
    await valueOf(reader.request('cloudPrepare', { dataset: 1 }).response);
    expect((await errorOf(reader.request('cloudNode', { dataset: 1, node: 'r1' }, 'cloudNode').response)).code).toBe('POTREE_NODE');
    expect((await errorOf(reader.request('cloudNode', { dataset: 1, node: 'r1' }, 'cloudNode').response)).code).toBe('POTREE_NODE');
    expect((await reader.request('cloudNode', { dataset: 1, node: 'r' }, 'cloudNode').response).ok).toBe(true);
    await valueOf(reader.request('cloudPrepare', { dataset: 2 }).response);
    expect((await reader.request('cloudNode', { dataset: 2, node: 'r' }, 'cloudNode').response).ok).toBe(true);
    await new Promise((r) => setTimeout(r, 10));
    const warnings = reader.received.filter((m) => m.t === 'warning' && m.code === 'CLOUD_UNREADABLE').map((m) => (m as { params: unknown }).params);
    expect(warnings).toEqual([
      { dataset: 'd0', code: 'POTREE_FORMAT' },
      { dataset: 'd1', code: 'POTREE_NODE' },
    ]);
  });
});

describe('UT-473 rgb を持たない点群の cloudNode は、位置を同じ式で返し、色を全点 255(白)にする', () => {
  it('UT-473 属性が位置だけ', async () => {
    const tree = { name: 'r', points: [{ position: [1000, 2000, 3000] as const, color: [0, 0, 0] as const, others: {} }, { position: [0, 0, 0] as const, color: [0, 0, 0] as const, others: {} }], children: [] };
    opened = await openViewer({
      siteModel: null,
      datasets: [{ folder: 'n', panoramas: [{ name: '00000' }], cloud: { tree, scale: [0.001, 0.001, 0.001], offset: [0, 0, 0], boundingBox: BOX, attributes: ['position'] } }],
    });
    const prepared = await valueOf<CloudPrepared>(opened.reader.request('cloudPrepare', { dataset: 0 }).response);
    expect(prepared.colorDivisor).toBe(256);
    const node = await valueOf<CloudNodeData>(opened.reader.request('cloudNode', { dataset: 0, node: 'r' }, 'cloudNode').response);
    expect(node.points).toBe(2);
    [1, 2, 3, 0, 0, 0].forEach((v, i) => expect(Math.abs(node.positions[i]! - v)).toBeLessThanOrEqual(1e-6));
    expect([...node.colors]).toEqual([255, 255, 255, 255, 255, 255]);
  });
});

describe('UT-W125 metadata.json の形の揺れ: 最上位がオブジェクトでなければ POTREE_FORMAT、attributes・rgb・rgb の max が無ければ倍率 256', () => {
  it('UT-W125 a〜f', () => {
    const bb = { boundingBox: { min: [0, 0, 0], max: [1, 1, 1] } };
    const divisor = (extra: Record<string, unknown>) => readCloudExtras(JSON.stringify({ ...bb, ...extra }), 'm.json').colorDivisor;
    expect([
      divisor({}),
      divisor({ attributes: 'x' }),
      divisor({ attributes: [{ name: 'intensity' }, 3] }),
      divisor({ attributes: [{ name: 'rgb', max: [255, 255] }] }),
      divisor({ attributes: [{ name: 'rgb', max: [255, 255, 255] }] }),
    ]).toEqual([256, 256, 256, 256, 1]);
    for (const text of ['[]', '"x"', JSON.stringify({ boundingBox: [] }), JSON.stringify({ boundingBox: { min: [0, 0], max: [1, 1, 1] } })]) {
      expect(() => readCloudExtras(text, 'm.json')).toThrow(expect.objectContaining({ code: 'POTREE_FORMAT', params: { entry: 'm.json', reason: 'boundingBox' } }));
    }
  });
});
