// 比較(詳細設計 §3.6・§5.2・§5.4)と worker の仕事(§4.9)。仕事は InlinePool と同じく主スレッドで直接呼ぶ。
import { readFile } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BundleEditorError } from '../src/errors.ts';
import { NvrArchive } from '../src/nvr/nvr-archive.ts';
import {
  compareNode,
  compareNvr,
  compareOctreeFile,
  comparePly,
  firstDifference,
  firstDifferenceInFiles,
} from '../src/pipeline/compare.ts';
import { PlyCloud } from '../src/ply/ply-cloud.ts';
import type { PotreeAttribute } from '../src/potree/node-codec.ts';
import { runNvrTask, runOctreeNodeTask, runPlyTask, runTask, type OctreeNodeTask } from '../src/workers/tasks.ts';
import {
  compressSynth,
  makeNvr,
  makePly,
  makePotree,
  makeTempDir,
  randomBytes,
  SYNTH_POINT_BYTES,
  type SynthAttributeName,
  type SynthPotree,
  type TempDir,
} from './synth/index.ts';

/** バイト列を写して位置 at の 1 バイトを反転する。 */
function flipped(bytes: Uint8Array, ...at: number[]): Buffer {
  const out = Buffer.from(bytes);
  for (const i of at) out[i] = (out[i] ?? 0) ^ 0xff;
  return out;
}

let dir: TempDir;
beforeEach(async () => {
  dir = await makeTempDir();
});
afterEach(async () => {
  await dir.dispose();
});

describe('UT-150 nvr の比較は食い違った箇所をエントリの位置か印・サイズ表・フッタで示す', () => {
  const nvr = makeNvr({ format: 'cubemap' });
  const entryStart = (k: number): number => 4 + nvr.entries.slice(0, k).reduce((n, e) => n + e.length, 0);

  it('UT-150 a. k = 200 のエントリの 1 バイト違いは深度の面 1・行 0・列 0', () => {
    const rebuilt = flipped(nvr.bytes, entryStart(200) + 3);
    expect(compareNvr(nvr.bytes, rebuilt, 'cubemap')).toEqual({ part: 'entry', index: 200, type: 'depth', level: null, face: 1, row: 0, col: 0 });
  });

  it('UT-150 b〜d. 先頭の印は magic、サイズ表は sizeTable、フッタの版バイトは footer', () => {
    expect(compareNvr(nvr.bytes, flipped(nvr.bytes, 3), 'cubemap')).toEqual({ part: 'magic' });
    expect(compareNvr(nvr.bytes, flipped(nvr.bytes, nvr.sizeTableOffset + 5), 'cubemap')).toEqual({ part: 'sizeTable' });
    expect(compareNvr(nvr.bytes, flipped(nvr.bytes, nvr.footerOffset + 37), 'cubemap')).toEqual({ part: 'footer' });
  });

  it('UT-150 e. 同一なら一致(null)', () => {
    expect(compareNvr(nvr.bytes, Buffer.from(nvr.bytes), 'cubemap')).toBeNull();
  });

  it('UT-150 正距円筒の画像のエントリは段・行・列を持ち面は null。本体の最初と最後のエントリの境目も正しく割り当てる', () => {
    const eq = makeNvr({ format: 'equirect' });
    const start = (k: number): number => 4 + eq.entries.slice(0, k).reduce((n, e) => n + e.length, 0);
    expect(compareNvr(eq.bytes, flipped(eq.bytes, start(41)), 'equirect')).toEqual({ part: 'entry', index: 41, type: 'image', level: 1, face: null, row: 1, col: 1 });
    expect(compareNvr(eq.bytes, flipped(eq.bytes, 4), 'equirect')).toMatchObject({ part: 'entry', index: 0 });
    expect(compareNvr(eq.bytes, flipped(eq.bytes, eq.sizeTableOffset - 1), 'equirect')).toMatchObject({ part: 'entry', index: 159 });
    // 作り直した側が長いだけ(元が先頭と一致)なら、違いは元の終わり = フッタの後ろ
    expect(compareNvr(eq.bytes, Buffer.concat([eq.bytes, Buffer.from([0])]), 'equirect')).toEqual({ part: 'footer' });
  });

  it('UT-150 元のサイズ表が本体と合わないとき(元が正しい nvr でない = 呼び手の誤り)は RangeError', () => {
    const eq = makeNvr({ format: 'equirect' });
    const zeroSizes = Buffer.from(eq.bytes);
    zeroSizes.fill(0, eq.sizeTableOffset, eq.footerOffset);
    expect(() => compareNvr(zeroSizes, flipped(zeroSizes, 10), 'equirect')).toThrow(RangeError);
  });
});

describe('UT-151 八分木のノードの比較は { node, byteOffset }、ファイルの比較は { file, byteOffset } で最初に食い違った位置を示す', () => {
  it('UT-151 a. ノード r03 の解凍後の中身の 0 バイト目と 9 バイト目が違えば { node: "r03", byteOffset: 0 }', () => {
    const original = randomBytes(64, 1);
    expect(compareNode('r03', original, flipped(original, 0, 9))).toEqual({ node: 'r03', byteOffset: 0 });
    expect(compareNode('r03', original, Buffer.from(original))).toBeNull();
  });

  it('UT-151 b. metadata.json の 20 バイト目から違えば { file: "metadata.json", byteOffset: 20 }', () => {
    const original = Buffer.from('{"version":"2.0","name":"x","points":12345}', 'utf8');
    const rebuilt = Buffer.from(original);
    rebuilt.write('ZZZZ', 20, 'latin1');
    expect(compareOctreeFile('metadata.json', original, rebuilt)).toEqual({ file: 'metadata.json', byteOffset: 20 });
    expect(compareOctreeFile('hierarchy.bin', original, Buffer.from(original))).toBeNull();
  });

  it('UT-151 c. 長さだけ違う octree.bin は { file: "octree.bin", byteOffset: 短い方の長さ }', () => {
    const long = randomBytes(300, 2);
    const short = long.subarray(0, 123);
    expect(compareOctreeFile('octree.bin', long, short)).toEqual({ file: 'octree.bin', byteOffset: 123 });
    expect(compareOctreeFile('octree.bin', short, long)).toEqual({ file: 'octree.bin', byteOffset: 123 });
  });
});

describe('UT-152 PLY の比較はヘッダ・頂点・後ろの要素で、写したエントリは解凍後の最初に食い違ったバイト位置で示す', () => {
  const ply = makePly();
  const camera = ply.elements.find((e) => e.name === 'camera');

  it('UT-152 a. ヘッダの 30 バイト目が違えば { part: "header", byteOffset: 30 }', () => {
    expect(comparePly(ply.bytes, flipped(ply.bytes, 30))).toEqual({ part: 'header', byteOffset: 30 });
  });

  it('UT-152 b. 頂点 3 の曲率が違えば { part: "vertex", vertex: 3 }', () => {
    // 曲率は記録の最後の float(既定の性質の並び)
    const at = ply.vertexOffset + 3 * ply.vertexRecordSize + ply.vertexRecordSize - 4;
    expect(comparePly(ply.bytes, flipped(ply.bytes, at))).toEqual({ part: 'vertex', vertex: 3 });
  });

  it('UT-152 c. camera 要素の 2 バイト目が違えば { part: "trailer", byteOffset: 2 }', () => {
    expect(camera).toBeDefined();
    expect(comparePly(ply.bytes, flipped(ply.bytes, (camera?.offset ?? 0) + 2))).toEqual({ part: 'trailer', byteOffset: 2 });
  });

  it('UT-152 頂点より前の要素の違いはファイルの先頭からの位置で header、同一なら一致', () => {
    const before = makePly({ before: [{ name: 'meta', properties: [{ name: 'v', type: 'int' }], records: [[7], [8]] }] });
    const meta = before.elements.find((e) => e.name === 'meta');
    const at = (meta?.offset ?? 0) + 5;
    expect(comparePly(before.bytes, flipped(before.bytes, at))).toEqual({ part: 'header', byteOffset: at });
    expect(comparePly(ply.bytes, Buffer.from(ply.bytes))).toBeNull();
  });

  it('UT-152 d. 写したエントリの解凍後の中身の 100 バイト目が違えば { byteOffset: 100 }(ファイルを前から読んで比べる)', async () => {
    const original = randomBytes(3 * 1024 * 1024 + 17, 3);
    const a = await dir.write('a.bin', original);
    const b = await dir.write('b.bin', flipped(original, 100));
    expect({ byteOffset: await firstDifferenceInFiles(a, b) }).toEqual({ byteOffset: 100 });
  });

  it('UT-152 写したエントリの比較は塊の境目を越えた位置・長さだけの違い・同一も正しく返す', async () => {
    const original = randomBytes(2 * 1024 * 1024 + 5, 4);
    const a = await dir.write('a.bin', original);
    const far = 1024 * 1024 + 7;
    expect(await firstDifferenceInFiles(a, await dir.write('far.bin', flipped(original, far)))).toBe(far);
    expect(await firstDifferenceInFiles(a, await dir.write('short.bin', original.subarray(0, 1024 * 1024)))).toBe(1024 * 1024);
    expect(await firstDifferenceInFiles(a, await dir.write('same.bin', Buffer.from(original)))).toBeNull();
    const empty = await dir.write('empty.bin', Buffer.alloc(0));
    expect(await firstDifferenceInFiles(empty, await dir.write('empty2.bin', Buffer.alloc(0)))).toBeNull();
    expect(await firstDifferenceInFiles(empty, a)).toBe(0);
  });
});

describe('firstDifference の枝', () => {
  it('塊の中の位置・2 つ目の塊・長さだけの違い・同一・空・Uint8Array を扱う', () => {
    const a = randomBytes(200_000, 5);
    expect(firstDifference(a, Buffer.from(a))).toBeNull();
    expect(firstDifference(a, flipped(a, 70_000))).toBe(70_000);
    expect(firstDifference(a, a.subarray(0, 1000))).toBe(1000);
    expect(firstDifference(new Uint8Array(0), new Uint8Array(0))).toBeNull();
    const u = new Uint8Array(a.buffer.slice(a.byteOffset, a.byteOffset + 10));
    expect(firstDifference(u, flipped(u, 9))).toBe(9);
  });
});

/** 合成の八分木を作業領域の octree.bin に置き、ノード name の仕事を作る。 */
async function octreeTask(
  potree: SynthPotree,
  name: string,
  attributes: readonly SynthAttributeName[],
  recompress = false,
): Promise<OctreeNodeTask> {
  const octreePath = await dir.write('octree.bin', potree.octree);
  const node = potree.node(name);
  const attrs: PotreeAttribute[] = attributes.map((a) => ({ name: a, size: SYNTH_POINT_BYTES[a] }));
  return { kind: 'octreeNode', entry: 'ds/cloud/octree.bin', octreePath, node: name, offset: node.offset, size: node.size, pointCount: node.pointCount, attributes: attrs, recompress };
}

async function rejectionOf(promise: Promise<unknown>): Promise<BundleEditorError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof BundleEditorError) return error;
    throw error;
  }
  throw new Error('拒否されなかった');
}

describe('tasks.ts の仕事(詳細設計 §4.9)', () => {
  const attributes: SynthAttributeName[] = ['position', 'rgb', 'normal_oct16'];

  it('nvr: 正しい nvr は一致と件数だけを返す(キューブ・正距円筒)', async () => {
    const cube = makeNvr({ format: 'cubemap' });
    expect(await runNvrTask({ kind: 'nvr', entry: 'e', format: 'cubemap', bytes: new Uint8Array(cube.bytes) })).toEqual({ kind: 'nvr', match: true, entryCount: 240 });
    const eq = makeNvr({ format: 'equirect' });
    expect(await runTask({ kind: 'nvr', entry: 'e', format: 'equirect', bytes: eq.bytes })).toEqual({ kind: 'nvr', match: true, entryCount: 160 });
  });

  it('nvr: 検査に通らない nvr は検査の誤りをエントリ名つきで投げる', async () => {
    const bad = makeNvr({ format: 'equirect', corrupt: 'hash' });
    const error = await rejectionOf(runNvrTask({ kind: 'nvr', entry: 'ds/pano/00001.nvr', format: 'equirect', bytes: bad.bytes }));
    expect(error.code).toBe('NVR_HASH');
    expect(error.params).toEqual({ entry: 'ds/pano/00001.nvr' });
    const type = await rejectionOf(runNvrTask({ kind: 'nvr', entry: 'x', format: 'cubemap', bytes: bad.bytes }));
    expect(type.code).toBe('NVR_TYPE');
  });

  it('nvr: 梱包し直したものが元と違えば作り直したバイト列と箇所を返す', async () => {
    // 検査に通る nvr は梱包で元に戻るため、不一致の経路は本物の pack の戻りを差し替えて通す。
    const eq = makeNvr({ format: 'equirect' });
    const changed = flipped(eq.bytes, eq.footerOffset + 36);
    const pack = vi.spyOn(NvrArchive.prototype, 'pack').mockReturnValue(changed);
    try {
      const result = await runNvrTask({ kind: 'nvr', entry: 'e', format: 'equirect', bytes: eq.bytes });
      expect(result).toEqual({ kind: 'nvr', match: false, entryCount: 160, rebuilt: changed, location: { part: 'footer' } });
    } finally {
      pack.mockRestore();
    }
  });

  it('octreeNode: 一致なら compressed は null、recompress なら圧縮し直したバイト列を返し、解凍すると元の中身', async () => {
    const potree = makePotree({ attributes });
    const task = await octreeTask(potree, 'r1', attributes);
    const plain = await runOctreeNodeTask(task);
    expect(plain).toEqual({ kind: 'octreeNode', node: 'r1', match: true, location: null, compressed: null, pointCount: potree.node('r1').pointCount });
    const re = await runTask({ ...task, recompress: true });
    expect(re).toMatchObject({ kind: 'octreeNode', node: 'r1', match: true, location: null });
    const { brotliDecompressSync } = await import('node:zlib');
    const compressed = (re as { compressed: Uint8Array | null }).compressed;
    expect(compressed).not.toBeNull();
    expect(brotliDecompressSync(compressed as Uint8Array).equals(potree.node('r1').raw)).toBe(true);
  });

  it('octreeNode: 語の上位ビットに値がある点は不一致で、最初に食い違った位置と作り直した圧縮済みのバイト列を返す', async () => {
    const potree = makePotree({ attributes, highBit: { node: 'r1', point: 2, word: 'high', bit: 48 } });
    const result = await runOctreeNodeTask(await octreeTask(potree, 'r1', attributes));
    // 点 2 の位置の上位語(16 バイトの先頭 8 バイト)の 48 ビット目 = 6 バイト目
    expect(result).toMatchObject({ kind: 'octreeNode', node: 'r1', match: false, location: { node: 'r1', byteOffset: 2 * 16 + 6 } });
    expect(result.compressed).not.toBeNull();
  });

  it('octreeNode: 範囲が octree.bin を超える・解凍できない・大きさが合わないノードは POTREE_NODE(エントリ名とノード名)', async () => {
    const out = makePotree({ attributes, outOfRange: 'r1' });
    const e1 = await rejectionOf(runOctreeNodeTask(await octreeTask(out, 'r1', attributes)));
    expect(e1).toMatchObject({ code: 'POTREE_NODE', params: { entry: 'ds/cloud/octree.bin', node: 'r1' } });
    const und = makePotree({ attributes, undecompressable: 'r1' });
    const e2 = await rejectionOf(runOctreeNodeTask(await octreeTask(und, 'r1', attributes)));
    expect(e2).toMatchObject({ code: 'POTREE_NODE', params: { entry: 'ds/cloud/octree.bin', node: 'r1' } });
    const short = makePotree({ attributes, shortByOnePoint: 'r1' });
    const e3 = await rejectionOf(runOctreeNodeTask(await octreeTask(short, 'r1', attributes)));
    expect(e3).toMatchObject({ code: 'POTREE_NODE', params: { entry: 'ds/cloud/octree.bin', node: 'r1' } });
  });

  it('octreeNode: POTREE_NODE 以外の誤り(呼び手の誤り)は包み直さずにそのまま投げる', async () => {
    // pointCount 1.5 は解凍後の長さの検査(24 = 1.5 × 16)を通り、符号化の長さの検査で INTERNAL になる。
    const octreePath = await dir.write('odd.bin', compressSynth(randomBytes(24, 6)));
    const task: OctreeNodeTask = { kind: 'octreeNode', entry: 'e', octreePath, node: 'r', offset: 0, size: (await readFile(octreePath)).length, pointCount: 1.5, attributes: [{ name: 'position', size: 12 }], recompress: false };
    expect(await rejectionOf(runOctreeNodeTask(task))).toMatchObject({ code: 'INTERNAL' });
  });

  it('octreeNode: 点 0 のノード(中身 0 バイト)は一致', async () => {
    const octreePath = await dir.write('empty.bin', Buffer.alloc(0));
    const task: OctreeNodeTask = { kind: 'octreeNode', entry: 'e', octreePath, node: 'r', offset: 0, size: 0, pointCount: 0, attributes: [{ name: 'position', size: 12 }], recompress: false };
    expect(await runOctreeNodeTask(task)).toEqual({ kind: 'octreeNode', node: 'r', match: true, location: null, compressed: null, pointCount: 0 });
  });

  it('ply: 正しい PLY は一致、壊れた PLY は PLY_FORMAT(エントリ名つき)', async () => {
    const ply = makePly();
    expect(await runPlyTask({ kind: 'ply', entry: 'ds/pointcloud-pcs.ply', bytes: new Uint8Array(ply.bytes) })).toEqual({ kind: 'ply', match: true });
    const error = await rejectionOf(runTask({ kind: 'ply', entry: 'ds/pointcloud-pcs.ply', bytes: makePly({ lengthDelta: -1 }).bytes }));
    expect(error).toMatchObject({ code: 'PLY_FORMAT', params: { entry: 'ds/pointcloud-pcs.ply' } });
  });

  it('ply: 書き戻したものが元と違えば作り直したバイト列と箇所を返す', async () => {
    // 正しい PLY は書き戻しで元に戻るため、不一致の経路は本物の serialize の戻りを差し替えて通す。
    const ply = makePly();
    const at = ply.vertexOffset + 2 * ply.vertexRecordSize;
    const changed = flipped(ply.bytes, at);
    const serialize = vi.spyOn(PlyCloud.prototype, 'serialize').mockReturnValue(changed);
    try {
      expect(await runPlyTask({ kind: 'ply', entry: 'e', bytes: ply.bytes })).toEqual({ kind: 'ply', match: false, rebuilt: changed, location: { part: 'vertex', vertex: 2 } });
    } finally {
      serialize.mockRestore();
    }
  });

  it('runTask: exit の仕事は RangeError', async () => {
    await expect(runTask({ kind: 'exit', code: 1 })).rejects.toThrow(RangeError);
  });
});
