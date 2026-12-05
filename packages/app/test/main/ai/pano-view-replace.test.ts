// キューブのパノラマのマスクのプレビュー(詳細設計 §73.14.5。単体試験仕様 test-unit/mask-5.yml の UT-9573〜UT-9576)。
// worker の viewPano の replace と、nvr.ts の一番細かい段の差し替え。復号器は見出しの大きさの単色を返す偽物で、渡ったバイト列を控える。
import { describe, expect, it } from 'vitest';
import type { JpegEncoder } from '../../../src/main/ai/image-decode.ts';
import { LEVEL_COUNT, LEVEL_ENTRIES, levelEntryIndex, parseNvr, readNvrLevel } from '../../../src/main/ai/nvr.ts';
import { createPanoWorkerState, handlePanoMessage, type PanoResponse } from '../../../src/main/ai/pano-protocol.ts';
import { headerEntries, jpegHeader, makeNvr, spyDecoder } from './pano-fixtures.ts';

/** 段の横 512・1,024・2,048・4,096 のキューブ(面の一辺はタイルの幅 × 2)。一番細かい段はタイルの幅 512 × 256。 */
const WIDTHS = [64, 128, 256, 512] as const;
const CUBE_ENTRIES = headerEntries('cubemap', WIDTHS);
const CUBE = makeNvr(CUBE_ENTRIES);
const FINEST = LEVEL_COUNT - 1;
/** 一番細かい段の大きさの差し替え(中身で見分けられるよう、見出しの後ろに印を付ける)。 */
const patch = (mark: number): Uint8Array => Uint8Array.from([...jpegHeader(512, 256), mark]);

function encoder(): JpegEncoder & { readonly sizes: [number, number][] } {
  const sizes: [number, number][] = [];
  return {
    sizes,
    async encode(_rgb, width, height) {
      sizes.push([width, height]);
      return Uint8Array.from([0xff, 0xd8, width & 0xff]);
    },
  };
}

const view = (requestId: number, extra: Record<string, unknown> = {}) => ({ type: 'viewPano', generation: 0, requestId, nvr: CUBE, width: 1024, ...extra });

describe('UT-9573 viewPano の replace は配列で、region が 0〜47 の整数・bytes が Uint8Array の要素だけを受け、違えば復号せずに failure を返す(UT-10006)', () => {
  it('a 形の違う replace は復号せず、頼みごとに failure(panoCorrupt)を返す', async () => {
    const decoder = spyDecoder();
    const state = createPanoWorkerState(async () => decoder, async () => encoder());
    const sent: PanoResponse[] = [];
    const bad: unknown[] = [
      {},
      'x',
      null,
      [null],
      [{ region: -1, bytes: patch(1) }],
      [{ region: 48, bytes: patch(1) }],
      [{ region: 1.5, bytes: patch(1) }],
      [{ region: '1', bytes: patch(1) }],
      [{ bytes: patch(1) }],
      [{ region: 0, bytes: [1, 2] }],
      [{ region: 0, bytes: new Uint16Array(2) }],
      [{ region: 0, bytes: patch(1) }, { region: 0 }],
    ];
    for (const [i, replace] of bad.entries()) await handlePanoMessage(state, view(i + 1, { replace }), (m) => sent.push(m));
    expect(sent).toEqual(bad.map((_, i) => ({ type: 'failure', requestId: i + 1, reason: 'panoCorrupt' })));
    expect(decoder.decoded).toEqual([]);
  });
  it('b 0 と 47 の region、空の列、鍵の無い頼みは受ける', async () => {
    const state = createPanoWorkerState(async () => spyDecoder(), async () => encoder());
    const sent: PanoResponse[] = [];
    await handlePanoMessage(state, view(1, { replace: [{ region: 0, bytes: patch(1) }, { region: 47, bytes: patch(2) }] }), (m) => sent.push(m));
    await handlePanoMessage(state, view(2, { replace: [] }), (m) => sent.push(m));
    await handlePanoMessage(state, view(3), (m) => sent.push(m));
    expect(sent.map((m) => [m.type, m.requestId])).toEqual([
      ['viewPano', 1],
      ['viewPano', 2],
      ['viewPano', 3],
    ]);
  });
});

describe('UT-9574 readNvrLevel は差し替えがあると minWidth によらず一番細かい段を復号し、名指しのエントリだけを渡されたバイト列に替える', () => {
  it('a 段 3 の 48 枚を復号し、region 0・9・47 だけが差し替わる', async () => {
    const decoder = spyDecoder();
    const replace = [
      { region: 0, bytes: patch(1) },
      { region: 9, bytes: patch(2) },
      { region: 47, bytes: patch(3) },
    ];
    const level = await readNvrLevel(CUBE, decoder, 1024, replace);
    expect(level?.format === 'cubemap' && level.size).toBe(1024);
    const archive = parseNvr(CUBE);
    const expected = Array.from({ length: LEVEL_ENTRIES.cubemap }, (_, m) => replace.find((r) => r.region === m)?.bytes ?? archive?.entries[levelEntryIndex('cubemap', FINEST, m)]);
    expect(decoder.decoded).toEqual(expected);
    expect(decoder.decoded[0]).toBe(replace[0]?.bytes);
    expect(decoder.decoded[9]).toBe(replace[1]?.bytes);
    expect(decoder.decoded[47]).toBe(replace[2]?.bytes);
  });
  it('b 型の段の項目の外の region(正距円筒の 32 以上)・整数でない region は null で、復号しない', async () => {
    const decoder = spyDecoder();
    const equirect = makeNvr(headerEntries('equirect', [128, 256, 512, 1024]));
    expect(await readNvrLevel(equirect, decoder, 1024, [{ region: 32, bytes: patch(1) }])).toBeNull();
    expect(await readNvrLevel(CUBE, decoder, 1024, [{ region: 0.5, bytes: patch(1) }])).toBeNull();
    expect(decoder.decoded).toEqual([]);
  });
  it('c 差し替えのタイルの大きさが段と違えば null(壊れとして扱う)', async () => {
    expect(await readNvrLevel(CUBE, spyDecoder(), 1024, [{ region: 3, bytes: jpegHeader(256, 128) }])).toBeNull();
  });
});

describe('UT-9575 差し替えが無い・空のときは、選ぶ段も復号するバイト列も今と同じ', () => {
  it('readNvrLevel の 4 つ目を省く・空の列で、横 1,024 は段 1 を読む', async () => {
    const before = spyDecoder();
    const omitted = spyDecoder();
    const empty = spyDecoder();
    const a = await readNvrLevel(CUBE, before, 1024);
    const b = await readNvrLevel(CUBE, omitted, 1024, undefined);
    const c = await readNvrLevel(CUBE, empty, 1024, []);
    // 偽の復号器は単色なので、同じ段を読めば同じ画像になる(大きな画素の列の比べは段の一辺と面の数で代える)。
    for (const level of [a, b, c]) expect(level?.format === 'cubemap' && [level.size, level.faces.length]).toEqual([256, 6]);
    const level1 = Array.from({ length: 48 }, (_, m) => CUBE_ENTRIES[levelEntryIndex('cubemap', 1, m)]);
    expect(before.decoded).toEqual(level1);
    expect(omitted.decoded).toEqual(level1);
    expect(empty.decoded).toEqual(level1);
  });
});

describe('UT-9576 worker の viewPano は replace があると一番細かい段を差し替えて復号し、頼まれた横の正距円筒の JPEG を返す', () => {
  it('a 粗い段(横 1,024)の頼みでも段 3 を復号し、符号化は 1,024 × 512。replace の空の列は鍵の無い頼みと同じ', async () => {
    const decoder = spyDecoder();
    const enc = encoder();
    const state = createPanoWorkerState(async () => decoder, async () => enc);
    const sent: PanoResponse[] = [];
    const bytes = patch(7);
    await handlePanoMessage(state, view(1, { replace: [{ region: 5, bytes }] }), (m) => sent.push(m));
    expect(decoder.decoded).toHaveLength(48);
    expect(decoder.decoded[5]).toBe(bytes);
    expect(decoder.decoded[6]).toEqual(CUBE_ENTRIES[levelEntryIndex('cubemap', FINEST, 6)]);
    decoder.decoded.length = 0;
    await handlePanoMessage(state, view(2, { replace: [] }), (m) => sent.push(m));
    const empty = [...decoder.decoded];
    decoder.decoded.length = 0;
    await handlePanoMessage(state, view(3), (m) => sent.push(m));
    expect(empty).toEqual(decoder.decoded);
    expect(empty[0]).toEqual(CUBE_ENTRIES[levelEntryIndex('cubemap', 1, 0)]);
    expect(enc.sizes).toEqual([
      [1024, 512],
      [1024, 512],
      [1024, 512],
    ]);
    expect(sent.map((m) => (m.type === 'viewPano' ? [m.requestId, m.width, m.height, ...m.jpeg] : m.type))).toEqual([
      [1, 1024, 512, 0xff, 0xd8, 0],
      [2, 1024, 512, 0xff, 0xd8, 0],
      [3, 1024, 512, 0xff, 0xd8, 0],
    ]);
  });
  it('b 差し替えのタイルが読めない・大きさが違うと failure(panoCorrupt)', async () => {
    const state = createPanoWorkerState(async () => spyDecoder(), async () => encoder());
    const sent: PanoResponse[] = [];
    await handlePanoMessage(state, view(4, { replace: [{ region: 0, bytes: Uint8Array.from([1, 2, 3]) }] }), (m) => sent.push(m));
    await handlePanoMessage(state, view(5, { replace: [{ region: 0, bytes: jpegHeader(256, 128) }] }), (m) => sent.push(m));
    expect(sent).toEqual([
      { type: 'failure', requestId: 4, reason: 'panoCorrupt' },
      { type: 'failure', requestId: 5, reason: 'panoCorrupt' },
    ]);
  });
});

describe('UT-10006 形の崩れた viewPano(奇数の幅・nvr が無いなど)は捨てずに failure を返す。requestId が読めない・古い世代の頼みは何も返さない', () => {
  it('UT-10006', async () => {
    const decoder = spyDecoder();
    const state = createPanoWorkerState(async () => decoder, async () => encoder());
    const sent: PanoResponse[] = [];
    const post = (m: PanoResponse): void => void sent.push(m);
    await handlePanoMessage(state, view(1, { width: 1023 }), post);
    await handlePanoMessage(state, view(2, { width: 0 }), post);
    await handlePanoMessage(state, view(3, { nvr: [1, 2] }), post);
    await handlePanoMessage(state, view(4, { requestId: 'x' }), post);
    await handlePanoMessage(state, view(5, { generation: 1.5 }), post);
    await handlePanoMessage(state, view(6, { generation: 2 }), post);
    await handlePanoMessage(state, view(7, { generation: 1, width: 3 }), post);
    expect(sent.map((m) => [m.type, m.requestId])).toEqual([
      ['failure', 1],
      ['failure', 2],
      ['failure', 3],
      ['viewPano', 6],
    ]);
    expect(sent.filter((m) => m.type === 'failure').every((m) => m.type === 'failure' && m.reason === 'panoCorrupt')).toBe(true);
  });
});
