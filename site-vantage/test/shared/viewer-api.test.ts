// viewer-api.ts の引数の検証と段の横幅(詳細設計 §21.2。単体試験仕様 test-unit/pano-map.yml)。
import { describe, expect, it } from 'vitest';
import { VIEW_PANO_WIDTH, VIEWER_CHANNELS, isViewHandle, parseTiledMapRequest, parseViewPanoImageRequest } from '../../src/shared/viewer-api.ts';

describe('UT-2900 isViewHandle は正の安全な整数だけを受ける', () => {
  it('1 と 2^53 − 1 を受け、0・−1・1.5・NaN・文字列・null を拒む', () => {
    expect(isViewHandle(1)).toBe(true);
    expect(isViewHandle(Number.MAX_SAFE_INTEGER)).toBe(true);
    for (const v of [0, -1, 1.5, Number.NaN, '1', null, undefined, 2 ** 53]) expect(isViewHandle(v)).toBe(false);
  });
});

describe('UT-2901 parseViewPanoImageRequest は 3 つの項目だけの形を受ける', () => {
  it('a 正しい形を写す', () => {
    expect(parseViewPanoImageRequest({ handle: 2, imageId: 0, stage: 'coarse' })).toEqual({ handle: 2, imageId: 0, stage: 'coarse' });
    expect(parseViewPanoImageRequest({ handle: 2, imageId: 7, stage: 'fine' })).toEqual({ handle: 2, imageId: 7, stage: 'fine' });
  });
  it('b 余分な項目・段の違い・負の画像 ID・番号の違い・配列・null を拒む', () => {
    for (const v of [
      { handle: 2, imageId: 1, stage: 'coarse', extra: 1 },
      { handle: 2, imageId: 1, stage: 'medium' },
      { handle: 2, imageId: -1, stage: 'fine' },
      { handle: 0, imageId: 1, stage: 'fine' },
      { handle: 2, imageId: 1.5, stage: 'fine' },
      [2, 1, 'fine'],
      null,
    ]) {
      expect(parseViewPanoImageRequest(v)).toBeNull();
    }
  });
});

describe('UT-2902 段の横幅とチャネル名', () => {
  it('粗い 1,024・細かい 4,096、チャネルは viewer: で始まる 4 つ', () => {
    expect(VIEW_PANO_WIDTH).toEqual({ coarse: 1024, fine: 4096 });
    expect(Object.values(VIEWER_CHANNELS)).toEqual(['viewer:panoramas', 'viewer:pano-image', 'viewer:floor-maps', 'viewer:tiled-map']);
  });
});

describe('UT-2985 parseTiledMapRequest は handle と mapId の 2 つだけの形を受け、viewer:tiled-map を足した 4 本のチャネル', () => {
  it('a・b・c', () => {
    expect(parseTiledMapRequest({ handle: 1, mapId: 0 })).toEqual({ handle: 1, mapId: 0 });
    for (const v of [{ handle: 1, mapId: 0, x: 1 }, { handle: 0, mapId: 0 }, { handle: 1, mapId: -1 }, { handle: 1, mapId: 1.5 }, { handle: 1, mapId: '1' }, null, []]) expect(parseTiledMapRequest(v)).toBeNull();
    expect(VIEWER_CHANNELS.tiledMap).toBe('viewer:tiled-map');
  });
});
