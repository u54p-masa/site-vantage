// パノラマの worker の 1 通の処理(詳細設計 §15.6.2。単体試験仕様 test-unit/ai-label-pano.yml の UT-1720)。
// 復号器は node_modules の wasm で作った本物、.nvr は試験の中で作る(段 0 のタイルが 512 なので段 0 を選ぶ)。
import { describe, expect, it, vi } from 'vitest';
import { createPanoWorkerState, handlePanoMessage, type PanoPost, type PanoResponse } from '../../../src/main/ai/pano-protocol.ts';
import { addRun, createBitGrid } from '../../../src/shared/bit-grid.ts';
import { encodeWebp, makeNvr, realDecoder, solidRgb, spyDecoder } from './pano-fixtures.ts';

// 画素ごとの走査(4,096 × 2,048)はカバレッジの計装の下で 10 倍ほど遅くなるので、このファイルの試験の時間の上限を延ばす。
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

/** 段 0 のタイル 512 × 512 の 32 枚(行で色を変える)と、選ばれない段・深度の埋め草の正距円筒の .nvr。 */
async function validNvr(): Promise<Uint8Array> {
  const tiles: Uint8Array[] = [];
  for (let row = 0; row < 4; row++) {
    const tile = await encodeWebp(solidRgb(512, 512, [row * 60, 100, 200 - row * 40]), 512, 512, 'vp8l');
    for (let col = 0; col < 8; col++) tiles.push(tile);
  }
  while (tiles.length < 160) tiles.push(new Uint8Array([0]));
  return makeNvr(tiles);
}

function recorder(): { readonly post: PanoPost; readonly sent: { message: PanoResponse; transfer: ArrayBuffer[] }[] } {
  const sent: { message: PanoResponse; transfer: ArrayBuffer[] }[] = [];
  return { sent, post: (message, transfer) => sent.push({ message, transfer }) };
}

/** 面 face の中心の 50 × 50 の物のマスクを、1 つの応答の塊の中の部分として並べる。 */
function masksInOneBlob(count: number): Uint8Array[] {
  const blob = new ArrayBuffer(127_008 * count);
  return Array.from({ length: count }, (_, i) => {
    const view = new Uint8Array(blob, 127_008 * i, 127_008);
    const g = createBitGrid(1008, 1008);
    for (let b = 479; b < 529; b++) addRun(g, b, 479, 529);
    view.set(g.bits);
    return view;
  });
}

describe('UT-1720 パノラマの worker の 1 通の処理', () => {
  it('UT-1720 a. 正しい .nvr の faces は面 6 枚の RGB を transfer で返し、正距円筒を持ち越さない', async () => {
    const state = createPanoWorkerState(realDecoder);
    const { post, sent } = recorder();
    const nvr = await validNvr();
    await handlePanoMessage(state, { type: 'faces', generation: 1, requestId: 7, nvr }, post);
    expect(sent).toHaveLength(1);
    const { message, transfer } = sent[0]!;
    expect(message.type).toBe('faces');
    if (message.type !== 'faces') return;
    expect(message.requestId).toBe(7);
    expect(message.faces.map((f) => f.byteLength)).toEqual(Array(6).fill(3_048_192));
    expect(transfer).toHaveLength(6);
    expect(message.faces.every((f) => transfer.includes(f.buffer as ArrayBuffer))).toBe(true);
    // 前の面(経度 0°・赤道)の中心は行 2 の色(緯度 0° は段の y = 1,024 = 行 2 の上端)。
    const center = (504 * 1008 + 504) * 3;
    expect([...message.faces[0]!.subarray(center, center + 3)]).toEqual([120, 100, 120]);
    // 正距円筒と面の画像を状態に残さない。
    expect(Object.keys(state).sort()).toEqual(['decoder', 'generation', 'loadDecoder', 'queue']);
  });

  it('UT-1720 b. 壊れた .nvr は failure panoCorrupt', async () => {
    const state = createPanoWorkerState(async () => spyDecoder());
    const { post, sent } = recorder();
    const nvr = (await validNvr()).slice();
    nvr[10] = (nvr[10] as number) ^ 0xff;
    await handlePanoMessage(state, { type: 'faces', generation: 1, requestId: 8, nvr }, post);
    expect(sent.map((s) => s.message)).toEqual([{ type: 'failure', requestId: 8, reason: 'panoCorrupt' }]);
  });

  it('UT-1720 c. 今と違う世代の通知は何も返さない(古い世代・処理の途中の取り消し)', async () => {
    const load = vi.fn(async () => spyDecoder());
    const state = createPanoWorkerState(load);
    const { post, sent } = recorder();
    await handlePanoMessage(state, { type: 'cancel', generation: 5 }, post);
    await handlePanoMessage(state, { type: 'faces', generation: 4, requestId: 1, nvr: new Uint8Array(10) }, post);
    expect(sent).toEqual([]);
    expect(load).not.toHaveBeenCalled();
    // 受けた直後に新しい世代の取り消しが来れば、処理を始めずにやめる。
    const pending = handlePanoMessage(state, { type: 'faces', generation: 5, requestId: 2, nvr: await validNvr() }, post);
    await handlePanoMessage(state, { type: 'cancel', generation: 6 }, post);
    await pending;
    expect(sent).toEqual([]);
    // merge も同じ。
    const merging = handlePanoMessage(state, { type: 'merge', generation: 6, requestId: 3, faces: [] }, post);
    await handlePanoMessage(state, { type: 'cancel', generation: 7 }, post);
    await merging;
    expect(sent).toEqual([]);
  });

  it('UT-1720 d. merge は merged で和と縁がそれぞれ 1,048,576 バイトと物の数', async () => {
    const state = createPanoWorkerState(async () => spyDecoder());
    const { post, sent } = recorder();
    const masks = masksInOneBlob(2);
    await handlePanoMessage(
      state,
      {
        type: 'merge',
        generation: 1,
        requestId: 9,
        faces: [
          { face: 0, objects: [{ score: 0.9, mask: masks[0]! }] },
          { face: 1, objects: [{ score: 0.8, mask: masks[1]! }] },
          { face: 2, objects: [] },
        ],
      },
      post,
    );
    expect(sent).toHaveLength(1);
    const { message, transfer } = sent[0]!;
    expect(message.type).toBe('merged');
    if (message.type !== 'merged') return;
    expect([message.requestId, message.union.byteLength, message.edge.byteLength, message.objects]).toEqual([9, 1_048_576, 1_048_576, 2]);
    expect(transfer).toEqual([message.union.buffer, message.edge.buffer]);
  });
});

describe('UT-1720 補 handlePanoMessage の受けの分岐', () => {
  it('形の合わない通知は捨て、マスクの形が合わない merge は failure responseShape', async () => {
    const state = createPanoWorkerState(async () => spyDecoder());
    const { post, sent } = recorder();
    for (const bad of [null, 1, { type: 'faces', generation: 1.5 }, { type: 'faces', generation: 1 }, { type: 'faces', generation: 1, requestId: 1, nvr: [1] }, { type: 'x', generation: 1, requestId: 1 }]) {
      await handlePanoMessage(state, bad, post);
    }
    expect(sent).toEqual([]);
    await handlePanoMessage(state, { type: 'merge', generation: 1, requestId: 2, faces: [{ face: 0, objects: [{ score: 1, mask: [1, 2] }] }] }, post);
    await handlePanoMessage(state, { type: 'merge', generation: 1, requestId: 3, faces: [{ face: 0, objects: [{ score: 1, mask: new Uint8Array(5) }] }] }, post);
    await handlePanoMessage(state, { type: 'merge', generation: 1, requestId: 4, faces: [null] }, post);
    expect(sent.map((s) => s.message)).toEqual([
      { type: 'failure', requestId: 2, reason: 'responseShape' },
      { type: 'failure', requestId: 3, reason: 'responseShape' },
      { type: 'failure', requestId: 4, reason: 'responseShape' },
    ]);
  });

  it('復号器を作れなければ failure panoCorrupt にし、次の要求で作り直す', async () => {
    const load = vi.fn<() => Promise<ReturnType<typeof spyDecoder>>>().mockRejectedValueOnce(new Error('wasm')).mockResolvedValue(spyDecoder());
    const state = createPanoWorkerState(load);
    const { post, sent } = recorder();
    await handlePanoMessage(state, { type: 'faces', generation: 1, requestId: 1, nvr: new Uint8Array(10) }, post);
    await handlePanoMessage(state, { type: 'faces', generation: 1, requestId: 2, nvr: new Uint8Array(10) }, post);
    expect(sent.map((s) => s.message)).toEqual([
      { type: 'failure', requestId: 1, reason: 'panoCorrupt' },
      { type: 'failure', requestId: 2, reason: 'panoCorrupt' },
    ]);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('復号器が投げても panoCorrupt', async () => {
    const state = createPanoWorkerState(async () => ({
      decode: async () => {
        throw new Error('boom');
      },
    }));
    const { post, sent } = recorder();
    await handlePanoMessage(state, { type: 'faces', generation: 1, requestId: 1, nvr: await validNvr() }, post);
    expect(sent.map((s) => s.message)).toEqual([{ type: 'failure', requestId: 1, reason: 'panoCorrupt' }]);
  });
});
