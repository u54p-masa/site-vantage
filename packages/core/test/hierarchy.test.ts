// potree/hierarchy.ts の単体試験(test-unit/potree.yml の UT-80〜82・UT-W22・UT-W23)。
import { describe, expect, it } from 'vitest';
import { BundleEditorError } from '../src/errors.ts';
import { NODE_KIND, parseHierarchy, rewriteHierarchy, type NodeUpdate } from '../src/potree/hierarchy.ts';
import { makePotree, type SynthTreeNode } from './synth/index.ts';

function expectFormat(fn: () => unknown): void {
  let caught: unknown;
  try {
    fn();
  } catch (e) {
    caught = e;
  }
  expect(caught).toBeInstanceOf(BundleEditorError);
  expect((caught as BundleEditorError).code).toBe('POTREE_FORMAT');
}

const UT82_UPDATES = new Map<string, NodeUpdate>([
  ['r0', { pointCount: 3, offset: 100, size: 40 }],
  ['r1', { pointCount: 0, offset: 140, size: 0 }],
]);

describe('hierarchy', () => {
  it('UT-80 木 T を解析して実ノードとプロキシの一覧を返す', () => {
    const potree = makePotree();
    expect(potree.firstChunkSize).toBe(66);
    const parsed = parseHierarchy(potree.hierarchy, 66);
    const pick = (n: { name: string; recordOffset: number; pointCount: number; offset: number; size: number }) => ({
      name: n.name,
      recordOffset: n.recordOffset,
      pointCount: n.pointCount,
      offset: n.offset,
      size: n.size,
    });
    expect(parsed.nodes.map((n) => n.name).sort()).toEqual(['r', 'r0', 'r03', 'r1']);
    expect(parsed.nodes.map(pick)).toEqual(potree.nodes.map(pick));
    expect(parsed.nodes.map((n) => n.childMask)).toEqual(potree.nodes.map((n) => n.childMask));
    expect(parsed.nodes.find((n) => n.name === 'r0')!.childMask).toBe(0b00001000);
    expect(parsed.nodes.find((n) => n.name === 'r')!.childMask).toBe(0b00000011);
    expect(parsed.proxies).toEqual([
      { name: 'r0', recordOffset: 22, typeByte: 2, childMask: 0b00001000, pointCount: 5, chunkOffset: 66, chunkSize: 44 },
    ]);
    expect(parsed.proxies).toEqual(potree.proxies);
  });

  it('UT-81 a: firstChunkSize が 22 の倍数でなければ POTREE_FORMAT', () => {
    const potree = makePotree();
    expectFormat(() => parseHierarchy(potree.hierarchy, 65));
  });

  it('UT-81 b: firstChunkSize が hierarchy.bin を超えれば POTREE_FORMAT', () => {
    const potree = makePotree();
    expectFormat(() => parseHierarchy(potree.hierarchy, potree.hierarchy.length + 22));
    expectFormat(() => parseHierarchy(potree.hierarchy, 0));
  });

  it('UT-81 c: プロキシの offset + size が hierarchy.bin を超えれば POTREE_FORMAT', () => {
    const potree = makePotree();
    const bytes = Buffer.from(potree.hierarchy);
    bytes.writeBigUInt64LE(BigInt(potree.hierarchy.length - 66 + 22), 22 + 14);
    expectFormat(() => parseHierarchy(bytes, 66));
  });

  it('UT-81 d: 2 つのプロキシが同じチャンクを指せば POTREE_FORMAT', () => {
    const tree: SynthTreeNode = {
      name: 'r',
      children: [{ name: 'r0', proxy: true, children: [{ name: 'r03' }] }, { name: 'r1', proxy: true }],
    };
    const potree = makePotree({ tree });
    expect(parseHierarchy(potree.hierarchy, 66).proxies.map((p) => p.name)).toEqual(['r0', 'r1']);
    const bytes = Buffer.from(potree.hierarchy);
    // r1 のプロキシ(第 1 チャンクの 3 番目)を r0 のチャンクへ向ける。
    bytes.writeBigUInt64LE(66n, 44 + 6);
    bytes.writeBigUInt64LE(44n, 44 + 14);
    expectFormat(() => parseHierarchy(bytes, 66));
  });

  it('UT-81 チャンクの根がプロキシ・子がチャンクに収まらない・種類が 0〜2 でない記録も POTREE_FORMAT', () => {
    const potree = makePotree();
    // 第 2 チャンクの根(r0 の実ノード)をプロキシにする。
    const rootProxy = Buffer.from(potree.hierarchy);
    rootProxy.writeUInt8(2, 66);
    expectFormat(() => parseHierarchy(rootProxy, 66));
    // r1 の childMask に子を立てる(第 1 チャンクの記録が足りない)。
    const overflow = Buffer.from(potree.hierarchy);
    overflow.writeUInt8(1, 44 + 1);
    expectFormat(() => parseHierarchy(overflow, 66));
    // r1 の type の種類を 3 にする。
    const badType = Buffer.from(potree.hierarchy);
    badType.writeUInt8(3, 44);
    expectFormat(() => parseHierarchy(badType, 66));
    // プロキシの size が 0。
    const zeroChunk = Buffer.from(potree.hierarchy);
    zeroChunk.writeBigUInt64LE(0n, 22 + 14);
    expectFormat(() => parseHierarchy(zeroChunk, 66));
  });

  it('UT-82 書き換えは実ノードの値だけを直し、プロキシは pointCount を合わせて指しを変えない', () => {
    const potree = makePotree();
    const original = Buffer.from(potree.hierarchy);
    const parsed = parseHierarchy(potree.hierarchy, 66);
    const out = rewriteHierarchy(potree.hierarchy, parsed, UT82_UPDATES);
    const r0 = potree.node('r0').recordOffset;
    const r1 = potree.node('r1').recordOffset;
    expect(r0).toBe(66);
    expect(r1).toBe(44);
    const values = (at: number) => [out.readUInt32LE(at + 2), Number(out.readBigUInt64LE(at + 6)), Number(out.readBigUInt64LE(at + 14))];
    expect(values(r0)).toEqual([3, 100, 40]);
    expect(values(r1)).toEqual([0, 140, 0]);
    // プロキシ r0(22)は pointCount 3、offset・size は元のまま。
    expect(out.readUInt32LE(22 + 2)).toBe(3);
    expect(out.subarray(22 + 6, 22 + 22)).toEqual(original.subarray(22 + 6, 22 + 22));
    // type と childMask、書き換えていない記録(r・r03)は元とバイト一致。
    for (let at = 0; at < out.length; at += 22) {
      expect(out.subarray(at, at + 2)).toEqual(original.subarray(at, at + 2));
    }
    for (const name of ['r', 'r03']) {
      const at = potree.node(name).recordOffset;
      expect(out.subarray(at, at + 22)).toEqual(original.subarray(at, at + 22));
    }
    expect(out.length).toBe(original.length);
    // 書き換えた記録以外のバイトがすべて元のまま(チャンクの配置も同じ)。
    const changed = new Set<number>();
    for (const at of [r0, r1]) for (let i = 2; i < 22; i++) changed.add(at + i);
    for (let i = 2; i < 6; i++) changed.add(22 + i);
    for (let i = 0; i < out.length; i++) if (!changed.has(i)) expect(out[i]).toBe(original[i]);
    // 元の Buffer は書き換わらない。
    expect(potree.hierarchy).toEqual(original);
    // 書き換えの無い名前(プロキシ r0 を含む)は元のまま。
    expect(rewriteHierarchy(potree.hierarchy, parsed, new Map())).toEqual(original);
    // 書き換えた hierarchy.bin も解析でき、名前と記録の位置は同じ。
    const again = parseHierarchy(out, 66);
    expect(again.nodes.map((n) => [n.name, n.recordOffset])).toEqual(parsed.nodes.map((n) => [n.name, n.recordOffset]));
  });

  it('UT-W22 type の下位 4 ビットで種類を分け、上位 4 ビットは書き換えでも保つ', () => {
    const tree: SynthTreeNode = {
      name: 'r',
      typeByte: 0x10,
      children: [{ name: 'r0', proxy: true, proxyTypeByte: 0xa2, children: [{ name: 'r03' }] }, { name: 'r1', typeByte: 0x31 }],
    };
    const potree = makePotree({ tree });
    const parsed = parseHierarchy(potree.hierarchy, 66);
    const kindOf = (name: string) => parsed.nodes.find((n) => n.name === name)!.kind;
    expect(kindOf('r')).toBe(NODE_KIND.NORMAL);
    expect(kindOf('r1')).toBe(NODE_KIND.LEAF);
    expect(parsed.proxies.map((p) => [p.name, p.typeByte])).toEqual([['r0', 0xa2]]);
    const out = rewriteHierarchy(potree.hierarchy, parsed, UT82_UPDATES);
    expect([out[0], out[22], out[44]]).toEqual([0x10, 0xa2, 0x31]);
  });

  it('UT-W23 子の名前はビット番号の昇順で、記録はチャンクの根から幅優先に並ぶ', () => {
    const tree: SynthTreeNode = {
      name: 'r',
      children: [{ name: 'r7' }, { name: 'r0', children: [{ name: 'r02' }] }, { name: 'r5' }],
    };
    const potree = makePotree({ tree });
    const parsed = parseHierarchy(potree.hierarchy, potree.hierarchy.length);
    expect(parsed.nodes[0]!.childMask).toBe(0b10100001);
    expect(parsed.nodes.map((n) => n.name)).toEqual(['r', 'r0', 'r5', 'r7', 'r02']);
    expect(parsed.nodes.map((n) => n.recordOffset)).toEqual([0, 22, 44, 66, 88]);
  });
});
