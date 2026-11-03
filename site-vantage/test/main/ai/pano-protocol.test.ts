// パノラマの worker の 1 通の処理(詳細設計 §15.6.2・§16.5.5。単体試験仕様 test-unit/ai-label-pano.yml の UT-1720、test-unit/plate-geometry.yml の UT-1846)。
// 復号器は node_modules の wasm で作った本物、.nvr は試験の中で作る(段 0 のタイルが 512 なので段 0 を選ぶ)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createJpegEncoder, ENCODER_WASM_SOURCE, type JpegEncoder } from '../../../src/main/ai/image-decode.ts';
import { wideFaceDirection } from '../../../src/shared/pano-geometry.ts';
import { createPanoWorkerState, handlePanoMessage, type PanoPlateCropItem, type PanoPost, type PanoRequest, type PanoResponse } from '../../../src/main/ai/pano-protocol.ts';
import { addRun, createBitGrid } from '../../../src/shared/bit-grid.ts';
import { encodeWebp, makeNvr, realDecoder, solidRgb, spyDecoder } from './pano-fixtures.ts';

// 画素ごとの走査(4,096 × 2,048。細かく探すときは 8,192 × 4,096 と 24 面)はカバレッジの計装の下で 10 倍ほど遅くなるので、このファイルの試験の時間の上限を延ばす。
vi.setConfig({ testTimeout: 600_000, hookTimeout: 600_000 });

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
    expect(Object.keys(state).sort()).toEqual(['decoder', 'encoder', 'generation', 'held', 'loadDecoder', 'loadEncoder', 'queue']);
    expect(state.held.size).toBe(0);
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

describe('UT-2052 パノラマの worker thread の meshGrid・meshDepth・meshFaces', () => {
  const encoderWasm = (): Promise<JpegEncoder> => createJpegEncoder(new WebAssembly.Module(readFileSync(join(process.cwd(), ENCODER_WASM_SOURCE))));
  const IDENTITY = [1, 0, 0, 0] as const;

  it('UT-2052 a. meshGrid は 4 通りともサイトの軸の 4,096 × 2,048 の JPEG を返し、穴の補完ありで色と RGB、マスクありで 6 面を返し、.nvr の復号は 1 通に 1 回', async () => {
    const nvr = await validNvr();
    for (const holes of [false, true]) {
      for (const mask of [false, true]) {
        const decoder = spyDecoder();
        const state = createPanoWorkerState(async () => decoder, encoderWasm);
        const { post, sent } = recorder();
        await handlePanoMessage(state, { type: 'meshGrid', generation: 1, requestId: 3, nvr: nvr.slice(), quaternion: IDENTITY, holes, mask }, post);
        expect(sent).toHaveLength(1);
        const m = sent[0]!.message;
        expect(m.type).toBe('meshGrid');
        if (m.type !== 'meshGrid') continue;
        // 段 0 の 32 枚のタイルを 1 回ずつだけ復号する(.nvr の復号が 1 回)。
        expect(decoder.decoded).toHaveLength(32);
        const back = await (await realDecoder()).decode(m.photo);
        expect([back?.width, back?.height]).toEqual([4096, 2048]);
        expect(m.color === null).toBe(!holes);
        expect(m.rgb === null).toBe(!holes);
        if (holes) {
          expect(m.color!.byteLength).toBe(2048 * 1024 * 3);
          expect(m.rgb!.byteLength).toBe(2048 * 1024 * 3);
        }
        expect(m.faces === null).toBe(!mask);
        if (mask) expect(m.faces!.map((f) => f.byteLength)).toEqual(Array(6).fill(1008 * 1008 * 3));
        expect(m.tile).toBeNull();
      }
    }
  });

  it('UT-2052 b. meshDepth はパノラマの向きの奥行きを格子へ双線形で写す', async () => {
    const W = 2048;
    const H = 1024;
    const depth = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) depth[y * W + x] = 1 + x / 1000;
    const state = createPanoWorkerState(async () => spyDecoder());
    const { post, sent } = recorder();
    await handlePanoMessage(state, { type: 'meshDepth', generation: 1, requestId: 4, depth, width: W, height: H, quaternion: IDENTITY }, post);
    const m = sent[0]!.message;
    expect(m.type).toBe('meshDepth');
    if (m.type !== 'meshDepth') return;
    expect(m.depth.length).toBe(W * H);
    // 単位の向きでは格子の列 j の中心はパノラマの列 2,047 − j の中心と同じ方向(補いの端数が 0)。
    for (const [i, j] of [
      [512, 1024],
      [100, 7],
      [900, 2000],
    ] as const) expect(m.depth[i * W + j]).toBeCloseTo(1 + (2047 - j) / 1000, 4);
  });

  it('UT-2052 c. meshFaces は 6 枚の 1,008 × 1,008 × 3 で、画素 (a, b) の色が wideFaceDirection(1008, f, a, b) の方向の色', async () => {
    const W = 4096;
    const H = 2048;
    // サイトの軸の写真: R は列 ÷ 16、G は行 ÷ 8。
    const rgb = new Uint8Array(W * H * 3);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) rgb.set([x >> 4, y >> 3, 0], (y * W + x) * 3);
    const state = createPanoWorkerState(async () => spyDecoder());
    const { post, sent } = recorder();
    await handlePanoMessage(state, { type: 'meshFaces', generation: 1, requestId: 5, photo: { kind: 'rgb', bytes: rgb } }, post);
    const m = sent[0]!.message;
    expect(m.type).toBe('meshFaces');
    if (m.type !== 'meshFaces') return;
    expect(m.faces.map((f) => f.byteLength)).toEqual(Array(6).fill(1008 * 1008 * 3));
    let checked = 0;
    for (let f = 0; f < 6; f++) {
      for (const [a, b] of [
        [0, 0],
        [503, 503],
        [1007, 0],
        [250, 800],
        [700, 300],
      ] as const) {
        const d = wideFaceDirection(1008, f, a + 0.5, b + 0.5);
        const az = (Math.atan2(d[1], d[0]) * 180) / Math.PI;
        const el = (Math.atan2(d[2], Math.hypot(d[0], d[1])) * 180) / Math.PI;
        const x = ((az + 180) / 360) * W;
        const y = ((90 - el) / 180) * H;
        // 列の輪の継ぎ目(R が 255 と 0 で混ざる)の近くは除く。
        if (x < 20 || x > W - 20) continue;
        const i = (b * 1008 + a) * 3;
        expect(Math.abs(m.faces[f]![i]! - Math.floor(x / 16))).toBeLessThanOrEqual(1);
        expect(Math.abs(m.faces[f]![i + 1]! - Math.floor(y / 8))).toBeLessThanOrEqual(1);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(20);
  });
});

// ---- プレート(詳細設計 §16.5.5。単体試験仕様 test-unit/plate-geometry.yml の UT-1846・UT-1838 の plateMerged) ----

/** 段 0〜3 の全部を 512 × 512 の同じタイル 32 枚にした正距円筒の .nvr(最も深い段は段 0、細かく探すときは段 3 を 8,192 へ広げる)。 */
async function plateNvr(): Promise<Uint8Array> {
  const tiles: Uint8Array[] = [];
  const rows = await Promise.all([0, 1, 2, 3].map((row) => encodeWebp(solidRgb(512, 512, [row * 60, 100, 200 - row * 40]), 512, 512, 'vp8l')));
  for (let level = 0; level < 4; level++) for (let m = 0; m < 32; m++) tiles.push(rows[Math.floor(m / 8)]!);
  while (tiles.length < 160) tiles.push(new Uint8Array([0]));
  return makeNvr(tiles);
}

const realEncoder = (): Promise<JpegEncoder> => createJpegEncoder(new WebAssembly.Module(readFileSync(join(process.cwd(), ENCODER_WASM_SOURCE))));

/** 1.5 m 先の正対の 20 × 10 cm(パノラマの位置は原点、向きは単位)。 */
const frontPlate = (cropId: string): PanoPlateCropItem => ({
  cropId,
  shape: { kind: 'plane', center: [1.5, 0, 0], n: [-1, 0, 0], e1: [0, -1, 0], e2: [0, 0, 1], w: 0.2, h: 0.1, fitted: true },
  panoPosition: [0, 0, 0],
  q: [1, 0, 0, 0],
});

describe('UT-1846 パノラマの worker thread は .nvr を切り出しの済みか release まで 2 枚だけ持つ', () => {
  let nvr: Uint8Array;
  beforeAll(async () => {
    nvr = await plateNvr();
  });
  const faces = (requestId: number, generation = 1): PanoRequest => ({ type: 'plateFaces', generation, requestId, nvr: nvr.slice(), fine: false });

  it('UT-1846 a. plateFaces A・B・C を続けて送ると C を受けた時点で A を捨て、持つのは B・C。面は 6 枚を transfer で返す', async () => {
    const state = createPanoWorkerState(realDecoder, realEncoder);
    const { post, sent } = recorder();
    await handlePanoMessage(state, faces(1), post);
    await handlePanoMessage(state, faces(2), post);
    expect([...state.held.keys()]).toEqual([1, 2]);
    await handlePanoMessage(state, faces(3), post);
    expect([...state.held.keys()]).toEqual([2, 3]);
    expect(sent.map((s) => [s.message.type, s.message.requestId])).toEqual([
      ['plateFaces', 1],
      ['plateFaces', 2],
      ['plateFaces', 3],
    ]);
    const first = sent[0]!;
    if (first.message.type !== 'plateFaces') return;
    expect(first.message.faces.map((f) => f.byteLength)).toEqual(Array(6).fill(3_048_192));
    expect(first.transfer).toHaveLength(6);
    // 捨てた A の切り出しは notHeld。
    await handlePanoMessage(state, { type: 'plateCrop', generation: 1, requestId: 1, items: [frontPlate('a')] }, post);
    expect(sent.at(-1)!.message).toEqual({ type: 'failure', requestId: 1, reason: 'notHeld' });
  });

  it('UT-1846 b. A の plateCrop は切り出しごとの値と JPEG 2 枚を transfer で返して A を捨て、もう一度送ると failure', async () => {
    const state = createPanoWorkerState(realDecoder, realEncoder);
    const { post, sent } = recorder();
    await handlePanoMessage(state, faces(1), post);
    await handlePanoMessage(state, { type: 'plateCrop', generation: 1, requestId: 1, items: [frontPlate('a'), { ...frontPlate('far'), shape: { ...frontPlate('far').shape, center: [60, 0, 0] } }] }, post);
    const cropped = sent[1]!;
    expect(cropped.message.type).toBe('plateCropped');
    if (cropped.message.type !== 'plateCropped') return;
    const [a, far] = cropped.message.crops;
    expect(a!.cropId).toBe('a');
    expect(a!.unreadable).toBeNull();
    // 最も深い段は横 4,096 なので α = 2π/4,096。見かけの画素は 0.1 / (1.5 α)。
    expect(Math.abs(a!.apparentPx - 0.1 / ((1.5 * 2 * Math.PI) / 4096))).toBeLessThanOrEqual(1e-6);
    expect(a!.viewAngleDeg).toBeCloseTo(0, 9);
    expect(far!.unreadable).toBe('far');
    expect(far!.crop).toBeNull();
    // JPEG は同じ部品で読め、大きさが格子と周りの見えの大きさ。
    const decoder = await realDecoder();
    expect(await decoder.decode(a!.crop!)).toMatchObject({ width: a!.width, height: a!.height });
    expect(await decoder.decode(a!.context!)).toMatchObject({ width: 640, height: 480 });
    expect(cropped.transfer).toEqual([a!.crop!.buffer, a!.context!.buffer]);
    expect(a!.outline).toHaveLength(4);
    expect(state.held.has(1)).toBe(false);
    await handlePanoMessage(state, { type: 'plateCrop', generation: 1, requestId: 1, items: [frontPlate('a')] }, post);
    expect(sent.at(-1)!.message).toEqual({ type: 'failure', requestId: 1, reason: 'notHeld' });
  });

  it('UT-1846 c. 写り 0 の D は plateMerged の後に release で捨て、以後は持たない', async () => {
    const state = createPanoWorkerState(realDecoder, realEncoder);
    const { post, sent } = recorder();
    await handlePanoMessage(state, faces(4), post);
    await handlePanoMessage(state, { type: 'plateMerge', generation: 1, requestId: 4, faces: [{ face: 0, plates: [] }] }, post);
    expect(sent.at(-1)!.message).toEqual({ type: 'plateMerged', requestId: 4, sightings: [] });
    expect(state.held.has(4)).toBe(true);
    await handlePanoMessage(state, { type: 'release', generation: 1, requestId: 4 }, post);
    expect(state.held.has(4)).toBe(false);
    expect(sent).toHaveLength(2);
    await handlePanoMessage(state, { type: 'plateMerge', generation: 1, requestId: 4, faces: [] }, post);
    expect(sent.at(-1)!.message).toEqual({ type: 'failure', requestId: 4, reason: 'notHeld' });
  });

  it('UT-1846 d. 世代の違う plateCrop は捨てて応答せず、世代が進めば古い世代の .nvr を捨てる', async () => {
    const state = createPanoWorkerState(realDecoder, realEncoder);
    const { post, sent } = recorder();
    await handlePanoMessage(state, faces(5, 2), post);
    await handlePanoMessage(state, { type: 'plateCrop', generation: 1, requestId: 5, items: [frontPlate('a')] }, post);
    expect(sent).toHaveLength(1);
    expect(state.held.has(5)).toBe(true);
    await handlePanoMessage(state, { type: 'cancel', generation: 3 }, post);
    expect(state.held.size).toBe(0);
    // 切り出しの途中で世代が進めば黙ってやめる。
    await handlePanoMessage(state, faces(6, 3), post);
    const pending = handlePanoMessage(state, { type: 'plateCrop', generation: 3, requestId: 6, items: [frontPlate('a')] }, post);
    await handlePanoMessage(state, { type: 'cancel', generation: 4 }, post);
    await pending;
    expect(sent.map((s) => s.message.type)).toEqual(['plateFaces', 'plateFaces']);
  });
});

describe('UT-1846 補 プレートの通知の分岐', () => {
  it('細かく探す plateFaces は 24 面を返し、plateMerge は 4,096 の基準の写りを返す(UT-1838 の plateMerged)', async () => {
    const state = createPanoWorkerState(realDecoder, realEncoder);
    const { post, sent } = recorder();
    await handlePanoMessage(state, { type: 'plateFaces', generation: 1, requestId: 1, nvr: await plateNvr(), fine: true }, post);
    const facesMessage = sent[0]!.message;
    expect(facesMessage.type).toBe('plateFaces');
    if (facesMessage.type !== 'plateFaces') return;
    expect(facesMessage.faces).toHaveLength(24);
    const g = createBitGrid(1008, 1008);
    for (let b = 494; b < 514; b++) addRun(g, b, 494, 514);
    await handlePanoMessage(state, { type: 'plateMerge', generation: 1, requestId: 1, faces: [{ face: 0, plates: [{ mask: g.bits, candidates: [{ groupId: 'room-sign', score: 0.7 }] }] }] }, post);
    const merged = sent[1]!.message;
    expect(merged.type).toBe('plateMerged');
    if (merged.type !== 'plateMerged') return;
    expect(merged.sightings).toHaveLength(1);
    const s = merged.sightings[0]!;
    expect(s.candidates).toEqual([{ groupId: 'room-sign', score: 0.7 }]);
    expect(s.edgeCut).toBe(false);
    // 面 0 の中心(視野 60° の 1,008 px の 20 px ≒ 1.2°)は 4,096 の基準で約 13 px 四方。
    expect(s.angularBox.x1 - s.angularBox.x0 + 1).toBeGreaterThanOrEqual(10);
    expect(s.angularBox.x1 - s.angularBox.x0 + 1).toBeLessThanOrEqual(20);
    expect(s.angularBox.x1).toBeLessThan(4096);
    expect(s.extentRle.rows.every((r) => r.every((x) => x >= 0 && x <= 4096))).toBe(true);
    // 形の合わない plateMerge は responseShape で、.nvr は持ち続ける。
    await handlePanoMessage(state, { type: 'plateMerge', generation: 1, requestId: 1, faces: [{ face: 24, plates: [] }] }, post);
    expect(sent.at(-1)!.message).toEqual({ type: 'failure', requestId: 1, reason: 'responseShape' });
    expect(state.held.has(1)).toBe(true);
  });

  it('形の合わない通知は捨て、列の形の不正は badRequest、keep は持ち続け、符号化器を作れなければ workFile', async () => {
    const load = vi.fn<() => Promise<JpegEncoder>>().mockRejectedValueOnce(new Error('wasm')).mockImplementation(realEncoder);
    const state = createPanoWorkerState(realDecoder, load);
    const { post, sent } = recorder();
    for (const bad of [
      { type: 'plateFaces', generation: 1, requestId: 1, nvr: new Uint8Array(4) },
      { type: 'plateFaces', generation: 1, requestId: 1, nvr: [1], fine: false },
      { type: 'plateMerge', generation: 1, requestId: 1 },
      { type: 'plateCrop', generation: 1, requestId: 1, items: {} },
      { type: 'plateCrop', generation: 1, requestId: 1, items: [], keep: 1 },
    ]) {
      await handlePanoMessage(state, bad, post);
    }
    expect(sent).toEqual([]);
    await handlePanoMessage(state, { type: 'plateFaces', generation: 1, requestId: 1, nvr: await plateNvr(), fine: false }, post);
    sent.length = 0;
    const plate = frontPlate('a');
    for (const items of [
      [null],
      [{ ...plate, cropId: 1 }],
      [{ ...plate, shape: { ...plate.shape, kind: 'sphere' } }],
      [{ ...plate, shape: { ...plate.shape, w: 0 } }],
      [{ ...plate, shape: { kind: 'cylinder', center: [1, 0, 0], n: [-1, 0, 0], axis: [0, 0, 1], axisPoint: [1.1, 0, 0], radius: 0, tRange: [0, 1], phiRange: [0, 1] } }],
      [{ ...plate, q: [1, 0, 0] }],
      [{ ...plate, panoPosition: [0, 0, Number.NaN] }],
      [{ ...plate, shape: null }],
    ]) {
      await handlePanoMessage(state, { type: 'plateCrop', generation: 1, requestId: 1, items: items as never }, post);
    }
    expect(sent.map((s) => s.message)).toEqual(Array(8).fill({ type: 'failure', requestId: 1, reason: 'badRequest' }));
    sent.length = 0;
    // 符号化器を作れない回は workFile で、.nvr は捨てる。
    await handlePanoMessage(state, { type: 'plateCrop', generation: 1, requestId: 1, items: [plate], keep: true }, post);
    expect(sent.at(-1)!.message).toEqual({ type: 'failure', requestId: 1, reason: 'workFile' });
    await handlePanoMessage(state, { type: 'plateFaces', generation: 1, requestId: 2, nvr: await plateNvr(), fine: false }, post);
    // 円筒も受け、keep が真なら済んだ後も持つ。
    const cylinder: PanoPlateCropItem = {
      ...plate,
      cropId: 'c',
      shape: { kind: 'cylinder', center: [1.4, 0, 0], n: [-1, 0, 0], axis: [0, 0, 1], axisPoint: [1.5, 0, 0], radius: 0.1, tRange: [-0.1, 0.1], phiRange: [-0.5, 0.5], fitted: true },
    };
    await handlePanoMessage(state, { type: 'plateCrop', generation: 1, requestId: 2, items: [cylinder], keep: true }, post);
    expect(sent.at(-1)!.message.type).toBe('plateCropped');
    expect(state.held.has(2)).toBe(true);
    await handlePanoMessage(state, { type: 'plateCrop', generation: 1, requestId: 2, items: [] }, post);
    expect(sent.at(-1)!.message).toEqual({ type: 'plateCropped', requestId: 2, crops: [] });
    expect(state.held.has(2)).toBe(false);
  });

  it('壊れた .nvr・復号器を作れない plateFaces と、復号器を作れない・タイルを読めない plateCrop は panoCorrupt', async () => {
    const { post, sent } = recorder();
    const broken = createPanoWorkerState(realDecoder, realEncoder);
    await handlePanoMessage(broken, { type: 'plateFaces', generation: 1, requestId: 1, nvr: new Uint8Array(10), fine: false }, post);
    expect(broken.held.size).toBe(0);
    const noDecoder = createPanoWorkerState(() => Promise.reject(new Error('wasm')), realEncoder);
    await handlePanoMessage(noDecoder, { type: 'plateFaces', generation: 1, requestId: 2, nvr: await plateNvr(), fine: false }, post);
    // 復号器が投げる。
    const throwing = createPanoWorkerState(async () => ({
      decode: async () => {
        throw new Error('boom');
      },
    }));
    await handlePanoMessage(throwing, { type: 'plateFaces', generation: 1, requestId: 3, nvr: await plateNvr(), fine: false }, post);
    expect(sent.map((s) => s.message)).toEqual([
      { type: 'failure', requestId: 1, reason: 'panoCorrupt' },
      { type: 'failure', requestId: 2, reason: 'panoCorrupt' },
      { type: 'failure', requestId: 3, reason: 'panoCorrupt' },
    ]);
    sent.length = 0;
    // plateFaces の後に復号器を失った・タイルを読めない切り出し。
    let calls = 0;
    const flaky = createPanoWorkerState(async () => {
      calls++;
      if (calls === 1) return realDecoder();
      throw new Error('wasm');
    }, realEncoder);
    await handlePanoMessage(flaky, { type: 'plateFaces', generation: 1, requestId: 4, nvr: await plateNvr(), fine: false }, post);
    flaky.decoder = null;
    await handlePanoMessage(flaky, { type: 'plateCrop', generation: 1, requestId: 4, items: [frontPlate('a')], keep: true }, post);
    flaky.decoder = Promise.resolve({ decode: async () => null });
    await handlePanoMessage(flaky, { type: 'plateCrop', generation: 1, requestId: 4, items: [frontPlate('a')] }, post);
    expect(sent.slice(1).map((s) => s.message)).toEqual([
      { type: 'failure', requestId: 4, reason: 'panoCorrupt' },
      { type: 'failure', requestId: 4, reason: 'panoCorrupt' },
    ]);
  });

  it('既定の符号化器は無く、plateCrop は workFile。同じ要求 ID の plateFaces の送り直しは置き換える', async () => {
    const state = createPanoWorkerState(realDecoder);
    const { post, sent } = recorder();
    const nvr = await plateNvr();
    await handlePanoMessage(state, { type: 'plateFaces', generation: 1, requestId: 1, nvr, fine: false }, post);
    await handlePanoMessage(state, { type: 'plateFaces', generation: 1, requestId: 1, nvr: nvr.slice(), fine: false }, post);
    expect([...state.held.keys()]).toEqual([1]);
    await handlePanoMessage(state, { type: 'plateCrop', generation: 1, requestId: 1, items: [frontPlate('a')] }, post);
    expect(sent.at(-1)!.message).toEqual({ type: 'failure', requestId: 1, reason: 'workFile' });
  });
});
