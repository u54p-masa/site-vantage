// viewer-api.ts の引数の検証と段の横幅(詳細設計 §21.2。単体試験仕様 test-unit/pano-map.yml)。
import { describe, expect, it } from 'vitest';
import { VIEW_PANO_WIDTH, VIEWER_CHANNELS, TILED_NODES_MAX, isViewHandle, parseTiledMapRequest, parseViewPanoImageRequest } from '../../src/shared/viewer-api.ts';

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
    expect(parseViewPanoImageRequest({ handle: 2, imageId: 7, stage: 'medium' })).toEqual({ handle: 2, imageId: 7, stage: 'medium' });
  });
  it('b 余分な項目・段の違い・負の画像 ID・番号の違い・配列・null を拒む', () => {
    for (const v of [
      { handle: 2, imageId: 1, stage: 'coarse', extra: 1 },
      { handle: 2, imageId: 1, stage: 'huge' },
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
  it('粗い 1,024・中くらい 2,048・細かい 4,096、チャネルは viewer: で始まる 6 つ', () => {
    expect(VIEW_PANO_WIDTH).toEqual({ coarse: 1024, medium: 2048, fine: 4096 });
    expect(Object.values(VIEWER_CHANNELS)).toEqual(['viewer:panoramas', 'viewer:pano-image', 'viewer:pano-depth', 'viewer:floor-maps', 'viewer:tiled-maps', 'viewer:tiled-map']);
  });
});

describe('UT-4700 parseTiledMapRequest は handle・mapId・nodes の 3 つだけの形を受け、nodes は 1〜64 個の重なりの無い 0 以上の整数', () => {
  it('a 正しい形・b 形の違い・c チャネル', () => {
    expect(parseTiledMapRequest({ handle: 1, mapId: 0, nodes: [0, 5] })).toEqual({ handle: 1, mapId: 0, nodes: [0, 5] });
    const max = Array.from({ length: TILED_NODES_MAX }, (_, k) => k);
    expect(parseTiledMapRequest({ handle: 1, mapId: 0, nodes: max })?.nodes).toHaveLength(64);
    const bad: unknown[] = [
      { handle: 1, mapId: 0 },
      { handle: 1, mapId: 0, nodes: [] },
      { handle: 1, mapId: 0, nodes: [...max, 64] },
      { handle: 1, mapId: 0, nodes: [1, 1] },
      { handle: 1, mapId: 0, nodes: [-1] },
      { handle: 1, mapId: 0, nodes: [1.5] },
      { handle: 1, mapId: 0, nodes: ['1'] },
      { handle: 1, mapId: 0, nodes: [0], x: 1 },
      { handle: 0, mapId: 0, nodes: [0] },
      { handle: 1, mapId: -1, nodes: [0] },
      null,
      [],
    ];
    for (const v of bad) expect(parseTiledMapRequest(v)).toBeNull();
    expect(TILED_NODES_MAX).toBe(64);
    expect([VIEWER_CHANNELS.tiledMaps, VIEWER_CHANNELS.tiledMap]).toEqual(['viewer:tiled-maps', 'viewer:tiled-map']);
  });
});
