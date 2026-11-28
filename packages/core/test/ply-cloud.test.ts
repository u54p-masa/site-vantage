// 間引き点群 PLY(詳細設計 §2.5・§4.6。test-unit/ply.yml の UT-100〜UT-104・UT-W30)。
import { describe, expect, it } from 'vitest';
import { BundleEditorError } from '../src/errors.ts';
import { PlyCloud, parsePlyHeader } from '../src/ply/ply-cloud.ts';
import {
  CAMERA_ELEMENT,
  DEFAULT_PLY_VERTEX_PROPERTIES,
  DEFAULT_PLY_VERTICES,
  buildPly,
  makePly,
  type SynthPlyProperty,
  type SynthPlyVertex,
} from './synth/ply.ts';

const f32 = (v: number): number => Math.fround(v);

function expectVertex(cloud: PlyCloud, i: number, v: SynthPlyVertex): void {
  expect(cloud.getPosition(i)).toEqual(v.position.map(f32));
  expect(cloud.getColor(i)).toEqual([...v.color]);
}

function expectPlyFormat(fn: () => unknown, reason?: string): void {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(BundleEditorError);
    const err = e as BundleEditorError;
    expect(err.code).toBe('PLY_FORMAT');
    if (reason !== undefined) expect(err.params['reason']).toBe(reason);
    return;
  }
  expect.unreachable('PLY_FORMAT が投げられなかった');
}

/** 2 つの Buffer で違うバイトの位置の一覧。 */
function diffPositions(a: Buffer, b: Buffer): number[] {
  expect(a.length).toBe(b.length);
  const out: number[] = [];
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) out.push(i);
  return out;
}

describe('UT-100 PlyCloud.parse は頂点ごとの位置と色を返し、serialize は元とバイト一致する', () => {
  it('UT-100 頂点 5 件の位置と色が makePly に渡した値と一致し、serialize が入力とバイト一致する', () => {
    const ply = makePly();
    const cloud = PlyCloud.parse(ply.bytes);
    expect(cloud.vertexCount).toBe(5);
    expect(cloud.vertexRecordSize).toBe(31);
    expect(cloud.getPosition(0)).toEqual([1.5, -2.25, 3]);
    expect(cloud.getColor(0)).toEqual([255, 0, 128]);
    expect(cloud.getPosition(4)).toEqual([-1e6, 0, f32(1e-3)]);
    expect(cloud.getColor(4)).toEqual([0, 255, 1]);
    DEFAULT_PLY_VERTICES.forEach((v, i) => expectVertex(cloud, i, v));
    expect(cloud.serialize().equals(ply.bytes)).toBe(true);
  });

  it('UT-100 頂点の記録は頂点数 × 記録の大きさの連続した Buffer で、頂点 i の記録はその部分', () => {
    const ply = makePly();
    const cloud = PlyCloud.parse(ply.bytes);
    expect(cloud.vertexRecords.length).toBe(5 * 31);
    expect(cloud.vertexRecords.equals(ply.bytes.subarray(ply.vertexOffset, ply.vertexOffset + 5 * 31))).toBe(true);
    expect(cloud.vertexRecord(2).equals(ply.bytes.subarray(ply.vertexOffset + 62, ply.vertexOffset + 93))).toBe(true);
    expect(cloud.header.vertex.count).toBe(5);
    expect(cloud.header.byteLength).toBe(ply.headerLength);
    expect(cloud.header.text).toBe(ply.bytes.toString('latin1', 0, ply.headerLength));
  });

  it('UT-100 parsePlyHeader はヘッダだけ(本体の無いバイト列)からでも頂点数を返す', () => {
    const ply = makePly();
    const header = parsePlyHeader(ply.bytes.subarray(0, ply.headerLength));
    expect(header.vertex.count).toBe(5);
    expect(header.elements.map((e) => e.name)).toEqual(['vertex', 'camera']);
  });

  it('UT-100 範囲外の頂点の番号は RangeError', () => {
    const cloud = PlyCloud.parse(makePly().bytes);
    expect(() => cloud.getPosition(5)).toThrow(RangeError);
    expect(() => cloud.getColor(-1)).toThrow(RangeError);
    expect(() => cloud.vertexRecord(1.5)).toThrow(RangeError);
  });
});

describe('UT-101 頂点の位置と色を書き換えると、その頂点だけが変わり、法線・曲率と camera 要素は元のまま', () => {
  it('UT-101 頂点 2 を (9, 8, 7)・(1, 2, 3) にすると違いは頂点 2 の x〜blue の 15 バイトの範囲だけ', () => {
    const ply = makePly();
    const original = Buffer.from(ply.bytes);
    const cloud = PlyCloud.parse(ply.bytes);
    cloud.setPosition(2, 9, 8, 7);
    cloud.setColor(2, 1, 2, 3);
    const out = cloud.serialize();

    // 入力の Buffer は書き換えない(最初に書く時に写す)。
    expect(ply.bytes.equals(original)).toBe(true);

    const again = PlyCloud.parse(out);
    expect(again.getPosition(2)).toEqual([9, 8, 7]);
    expect(again.getColor(2)).toEqual([1, 2, 3]);
    DEFAULT_PLY_VERTICES.forEach((v, i) => {
      if (i !== 2) expectVertex(again, i, v);
    });

    const start = ply.vertexOffset + 2 * 31;
    const diff = diffPositions(original, out);
    expect(diff.length).toBeGreaterThan(0);
    for (const p of diff) {
      expect(p).toBeGreaterThanOrEqual(start);
      expect(p).toBeLessThan(start + 15);
    }
    // 法線・曲率と camera 要素は元のまま。
    expect(out.subarray(start + 15, start + 31).equals(original.subarray(start + 15, start + 31))).toBe(true);
    const cameraStart = ply.vertexOffset + 5 * 31;
    expect(out.subarray(cameraStart).equals(original.subarray(cameraStart))).toBe(true);
    expect(out.subarray(0, ply.headerLength).equals(original.subarray(0, ply.headerLength))).toBe(true);
  });
});

describe('UT-102 binary_little_endian でない・リストの性質がある・必須の性質が無い・長さが合わない PLY は PLY_FORMAT', () => {
  const withoutRed = DEFAULT_PLY_VERTEX_PROPERTIES.filter((p) => p.name !== 'red');
  const xDouble: SynthPlyProperty[] = DEFAULT_PLY_VERTEX_PROPERTIES.map((p) => (p.name === 'x' ? { name: 'x', type: 'double' } : p));
  const variants: readonly (readonly [string, Buffer, string])[] = [
    ['a format ascii 1.0', makePly({ format: 'ascii 1.0' }).bytes, 'format'],
    ['b format binary_big_endian 1.0', makePly({ format: 'binary_big_endian 1.0' }).bytes, 'format'],
    ['c face 要素にリストの性質', makePly({ listElement: true }).bytes, 'list'],
    ['d red の性質が無い', makePly({ vertexProperties: withoutRed }).bytes, 'property'],
    ['e x が double', makePly({ vertexProperties: xDouble }).bytes, 'property'],
    ['f ファイルが 1 バイト短い', makePly({ lengthDelta: -1 }).bytes, 'length'],
    ['g ファイルが 1 バイト長い', makePly({ lengthDelta: 1 }).bytes, 'length'],
    ['h end_header が無い', makePly({ omitEndHeader: true }).bytes, 'header'],
  ];
  for (const [name, bytes, reason] of variants) {
    it(`UT-102 ${name}`, () => {
      expectPlyFormat(() => PlyCloud.parse(bytes, { entry: 'a/pointcloud-pcs.ply' }), reason);
      try {
        PlyCloud.parse(bytes, { entry: 'a/pointcloud-pcs.ply' });
      } catch (e) {
        expect((e as BundleEditorError).params['entry']).toBe('a/pointcloud-pcs.ply');
      }
    });
  }

  const header = (lines: string[]): Buffer => Buffer.from(lines.join('\n') + '\n', 'latin1');
  const vertexLines = ['element vertex 0', ...['x', 'y', 'z'].map((n) => `property float ${n}`), ...['red', 'green', 'blue'].map((n) => `property uchar ${n}`)];
  const headerVariants: readonly (readonly [string, Buffer, string])[] = [
    ['先頭が ply でない', header(['plx', 'format binary_little_endian 1.0', ...vertexLines, 'end_header']), 'header'],
    ['format の行が無い', header(['ply', ...vertexLines, 'end_header']), 'format'],
    ['format の行が 2 つ', header(['ply', 'format binary_little_endian 1.0', 'format binary_little_endian 1.0', ...vertexLines, 'end_header']), 'format'],
    ['vertex の要素が無い', header(['ply', 'format binary_little_endian 1.0', 'element camera 0', 'property float a', 'end_header']), 'property'],
    ['要素より前の性質', header(['ply', 'format binary_little_endian 1.0', 'property float a', ...vertexLines, 'end_header']), 'header'],
    ['知らない型', header(['ply', 'format binary_little_endian 1.0', ...vertexLines, 'property half h', 'end_header']), 'property'],
    ['件数が数でない', header(['ply', 'format binary_little_endian 1.0', 'element vertex -1', ...vertexLines.slice(1), 'end_header']), 'header'],
    ['同じ名前の要素が 2 つ', header(['ply', 'format binary_little_endian 1.0', ...vertexLines, ...vertexLines, 'end_header']), 'header'],
    ['知らない行', header(['ply', 'format binary_little_endian 1.0', ...vertexLines, 'foo bar', 'end_header']), 'header'],
    ['end_header に余分な語', header(['ply', 'format binary_little_endian 1.0', ...vertexLines, 'end_header x']), 'header'],
    ['行末の前でバイト列が尽きる(打ち切ったヘッダ)', header(['ply', 'format binary_little_endian 1.0', ...vertexLines, 'end_header']).subarray(0, 40), 'header'],
  ];
  for (const [name, bytes, reason] of headerVariants) {
    it(`UT-102 ヘッダの変種: ${name}`, () => {
      expectPlyFormat(() => parsePlyHeader(bytes), reason);
      try {
        parsePlyHeader(bytes);
      } catch (e) {
        expect((e as BundleEditorError).params['entry']).toBe('');
      }
    });
  }

  it('UT-102 comment と obj_info の行は読み飛ばす', () => {
    const ply = buildPly({
      comments: ['made by synth'],
      elements: [{ name: 'vertex', properties: DEFAULT_PLY_VERTEX_PROPERTIES, records: [] }],
    });
    const bytes = Buffer.from(ply.bytes.toString('latin1').replace('comment made by synth\n', 'comment made by synth\nobj_info x\n'), 'latin1');
    expect(PlyCloud.parse(bytes).vertexCount).toBe(0);
  });
});

describe('UT-103 頂点の件数を書き戻すときは元の桁数に満たなければ左をゼロで詰め、超えるときだけ桁を増やす', () => {
  const cases: readonly (readonly [string, number, number, string])[] = [
    ['a "0000000005" を 3 件にすると "0000000003"', 10, 3, '0000000003'],
    ['b "5" を 12 件にすると "12"', 1, 12, '12'],
    ['c "05" を 7 件にすると "07"', 2, 7, '07'],
  ];
  for (const [name, digits, count, text] of cases) {
    it(`UT-103 ${name}`, () => {
      const ply = makePly({ countDigits: digits });
      const cloud = PlyCloud.parse(ply.bytes);
      const records = Buffer.alloc(count * 31);
      for (let i = 0; i < count; i++) cloud.vertexRecord(i % 5).copy(records, i * 31);
      cloud.replaceVertices(records, count);
      expect(cloud.vertexCount).toBe(count);
      const out = cloud.serialize();

      const originalHeader = ply.bytes.toString('latin1', 0, ply.headerLength);
      const expectedHeader = originalHeader.replace(/element vertex \d+/, `element vertex ${text}`);
      const header = parsePlyHeader(out);
      expect(header.text).toBe(expectedHeader);
      expect(out.subarray(header.byteLength, header.byteLength + count * 31).equals(records)).toBe(true);
      expect(out.subarray(header.byteLength + count * 31).equals(ply.bytes.subarray(ply.vertexOffset + 5 * 31))).toBe(true);

      const again = PlyCloud.parse(out);
      expect(again.vertexCount).toBe(count);
      for (let i = 0; i < count; i++) expectVertex(again, i, DEFAULT_PLY_VERTICES[i % 5] as SynthPlyVertex);
    });
  }

  it('UT-103 差し替えた後の書く口は差し替えた記録を書き換え、長さの合わない差し替えは RangeError', () => {
    const cloud = PlyCloud.parse(makePly().bytes);
    const records = Buffer.from(cloud.vertexRecords.subarray(0, 2 * 31));
    cloud.replaceVertices(records, 2);
    cloud.setColor(1, 7, 7, 7);
    expect(cloud.getColor(1)).toEqual([7, 7, 7]);
    expect(cloud.vertexRecords).toBe(records);
    expect(() => cloud.replaceVertices(Buffer.alloc(30), 1)).toThrow(RangeError);
    expect(() => cloud.replaceVertices(Buffer.alloc(0), -1)).toThrow(RangeError);
    cloud.replaceVertices(Buffer.alloc(0), 0);
    expect(PlyCloud.parse(cloud.serialize()).vertexCount).toBe(0);
  });
});

describe('UT-104 性質の型と別名から記録の大きさを求め、頂点より前の要素も元のまま写す', () => {
  it('UT-104 meta 21 バイト・vertex 36 バイトとして長さの検査を通り、serialize が入力とバイト一致する', () => {
    const vertices: readonly (readonly [number, number, number, number, number, number])[] = [
      [1, 2, 3, 4, 5, 6],
      [-7.5, 8.25, 0, 255, 0, 9],
      [100, -200, 300, 10, 20, 30],
    ];
    const ply = buildPly({
      elements: [
        {
          name: 'meta',
          properties: ['char a', 'short b', 'ushort c', 'int d', 'uint e', 'double f'].map((s) => {
            const [type, name] = s.split(' ') as [string, string];
            return { name, type };
          }),
          records: [[-1, -2, 3, -4, 5, 6.5], [7, 8, 9, 10, 11, 12.25]],
        },
        {
          name: 'vertex',
          properties: [
            'float32 x', 'float32 y', 'float32 z', 'uint8 red', 'uint8 green', 'uint8 blue',
            'int8 g', 'int16 h', 'uint16 i', 'int32 j', 'uint32 k', 'float64 l',
          ].map((s) => {
            const [type, name] = s.split(' ') as [string, string];
            return { name, type };
          }),
          records: vertices.map((v, n) => [...v, -n, -300, 60000, -70000, 4000000000, n + 0.5]),
        },
        CAMERA_ELEMENT,
      ],
    });
    const cloud = PlyCloud.parse(ply.bytes);
    const [meta, vertex, camera] = cloud.header.elements;
    expect(meta?.recordSize).toBe(21);
    expect(vertex?.recordSize).toBe(36);
    expect(camera?.recordSize).toBe(12);
    expect(vertex?.properties.map((p) => [p.name, p.offset, p.size])).toEqual([
      ['x', 0, 4], ['y', 4, 4], ['z', 8, 4], ['red', 12, 1], ['green', 13, 1], ['blue', 14, 1],
      ['g', 15, 1], ['h', 16, 2], ['i', 18, 2], ['j', 20, 4], ['k', 24, 4], ['l', 28, 8],
    ]);
    vertices.forEach((v, i) => {
      expect(cloud.getPosition(i)).toEqual([v[0], v[1], v[2]]);
      expect(cloud.getColor(i)).toEqual([v[3], v[4], v[5]]);
    });
    expect(cloud.serialize().equals(ply.bytes)).toBe(true);

    // 頂点を書き換えても meta と camera のバイト列は元のまま。
    cloud.setPosition(0, 0, 0, 0);
    const out = cloud.serialize();
    const metaStart = ply.headerLength;
    expect(out.subarray(metaStart, metaStart + 42).equals(ply.bytes.subarray(metaStart, metaStart + 42))).toBe(true);
    expect(out.subarray(out.length - 12).equals(ply.bytes.subarray(ply.bytes.length - 12))).toBe(true);
  });
});

describe('UT-W30 位置と色の記録内の位置は性質の並びから求める(色が位置より前でも正しく読む)', () => {
  it('UT-W30 nx・red・green・blue・curvature・x・y・z の並びで読み書きでき、nx と curvature は元のまま', () => {
    const props: SynthPlyProperty[] = ['nx', 'red', 'green', 'blue', 'curvature', 'x', 'y', 'z'].map((name) => ({
      name,
      type: ['red', 'green', 'blue'].includes(name) ? 'uchar' : 'float',
    }));
    const vertices = DEFAULT_PLY_VERTICES.slice(0, 3);
    const ply = makePly({ vertices, vertexProperties: props });
    const original = Buffer.from(ply.bytes);
    const cloud = PlyCloud.parse(ply.bytes);
    expect(cloud.vertexRecordSize).toBe(23);
    vertices.forEach((v, i) => expectVertex(cloud, i, v));

    cloud.setPosition(1, -3, 4, 5.5);
    cloud.setColor(1, 9, 99, 199);
    const out = cloud.serialize();
    const again = PlyCloud.parse(out);
    expect(again.getPosition(1)).toEqual([-3, 4, 5.5]);
    expect(again.getColor(1)).toEqual([9, 99, 199]);

    const start = ply.vertexOffset + 23;
    // nx は記録の 0〜3、curvature は 7〜10。
    expect(out.subarray(start, start + 4).equals(original.subarray(start, start + 4))).toBe(true);
    expect(out.subarray(start + 7, start + 11).equals(original.subarray(start + 7, start + 11))).toBe(true);
    expectVertex(again, 0, vertices[0] as SynthPlyVertex);
    expectVertex(again, 2, vertices[2] as SynthPlyVertex);
  });
});
