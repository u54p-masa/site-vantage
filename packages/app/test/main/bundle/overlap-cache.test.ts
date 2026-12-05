// main/bundle/reader/overlap-cache.ts(詳細設計 §74.1.5。test-unit/overlap.yml の UT-9736〜UT-9740・UT-9742)。UT-9736〜UT-9740 は bundle-editor の test/reader/overlap-cache.test.ts から移し、UT-9742(bundle-editor が書いたバイト列を読む)は移した後に足した。
import { describe, expect, it } from 'vitest';
import { crc32, deflateSync } from 'node:zlib';
import { SparseCounts } from '../../../src/main/bundle/reader/overlap-counts.ts';
import { OVERLAP_CACHE_VERSION, decodeOverlapCache, encodeOverlapCache, overlapCachePath, type OverlapCacheExpected } from '../../../src/main/bundle/reader/overlap-cache.ts';

const source = { fileName: 's.bundle', size: 123, serial: 'S1' };
const grid = { origin: [0.5, -1.25, 3] as const, interval: 0.4, dims: [100, 100, 10] as const };
const table = (entries: readonly (readonly [number, number])[]): SparseCounts => {
  const t = new SparseCounts();
  for (const [cell, count] of entries) t.add(cell, count);
  return t;
};
const entries = (t: SparseCounts): [number, number][] => {
  const out: [number, number][] = [];
  t.forEach((cell, count) => out.push([cell, count]));
  return out.sort((a, b) => a[0] - b[0]);
};
const expected: OverlapCacheExpected = { source, grid, totalLevels: 6, positions: [0, 2] };
const value = () => ({ source, grid, level: 2, totalLevels: 6, datasets: [{ position: 0, counts: table([[0, 1], [99_999, 300_000], [5, 128]]) }, { position: 2, counts: table([]) }] });

/** ヘッダを書き換えて作り直す。 */
function withHeader(bytes: Buffer, edit: (header: Record<string, unknown>) => void): Buffer {
  const length = bytes.readUInt32LE(8);
  const header = JSON.parse(bytes.subarray(12, 12 + length).toString('utf8')) as Record<string, unknown>;
  edit(header);
  const next = Buffer.from(JSON.stringify(header), 'utf8');
  const prefix = Buffer.alloc(4);
  prefix.writeUInt32LE(next.length, 0);
  return Buffer.concat([bytes.subarray(0, 8), prefix, next, bytes.subarray(12 + length)]);
}

describe('UT-9736 符号化と復号の往復で段・格子・点数がそろう', () => {
  it('UT-9736 往復', () => {
    const bytes = encodeOverlapCache(value());
    expect(bytes.subarray(0, 8).toString('latin1')).toBe('BEOVLAP\n');
    const got = decodeOverlapCache(bytes, expected)!;
    expect([got.level, got.totalLevels, got.grid, got.source]).toEqual([2, 6, grid, source]);
    expect(got.datasets.map((d) => [d.position, entries(d.counts)])).toEqual([[0, [[0, 1], [5, 128], [99_999, 300_000]]], [2, []]]);
    expect(OVERLAP_CACHE_VERSION).toBe(4);
  });
  it('UT-9736 段 −1(数え終えた段なし)も往復する', () => {
    const got = decodeOverlapCache(encodeOverlapCache({ ...value(), level: -1 }), expected)!;
    expect(got.level).toBe(-1);
  });
});

describe('UT-9737 合わない・壊れたファイルは投げずに null', () => {
  const good = encodeOverlapCache(value());
  const cases: Record<string, Buffer | Uint8Array> = {
    空: Buffer.alloc(0),
    印が違う: Buffer.from('garbagegarbagegarbage'),
    'ヘッダが JSON でない': Buffer.concat([good.subarray(0, 8), Buffer.from([4, 0, 0, 0]), Buffer.from('nope')]),
    前の版: withHeader(good, (h) => (h['version'] = 3)),
    次の版: withHeader(good, (h) => (h['version'] = 5)),
    ファイル名が違う: withHeader(good, (h) => (h['source'] = { ...source, fileName: 'x.bundle' })),
    バイト数が違う: withHeader(good, (h) => (h['source'] = { ...source, size: 124 })),
    'serial が違う': withHeader(good, (h) => (h['source'] = { ...source, serial: 'S2' })),
    間隔が違う: withHeader(good, (h) => (h['grid'] = { ...grid, interval: 0.8 })),
    原点が違う: withHeader(good, (h) => (h['grid'] = { ...grid, origin: [0, 0, 0] })),
    大きさが違う: withHeader(good, (h) => (h['grid'] = { ...grid, dims: [100, 100, 11] })),
    段の数が違う: withHeader(good, (h) => (h['totalLevels'] = 7)),
    段が範囲の外: withHeader(good, (h) => (h['level'] = 6)),
    段が小さすぎる: withHeader(good, (h) => (h['level'] = -2)),
    データセットの並びが違う: withHeader(good, (h) => ((h['datasets'] as { position: number }[]).reverse())),
    データセットが足りない: withHeader(good, (h) => (h['datasets'] = (h['datasets'] as unknown[]).slice(0, 1))),
    'crc32 が違う': withHeader(good, (h) => ((h['datasets'] as { crc32: number }[])[0]!.crc32 ^= 1)),
    末尾が切れている: good.subarray(0, good.length - 1),
    末尾に余り: Buffer.concat([good, Buffer.from([0])]),
    本体が化けている: (() => {
      const b = Buffer.from(good);
      b[b.length - 2] = b[b.length - 2]! ^ 0xff;
      return b;
    })(),
  };
  for (const [label, bytes] of Object.entries(cases)) it(`UT-9737 ${label}`, () => expect(decodeOverlapCache(bytes, expected)).toBeNull());

  /** 本体を差し替えて crc も合わせたファイル(crc の次の検査まで届く)。 */
  const withBody = (raw: number[], entriesCount: number): Buffer => {
    const body = deflateSync(Buffer.from(raw));
    const header = Buffer.from(JSON.stringify({ version: OVERLAP_CACHE_VERSION, source, grid, level: 0, totalLevels: 6, datasets: [{ position: 0, entries: entriesCount, bytes: body.length, crc32: crc32(body) }, { position: 2, entries: 0, bytes: deflateSync(Buffer.alloc(0)).length, crc32: crc32(deflateSync(Buffer.alloc(0))) }] }));
    const length = Buffer.alloc(4);
    length.writeUInt32LE(header.length, 0);
    return Buffer.concat([Buffer.from('BEOVLAP\n', 'latin1'), length, header, body, deflateSync(Buffer.alloc(0))]);
  };
  const bodies: Record<string, Buffer> = {
    '点数が 0': withBody([1, 0, 1], 1),
    番号が範囲の外: withBody([0xff, 0xff, 0xff, 0x7f, 1, 1], 1),
    昇順でない: withBody([1, 1, 1, 0, 1, 1], 2),
    件数より短い: withBody([1, 1, 1], 2),
    件数より長い: withBody([1, 1, 1, 1, 1, 1], 1),
    '高さが 0': withBody([1, 1, 0], 1),
    途中で切れた数: withBody([0x80], 1),
  };
  for (const [label, bytes] of Object.entries(bodies)) it(`UT-9737 ${label}`, () => expect(decodeOverlapCache(bytes, expected)).toBeNull());
  it('UT-9737 差し替えの足場そのものは読める', () => {
    expect(decodeOverlapCache(withBody([1, 1, 1, 1, 1, 1], 2), expected)).not.toBeNull();
  });
});

describe('UT-9738 overlapCachePath は .mask.json を替え、ほかの名前には足す', () => {
  it('UT-9738 名前', () => {
    expect(overlapCachePath('/d/a b.mask.json')).toBe('/d/a b.overlap.bin');
    expect(overlapCachePath('/d/p.json')).toBe('/d/p.json.overlap.bin');
    expect(overlapCachePath('/d/p.mask.json.bak')).toBe('/d/p.mask.json.bak.overlap.bin');
  });
});

describe('UT-9739 広げた格子のキャッシュは計画した格子から辿れるときだけ読める', () => {
  const wide = { origin: grid.origin, interval: 0.8, dims: [50, 50, 5] as const };
  const counts = [{ position: 0, counts: table([[1, 5]]) }, { position: 2, counts: table([]) }];
  it('UT-9739 1 回広げた格子は読め、広げた格子を返す', () => {
    const got = decodeOverlapCache(encodeOverlapCache({ source, grid: wide, level: 0, totalLevels: 6, datasets: counts }), expected)!;
    expect(got.grid).toEqual(wide);
    expect(entries(got.datasets[0]!.counts)).toEqual([[1, 5]]);
  });
  const others: Record<string, typeof wide | { origin: readonly [number, number, number]; interval: number; dims: readonly [number, number, number] }> = {
    大きさが合わない: { ...wide, dims: [50, 50, 6] },
    原点が合わない: { ...wide, origin: [0, 0, 0] },
    '2 のべき乗倍でない': { ...wide, interval: 1.2 },
    計画より細かい: { ...wide, interval: 0.2, dims: [200, 200, 20] },
  };
  for (const [label, g] of Object.entries(others)) {
    it(`UT-9739 ${label}は null`, () => {
      expect(decodeOverlapCache(encodeOverlapCache({ source, grid: g, level: 0, totalLevels: 6, datasets: counts }), expected)).toBeNull();
    });
  }
});

describe('UT-9740 キャッシュは格子ごとの高さの区間のビットも往復する', () => {
  it('UT-9740 往復', () => {
    const a = new SparseCounts();
    a.add(5, 2, 1);
    a.add(5, 1, 0x8000_0000);
    a.add(9, 1, 6);
    const value = decodeOverlapCache(encodeOverlapCache({ source, grid, level: 1, totalLevels: 6, datasets: [{ position: 0, counts: a }, { position: 2, counts: new SparseCounts() }] }), expected);
    const got = value!.datasets[0]!.counts;
    expect([got.get(5), got.heightsOf(5), got.heightsOf(9), got.heightsOf(1)]).toEqual([3, 0x8000_0001, 6, 0]);
  });
});

describe('UT-9742 bundle-editor が書いた .overlap.bin をそのまま読める(互いのキャッシュを使える。設計 §5.12)', () => {
  // 2026-11-30 に bundle-editor のアプリ(手順 5 で消した)の encodeOverlapCache(src/reader/overlap-cache.ts)で 1 度だけ作った 339 バイトを base64 で写した。
  // 作った値: source = { s.bundle, 123, S1 }・grid = { origin [0.5, −1.25, 3], interval 0.4, dims [100, 100, 10] }・level 2・totalLevels 6・
  // 位置 0 = { 0: 1 点・高さ 1, 5: 128 点・高さ 0x80000001, 99999: 300000 点・高さ 6 }・位置 2 = { 5: 3 点・高さ 2 }。
  const BUNDLE_EDITOR_BYTES =
    'QkVPVkxBUAoiAQAAeyJ2ZXJzaW9uIjo0LCJzb3VyY2UiOnsiZmlsZU5hbWUiOiJzLmJ1bmRsZSIsInNpemUiOjEyMywic2VyaWFsIjoiUzEifSwiZ3JpZCI6eyJvcmlnaW4iOlswLjUsLTEuMjUsM10sImludGVydmFsIjowLjQsImRpbXMiOlsxMDAsMTAwLDEwXX0sImxldmVsIjoyLCJ0b3RhbExldmVscyI6NiwiZGF0YXNldHMiOlt7InBvc2l0aW9uIjowLCJlbnRyaWVzIjozLCJieXRlcyI6MjYsImNyYzMyIjoxNDE2OTgxOTk4fSx7InBvc2l0aW9uIjoyLCJlbnRyaWVzIjoxLCJieXRlcyI6MTEsImNyYzMyIjo3MTg4ODg1Njl9XX14nGNgZGRtYGxsaGjgmNXL9mC5EBsAKhgFXnicY2VmAgAAGgAL';
  it('UT-9742 段・格子・データセットごとの点数と高さの区間がそろう', () => {
    const bytes = Buffer.from(BUNDLE_EDITOR_BYTES, 'base64');
    expect(bytes.length).toBe(339);
    const got = decodeOverlapCache(new Uint8Array(bytes), expected)!;
    expect(got).not.toBeNull();
    expect([got.level, got.totalLevels, got.grid, got.source]).toEqual([2, 6, grid, source]);
    expect(got.datasets.map((d) => [d.position, entries(d.counts)])).toEqual([[0, [[0, 1], [5, 128], [99_999, 300_000]]], [2, [[5, 3]]]]);
    const [a, b] = got.datasets;
    expect([a!.counts.heightsOf(0), a!.counts.heightsOf(5), a!.counts.heightsOf(99_999), b!.counts.heightsOf(5)]).toEqual([1, 0x8000_0001, 6, 2]);
  });
});
