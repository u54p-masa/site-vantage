// reader/occlusion.ts の DepthLookup.image と op panoDepth(詳細設計 §4.72。test-unit/app-pano-depth-occlusion.yml の UT-1844・UT-1845)。
import { afterEach, describe, expect, it } from 'vitest';
import { NvrArchive } from '@bundle-editor/core';
import { DepthLookup } from '../../src/reader/occlusion.ts';
import { panoDepthAt } from '../../src/renderer/view/pano-depth.ts';
import type { PanoDepthImage } from '../../src/shared/protocol.ts';
import { makeDepthScene, type V3 } from '../synth/viewer.ts';
import { openViewer, valueOf, type Opened } from './helpers.ts';

let opened: Opened | null = null;
afterEach(async () => {
  await opened?.dispose();
  opened = null;
});

/** 方向で値が変わる深度(mm)。 */
const depthOf = (d: V3): number => Math.round(1000 + 700 * d[0] + 300 * d[1] + 100 * d[2] + 2000) * (d[2] > 0.9 ? 0 : 1);

function directions(n: number): V3[] {
  return Array.from({ length: n }, (_, i) => {
    const z = 1 - (2 * i + 1) / n;
    const r = Math.sqrt(1 - z * z);
    const a = i * 2.399963;
    return [r * Math.cos(a), r * Math.sin(a), z];
  });
}

describe('UT-1844 DepthLookup.image は全タイルを並べ、どの方向も depthAt と同じ値を引く', () => {
  for (const [format, width, height] of [['equirect', 64, 32], ['cubemap', 96, 16]] as const) {
    it(`UT-1844 ${format}`, () => {
      const archive = NvrArchive.parse(makeDepthScene({ format, depth: depthOf }), format);
      const lookup = new DepthLookup(format, archive);
      const image = lookup.image();
      expect([image.format, image.width, image.height, image.values.length]).toEqual([format, width, height, width * height]);
      for (const d of directions(500)) expect(panoDepthAt(image, d)).toBeCloseTo(lookup.depthAt(d), 5);
    });
  }
});

describe('UT-1845 op panoDepth は画像を返し、深度が読めない地点は null、知らない地点は INTERNAL', () => {
  it('UT-1845 画像・null・INTERNAL', async () => {
    const good = makeDepthScene({ format: 'equirect', depth: () => 1500 });
    const broken = makeDepthScene({ format: 'equirect', depth: () => 500, depthEntry: () => Buffer.from('not a png') });
    opened = await openViewer({ siteModel: null, datasets: [{ folder: 'ds', panoramas: [{ name: '00000', footprint: [0, 0, 0], nvr: good }, { name: '00001', footprint: [1, 0, 0], nvr: broken }] }] });
    const reader = opened.reader;
    const image = await valueOf<PanoDepthImage>(reader.request('panoDepth', { pano: '0/00000' }, 'markers').response);
    expect([image.width, image.height, image.values[0]]).toEqual([64, 32, 1.5]);
    expect(await valueOf(reader.request('panoDepth', { pano: '0/00001' }, 'markers').response)).toBeNull();
    const res = await reader.request('panoDepth', { pano: '5/00000' }, 'markers').response;
    expect(res.ok === false ? res.error.code : 'ok').toBe('INTERNAL');
  });
});
