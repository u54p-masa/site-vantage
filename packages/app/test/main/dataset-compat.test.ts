// dataset-compat.ts(詳細設計 §5.4)。
import { describe, expect, it } from 'vitest';
import { isOlderThanMinimum, parseCloudMetadata, parseVisibilityMetadata } from '../../src/main/dataset-compat.ts';
import { MAX_READ_BYTES } from '../../src/shared/bridge-api.ts';
import { REAL_ATTRIBUTES, REAL_META, VISIBILITY_META, siteFixture } from './site-fixture.ts';

describe('parseCloudMetadata', () => {
  const good = {
    points: 10,
    encoding: 'BROTLI',
    attributes: [
      { name: 'position', size: 12, numElements: 3, type: 'int32' },
      { name: 'rgb', size: 6, numElements: 3, type: 'uint16', max: [65280, 65280, 65280] },
      { name: 'intensity', size: 2, numElements: 1, type: 'uint16' },
    ],
    scale: [0.001, 0.001, 0.001],
    offset: [1, 2, 3],
    spacing: 0.5,
    boundingBox: { min: [0, 0, 0], max: [1, 2, 4] },
    hierarchy: { firstChunkSize: 22 },
  };

  it('必要項目を返す', () => {
    expect(parseCloudMetadata(good)).toEqual({
      points: 10,
      boundingBox: good.boundingBox,
      scale: good.scale,
      offset: good.offset,
      spacing: 0.5,
      attributes: [{ name: 'position', size: 12 }, { name: 'rgb', size: 6 }, { name: 'intensity', size: 2 }],
      firstChunkSize: 22,
      colorDivisor: 256,
    });
  });
  it('色の最大が 255 以下なら divisor 1、spacing が正でなければ最長の辺 ÷ 128', () => {
    const attributes = [good.attributes[0], { ...good.attributes[1], max: [255, 200, 1] }];
    const m = parseCloudMetadata({ ...good, attributes, spacing: 0 });
    expect(m.colorDivisor).toBe(1);
    expect(m.spacing).toBe(4 / 128);
  });
  const attrs = (f: (a: (typeof good.attributes)[number]) => boolean) => good.attributes.filter(f);
  it.each([
    ['encoding', { encoding: 'DEFAULT' }, 'encoding'],
    ['position が無い', { attributes: attrs((a) => a.name !== 'position') }, 'noPosition'],
    ['rgb が無い', { attributes: attrs((a) => a.name !== 'rgb') }, 'noRgb'],
    ['position の型', { attributes: [{ ...good.attributes[0], type: 'double' }, good.attributes[1]] }, 'noPosition'],
    ['rgb の型', { attributes: [good.attributes[0], { ...good.attributes[1], type: 'uint8' }] }, 'noRgb'],
    ['rgb の要素数', { attributes: [good.attributes[0], { ...good.attributes[1], numElements: 1 }] }, 'noRgb'],
    ['attributes の形', { attributes: 'x' }, 'metadata'],
    ['size が 0', { attributes: [{ ...good.attributes[0], size: 0 }, good.attributes[1]] }, 'metadata'],
    ['scale が 0', { scale: [0, 1, 1] }, 'metadata'],
    ['offset の形', { offset: [1, 2] }, 'metadata'],
    ['min と max', { boundingBox: { min: [1, 0, 0], max: [1, 1, 1] } }, 'metadata'],
    ['hierarchy が無い', { hierarchy: undefined }, 'metadata'],
    ['塊が大きすぎる', { hierarchy: { firstChunkSize: 64 * 1024 * 1024 + 1 } }, 'metadata'],
  ])('%s は unsupported', (_n, over, reason) => {
    expect(() => parseCloudMetadata({ ...good, ...over })).toThrow(expect.objectContaining({ kind: 'unsupported', reason }));
  });
  it('オブジェクトでなければ unsupported', () => {
    expect(() => parseCloudMetadata([])).toThrow(expect.objectContaining({ kind: 'unsupported' }));
  });
});

describe('UT-61 点群の metadata の適合の条件', () => {
  const [position, rgb, normal] = REAL_ATTRIBUTES as [(typeof REAL_ATTRIBUTES)[number], (typeof REAL_ATTRIBUTES)[number], (typeof REAL_ATTRIBUTES)[number]];

  it('基準(実データの attributes)と firstChunkSize が 64 MiB ちょうどのものは通る', () => {
    expect(parseCloudMetadata(REAL_META).attributes).toEqual([{ name: 'position', size: 12 }, { name: 'rgb', size: 6 }, { name: 'normal_oct16', size: 2 }]);
    expect(MAX_READ_BYTES).toBe(64 * 1024 * 1024);
    expect(parseCloudMetadata({ ...REAL_META, hierarchy: { firstChunkSize: 64 * 1024 * 1024 } }).firstChunkSize).toBe(64 * 1024 * 1024);
  });
  it.each<[string, Record<string, unknown>]>([
    ['encoding が DEFAULT', { encoding: 'DEFAULT' }],
    ['attributes が配列でない', { attributes: {} }],
    ['name が数値', { attributes: [position, rgb, { ...normal, name: 1 }] }],
    ['size が 0', { attributes: [position, rgb, { ...normal, size: 0 }] }],
    ['size が 1.5', { attributes: [position, rgb, { ...normal, size: 1.5 }] }],
    ['position が無い', { attributes: [rgb, normal] }],
    ['position が int32 × 2', { attributes: [{ ...position, numElements: 2 }, rgb, normal] }],
    ['position が float × 3', { attributes: [{ ...position, type: 'float' }, rgb, normal] }],
    ['rgb が無い', { attributes: [position, normal] }],
    ['rgb が uint8 × 3', { attributes: [position, { ...rgb, type: 'uint8' }, normal] }],
    ['scale に 0', { scale: [0, 1, 1] }],
    ['scale が負', { scale: [-1, 1, 1] }],
    ['scale が 2 要素', { scale: [1, 1] }],
    ['offset が NaN', { offset: [Number.NaN, 0, 0] }],
    ['boundingBox が無い', { boundingBox: undefined }],
    ['min と max が等しい', { boundingBox: { min: [1, 1, 1], max: [1, 1, 1] } }],
    ['firstChunkSize が 0', { hierarchy: { firstChunkSize: 0 } }],
    ['firstChunkSize が 1.5', { hierarchy: { firstChunkSize: 1.5 } }],
    ['firstChunkSize が 64 MiB + 1', { hierarchy: { firstChunkSize: 64 * 1024 * 1024 + 1 } }],
  ])('%s は unsupported', (_n, over) => {
    expect(() => parseCloudMetadata({ ...REAL_META, ...over })).toThrow(expect.objectContaining({ kind: 'unsupported' }));
  });
});

it('UT-63 spacing が正でなければ根の箱の最長の辺 ÷ 128', () => {
  const box = { boundingBox: { min: [0, 0, 0], max: [10, 64, 20] } };
  expect(parseCloudMetadata({ ...REAL_META, ...box, spacing: 0.25 }).spacing).toBe(0.25);
  expect(parseCloudMetadata({ ...REAL_META, ...box, spacing: 0 }).spacing).toBe(0.5);
  expect(parseCloudMetadata({ ...REAL_META, ...box, spacing: -1 }).spacing).toBe(0.5);
  expect(parseCloudMetadata({ ...REAL_META, ...box, spacing: undefined }).spacing).toBe(0.5);
});

it('UT-64 colorDivisor は rgb の max の最大が 255 以下なら 1、それ以外は 256', () => {
  const divisor = (max: number[] | undefined): number => {
    const [position, rgb] = REAL_ATTRIBUTES as [(typeof REAL_ATTRIBUTES)[number], (typeof REAL_ATTRIBUTES)[number]];
    return parseCloudMetadata({ ...REAL_META, attributes: [position, { ...rgb, max }] }).colorDivisor;
  };
  expect(divisor([255, 255, 255])).toBe(1);
  expect(divisor([255, 256, 255])).toBe(256);
  expect(divisor([65535, 65535, 65535])).toBe(256);
  expect(divisor(undefined)).toBe(256);
});

describe('parseVisibilityMetadata', () => {
  it('BROTLI と firstChunkSize を見る', () => {
    expect(parseVisibilityMetadata({ encoding: 'BROTLI', hierarchy: { firstChunkSize: 44 } })).toEqual({ firstChunkSize: 44 });
    for (const v of [null, { encoding: 'DEFAULT', hierarchy: { firstChunkSize: 1 } }, { encoding: 'BROTLI' }]) expect(() => parseVisibilityMetadata(v)).toThrow(expect.objectContaining({ kind: 'unsupported' }));
  });
});

describe('UT-66 可視性の metadata の適合を判定する', () => {
  it('a. encoding が BROTLI で firstChunkSize が正なら通る(他の項目を求めない)', () => {
    expect(parseVisibilityMetadata(VISIBILITY_META)).toEqual({ firstChunkSize: 44 });
  });
  it.each<[string, unknown]>([
    ['b. encoding が DEFAULT', { ...VISIBILITY_META, encoding: 'DEFAULT' }],
    ['c. firstChunkSize が 0', { encoding: 'BROTLI', hierarchy: { firstChunkSize: 0 } }],
    ['d. 64 MiB + 1', { encoding: 'BROTLI', hierarchy: { firstChunkSize: 64 * 1024 * 1024 + 1 } }],
  ])('%s は unsupported', (_n, v) => {
    expect(() => parseVisibilityMetadata(v)).toThrow(expect.objectContaining({ kind: 'unsupported' }));
  });
  it('e. dataset:open で可視性の metadata が JSON でなければ invalid', async () => {
    const m = siteFixture({ 'visibility/metadata.json': () => new Response('{bad') });
    await m.session.listDatasets();
    await expect(m.session.openDataset(1)).rejects.toMatchObject({ kind: 'invalid' });
  });
});

describe('isOlderThanMinimum', () => {
  it.each([
    ['11.9.4', true],
    ['11.8.9', true],
    ['10.99.99', true],
    ['11.9.5', false],
    ['12.1.6', false],
    ['11.10.0', false],
    ['12.1.6-beta', false],
    ['x', null],
    [12, null],
    [undefined, null],
  ])('%s → %s', (v, want) => expect(isOlderThanMinimum(v)).toBe(want));
});
