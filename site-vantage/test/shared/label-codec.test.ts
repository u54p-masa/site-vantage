// shared/label-codec.ts の points.svl の符号化と復号(詳細設計 §15.8.2)。renderer の形(CompressionStream)と main の形(zlib)の往復も見る。
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { zlibZip } from '../../src/main/ai/label-repository.ts';
import { AI_LIMITS } from '../../src/shared/ai-api.ts';
import { countLabelPoints, decodeLabelPoints, encodeLabelPoints, isLabelFileSize, streamZip, type LabelPoints } from '../../src/shared/label-codec.ts';

const u32 = (v: number): number[] => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
const ascii = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));
const points = (list: readonly { dataset: number; nodes: readonly { name: string; indices: readonly number[] }[] }[]): LabelPoints =>
  list.map((d) => ({ dataset: d.dataset, nodes: d.nodes.map((n) => ({ name: n.name, indices: Uint32Array.from(n.indices) })) }));
const plain = (p: LabelPoints): unknown => p.map((d) => ({ dataset: d.dataset, nodes: d.nodes.map((n) => ({ name: n.name, indices: [...n.indices] })) }));

/** 見出しとノードを手で並べたファイル(本体は zlib で圧縮した LEB128 のバイト列を渡す)。 */
function handMade(datasets: readonly { id: number; nodes: readonly { name: string; count: number; body: Uint8Array }[] }[], extra: number[] = []): Uint8Array {
  const out: number[] = [...ascii('SVL1'), ...u32(datasets.length)];
  for (const d of datasets) {
    out.push(...u32(d.id), ...u32(d.nodes.length));
    for (const n of d.nodes) out.push(n.name.length, ...ascii(n.name), ...u32(n.count), ...u32(n.body.length), ...n.body);
  }
  out.push(...extra);
  return Uint8Array.from(out);
}
const body = (leb: number[]): Uint8Array => new Uint8Array(deflateRawSync(Uint8Array.from(leb)));
const decode = (bytes: Uint8Array, expected: number | null = null) => decodeLabelPoints(bytes, zlibZip, expected);

describe('label-codec', () => {
  it('UT-1756 points.svl の符号化は決めたバイトの並びになる', async () => {
    const bytes = await encodeLabelPoints(points([{ dataset: 5, nodes: [{ name: 'r0', indices: [0, 5, 300] }, { name: 'r10', indices: [16_384] }] }]), zlibZip);
    let at = 0;
    const take = (n: number): number[] => {
      const part = [...bytes.subarray(at, at + n)];
      at += n;
      return part;
    };
    expect(take(4)).toEqual(ascii('SVL1'));
    expect(take(4)).toEqual(u32(1));
    expect(take(8)).toEqual([...u32(5), ...u32(2)]);
    const node = (name: string, count: number): number[] => {
      expect(take(1 + name.length)).toEqual([name.length, ...ascii(name)]);
      expect(take(4)).toEqual(u32(count));
      const [a, b, c, d] = take(4);
      const length = a! | (b! << 8) | (c! << 16) | (d! << 24);
      return [...inflateRawSync(bytes.subarray(at, (at += length)))];
    };
    expect(node('r0', 3)).toEqual([0x00, 0x05, 0xa7, 0x02]);
    expect(node('r10', 1)).toEqual([0x80, 0x80, 0x01]);
    expect(at).toBe(bytes.length);
    // renderer の形でも同じ見出しと同じ本体(展開の後)になる。
    const viaStream = await decode(await encodeLabelPoints(points([{ dataset: 5, nodes: [{ name: 'r0', indices: [0, 5, 300] }, { name: 'r10', indices: [16_384] }] }]), streamZip));
    expect(viaStream.ok && plain(viaStream.points)).toEqual([{ dataset: 5, nodes: [{ name: 'r0', indices: [0, 5, 300] }, { name: 'r10', indices: [16_384] }] }]);
  });

  it('UT-1757 points.svl を読むと点の指しが戻る(renderer の形と main の形のどちらの向きでも)', async () => {
    const source = points([
      { dataset: 2, nodes: [{ name: 'r', indices: [0, 1, 2, 4_294_967_295] }, { name: 'r07', indices: [7, 8] }] },
      { dataset: 9, nodes: [{ name: 'r1234567', indices: [0, 2 ** 31, 4_294_967_294] }] },
    ]);
    const total = countLabelPoints(source);
    for (const [encodeWith, decodeWith] of [
      [streamZip, zlibZip],
      [zlibZip, streamZip],
    ] as const) {
      const bytes = await encodeLabelPoints(source, encodeWith);
      const result = await decodeLabelPoints(bytes, decodeWith, total);
      expect(result.ok).toBe(true);
      if (!result.ok) continue;
      expect(plain(result.points)).toEqual(plain(source));
      expect(result.pointCount).toBe(9);
    }
  });

  describe('UT-1758 壊れた points.svl は記録を読めないにする', () => {
    const good = (): Uint8Array => handMade([{ id: 1, nodes: [{ name: 'r0', count: 2, body: body([3, 2]) }] }]);
    it('元の形は読める', async () => {
      expect(await decode(good(), 2)).toMatchObject({ ok: true, pointCount: 2 });
    });
    const cases: [string, () => Uint8Array, number | null][] = [
      ['a. 印が SVL0', () => Uint8Array.from([...ascii('SVL0'), ...good().subarray(4)]), null],
      ['b. 途中で切れる', () => good().subarray(0, good().length - 3), null],
      ['b. 見出しの途中で切れる', () => good().subarray(0, 6), null],
      ['c. 名前の長さ 0', () => handMade([{ id: 1, nodes: [{ name: '', count: 1, body: body([0]) }] }]), null],
      ['c. 名前の長さ 33', () => handMade([{ id: 1, nodes: [{ name: `r${'0'.repeat(32)}`, count: 1, body: body([0]) }] }]), null],
      ['d. 名前が r8', () => handMade([{ id: 1, nodes: [{ name: 'r8', count: 1, body: body([0]) }] }]), null],
      ['d. 名前が x0', () => handMade([{ id: 1, nodes: [{ name: 'x0', count: 1, body: body([0]) }] }]), null],
      // 差は符号なしなので、降順は u32 を超える値(2^32 − 1 + 差)として現れる。
      ['e. 番号が降順(u32 を越える)', () => handMade([{ id: 1, nodes: [{ name: 'r', count: 2, body: body([0xff, 0xff, 0xff, 0xff, 0x0f, 0x01]) }] }]), null],
      ['f. 番号の重複(差 0)', () => handMade([{ id: 1, nodes: [{ name: 'r', count: 2, body: body([3, 0]) }] }]), null],
      ['g. 点数より番号が少ない', () => handMade([{ id: 1, nodes: [{ name: 'r', count: 3, body: body([3, 2]) }] }]), null],
      ['g. 点数より番号が多い', () => handMade([{ id: 1, nodes: [{ name: 'r', count: 1, body: body([3, 2]) }] }]), null],
      ['h. 点数の合計が記録の pointCount と違う', good, 3],
      ['i. 本体が deflate-raw として戻らない', () => handMade([{ id: 1, nodes: [{ name: 'r', count: 1, body: Uint8Array.from([0xff, 0xff, 0xff]) }] }]), null],
      ['j. 最後の後に余りのバイト', () => handMade([{ id: 1, nodes: [{ name: 'r0', count: 2, body: body([3, 2]) }] }], [0]), null],
    ];
    for (const [title, make, expected] of cases) {
      it(title, async () => {
        for (const zip of [zlibZip, streamZip]) await expect(decodeLabelPoints(make(), zip, expected)).resolves.toEqual({ ok: false });
      });
    }
  });

  it('UT-1759 点数は 2,000 万まで、ファイルは 128 MiB まで', { timeout: 60_000 }, async () => {
    // ファイルの大きさの見出しの検証。
    expect(isLabelFileSize(AI_LIMITS.labelFileBytesMax)).toBe(true);
    expect(isLabelFileSize(AI_LIMITS.labelFileBytesMax + 1)).toBe(false);
    expect(AI_LIMITS.labelFileBytesMax).toBe(134_217_728);
    // 20,000,000 点は符号化して読める。
    const max = AI_LIMITS.labelPointsMax;
    expect(max).toBe(20_000_000);
    const indices = new Uint32Array(max);
    for (let i = 0; i < max; i++) indices[i] = i;
    const big: LabelPoints = [{ dataset: 1, nodes: [{ name: 'r', indices }] }];
    const bytes = await encodeLabelPoints(big, zlibZip);
    expect(await decode(bytes, max)).toMatchObject({ ok: true, pointCount: max });
    // +1 は符号化を受けず、それを名乗るファイルは展開の前に読めないにする。
    const over: LabelPoints = [{ dataset: 1, nodes: [{ name: 'r', indices }, { name: 'r0', indices: Uint32Array.of(0) }] }];
    await expect(encodeLabelPoints(over, zlibZip)).rejects.toThrow(RangeError);
    const claimed = handMade([{ id: 1, nodes: [{ name: 'r', count: max + 1, body: body([0]) }] }]);
    expect(await decode(claimed)).toEqual({ ok: false });
    // 128 MiB を超えるファイルは中身を見ずに読めないにする。
    const huge = new Uint8Array(AI_LIMITS.labelFileBytesMax + 1);
    huge.set(ascii('SVL1'));
    expect(await decode(huge)).toEqual({ ok: false });
  });

  describe('UT-W952 label-codec の分岐', () => {
    it('データセット 0 個とノード 0 個のデータセット・点数 0 のノード', async () => {
      for (const zip of [zlibZip, streamZip]) {
        expect(await decodeLabelPoints(await encodeLabelPoints([], zip), zip, 0)).toEqual({ ok: true, points: [], pointCount: 0 });
        const empty = await encodeLabelPoints([{ dataset: 3, nodes: [] }, { dataset: 4, nodes: [{ name: 'r', indices: new Uint32Array(0) }] }], zip);
        const result = await decodeLabelPoints(empty, zip, 0);
        expect(result.ok).toBe(true);
        if (result.ok) expect(plain(result.points)).toEqual([{ dataset: 3, nodes: [] }, { dataset: 4, nodes: [{ name: 'r', indices: [] }] }]);
      }
    });
    it('LEB128 の 5 バイト目まで続く値と、途中で切れる LEB128', async () => {
      const five = handMade([{ id: 1, nodes: [{ name: 'r', count: 1, body: body([0xff, 0xff, 0xff, 0xff, 0x0f]) }] }]);
      const result = await decode(five, 1);
      expect(result.ok && [...result.points[0]!.nodes[0]!.indices]).toEqual([4_294_967_295]);
      expect(await decode(handMade([{ id: 1, nodes: [{ name: 'r', count: 1, body: body([0xff, 0xff]) }] }]))).toEqual({ ok: false });
      // 6 バイト目に続く LEB128 は u32 の形ではない。
      expect(await decode(handMade([{ id: 1, nodes: [{ name: 'r', count: 1, body: body([0x80, 0x80, 0x80, 0x80, 0x80, 0x00]) }] }]))).toEqual({ ok: false });
    });
    it('符号化の呼び手の誤り(昇順でない・名前の形・データセットの ID)は RangeError', async () => {
      await expect(encodeLabelPoints(points([{ dataset: 1, nodes: [{ name: 'r', indices: [2, 2] }] }]), zlibZip)).rejects.toThrow(RangeError);
      await expect(encodeLabelPoints(points([{ dataset: 1, nodes: [{ name: 'r9', indices: [1] }] }]), zlibZip)).rejects.toThrow(RangeError);
      await expect(encodeLabelPoints(points([{ dataset: -1, nodes: [] }]), zlibZip)).rejects.toThrow(RangeError);
    });
    it('展開の後が上限を超える本体は読めない', async () => {
      // 点数 1 なのに 6 バイト以上に展開される本体。
      expect(await decode(handMade([{ id: 1, nodes: [{ name: 'r', count: 1, body: body([1, 1, 1, 1, 1, 1, 1]) }] }]))).toEqual({ ok: false });
    });
  });
});
