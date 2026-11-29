// パノラマのプレビューのタイルを土台の上に描く関数(詳細設計 §73.14.3。単体試験仕様 test-unit/mask-5.yml の UT-9556)。
// canvas と復号は作り物(drawImage の引数と、復号した絵の close を記録する)。
import { describe, expect, it } from 'vitest';
import { drawPanoPatches, panoTileMime } from '../../../src/renderer/view/pano-patches.ts';

interface FakeBitmap {
  readonly id: number;
  closed: boolean;
  close(): void;
}

function world(broken: ReadonlySet<number> = new Set()) {
  const draws: unknown[][] = [];
  const decoded: { bytes: Uint8Array; mime: string; bitmap: FakeBitmap | null }[] = [];
  const ctx = { drawImage: (...a: unknown[]) => void draws.push(a) };
  const decode = async (bytes: Uint8Array, mime: string): Promise<ImageBitmap | null> => {
    const id = bytes[2] ?? -1;
    const bitmap: FakeBitmap | null = broken.has(id)
      ? null
      : {
          id,
          closed: false,
          close() {
            this.closed = true;
          },
        };
    decoded.push({ bytes, mime, bitmap });
    return bitmap as unknown as ImageBitmap | null;
  };
  return { ctx, decode, draws, decoded };
}

const jpeg = (id: number): Uint8Array => Uint8Array.from([0xff, 0xd8, id]);
const webp = (id: number): Uint8Array => Uint8Array.from([0x52, 0x49, id]);

describe('UT-9556 drawPanoPatches は土台のタイル(8 × 4)の上に、region の場所へ、土台のタイルの大きさに縮めて描く。壊れたタイル・範囲の外は飛ばす', () => {
  it('UT-9556 a. 場所と大きさ(一番細かい段のタイルを、見せている段の一辺へ縮める)、描いた後に閉じる', async () => {
    const w = world();
    const n = await drawPanoPatches(w.ctx, { columns: 8, rows: 4, tileWidth: 256, tileHeight: 256, patches: [{ region: 0, bytes: jpeg(0) }, { region: 9, bytes: webp(9) }, { region: 31, bytes: jpeg(31) }] }, w.decode);
    expect(n).toBe(3);
    expect(w.draws.map((a) => [(a[0] as FakeBitmap).id, ...a.slice(1)])).toEqual([
      [0, 0, 0, 256, 256],
      [9, 256, 256, 256, 256],
      [31, 1792, 768, 256, 256],
    ]);
    expect(w.decoded.map((d) => d.mime)).toEqual(['image/jpeg', 'image/webp', 'image/jpeg']);
    expect(w.decoded.every((d) => d.bitmap?.closed === true)).toBe(true);
  });
  it('UT-9556 b. 壊れたタイル(復号が null)・範囲の外・整数でない region は飛ばし、ほかは描く。patches が無い・空なら何も描かない', async () => {
    const w = world(new Set([5]));
    const n = await drawPanoPatches(
      w.ctx,
      { columns: 8, rows: 4, tileWidth: 128, tileHeight: 128, patches: [{ region: 5, bytes: jpeg(5) }, { region: 32, bytes: jpeg(32) }, { region: -1, bytes: jpeg(40) }, { region: 1.5, bytes: jpeg(41) }, { region: 2, bytes: jpeg(2) }] },
      w.decode,
    );
    expect(n).toBe(1);
    expect(w.draws.map((a) => [(a[0] as FakeBitmap).id, ...a.slice(1)])).toEqual([[2, 256, 0, 128, 128]]);
    // 範囲の外は復号もしない。
    expect(w.decoded.map((d) => d.bytes[2])).toEqual([5, 2]);
    const e = world();
    expect(await drawPanoPatches(e.ctx, { columns: 8, rows: 4, tileWidth: 128, tileHeight: 128 }, e.decode)).toBe(0);
    expect(await drawPanoPatches(e.ctx, { columns: 8, rows: 4, tileWidth: 128, tileHeight: 128, patches: [] }, e.decode)).toBe(0);
    expect(e.draws).toEqual([]);
  });
  it('UT-9556 c. drawImage が投げても、復号した絵を全部閉じてから投げる', async () => {
    const w = world();
    const ctx = {
      drawImage: () => {
        throw new Error('描けない');
      },
    };
    await expect(drawPanoPatches(ctx, { columns: 8, rows: 4, tileWidth: 128, tileHeight: 128, patches: [{ region: 0, bytes: jpeg(0) }, { region: 1, bytes: jpeg(1) }] }, w.decode)).rejects.toThrow('描けない');
    expect(w.decoded.every((d) => d.bitmap?.closed === true)).toBe(true);
  });
  it('UT-9556 d. panoTileMime は JPEG の印(FF D8)なら image/jpeg、ほかは image/webp', () => {
    expect([panoTileMime(jpeg(0)), panoTileMime(webp(0)), panoTileMime(new Uint8Array(0))]).toEqual(['image/jpeg', 'image/webp', 'image/webp']);
  });
});
