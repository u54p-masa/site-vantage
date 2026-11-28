// 合成データ自体の妥当性(詳細設計 §5.7)。本体のコードを使わず、yauzl・zlib・fast-png で読み戻して確かめる。
import { createHash } from 'node:crypto';
import { brotliDecompressSync, crc32, inflateRawSync } from 'node:zlib';
import { decode } from 'fast-png';
import yauzl from 'yauzl';
import { describe, expect, it } from 'vitest';
import {
  MORTON_FIXTURES,
  makeBundle,
  makeBundleM,
  makeBundleV,
  makeDepthPng,
  makeMaskBundle,
  makeMaskNvr,
  makeMaskPotree,
  makeMaskProject,
  makeNvr,
  maskSlotOf,
  prismVolume,
  rayDistance,
  rectMask2d,
  sceneDepth,
  tileColor,
  makePly,
  makePotree,
  makeZip,
  naiveColorBytes,
  naiveDecodeColor,
  naiveDecodePosition,
  naivePositionBytes,
  packSynthNvr,
  SYNTH_HASH,
} from './synth/index.ts';

interface ReadEntry {
  name: string;
  data: Buffer;
  entry: yauzl.Entry;
}

/** yauzl で全エントリを解凍して読む。 */
async function readAll(bytes: Buffer): Promise<ReadEntry[]> {
  const zip = await yauzl.fromBufferPromise(bytes, { lazyEntries: true, decodeStrings: true });
  const out: ReadEntry[] = [];
  for await (const entry of zip.eachEntry()) {
    const stream = await zip.openReadStreamPromise(entry);
    const chunks: Buffer[] = [];
    for await (const c of stream) chunks.push(c as Buffer);
    out.push({ name: entry.fileName, data: Buffer.concat(chunks), entry });
  }
  zip.close();
  return out;
}

describe('合成の zip', () => {
  it('格納・deflate・データディスクリプタ・UTF-8 の名前・拡張フィールドを yauzl で読める', async () => {
    const z = makeZip(
      [
        { name: 'a.txt', data: 'hello', comment: 'c', extraFields: [{ id: 0x5455, data: Buffer.from([1, 2, 3, 4, 5]) }] },
        { name: 'b.bin', data: Buffer.from([9, 8, 7]), method: 0 },
        { name: 'dir/c.json', data: '{"x":1}', dataDescriptor: true },
        { name: '点群/雲.ply', data: '' },
        { name: Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x2e, 0x74, 0x78, 0x74]), data: 'latin1' },
      ],
      { comment: 'zc' },
    );
    const read = await readAll(z.bytes);
    // 5 件目はビット 11 なし(yauzl は CP437 で復号するので名前では比べない。latin1 での復号は records の name で見る)。
    expect(read.slice(0, 4).map((r) => r.name)).toEqual(['a.txt', 'b.bin', 'dir/c.json', '点群/雲.ply']);
    expect(read[4]!.entry.generalPurposeBitFlag & 0x0800).toBe(0);
    expect(read.map((r) => r.data.toString('utf8'))).toEqual(['hello', '\x09\x08\x07', '{"x":1}', '', 'latin1']);
    expect(read[1]?.entry.compressionMethod).toBe(0);
    expect(read[2]!.entry.generalPurposeBitFlag & 0x0008).toBe(0x0008);
    expect(read[3]!.entry.generalPurposeBitFlag & 0x0800).toBe(0x0800);
    expect(read[0]?.entry.extraFields.map((f) => f.id)).toEqual([0x5455]);
    expect(z.records[4]?.name).toBe('café.txt');
    expect(z.comment.toString()).toBe('zc');
    for (const r of z.records) {
      const local = z.bytes.subarray(r.dataOffset, r.dataOffset + r.compressed.length);
      expect(r.method === 8 ? inflateRawSync(local) : local).toEqual(r.data);
    }
  });

  it('CRC のずれと中央ディレクトリの破損の変種を作れる', async () => {
    const z = makeZip([{ name: 'x.bin', data: 'abc', crc32Delta: 1 }]);
    expect(z.records[0]?.crc32).toBe(((crc32(Buffer.from('abc')) >>> 0) + 1) >>> 0);
    expect(z.bytes.readUInt32LE(z.records[0]!.centralRecordOffset + 16)).toBe(z.records[0]?.crc32);
    const broken = makeZip([{ name: 'x.bin', data: 'abc' }], { corruptCentralDirectory: true });
    await expect(readAll(broken.bytes)).rejects.toThrow();
  });
});

describe('合成の nvr', () => {
  it('正距円筒 160 件・キューブ 240 件の配置とフッタが整合する', () => {
    for (const [format, count, version] of [
      ['equirect', 160, '000001'],
      ['cubemap', 240, '010001'],
    ] as const) {
      const n = makeNvr({ format });
      const b = n.bytes;
      expect(b.subarray(0, 4).toString('latin1')).toBe('NVR\x01');
      expect(b.subarray(b.length - 3).toString('latin1')).toBe('RVN');
      expect(b.readUInt32BE(b.length - 42 + 32)).toBe(count);
      expect(b.subarray(b.length - 6, b.length - 3).toString('hex')).toBe(version);
      const body = b.subarray(4, n.sizeTableOffset);
      expect(createHash('sha256').update(body).digest()).toEqual(b.subarray(n.footerOffset, n.footerOffset + 32));
      let total = 0;
      for (let k = 0; k < count; k++) total += b.readUInt32BE(n.sizeTableOffset + k * 4);
      expect(4 + total + count * 4 + 42).toBe(b.length);
    }
    expect(packSynthNvr([], Buffer.from([0, 0, 1])).length).toBe(46);
  });

  it('深度の png は 8 ビット RGB で R + G × 256 + B × 65,536 の値を持つ', () => {
    const png = decode(makeDepthPng([0, 1, 256, 65_536]));
    expect([png.width, png.height, png.depth, png.channels]).toEqual([2, 2, 8, 3]);
    const v = Array.from({ length: 4 }, (_, i) => png.data[i * 3]! + png.data[i * 3 + 1]! * 256 + png.data[i * 3 + 2]! * 65_536);
    expect(v).toEqual([0, 1, 256, 65_536]);
    expect(decode(makeDepthPng([1, 2, 3, 4], { channels: 4 })).channels).toBe(4);
    expect(decode(makeDepthPng([1, 2, 3, 4], { depth: 16 })).depth).toBe(16);
  });
});

describe('合成の morton', () => {
  it('素朴な実装が手で計算した固定値と一致し、復号で元に戻る', () => {
    for (const f of MORTON_FIXTURES.position) {
      const b = naivePositionBytes(f.xyz[0], f.xyz[1], f.xyz[2]);
      expect(b.readBigUInt64LE(0)).toBe(f.high);
      expect(b.readBigUInt64LE(8)).toBe(f.low);
      expect(naiveDecodePosition(b)).toEqual([...f.xyz]);
    }
    for (const f of MORTON_FIXTURES.color) {
      const b = naiveColorBytes(f.rgb[0], f.rgb[1], f.rgb[2]);
      expect(b.readBigUInt64LE(0)).toBe(f.word);
      expect(naiveDecodeColor(b)).toEqual([...f.rgb]);
    }
  });
});

describe('合成の八分木', () => {
  it('木 T は第 1 チャンク 3 記録・第 2 チャンク 2 記録で、各ノードの中身を Brotli で戻せる', () => {
    const p = makePotree();
    expect(p.firstChunkSize).toBe(66);
    expect(p.hierarchy.length).toBe(110);
    expect(p.nodes.map((n) => n.name)).toEqual(['r', 'r1', 'r0', 'r03']);
    expect(p.proxies.map((x) => [x.name, x.recordOffset, x.chunkOffset, x.chunkSize])).toEqual([['r0', 22, 66, 44]]);
    expect(p.hierarchy[22]).toBe(2);
    for (const n of p.nodes) {
      expect(brotliDecompressSync(p.octree.subarray(n.offset, n.offset + n.size))).toEqual(n.raw);
      expect(n.raw.length).toBe(n.pointCount * 26);
    }
    const md = JSON.parse(p.metadataText) as { points: number; encoding: string };
    expect(md.points).toBe(20);
    expect(md.encoding).toBe('BROTLI');
    expect(p.metadataText).toContain(`"hash": ${SYNTH_HASH}`);
  });

  it('変種(並び・隙間・範囲外・解凍できない・1 点短い・上位ビット)を作れる', () => {
    const ordered = makePotree({ octreeOrder: ['r03', 'r0', 'r1', 'r'], gapsBefore: { r: 7 } });
    expect(ordered.node('r03').offset).toBe(0);
    expect(ordered.node('r').offset).toBe(ordered.octree.length - ordered.node('r').size);
    const out = makePotree({ outOfRange: 'r03' });
    expect(out.node('r03').offset + out.node('r03').size).toBe(out.octree.length + 1);
    const bad = makePotree({ undecompressable: 'r1' });
    expect(() => brotliDecompressSync(bad.node('r1').compressed)).toThrow();
    const short = makePotree({ shortByOnePoint: 'r1' });
    expect(short.node('r1').raw.length).toBe((short.node('r1').pointCount - 1) * 26);
    const hb = makePotree({ highBit: { node: 'r1', point: 2, word: 'high', bit: 48 } });
    expect(hb.node('r1').raw.readBigUInt64LE(2 * 16) >> 48n).toBe(1n);
    const zero = makePotree({ tree: { name: 'r', children: [{ name: 'r0', pointCount: 0 }] } });
    expect(zero.node('r0').size).toBe(0);
  });
});

describe('合成の PLY', () => {
  it('既定は頂点 5 件・1 記録 31 バイト・ゼロ詰め 10 桁・camera 要素 1 件で、長さが合う', () => {
    const p = makePly();
    expect(p.bytes.subarray(0, p.headerLength).toString('ascii')).toContain('element vertex 0000000005\n');
    expect(p.vertexRecordSize).toBe(31);
    expect(p.bytes.length).toBe(p.headerLength + 5 * 31 + 12);
    expect(p.bytes.readFloatLE(p.vertexOffset + 4)).toBe(-2.25);
    expect(p.bytes[p.vertexOffset + 12]).toBe(255);
  });
});

describe('合成の bundle', () => {
  it('M6 型・VLX 型・合成 bundle M を yauzl で読め、構造のエントリを持つ', async () => {
    const m6 = await readAll(makeBundle().bytes);
    const names = m6.map((r) => r.name);
    expect(names[0]).toBe('bundle_123.json');
    expect(JSON.parse(m6[0]!.data.toString())).toEqual({ name: 'S', serial: '123', datasets: ['ds-a', 'ds-b'] });
    for (const n of ['ds-a/dataset.json', 'ds-a/alignment.json', 'ds-a/pano/info.list', 'ds-a/pano/00002.nvr', 'ds-b/cloud/octree.bin', 'ds-b/pointcloud-pcs.ply']) {
      expect(names).toContain(n);
    }
    const vis = JSON.parse(m6.find((r) => r.name === 'ds-b/panorama_visibility.json')!.data.toString()) as { id: number; hidden: boolean }[];
    expect(vis.find((v) => v.id === 1)?.hidden).toBe(true);

    const vlx = makeBundleV();
    const vnames = (await readAll(vlx.bytes)).map((r) => r.name);
    expect(vnames.some((n) => n.endsWith('pointcloud-pcs.ply'))).toBe(false);
    expect(vlx.datasets[0]?.potree?.attributes).toEqual(['position', 'intensity', 'rgb']);

    const plain = (await readAll(makeBundleM().bytes)).map((r) => r.name);
    expect(new Set(plain).size).toBe(plain.length);
    const m = await readAll(makeBundleM({ duplicateEntry: true }).bytes);
    expect(m.filter((r) => r.name === 'extra/dup.txt').map((r) => r.data.toString())).toEqual(['first', 'second']);
    expect(m.find((r) => r.name === 'extra/stored.bin')?.entry.compressionMethod).toBe(0);
    expect(m.map((r) => r.name)).toContain('maps/building_1/maps-0.nvr');
    expect(m.map((r) => r.name)).toContain('ds-a/metadata-backup/dataset.json');
  });
});

describe('合成のマスクの部品', () => {
  it('makeMaskNvr は段 0 のタイル 8 px 角(キューブは 8 × 4)から倍々の jpeg・webp を作り、深度は sceneDepth の png', async () => {
    const { default: sharp } = await import('sharp');
    const eq = await makeMaskNvr({ format: 'equirect' });
    expect(eq.entries).toHaveLength(160);
    expect(eq.bytes.subarray(0, 4).toString('latin1')).toBe('NVR\x01');
    for (const [k, size] of [[0, 8], [32, 16], [64, 32], [127, 64]] as const) {
      const meta = await sharp(eq.entries[k]!).metadata();
      expect([meta.format, meta.width, meta.height]).toEqual(['jpeg', size, size]);
    }
    const depth = decode(eq.entries[128]!);
    expect([depth.width, depth.height, depth.channels]).toEqual([8, 8, 3]);
    const cube = await makeMaskNvr({ format: 'cubemap', imageFormat: 'webp' });
    expect(cube.entries).toHaveLength(240);
    const meta = await sharp(cube.entries[191]!).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['webp', 64, 32]);
    expect(decode(cube.entries[192]!).width).toBe(16);
    expect(maskSlotOf('cubemap', 57)).toEqual({ depth: false, level: 1, face: 1, row: 0, col: 1 });
    expect(tileColor('equirect', 0)).not.toEqual(tileColor('equirect', 1));
    const progressive = await makeMaskNvr({ format: 'equirect', progressive: true, chromaSubsampling: '4:4:4' });
    expect((await sharp(progressive.entries[5]!).metadata()).isProgressive).toBe(true);
  });

  it('sceneDepth は局所の平面・箱までの視線の距離を mm で入れ、当たらない画素は 0', () => {
    expect(rayDistance([{ type: 'plane', axis: 'x', value: 2 }], [Math.SQRT1_2, Math.SQRT1_2, 0])).toBeCloseTo(2 * Math.SQRT2, 12);
    expect(rayDistance([{ type: 'box', min: [1, -1, -1], max: [2, 1, 1] }], [1, 0, 0])).toBe(1);
    expect(rayDistance([{ type: 'box', min: [-1, -1, -1], max: [2, 1, 1] }], [1, 0, 0])).toBe(2);
    expect(rayDistance([{ type: 'plane', axis: 'x', value: 2 }], [-1, 0, 0])).toBeNull();
    const d = sceneDepth({ format: 'equirect', scene: [{ type: 'plane', axis: 'x', value: 5 }] });
    // 深度 64 × 32 の赤道の中央(k = 128 + 8 × 2 + 4 = 148 の左上の画素の付近)は +x の向きで 5 m 前後。
    const values = d.values(148);
    expect(values[0]! > 4_990 && values[0]! < 5_100).toBe(true);
    // 真後ろの列(k = 128 + 16 = 144 の左端)は当たらない。
    expect(d.values(144)[0]).toBe(0);
  });

  it('makeMaskPotree は点を子の番号のビットと箱の対応で深さ 2 のノードへ振り分け、boundingBox と rgb の max を書く', () => {
    const potree = makeMaskPotree({ points: [{ position: [-4, -4, -4] }, { position: [8, -4, 8] }] });
    const metadata = JSON.parse(potree.metadataText) as { boundingBox: unknown; attributes: { name: string; max?: number[] }[]; scale: number[] };
    expect(metadata.boundingBox).toEqual({ min: [-5, -5, -5], max: [11, 11, 11] });
    expect(metadata.attributes.find((a) => a.name === 'rgb')?.max).toEqual([255, 255, 255]);
    expect(metadata.scale).toEqual([0.125, 0.125, 0.125]);
    expect(potree.nodes.map((n) => n.name).sort()).toEqual(['r', 'r0', 'r00', 'r5', 'r55'].sort());
    expect(potree.node('r00').points[0]?.position).toEqual([8, 8, 8]);
    expect(potree.nodeBox('r55')).toEqual({ min: [7, -5, 7], max: [11, -1, 11] });
    expect(JSON.parse(makeMaskPotree({ boundingBox: null, rgbMax: null }).metadataText).boundingBox).toBeUndefined();
    expect((JSON.parse(makeMaskPotree({ boundingBox: 'short' }).metadataText) as { boundingBox: { min: number[] } }).boundingBox.min).toHaveLength(2);
  });

  it('makeMaskBundle は合成 bundle K(d0 正距円筒・PLY あり、d1 キューブ・PLY なし)を組み、makeMaskProject はプロジェクトの値を組む', async () => {
    const k = await makeMaskBundle({ datasets: (d) => [d[0]!, { ...d[1]!, panoramas: [d[1]!.panoramas[0]!, { ...d[1]!.panoramas[1]!, nvr: false }] }] });
    const names = (await readAll(k.bytes)).map((r) => r.name);
    for (const n of ['bundle_777.json', 'd0/pano/00002.nvr', 'd0/cloud/octree.bin', 'd0/pointcloud-pcs.ply', 'd1/pano/00000.nvr', 'd1/cloud/hierarchy.bin']) {
      expect(names).toContain(n);
    }
    expect(names).not.toContain('d1/pano/00001.nvr');
    expect(names).not.toContain('d1/pointcloud-pcs.ply');
    expect(k.maskNvrs.get('d1/00000')?.format).toBe('cubemap');
    const d1 = JSON.parse(k.potrees.get('d1')!.metadataText) as { attributes: { name: string; max?: number[] }[] };
    expect(d1.attributes.find((a) => a.name === 'rgb')?.max).toEqual([65535, 65535, 65535]);
    const project = makeMaskProject({
      source: { fileName: 'k.bundle', size: k.bytes.length, serial: k.serial },
      volumes: [prismVolume('V1', [0, 1], [0, 1], [0, 1])],
      masks2d: [rectMask2d('M1', { dataset: 'd0', index: 0 }, [5, 15], [0, 10])],
    });
    expect(project).toMatchObject({ version: 3, source: { serial: '777' }, export: {} });
  });
});
