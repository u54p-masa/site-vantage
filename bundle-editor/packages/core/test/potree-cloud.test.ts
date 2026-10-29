// potree/potree-cloud.ts の単体試験(test-unit/potree.yml の UT-86・UT-87・UT-90〜92・UT-W25〜W27)。
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BundleEditorError } from '../src/errors.ts';
import { decodeNode } from '../src/potree/node-codec.ts';
import { parsePotreeMetadata, PotreeCloud, type RepackSource } from '../src/potree/potree-cloud.ts';
import {
  compressSynth,
  encodeSynthNode,
  makePotree,
  makeTempDir,
  synthPoints,
  type MakePotreeOptions,
  type SynthPotree,
  type TempDir,
} from './synth/index.ts';

let tmp: TempDir;
const opened: PotreeCloud[] = [];

beforeEach(async () => {
  tmp = await makeTempDir('be-potree-');
});

afterEach(async () => {
  for (const c of opened.splice(0)) await c.close();
  await tmp.dispose();
});

async function openSynth(potree: SynthPotree, name = 'octree.bin'): Promise<PotreeCloud> {
  const path = await tmp.write(name, potree.octree);
  const cloud = await PotreeCloud.open(potree.metadataText, potree.hierarchy, path);
  opened.push(cloud);
  return cloud;
}

async function caught(fn: () => Promise<unknown> | unknown): Promise<BundleEditorError> {
  try {
    await fn();
  } catch (e) {
    expect(e).toBeInstanceOf(BundleEditorError);
    return e as BundleEditorError;
  }
  throw new Error('例外が起きなかった');
}

const ORIGINAL: RepackSource = { kind: 'original' };

/** 名前から決まる n 点の新しい中身(圧縮済み)。 */
function replacement(potree: SynthPotree, seedName: string, n: number): { compressed: Buffer; raw: Buffer } {
  const raw = encodeSynthNode(synthPoints(seedName, n, potree.attributes), potree.attributes);
  return { raw, compressed: compressSynth(raw) };
}

describe('PotreeCloud', () => {
  it('UT-86 encoding が BROTLI でない・position が無いときは POTREE_FORMAT', async () => {
    for (const options of [{ encoding: 'DEFAULT' }, { omitPositionAttribute: true }] satisfies MakePotreeOptions[]) {
      const potree = makePotree(options);
      const path = await tmp.write('octree.bin', potree.octree);
      const e = await caught(() => PotreeCloud.open(potree.metadataText, potree.hierarchy, path));
      expect(e.code).toBe('POTREE_FORMAT');
    }
  });

  it('UT-86 metadata の他の欠落・不正も POTREE_FORMAT(理由を添える)', async () => {
    const base = JSON.parse(makePotree().metadataText.replace(/"hash": \d+/, '"hash": 0')) as Record<string, unknown>;
    const cases: [string, string][] = [
      ['{', 'json'],
      ['[]', 'json'],
      [JSON.stringify({ ...base, attributes: {} }), 'attributes'],
      [JSON.stringify({ ...base, attributes: [{ name: 'position' }] }), 'attributes'],
      [JSON.stringify({ ...base, scale: [1, 1] }), 'scale'],
      [JSON.stringify({ ...base, scale: [1, 1, '1'] }), 'scale'],
      [JSON.stringify({ ...base, offset: null }), 'offset'],
      [JSON.stringify({ ...base, hierarchy: { firstChunkSize: 65 } }), 'firstChunkSize'],
      [JSON.stringify({ ...base, hierarchy: null }), 'firstChunkSize'],
      [JSON.stringify({ ...base, points: -1 }), 'points'],
    ];
    for (const [text, reason] of cases) {
      const e = await caught(() => parsePotreeMetadata(text));
      expect([e.code, e.params['reason']]).toEqual(['POTREE_FORMAT', reason]);
    }
    // firstChunkSize が hierarchy.bin を超えるのは open の hierarchy の検査で落ちる。
    const potree = makePotree({ firstChunkSize: 22 * 10 });
    const path = await tmp.write('octree.bin', potree.octree);
    expect((await caught(() => PotreeCloud.open(potree.metadataText, potree.hierarchy, path))).code).toBe('POTREE_FORMAT');
  });

  it('UT-86 metadata の使う項目を読む(hash は読まない)', () => {
    const m = parsePotreeMetadata(makePotree({ points: 1234 }).metadataText);
    expect(m).toEqual({
      encoding: 'BROTLI',
      attributes: [
        { name: 'position', size: 12 },
        { name: 'rgb', size: 6 },
        { name: 'normal_oct16', size: 2 },
      ],
      scale: [0.001, 0.001, 0.001],
      offset: [-10, -20, -3],
      firstChunkSize: 66,
      points: 1234,
    });
  });

  it.each([
    ['a', ['position', 'rgb', 'normal_oct16'], 'normal_oct16'],
    ['b', ['position', 'intensity', 'rgb'], 'intensity'],
  ] as const)('UT-87 %s: 1 点の大きさは 26 バイトで、その他の属性は attributes の順', async (_l, attributes, other) => {
    const potree = makePotree({ attributes });
    const cloud = await openSynth(potree);
    for (const n of cloud.nodes) {
      const raw = await cloud.readDecompressed(n);
      expect(raw.length).toBe(n.pointCount * 26);
      const decoded = decodeNode(raw, cloud.metadata.attributes, n.pointCount, n.name);
      expect(decoded.others.map((o) => o.name)).toEqual([other]);
    }
  });

  it('UT-90 ノードの一覧と読み出しを返し、全ノードを元のまま詰め直すと 3 ファイルが元と一致する', async () => {
    const potree = makePotree();
    const cloud = await openSynth(potree);
    expect(cloud.nodes.map((n) => [n.name, n.recordOffset, n.pointCount, n.offset, n.size])).toEqual(
      potree.nodes.map((n) => [n.name, n.recordOffset, n.pointCount, n.offset, n.size]),
    );
    for (const n of potree.nodes) {
      expect(await cloud.readCompressed(n.name)).toEqual(n.compressed);
      expect(await cloud.readDecompressed(n.name)).toEqual(n.raw);
      expect(cloud.node(n.name).offset).toBe(n.offset);
    }
    const calls: string[] = [];
    const out = join(tmp.path, 'new-octree.bin');
    const result = await cloud.repack(out, (n) => {
      calls.push(n.name);
      return ORIGINAL;
    });
    expect(calls).toEqual(['r', 'r1', 'r0', 'r03']);
    expect(result.octreePath).toBe(out);
    expect(await readFile(out)).toEqual(potree.octree);
    expect(result.hierarchy).toEqual(potree.hierarchy);
    expect(result.metadataText).toBe(potree.metadataText);
    expect(result.octreeSize).toBe(potree.octree.length);
    expect(result.octreeCrc32).toBe(crc32(potree.octree));
  });

  it('UT-91 1 ノードを差し替えると後ろの offset がずれ、points が差の分だけ変わる', async () => {
    const potree = makePotree();
    const cloud = await openSynth(potree);
    const r0 = replacement(potree, 'r0-new', 3);
    expect(r0.compressed.length).not.toBe(potree.node('r0').size);
    const out = join(tmp.path, 'new-octree.bin');
    const result = await cloud.repack(out, (n) =>
      n.name === 'r0' ? { kind: 'replaced', compressed: r0.compressed, pointCount: 3 } : Promise.resolve(ORIGINAL),
    );
    const again = await PotreeCloud.open(result.metadataText, result.hierarchy, out);
    opened.push(again);
    expect(again.node('r0').pointCount).toBe(3);
    expect(await again.readDecompressed('r0')).toEqual(r0.raw);
    for (const name of ['r', 'r1', 'r03']) expect(await again.readDecompressed(name)).toEqual(potree.node(name).raw);
    const diff = r0.compressed.length - potree.node('r0').size;
    // octree.bin 上の並びは r・r1・r0・r03。r0 より後ろは r03 だけ。
    expect(again.node('r03').offset).toBe(potree.node('r03').offset + diff);
    for (const name of ['r', 'r1', 'r0']) expect(again.node(name).offset).toBe(potree.node(name).offset);
    for (const name of ['r', 'r1', 'r03']) expect(again.node(name).size).toBe(potree.node(name).size);
    expect(again.hierarchy.proxies.map((p) => [p.name, p.pointCount, p.chunkOffset, p.chunkSize])).toEqual([['r0', 3, 66, 44]]);
    const before = potree.points;
    expect(again.metadata.points).toBe(before - 2);
    expect(result.metadataText).toBe(potree.metadataText.replace(`"points": ${before},`, `"points": ${before - 2},`));
  });

  it.each([
    ['a: 範囲外の記録', { outOfRange: 'r03' }, 'r03'],
    ['b: 解凍できない中身', { undecompressable: 'r1' }, 'r1'],
    ['c: 1 点分足りない中身', { shortByOnePoint: 'r1' }, 'r1'],
  ] as const)('UT-92 %s は POTREE_NODE(ノード名を添える)', async (_l, options, node) => {
    const potree = makePotree(options);
    const cloud = await openSynth(potree);
    const e = await caught(() => cloud.readDecompressed(node));
    expect([e.code, e.params['node']]).toEqual(['POTREE_NODE', node]);
    // 他のノードは読める。
    expect(await cloud.readDecompressed('r')).toEqual(potree.node('r').raw);
  });

  it('UT-92 範囲外の記録は圧縮済みの読み出しと詰め直しでも POTREE_NODE、名前の無いノードも POTREE_NODE', async () => {
    const potree = makePotree({ outOfRange: 'r03' });
    const cloud = await openSynth(potree);
    expect((await caught(() => cloud.readCompressed('r03'))).params['node']).toBe('r03');
    const e = await caught(() => cloud.repack(join(tmp.path, 'x.bin'), () => ORIGINAL));
    expect([e.code, e.params['node']]).toEqual(['POTREE_NODE', 'r03']);
    expect((await caught(() => cloud.node('r7'))).params['node']).toBe('r7');
  });

  it('UT-W25 元の offset の昇順(同じ offset は記録の位置の順)に並べ、点 0 のノードは直前の終わりと size 0', async () => {
    const tree = { name: 'r', children: [{ name: 'r0', proxy: true, children: [{ name: 'r03' }] }, { name: 'r1', pointCount: 0 }] };
    const potree = makePotree({ tree, octreeOrder: ['r03', 'r1', 'r0', 'r'] });
    expect(potree.node('r1').offset).toBe(potree.node('r0').offset);
    expect(potree.node('r1').size).toBe(0);
    const cloud = await openSynth(potree);
    const calls: string[] = [];
    const out = join(tmp.path, 'new-octree.bin');
    const result = await cloud.repack(out, (n) => {
      calls.push(n.name);
      return ORIGINAL;
    });
    expect(calls).toEqual(['r03', 'r1', 'r0', 'r']);
    const again = await PotreeCloud.open(result.metadataText, result.hierarchy, out);
    opened.push(again);
    const r03End = potree.node('r03').size;
    expect(again.node('r03').offset).toBe(0);
    expect([again.node('r1').offset, again.node('r1').size]).toEqual([r03End, 0]);
    expect(again.node('r0').offset).toBe(r03End);
    expect(again.node('r').offset).toBe(r03End + potree.node('r0').size);
    for (const n of potree.nodes) expect(await again.readDecompressed(n.name)).toEqual(n.raw);
  });

  it('UT-W25 差し替えで点 0 にしたノードは中身 0 バイト', async () => {
    const potree = makePotree();
    const cloud = await openSynth(potree);
    const out = join(tmp.path, 'new-octree.bin');
    const result = await cloud.repack(out, (n) =>
      n.name === 'r1' ? { kind: 'replaced', compressed: Buffer.from([1, 2, 3]), pointCount: 0 } : ORIGINAL,
    );
    const again = await PotreeCloud.open(result.metadataText, result.hierarchy, out);
    opened.push(again);
    expect([again.node('r1').pointCount, again.node('r1').offset, again.node('r1').size]).toEqual([
      0,
      potree.node('r').size,
      0,
    ]);
    expect((await again.readDecompressed('r1')).length).toBe(0);
    expect(result.octreeSize).toBe(potree.octree.length - potree.node('r1').size);
  });

  it('UT-W26 b: 元の points が階層の合計と食い違えば、階層の合計を書く(元の points を書き戻さない)', async () => {
    const sum = makePotree().points;
    const potree = makePotree({ points: sum + 1 });
    const cloud = await openSynth(potree);
    const result = await cloud.repack(join(tmp.path, 'new-octree.bin'), () => ORIGINAL);
    expect(result.metadataText).not.toBe(potree.metadataText);
    expect(result.metadataText).toBe(potree.metadataText.replace(`"points": ${sum + 1},`, `"points": ${sum},`));
  });

  it('UT-W26 a: 点数の合計が変わらなければ metadata.json の文字列は元のまま', async () => {
    const potree = makePotree();
    const cloud = await openSynth(potree);
    const r0 = replacement(potree, 'r0-plus', 6);
    const r03 = replacement(potree, 'r03-minus', 4);
    const result = await cloud.repack(join(tmp.path, 'new-octree.bin'), (n) => {
      if (n.name === 'r0') return { kind: 'replaced', compressed: r0.compressed, pointCount: 6 };
      if (n.name === 'r03') return { kind: 'replaced', compressed: r03.compressed, pointCount: 4 };
      return ORIGINAL;
    });
    expect(result.metadataText).toBe(potree.metadataText);
    expect(result.hierarchy.readUInt32LE(potree.node('r0').recordOffset + 2)).toBe(6);
    expect(result.hierarchy.readUInt32LE(potree.node('r03').recordOffset + 2)).toBe(4);
  });

  it('UT-W27 a: 返した CRC-32 と大きさは書いた octree.bin のもの', async () => {
    const potree = makePotree();
    const cloud = await openSynth(potree);
    const r0 = replacement(potree, 'r0-new', 3);
    const out = join(tmp.path, 'new-octree.bin');
    const result = await cloud.repack(out, (n) =>
      n.name === 'r0' ? { kind: 'replaced', compressed: r0.compressed, pointCount: 3 } : ORIGINAL,
    );
    const written = await readFile(out);
    expect(result.octreeSize).toBe(written.length);
    expect(result.octreeCrc32).toBe(crc32(written));
  });

  it('UT-W27 b: 隙間のある元を詰め直すと 7 バイト短くなり、隙間より後ろの offset が 7 小さい', async () => {
    const potree = makePotree({ gapsBefore: { r0: 7 } });
    const cloud = await openSynth(potree);
    const out = join(tmp.path, 'new-octree.bin');
    const result = await cloud.repack(out, () => ORIGINAL);
    const written = await readFile(out);
    expect(result.octreeSize).toBe(written.length);
    expect(result.octreeCrc32).toBe(crc32(written));
    expect(written.length).toBe(potree.octree.length - 7);
    const again = await PotreeCloud.open(result.metadataText, result.hierarchy, out);
    opened.push(again);
    for (const name of ['r', 'r1']) expect(again.node(name).offset).toBe(potree.node(name).offset);
    for (const name of ['r0', 'r03']) expect(again.node(name).offset).toBe(potree.node(name).offset - 7);
    for (const n of potree.nodes) expect(await again.readCompressed(n.name)).toEqual(n.compressed);
  });

  it('閉じたあとの読み出しは INTERNAL、2 度閉じてもよい', async () => {
    const potree = makePotree();
    const path = await tmp.write('octree.bin', potree.octree);
    const cloud = await PotreeCloud.open(potree.metadataText, potree.hierarchy, path);
    await cloud.close();
    await cloud.close();
    expect((await caught(() => cloud.readCompressed('r'))).code).toBe('INTERNAL');
  });
});
