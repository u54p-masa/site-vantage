// 深度 png の復号(詳細設計 §2.3。単体試験仕様 test-unit/nvr.yml UT-58・UT-59)。
import { encode } from 'fast-png';
import { describe, expect, it } from 'vitest';
import { BundleEditorError } from '../src/errors.ts';
import { decodeDepthPng } from '../src/nvr/depth.ts';
import { NvrArchive } from '../src/nvr/nvr-archive.ts';
import { makeDepthPng, makeNvr } from './synth/index.ts';

/** 2 × 2 の 8 ビット RGB png を画素(左上・右上・左下・右下)から作る。 */
function rgbPng(pixels: readonly (readonly [number, number, number])[]): Buffer {
  return Buffer.from(encode({ width: 2, height: 2, data: Uint8Array.from(pixels.flat()), depth: 8, channels: 3 }));
}

/** 深度のエントリ k = 128 に png を入れた正距円筒の nvr を解析する。 */
function archiveWithDepth(png: Buffer): NvrArchive {
  const { bytes } = makeNvr({ format: 'equirect', entry: (k) => (k === 128 ? png : undefined) });
  return NvrArchive.parse(bytes, 'equirect', { entry: 'pano/00000.nvr' });
}

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (error) {
    if (error instanceof BundleEditorError) return error.code;
    throw error;
  }
  return undefined;
}

describe('UT-58 深度は R + G × 256 + B × 65,536 の mm', () => {
  it('UT-58 a: (0,0,0)・(1,0,0)・(0,1,0)・(0,0,1) は 0・1・256・65,536', () => {
    const map = archiveWithDepth(rgbPng([[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]])).decodeDepth(128);
    expect(map.width).toBe(2);
    expect(map.height).toBe(2);
    expect([...map.values]).toEqual([0, 1, 256, 65_536]);
  });

  it('UT-58 b: (255,255,255)・(172,13,0)・(0,0,0)・(16,39,0) は 16,777,215・3,500・0・10,000(0 は距離なし)', () => {
    const archive = archiveWithDepth(rgbPng([[255, 255, 255], [172, 13, 0], [0, 0, 0], [16, 39, 0]]));
    const entry = archive.entries[128];
    if (entry === undefined) throw new Error('エントリが無い');
    const map = archive.decodeDepth(entry);
    expect([...map.values]).toEqual([16_777_215, 3_500, 0, 10_000]);
    expect(map.values[2]).toBe(0);
  });

  it('UT-58 値は行優先の並び(幅 3・高さ 2)', () => {
    const map = decodeDepthPng(makeDepthPng([1, 2, 3, 4, 5, 6], { width: 3, height: 2 }));
    expect(map.width).toBe(3);
    expect(map.height).toBe(2);
    expect([...map.values]).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('UT-58 画像のエントリ・範囲外の番号は RangeError', () => {
    const archive = archiveWithDepth(makeDepthPng([0, 0, 0, 0]));
    expect(() => archive.decodeDepth(0)).toThrow(RangeError);
    expect(() => archive.decodeDepth(160)).toThrow(RangeError);
  });
});

describe('UT-59 深度 png が 8 ビット・3 チャンネルでなければ DEPTH_FORMAT', () => {
  const values = [0, 1, 256, 65_536];

  it('UT-59 a: 16 ビット RGB・b: 8 ビット RGBA・c: 8 ビット グレースケールは DEPTH_FORMAT', () => {
    for (const png of [
      makeDepthPng(values, { depth: 16 }),
      makeDepthPng(values, { channels: 4 }),
      makeDepthPng(values, { channels: 1 }),
    ]) {
      expect(codeOf(() => decodeDepthPng(png))).toBe('DEPTH_FORMAT');
    }
  });

  it('UT-59 d: 8 ビット RGB(対照)は値を返す', () => {
    expect([...decodeDepthPng(makeDepthPng(values)).values]).toEqual(values);
  });

  it('UT-59 nvr の深度のエントリからも DEPTH_FORMAT になり、params にエントリ名と k を入れる', () => {
    const archive = archiveWithDepth(makeDepthPng(values, { channels: 4 }));
    let caught: unknown;
    try {
      archive.decodeDepth(128);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(BundleEditorError);
    expect((caught as BundleEditorError).code).toBe('DEPTH_FORMAT');
    expect((caught as BundleEditorError).params).toEqual({ entry: 'pano/00000.nvr', index: 128 });
  });

  it('UT-59 png として読めないものも DEPTH_FORMAT(context が無ければ entry は空文字・index は -1)', () => {
    let caught: unknown;
    try {
      decodeDepthPng(Buffer.from('not a png'));
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(BundleEditorError);
    expect((caught as BundleEditorError).code).toBe('DEPTH_FORMAT');
    expect((caught as BundleEditorError).params).toEqual({ entry: '', index: -1 });
  });
});
