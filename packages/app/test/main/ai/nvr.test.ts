// .nvr の分解と段の選び・復号(詳細設計 §15.6.3。単体試験仕様 test-unit/ai-label-pano.yml の UT-1703・UT-1704・UT-W935)。
// .nvr は試験の中で BE の core の NvrArchive.pack と同じ配置で作る。段の選びは見出しだけの JPEG と偽の復号器で見る。
import { describe, expect, it } from 'vitest';
import { decodeLevel, equirectWidthOf, parseNvr, readNvrLevel, selectLevel } from '../../../src/main/ai/nvr.ts';
import type { TileDecoder } from '../../../src/main/ai/image-decode.ts';
import { encodeJpeg, encodeWebp, headerEntries, jpegHeader, makeNvr, realDecoder, solidRgb, spyDecoder } from './pano-fixtures.ts';

const filler = (n: number): Uint8Array[] => Array.from({ length: n }, (_, i) => new Uint8Array([i & 0xff, 1, 2]));

describe('UT-1703 .nvr の型はエントリの数 160 と 240 だけで、フッタのハッシュの不一致は panoCorrupt', () => {
  it('UT-1703 160 は正距円筒、240 はキューブ', () => {
    expect(parseNvr(makeNvr(filler(160)))?.format).toBe('equirect');
    const cube = parseNvr(makeNvr(filler(240)));
    expect(cube?.format).toBe('cubemap');
    expect(cube?.entries).toHaveLength(240);
    expect([...(cube?.entries[7] ?? [])]).toEqual([7, 1, 2]);
  });

  it('UT-1703 159・200 の数、ハッシュの 1 バイトの違い、途中で切れたものは読めず、例外を外へ出さない', () => {
    expect(parseNvr(makeNvr(filler(159)))).toBeNull();
    expect(parseNvr(makeNvr(filler(200)))).toBeNull();
    const bytes = makeNvr(filler(160));
    const badHash = bytes.slice();
    badHash[bytes.byteLength - 42] = (badHash[bytes.byteLength - 42] as number) ^ 0xff;
    expect(parseNvr(badHash)).toBeNull();
    expect(parseNvr(bytes.subarray(0, bytes.byteLength - 10))).toBeNull();
    expect(parseNvr(bytes.subarray(0, 30))).toBeNull();
  });

  it('UT-1703 補 先頭の印・サイズ表の合計・件数が大きすぎるものは読めない', async () => {
    const bytes = makeNvr(filler(160));
    const badMagic = bytes.slice();
    badMagic[0] = 0;
    expect(parseNvr(badMagic)).toBeNull();
    const badTable = bytes.slice();
    const tableAt = bytes.byteLength - 42 - 160 * 4;
    badTable[tableAt + 3] = 9;
    expect(parseNvr(badTable)).toBeNull();
    const huge = bytes.slice();
    new DataView(huge.buffer).setUint32(huge.byteLength - 42 + 32, 1_000_000);
    expect(parseNvr(huge)).toBeNull();
    expect(await readNvrLevel(badMagic, spyDecoder())).toBeNull();
  });
});

describe('UT-1704 段は横が 4,096 以上になる最も浅い段を見出しだけで選び、その段のタイルだけを復号する', () => {
  it('UT-1704 a. 正距円筒の型でタイルの幅 128・256・512・1,024 は段 2', async () => {
    const entries = headerEntries('equirect', [128, 256, 512, 1024]);
    const archive = parseNvr(makeNvr(entries))!;
    expect(selectLevel(archive)).toBe(2);
    const spy = spyDecoder();
    const level = await readNvrLevel(makeNvr(entries), spy);
    expect(level).toMatchObject({ format: 'equirect', width: 4096, height: 2048 });
    // 復号したのは段 2 の 32 枚(k = 64〜95)だけ。
    expect(spy.decoded).toHaveLength(32);
    const archive2 = parseNvr(makeNvr(entries))!;
    expect(spy.decoded.every((d) => archive2.entries.slice(64, 96).some((e) => e.byteLength === d.byteLength && e.every((v, i) => v === d[i])))).toBe(true);
    expect(spy.decoded.every((d) => d[9] === 0x02 && d[10] === 0x00)).toBe(true);
  });

  it('UT-1704 b. キューブの型でタイルの幅 128・256・512・1,024 は段 2(4 × 2 × 512 = 4,096)', async () => {
    const spy = spyDecoder();
    const level = await readNvrLevel(makeNvr(headerEntries('cubemap', [128, 256, 512, 1024])), spy);
    expect(level).toMatchObject({ format: 'cubemap', size: 1024 });
    expect(level?.format === 'cubemap' ? level.faces.map((f) => f.byteLength) : []).toEqual(Array(6).fill(1024 * 1024 * 3));
    expect(spy.decoded).toHaveLength(48);
    expect(spy.decoded.every((d) => readWidth(d) === 512)).toBe(true);
  });

  it('UT-1704 c. 正距円筒の型で 64・128・256・384 は段 3', async () => {
    const entries = headerEntries('equirect', [64, 128, 256, 384]);
    expect(selectLevel(parseNvr(makeNvr(entries))!)).toBe(3);
    const spy = spyDecoder();
    expect(await readNvrLevel(makeNvr(entries), spy)).toMatchObject({ width: 3072, height: 1536 });
    expect(spy.decoded.every((d) => readWidth(d) === 384)).toBe(true);
  });

  it('UT-1704 補 正距円筒の横の式', () => {
    expect([equirectWidthOf('equirect', 512), equirectWidthOf('cubemap', 512)]).toEqual([4096, 4096]);
  });
});

/** 見出しだけの JPEG の横。 */
const readWidth = (d: Uint8Array): number => ((d[9] as number) << 8) | (d[10] as number);

describe('UT-W935 nvr.ts の分岐', () => {
  it('UT-W935 段 0 で足りれば段 0 の見出しだけを読んで選ぶ(段が 1 つだけ)', () => {
    expect(selectLevel(parseNvr(makeNvr(headerEntries('equirect', [512, 1024, 2048, 4096])))!)).toBe(0);
  });

  it('UT-W935 タイルの見出しが読めない段に当たれば読めない', async () => {
    const entries = headerEntries('equirect', [128, 256, 512, 1024]);
    entries[32] = new Uint8Array([1, 2, 3]);
    const bytes = makeNvr(entries);
    expect(selectLevel(parseNvr(bytes)!)).toBeNull();
    expect(await readNvrLevel(bytes, spyDecoder())).toBeNull();
  });

  it('UT-W935 選んだ段のタイルが復号できない・大きさがそろわない・縦横比が型と違えば読めない', async () => {
    const base = headerEntries('equirect', [128, 256, 512, 1024]);
    const notDecodable = [...base];
    notDecodable[70] = new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2]);
    expect(await decodeLevel(parseNvr(makeNvr(notDecodable))!, 2, spyDecoder())).toBeNull();
    const mismatch = [...base];
    mismatch[70] = jpegHeader(256, 256);
    expect(await decodeLevel(parseNvr(makeNvr(mismatch))!, 2, spyDecoder())).toBeNull();
    const aspect = [...base];
    aspect[64] = jpegHeader(512, 256);
    expect(await decodeLevel(parseNvr(makeNvr(aspect))!, 2, spyDecoder())).toBeNull();
    // キューブで正方形のタイルは縦横比が違う。
    expect(await readNvrLevel(makeNvr(headerEntries('cubemap', [128, 256, 512, 1024]).map((e, i) => (i >= 96 && i < 144 ? jpegHeader(512, 512) : e))), spyDecoder())).toBeNull();
  });

  it('UT-W935 本物の JPEG と WebP のタイルを並べた段を組む(タイルの位置の並べ方)', async () => {
    // 正距円筒の段 0(タイル 8 × 8 の 32 枚を横 8 × 縦 4)を、タイルの番号で色を変えて作る。段 1〜3 は見出しだけ(選ばれない)。
    const tiles: Uint8Array[] = [];
    for (let m = 0; m < 32; m++) {
      const color = [m * 7, 255 - m * 7, 128] as const;
      tiles.push(m % 2 === 0 ? await encodeJpeg(solidRgb(8, 8, color), 8, 8) : await encodeWebp(solidRgb(8, 8, color), 8, 8, 'vp8l'));
    }
    const entries = [...tiles, ...headerEntries('equirect', [16, 32, 64]).slice(0, 96)];
    while (entries.length < 160) entries.push(new Uint8Array([0]));
    const archive = parseNvr(makeNvr(entries))!;
    const decoder: TileDecoder = await realDecoder();
    const level = await decodeLevel(archive, 0, decoder);
    expect(level?.format).toBe('equirect');
    if (level?.format !== 'equirect') return;
    expect([level.width, level.height]).toEqual([64, 32]);
    // タイル m = 13(行 1・列 5)の中の画素 (5 × 8 + 3, 1 × 8 + 4)。
    const i = ((8 + 4) * 64 + 43) * 3;
    expect(Math.abs((level.rgb[i] as number) - 91)).toBeLessThanOrEqual(3);
    expect(Math.abs((level.rgb[i + 1] as number) - 164)).toBeLessThanOrEqual(3);
  });
});
