// hierarchy-walk.ts(詳細設計 §8.1・§8.6.2)。
import { describe, expect, it, vi } from 'vitest';
import { walkHierarchy, type WalkOptions } from '../../../src/main/cache/hierarchy-walk.ts';
import { IvionError } from '../../../src/main/ivion-client.ts';
import { LEAF, NORMAL, PROXY, records } from './hierarchy-fixture.ts';

const BIG = 1_000_000;

/** offset → 塊。読みの関数は offset と size で返す。 */
function reader(chunks: Record<number, Uint8Array>) {
  const calls: [number, number][] = [];
  const read = vi.fn(async (offset: number, size: number) => {
    calls.push([offset, size]);
    const c = chunks[offset];
    if (c === undefined || c.byteLength !== size) throw new IvionError('invalid', { reason: 'range' });
    return c;
  });
  return { read, calls };
}

const opts = (root: Uint8Array, read: WalkOptions['read'], over: Partial<WalkOptions> = {}): WalkOptions => ({
  firstChunkSize: root.byteLength,
  hierarchySize: BIG,
  octreeSize: BIG,
  visibility: false,
  read,
  signal: new AbortController().signal,
  budget: { remaining: BIG },
  ...over,
});

describe('UT-455 根から proxy を辿って全塊と全ノードの範囲を列挙する', () => {
  it('塊は根・r1・r12、ノードは r・r0・r1・r12', async () => {
    // 根: r(子 0・1)、r0(葉)、r1(PROXY → offset 100・size 44)
    const root = records([
      [NORMAL, 0b11, 10, 0, 50],
      [LEAF, 0, 5, 50, 30],
      [PROXY, 0, 0, 100, 44],
    ]);
    // r1 の塊: r1(子 2)、r12(PROXY → offset 200・size 22)
    const r1 = records([
      [NORMAL, 0b100, 7, 80, 40],
      [PROXY, 0, 0, 200, 22],
    ]);
    const r12 = records([[LEAF, 0, 3, 120, 20]]);
    const { read, calls } = reader({ 0: root, 100: r1, 200: r12 });
    const out = await walkHierarchy(opts(root, read));
    expect(out.chunks.map((c) => [c.name, c.offset, c.size])).toEqual([
      ['r', 0, root.byteLength],
      ['r1', 100, 44],
      ['r12', 200, 22],
    ]);
    expect(calls).toEqual([
      [0, root.byteLength],
      [100, 44],
      [200, 22],
    ]);
    expect(out.nodes).toEqual([
      { name: 'r', offset: 0, size: 50 },
      { name: 'r0', offset: 50, size: 30 },
      { name: 'r1', offset: 80, size: 40 },
      { name: 'r12', offset: 120, size: 20 },
    ]);
  });
});

describe('UT-456 安全な整数を超える範囲とファイルの外を指す塊は invalid', () => {
  const rootWith = (proxyOffset: number | bigint, proxySize: number | bigint) => records([[NORMAL, 0b1, 1, 0, 10], [PROXY, 0, 0, proxyOffset, proxySize]]);
  it('a. proxy が offset 990・size 10 は読む', async () => {
    const root = rootWith(990, 10);
    const { read, calls } = reader({ 0: root, 990: records([[LEAF, 0, 1, 10, 5]]).slice(0, 10) });
    // 塊の中身は読みの後で解析されるので、ここでは読みの関数が呼ばれることだけを見る。
    await walkHierarchy(opts(root, read, { hierarchySize: 1000 })).catch(() => undefined);
    expect(calls).toContainEqual([990, 10]);
  });
  it('b. offset 990・size 11 は invalid で読みの関数を呼ばない', async () => {
    const root = rootWith(990, 11);
    const { read, calls } = reader({ 0: root });
    await expect(walkHierarchy(opts(root, read, { hierarchySize: 1000 }))).rejects.toMatchObject({ kind: 'invalid' });
    expect(calls).toEqual([[0, root.byteLength]]);
  });
  it.each([
    ['c. ノードの offset が 2^53', 2n ** 53n, 10],
    ['d. ノードの size が 2^53', 0, 2n ** 53n],
  ] as const)('%s は invalid', async (_n, offset, size) => {
    const root = records([[LEAF, 0, 1, offset, size]]);
    const { read } = reader({ 0: root });
    await expect(walkHierarchy(opts(root, read, { hierarchySize: 1000 }))).rejects.toMatchObject({ kind: 'invalid' });
  });
});

describe('UT-457 塊の読みの失敗と取り消しで走査を止める', () => {
  const root = records([
    [NORMAL, 0b111, 1, 0, 10],
    [PROXY, 0, 0, 100, 22],
    [PROXY, 0, 0, 200, 22],
    [PROXY, 0, 0, 300, 22],
  ]);
  const leaf = (o: number) => records([[LEAF, 0, 1, o, 5]]);
  it('a. 2 つ目の読みが network なら network で、3 つ目を読まない', async () => {
    const calls: number[] = [];
    const read = async (offset: number) => {
      calls.push(offset);
      if (offset === 200) throw new IvionError('network');
      return offset === 0 ? root : leaf(offset);
    };
    await expect(walkHierarchy(opts(root, read))).rejects.toMatchObject({ kind: 'network' });
    expect(calls).toEqual([0, 100, 200]);
  });
  it('b. 1 つ目の読みの最中に signal を切ると aborted で、それ以降を読まない', async () => {
    const controller = new AbortController();
    const calls: number[] = [];
    const read = async (offset: number) => {
      calls.push(offset);
      if (offset === 100) controller.abort();
      return offset === 0 ? root : leaf(offset);
    };
    await expect(walkHierarchy(opts(root, read, { signal: controller.signal }))).rejects.toMatchObject({ kind: 'aborted' });
    expect(calls).toEqual([0, 100]);
  });
});

describe('UT-W204 走査の proxy の入れ子と可視性の層の分岐', () => {
  it('a. proxy が 4 段の入れ子は 5 つの塊を順に読む', async () => {
    const chunks: Record<number, Uint8Array> = {};
    const names = ['r', 'r0', 'r00', 'r000', 'r0000'];
    for (let depth = 0; depth < 5; depth++) {
      const offset = depth * 100;
      chunks[offset] = depth === 4 ? records([[LEAF, 0, 1, depth, 1]]) : records([[NORMAL, 0b1, 1, depth, 1], [PROXY, 0, 0, offset + 100, 44]]);
    }
    // 塊の大きさを合わせる(入れ子の塊は 2 レコード = 44 バイト、最後は 22 バイト)。
    chunks[400] = records([[LEAF, 0, 1, 4, 1], [LEAF, 0, 1, 5, 1]]).slice(0, 22);
    for (let d = 1; d < 4; d++) chunks[d * 100] = records([[NORMAL, 0b1, 1, d, 1], [PROXY, 0, 0, d * 100 + 100, d === 3 ? 22 : 44]]);
    chunks[0] = records([[NORMAL, 0b1, 1, 0, 1], [PROXY, 0, 0, 100, 44]]);
    const { read, calls } = reader(chunks);
    const out = await walkHierarchy(opts(chunks[0]!, read));
    expect(calls.map(([o]) => o)).toEqual([0, 100, 200, 300, 400]);
    expect(out.chunks.map((c) => c.name)).toEqual(names);
  });
  it('b. 根に proxy が無ければ塊 1 つ', async () => {
    const root = records([[NORMAL, 0b1, 1, 0, 10], [LEAF, 0, 1, 10, 10]]);
    const { read, calls } = reader({ 0: root });
    const out = await walkHierarchy(opts(root, read));
    expect(calls).toHaveLength(1);
    expect(out.chunks).toHaveLength(1);
    expect(out.nodes.map((n) => n.name)).toEqual(['r', 'r0']);
  });
  it('c. 可視性の層の塊は可視性の値によらず全ノードを列挙する', async () => {
    // 上位 4 bit: 0 部分可視・1 全可視・2 全不可視。
    const root = records([
      [NORMAL | (1 << 4), 0b111, 3, 0, 4],
      [LEAF | (0 << 4), 0, 1, 4, 2],
      [LEAF | (1 << 4), 0, 1, 6, 2],
      [LEAF | (2 << 4), 0, 1, 8, 2],
    ]);
    const { read } = reader({ 0: root });
    const out = await walkHierarchy(opts(root, read, { visibility: true }));
    expect(out.nodes.map((n) => n.name)).toEqual(['r', 'r0', 'r1', 'r2']);
  });
});
