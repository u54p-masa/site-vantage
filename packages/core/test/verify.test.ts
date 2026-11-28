// 検証(段 5。詳細設計 §5.4・§3.6)。makeZip で元と出力に見立てた zip を作り、検証の関数に渡す。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ProgressReporter, type ProgressEvent } from '../src/pipeline/progress.ts';
import { verifyOutput, type DeferredCloudCheck } from '../src/pipeline/verify.ts';
import { ZipReader } from '../src/zip/reader.ts';
import { makeTempDir, makeZip, randomBytes, type SynthZipEntry, type TempDir } from './synth/index.ts';

let dir: TempDir;
const readers: ZipReader[] = [];

beforeEach(async () => {
  dir = await makeTempDir('be-verify-');
});

afterEach(async () => {
  for (const r of readers.splice(0)) await r.close();
  await dir.dispose();
});

const A: SynthZipEntry = { name: 'a', data: randomBytes(80, 1) };
const B: SynthZipEntry = { name: 'b', data: randomBytes(90, 2) };
const C: SynthZipEntry = { name: 'c', data: randomBytes(100, 3) };

async function open(name: string, entries: readonly SynthZipEntry[]): Promise<ZipReader> {
  const reader = await ZipReader.open(await dir.write(name, makeZip(entries).bytes));
  readers.push(reader);
  return reader;
}

/** c の中身の 50 バイト目だけ違える(長さは同じ。CRC は makeZip が計算し直す)。 */
function cChangedAt50(): SynthZipEntry {
  const data = Buffer.from(C.data as Buffer);
  data[50] = (data[50] as number) ^ 0xff;
  return { name: 'c', data };
}

describe('UT-153 検証は名前・順・大きさ・CRC・欠け・余りの食い違いを理由として返し、最初に食い違ったバイト位置を求める', () => {
  const cases: [string, () => SynthZipEntry[], { index: number; entry: string; reason: string; byteOffset?: number }[]][] = [
    ['a. b の名前が b2', () => [A, { ...B, name: 'b2' }, C], [{ index: 1, entry: 'b', reason: 'name' }]],
    [
      'b. b と c の順が逆',
      () => [A, C, B],
      [
        { index: 1, entry: 'b', reason: 'order' },
        { index: 2, entry: 'c', reason: 'order' },
      ],
    ],
    ['c. c の中身を 1 バイト長く', () => [A, B, { name: 'c', data: Buffer.concat([C.data as Buffer, Buffer.from([7])]) }], [{ index: 2, entry: 'c', reason: 'size', byteOffset: 100 }]],
    ['d. c の 50 バイト目だけ違える', () => [A, B, cChangedAt50()], [{ index: 2, entry: 'c', reason: 'crc', byteOffset: 50 }]],
    ['e. c が無い', () => [A, B], [{ index: 2, entry: 'c', reason: 'missing' }]],
    ['f. d が余分にある', () => [A, B, C, { name: 'd', data: 'x' }], [{ index: 3, entry: 'd', reason: 'extra' }]],
  ];
  for (const [label, output, expected] of cases) {
    it(`UT-153 ${label}`, async () => {
      const result = await verifyOutput(await open('orig.zip', [A, B, C]), await open('out.zip', output()));
      expect(result.mismatches).toEqual(expected);
      expect(result.entries).toBe(3);
      expect(result.mismatch).toBe(expected.length);
      expect(result.match).toBe(3 - expected.filter((m) => m.reason !== 'extra').length);
    });
  }

  it('UT-153 g. 同一なら mismatch 0・match 3', async () => {
    const result = await verifyOutput(await open('orig.zip', [A, B, C]), await open('out.zip', [A, B, { ...C, method: 0 }]));
    expect(result).toEqual({ entries: 3, match: 3, mismatch: 0, mismatches: [] });
  });

  it('UT-153 出力の中央ディレクトリと中身の CRC の食い違いも crc の不一致にし、読めた所までで位置を求める', async () => {
    const result = await verifyOutput(await open('orig.zip', [A, B, C]), await open('out.zip', [A, B, { ...cChangedAt50(), crc32Delta: 1 }]));
    expect(result.mismatches).toEqual([{ index: 2, entry: 'c', reason: 'crc', byteOffset: 50 }]);
  });

  it('UT-153 進捗は verify の段で元のエントリごとに 1 件ずつ進む', async () => {
    const events: ProgressEvent[] = [];
    await verifyOutput(await open('orig.zip', [A, B, C]), await open('out.zip', [A, B]), { progress: new ProgressReporter((e) => events.push(e)) });
    expect(events).toEqual([
      { phase: 'verify', done: 1, total: 3, entry: 'a' },
      { phase: 'verify', done: 2, total: 3, entry: 'b' },
      { phase: 'verify', done: 3, total: 3, entry: 'c' },
    ]);
  });

  it('UT-153 中断されていれば ABORTED', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(verifyOutput(await open('orig.zip', [A]), await open('out.zip', [A]), { signal: controller.signal })).rejects.toMatchObject({ code: 'ABORTED' });
  });
});

describe('UT-140 recompress の点群は手順 2 で元と比べず、手順 3 の検査の結果で数える', () => {
  const deferred = (match: boolean, calls: number[]): DeferredCloudCheck => ({
    hierarchyEntry: 1,
    octreeEntry: 2,
    check: async () => {
      calls.push(1);
      return match ? { match: true } : { match: false, reason: 'content', byteOffset: 9 };
    },
  });

  it('UT-140 検査が一致なら中身が違っても一致に数え、違えば octree のエントリを content で数える', async () => {
    const calls: number[] = [];
    const orig = await open('orig.zip', [A, B, C]);
    const out = await open('out.zip', [A, { ...B, data: 'changed' }, cChangedAt50()]);
    expect(await verifyOutput(orig, out, { deferredClouds: [deferred(true, calls)] })).toEqual({ entries: 3, match: 3, mismatch: 0, mismatches: [] });
    expect(await verifyOutput(orig, out, { deferredClouds: [deferred(false, calls)] })).toEqual({
      entries: 3,
      match: 2,
      mismatch: 1,
      mismatches: [{ index: 2, entry: 'c', reason: 'content', byteOffset: 9 }],
    });
    expect(calls).toHaveLength(2);
  });

  it('UT-140 名前が合わない点群のエントリは手順 1 の不一致で数え、検査を呼ばない', async () => {
    const calls: number[] = [];
    const result = await verifyOutput(await open('orig.zip', [A, B, C]), await open('out.zip', [A, B]), { deferredClouds: [deferred(true, calls)] });
    expect(result.mismatches).toEqual([{ index: 2, entry: 'c', reason: 'missing' }]);
    expect(calls).toHaveLength(0);
  });
});
