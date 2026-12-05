// パノラマの worker の viewPano(詳細設計 §21.3.3。単体試験仕様 test-unit/pano-map.yml)。復号器は見出しの大きさの単色を返す偽物、符号化器は受けた大きさを控える偽物。
import { describe, expect, it } from 'vitest';
import type { JpegEncoder } from '../../../src/main/ai/image-decode.ts';
import { createPanoWorkerState, handlePanoMessage, type PanoResponse } from '../../../src/main/ai/pano-protocol.ts';
import { headerEntries, makeNvr, spyDecoder } from './pano-fixtures.ts';

function encoder(): JpegEncoder & { readonly sizes: [number, number, number][] } {
  const sizes: [number, number, number][] = [];
  return {
    sizes,
    async encode(rgb, width, height) {
      sizes.push([rgb.byteLength, width, height]);
      return Uint8Array.from([0xff, 0xd8, width & 0xff]);
    },
  };
}

describe('UT-2913 viewPano は横 width 以上の最も浅い段を復号し、横 width の正距円筒の JPEG を返す', () => {
  it('段の横 1,024・2,048・4,096・8,192 の .nvr で、1,024 は段 0、4,096 は段 2 を読む', async () => {
    const nvr = makeNvr(headerEntries('equirect', [128, 256, 512, 1024]));
    const decoder = spyDecoder();
    const enc = encoder();
    const state = createPanoWorkerState(async () => decoder, async () => enc);
    const sent: PanoResponse[] = [];
    await handlePanoMessage(state, { type: 'viewPano', generation: 0, requestId: 1, nvr, width: 1024 }, (m) => sent.push(m));
    expect(decoder.decoded).toHaveLength(32);
    await handlePanoMessage(state, { type: 'viewPano', generation: 0, requestId: 2, nvr, width: 4096 }, (m) => sent.push(m));
    expect(decoder.decoded).toHaveLength(64);
    expect(enc.sizes).toEqual([
      [1024 * 512 * 3, 1024, 512],
      [4096 * 2048 * 3, 4096, 2048],
    ]);
    expect(sent.map((m) => (m.type === 'viewPano' ? [m.requestId, m.width, m.height, m.jpeg.byteLength] : m.type))).toEqual([
      [1, 1024, 512, 3],
      [2, 4096, 2048, 3],
    ]);
  });
});

describe('UT-2914 viewPano は読めない .nvr・符号化の失敗・形の違いで panoCorrupt か黙って捨てる', () => {
  it('a 壊れた .nvr と符号化器の例外は failure(panoCorrupt)', async () => {
    const sent: PanoResponse[] = [];
    const broken = createPanoWorkerState(async () => spyDecoder(), async () => encoder());
    await handlePanoMessage(broken, { type: 'viewPano', generation: 0, requestId: 5, nvr: new Uint8Array(10), width: 1024 }, (m) => sent.push(m));
    const failing = createPanoWorkerState(async () => spyDecoder(), async () => ({ encode: () => Promise.reject(new Error('x')) }));
    await handlePanoMessage(failing, { type: 'viewPano', generation: 0, requestId: 6, nvr: makeNvr(headerEntries('equirect', [128, 256, 512, 1024])), width: 1024 }, (m) => sent.push(m));
    const noDecoder = createPanoWorkerState(() => Promise.reject(new Error('wasm')), async () => encoder());
    await handlePanoMessage(noDecoder, { type: 'viewPano', generation: 0, requestId: 7, nvr: new Uint8Array(10), width: 1024 }, (m) => sent.push(m));
    expect(sent).toEqual([
      { type: 'failure', requestId: 5, reason: 'panoCorrupt' },
      { type: 'failure', requestId: 6, reason: 'panoCorrupt' },
      { type: 'failure', requestId: 7, reason: 'panoCorrupt' },
    ]);
  });
  it('b 横が奇数・0 の要求は復号せずに failure(panoCorrupt。UT-10006。main の待ちを残さない)', async () => {
    const sent: PanoResponse[] = [];
    const state = createPanoWorkerState(async () => spyDecoder(), async () => encoder());
    await handlePanoMessage(state, { type: 'viewPano', generation: 0, requestId: 8, nvr: new Uint8Array(10), width: 1023 }, (m) => sent.push(m));
    await handlePanoMessage(state, { type: 'viewPano', generation: 0, requestId: 9, nvr: new Uint8Array(10), width: 0 }, (m) => sent.push(m));
    expect(sent).toEqual([
      { type: 'failure', requestId: 8, reason: 'panoCorrupt' },
      { type: 'failure', requestId: 9, reason: 'panoCorrupt' },
    ]);
  });
});
