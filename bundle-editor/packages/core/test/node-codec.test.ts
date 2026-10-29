// potree/node-codec.ts の単体試験(test-unit/potree.yml の UT-75〜77)。
import { brotliDecompressSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { BundleEditorError } from '../src/errors.ts';
import {
  attributeByteSize,
  compressNode,
  decodeNode,
  decompressNode,
  encodeNode,
  pointByteSize,
  type PotreeAttribute,
} from '../src/potree/node-codec.ts';
import { makePotree, SYNTH_POINT_BYTES, type SynthAttributeName } from './synth/index.ts';

/** metadata の attributes の形(position・rgb の size は Potree の慣例の 12・6)。 */
function attributesOf(names: readonly SynthAttributeName[]): PotreeAttribute[] {
  const json: Record<SynthAttributeName, number> = { position: 12, rgb: 6, normal_oct16: 2, intensity: 2 };
  return names.map((name) => ({ name, size: json[name] }));
}

function expectPotreeNode(fn: () => unknown, node: string): void {
  let caught: unknown;
  try {
    fn();
  } catch (e) {
    caught = e;
  }
  expect(caught).toBeInstanceOf(BundleEditorError);
  expect((caught as BundleEditorError).code).toBe('POTREE_NODE');
  expect((caught as BundleEditorError).params['node']).toBe(node);
}

describe('node-codec', () => {
  const variants: [string, SynthAttributeName[]][] = [
    ['a', ['position', 'rgb', 'normal_oct16']],
    ['b', ['position', 'intensity', 'rgb']],
  ];

  it.each(variants)('UT-75 %s: 解凍後の中身を復号し、再符号化で元とバイト一致する', (_label, names) => {
    const potree = makePotree({ attributes: names });
    const attributes = attributesOf(names);
    expect(pointByteSize(attributes)).toBe(26);
    for (const n of potree.nodes) {
      expect(n.pointCount).toBe(5);
      const decoded = decodeNode(n.raw, attributes, n.pointCount, n.name);
      expect(decoded.pointCount).toBe(5);
      expect([...decoded.positions]).toEqual(n.points.flatMap((p) => [...p.position]));
      expect([...(decoded.colors ?? [])]).toEqual(n.points.flatMap((p) => [...p.color]));
      const otherNames = names.filter((x) => x !== 'position' && x !== 'rgb');
      expect(decoded.others.map((o) => o.name)).toEqual(otherNames);
      for (const o of decoded.others) {
        expect(o.data.length).toBe(5 * SYNTH_POINT_BYTES[o.name as SynthAttributeName]);
        expect(o.data).toEqual(Buffer.concat(n.points.map((p) => p.others[o.name]!)));
      }
      expect(encodeNode(decoded, attributes)).toEqual(n.raw);
    }
  });

  it('UT-75 rgb の属性が無ければ色は null', () => {
    const potree = makePotree({ attributes: ['position', 'intensity'] });
    const n = potree.node('r');
    const attributes = attributesOf(['position', 'intensity']);
    const decoded = decodeNode(n.raw, attributes, n.pointCount, n.name);
    expect(decoded.colors).toBeNull();
    expect(encodeNode(decoded, attributes)).toEqual(n.raw);
  });

  it('UT-76 解凍後の長さが pointCount × 1 点の大きさの合計と違えば POTREE_NODE', () => {
    const potree = makePotree();
    const raw = potree.node('r03').raw;
    const attributes = attributesOf(['position', 'rgb', 'normal_oct16']);
    expect(raw.length).toBe(130);
    expectPotreeNode(() => decodeNode(raw.subarray(0, 129), attributes, 5, 'r03'), 'r03');
    expectPotreeNode(() => decodeNode(Buffer.concat([raw, Buffer.alloc(1)]), attributes, 5, 'r03'), 'r03');
  });

  it('UT-77 点 0 のノードは 0 バイトの中身と相互に変換できる', () => {
    const attributes = attributesOf(['position', 'rgb', 'normal_oct16']);
    const decoded = decodeNode(Buffer.alloc(0), attributes, 0, 'r1');
    expect(decoded.pointCount).toBe(0);
    expect(decoded.positions.length).toBe(0);
    expect(decoded.colors?.length).toBe(0);
    expect(decoded.others.map((o) => [o.name, o.data.length])).toEqual([['normal_oct16', 0]]);
    expect(encodeNode(decoded, attributes).length).toBe(0);
    expect(decompressNode(Buffer.alloc(0), 'r1').length).toBe(0);
  });

  it('属性の 1 点の大きさは position 16・rgb 8・その他は size', () => {
    expect(attributeByteSize({ name: 'position', size: 12 })).toBe(16);
    expect(attributeByteSize({ name: 'rgb', size: 6 })).toBe(8);
    expect(attributeByteSize({ name: 'intensity', size: 2 })).toBe(2);
  });

  it('Brotli の圧縮・解凍が往復し、解凍できない入力は POTREE_NODE', () => {
    const raw = makePotree().node('r').raw;
    const compressed = compressNode(raw);
    expect(brotliDecompressSync(compressed)).toEqual(raw);
    expect(decompressNode(compressed, 'r')).toEqual(raw);
    expectPotreeNode(() => decompressNode(Buffer.from([0xff, 0xff, 0xff, 0xff]), 'r1'), 'r1');
  });

  it('符号化に渡した点の長さの食い違い・欠けた属性は INTERNAL', () => {
    const attributes = attributesOf(['position', 'rgb', 'normal_oct16']);
    const n = makePotree().node('r');
    const decoded = decodeNode(n.raw, attributes, 5, 'r');
    const bad = [
      { ...decoded, positions: decoded.positions.subarray(0, 3) },
      { ...decoded, colors: null },
      { ...decoded, colors: decoded.colors!.subarray(0, 3) },
      { ...decoded, others: [] },
      { ...decoded, others: [{ name: 'normal_oct16', data: Buffer.alloc(3) }] },
    ];
    for (const b of bad) {
      expect(() => encodeNode(b, attributes)).toThrow(expect.objectContaining({ code: 'INTERNAL' }));
    }
  });
});
