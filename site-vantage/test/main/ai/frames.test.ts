// frames.ts(詳細設計 §15.2.1)。期待のバイト列は試験の中で 'SVF1'・u32 LE・UTF-8 の JSON・塊を手で連結して作る。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildFrames, readFrames } from '../../../src/main/ai/frames.ts';

afterEach(() => {
  vi.restoreAllMocks();
});

/** 手で枠を作る(見出しの JSON の文字列と塊)。 */
function handFrame(headJson: string | Uint8Array, blobs: readonly Uint8Array[], opts: { magic?: string; headLength?: number } = {}): Uint8Array {
  const head = typeof headJson === 'string' ? Buffer.from(headJson, 'utf8') : Buffer.from(headJson);
  const len = Buffer.alloc(4);
  len.writeUInt32LE(opts.headLength ?? head.byteLength, 0);
  return new Uint8Array(Buffer.concat([Buffer.from(opts.magic ?? 'SVF1', 'ascii'), len, head, ...blobs.map((b) => Buffer.from(b))]));
}

const A = new Uint8Array([1, 2, 3]);
const B = new Uint8Array([4, 5, 6, 7, 8]);
const HEADER = { requestId: 7, text: '消火器の箱', method: 'word' };

describe('frames.ts', () => {
  it('UT-1614 SVF1 の枠を組み立てると決めたバイトの並びになる', () => {
    const built = buildFrames(HEADER, [A, B]);
    const headJson = JSON.stringify({ ...HEADER, blobs: [{ offset: 0, length: 3 }, { offset: 3, length: 5 }] });
    const expected = handFrame(headJson, [A, B]);
    expect(Buffer.from(built).equals(Buffer.from(expected))).toBe(true);
    // 見出しの長さは文字の数でなくバイトの数。
    const headLen = Buffer.from(built).readUInt32LE(4);
    expect(headLen).toBe(Buffer.byteLength(headJson, 'utf8'));
    expect(headLen).not.toBe(headJson.length);
  });

  it('UT-1615 SVF1 の枠を読むと見出しと塊が戻る', () => {
    const r1 = readFrames(buildFrames(HEADER, [A, B]));
    expect(r1.ok).toBe(true);
    if (!r1.ok) return;
    expect(r1.header).toEqual({ ...HEADER, blobs: [{ offset: 0, length: 3 }, { offset: 3, length: 5 }] });
    expect(r1.blobs.map((b) => [...b])).toEqual([[...A], [...B]]);
    // 塊 1 つで本文の終わりちょうどで尽きる。
    const r2 = readFrames(handFrame(JSON.stringify({ blobs: [{ offset: 0, length: 3 }] }), [A]));
    expect(r2.ok && r2.blobs.length === 1 && r2.blobs[0]?.byteLength === 3).toBe(true);
    // 面の画像 3,048,192 バイトの塊 6 つ。
    const faces = Array.from({ length: 6 }, (_, i) => new Uint8Array(1008 * 1008 * 3).fill(i + 1));
    const r3 = readFrames(buildFrames({ faceSize: 1008 }, faces));
    expect(r3.ok).toBe(true);
    if (!r3.ok) return;
    expect(r3.blobs).toHaveLength(6);
    r3.blobs.forEach((b, i) => {
      expect(b.byteLength).toBe(3_048_192);
      expect(b[0]).toBe(i + 1);
      expect(b[b.byteLength - 1]).toBe(i + 1);
    });
    expect((r3.header['blobs'] as { offset: number; length: number }[]).map((e) => e.length)).toEqual(Array(6).fill(3_048_192));
  });

  /** UT-1616 a〜k の壊れた枠。 */
  const broken: Record<string, () => Uint8Array> = {
    a: () => handFrame(JSON.stringify({ blobs: [] }), [], { magic: 'SVF0' }),
    b: () => new Uint8Array([0x53, 0x56, 0x46, 0x31, 0, 0, 0]),
    c1: () => handFrame(JSON.stringify({ blobs: [] }), [], { headLength: 1000 }),
    c2: () => handFrame(JSON.stringify({ blobs: [] }), [], { headLength: 0xffffffff }),
    d: () => handFrame('', [], { headLength: 0 }),
    e1: () => handFrame('{"blobs": [', []),
    e2: () => handFrame(new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]), []),
    f: () => handFrame(JSON.stringify({ blobs: { offset: 0, length: 3 } }), [A]),
    g: () => handFrame(JSON.stringify({ blobs: [{ offset: 0, length: 3 }, { offset: 2, length: 1 }] }), [A]),
    h: () => handFrame(JSON.stringify({ blobs: [{ offset: 0, length: 1 }, { offset: 2, length: 1 }] }), [A]),
    i: () => handFrame(JSON.stringify({ blobs: [{ offset: 0, length: 3 }] }), [A, B]),
    j: () => handFrame(JSON.stringify({ blobs: [{ offset: 0, length: 4 }] }), [A]),
    k1: () => handFrame(JSON.stringify({ blobs: [{ offset: -1, length: 3 }] }), [A]),
    k2: () => handFrame(JSON.stringify({ blobs: [{ offset: 0.5, length: 3 }] }), [A]),
  };

  it('UT-1616 壊れた枠は形の不正にする', () => {
    for (const [name, make] of Object.entries(broken)) {
      let r;
      expect(() => (r = readFrames(make())), name).not.toThrow();
      expect(r, name).toEqual({ ok: false });
    }
    // c: 見出しの長さぶんを読もうとしない(復号に入らない)。
    const decode = vi.spyOn(TextDecoder.prototype, 'decode');
    expect(readFrames(broken['c2']!())).toEqual({ ok: false });
    expect(decode).not.toHaveBeenCalled();
  });

  it('UT-W901 読みの各検査の分岐と塊 0 個', () => {
    // 各検査が単独で失敗を返す(他の条件は正しい形のまま 1 つだけ崩す)。
    for (const name of Object.keys(broken)) expect(readFrames(broken[name]!()).ok, name).toBe(false);
    // 見出しが JSON の配列・null・数、blobs の行が余計なキーを持つ、length が文字列。
    for (const head of ['[]', 'null', '1', JSON.stringify({ blobs: [{ offset: 0, length: 3, x: 1 }] }), JSON.stringify({ blobs: [{ offset: 0, length: '3' }] })]) {
      expect(readFrames(handFrame(head, [A])).ok, head).toBe(false);
    }
    // 塊 0 個(blobs が空で見出しの後に何も無い)は通る。
    const r = readFrames(handFrame(JSON.stringify({ blobs: [] }), []));
    expect(r).toEqual({ ok: true, header: { blobs: [] }, blobs: [] });
    // 本文が別のバッファの途中にあっても読める(byteOffset を見る)。
    const inner = buildFrames({ x: 1 }, [A]);
    const outer = new Uint8Array(inner.byteLength + 5);
    outer.set(inner, 5);
    expect(readFrames(outer.subarray(5)).ok).toBe(true);
  });
});
