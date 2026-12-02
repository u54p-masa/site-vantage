// main/mask/mask-panos.ts maskPanosOf(詳細設計 §73.12.4。単体試験仕様 test-unit/mask-4.yml の UT-9521)。
import { describe, expect, it } from 'vitest';
import { buildBundleRows } from '../../../src/main/bundle/bundle-rows.ts';
import type { BundleSummary, BundleSummaryDataset, BundleSummaryPano } from '../../../src/main/bundle/reader-protocol.ts';
import { maskPanosOf } from '../../../src/main/mask/mask-panos.ts';

const TRANSFORM = { r11: 1, r12: 0, r13: 0, r21: 0, r22: 1, r23: 0, r31: 0, r32: 0, r33: 1, tx: 0, ty: 0, tz: 0 };
const pano = (index: number, size: number | null = 10, x = index): BundleSummaryPano => ({ index, size, position: [x, 0, 1.5], quaternion: [1, 0, 0, 0], hidden: false, floor: null });
const dataset = (folder: string, panoramaFormat: BundleSummaryDataset['panoramaFormat'], panoramas: BundleSummaryPano[], cloud = true): BundleSummaryDataset => ({
  name: `name-${folder}`,
  folder,
  panoramaFormat,
  siteTransform: TRANSFORM,
  cloud: cloud ? { metadata: new Uint8Array(), hierarchySize: 1, octreeSize: 1, ready: true } : null,
  panoramas,
  gridmap: null,
  topView: false,
});

describe('UT-9521 maskPanosOf は .nvr のある地点を表示の一覧と同じ imageId で並べ、点群の無いデータセットと型の分からないデータセットの地点も入れる', () => {
  it('UT-9521 捨てる地点・imageId・フォルダ名・型・位置', () => {
    const hidden = { ...pano(7), hidden: true };
    const summary: BundleSummary = {
      kind: 'bundle',
      serial: 's',
      datasets: [
        // .nvr が無い・番号が 1,000,000 以上・負・整数でない・同じ番号の 2 つ目は捨てる。隠した地点は入れる。
        dataset('fa', 'equirect', [pano(0), pano(1, null), pano(0, 10, 99), pano(1_000_000), pano(-1), pano(1.5), pano(5), hidden]),
        // 点群の無いデータセット(表示の一覧では移れないが、数える)。
        dataset('fb', 'cubemap', [pano(3)], false),
        // 型の分からないデータセット(ヘルパーが読めずに「読めない」と数える)。
        dataset('fc', null, [pano(0)]),
      ],
      floors: [],
      tiledMaps: [],
      warnings: [],
    };
    const panos = maskPanosOf(summary);
    expect(panos).toEqual([
      { imageId: 1_000_000, dataset: 'fa', index: 0, format: 'equirect', position: [0, 0, 1.5] },
      { imageId: 1_000_005, dataset: 'fa', index: 5, format: 'equirect', position: [5, 0, 1.5] },
      { imageId: 1_000_007, dataset: 'fa', index: 7, format: 'equirect', position: [7, 0, 1.5] },
      { imageId: 2_000_003, dataset: 'fb', index: 3, format: 'cubemap', position: [3, 0, 1.5] },
      { imageId: 3_000_000, dataset: 'fc', index: 0, format: 'equirect', position: [0, 0, 1.5] },
    ]);
    // 表示の一覧(images)と同じ imageId の集合。
    const images = JSON.parse(new TextDecoder().decode(buildBundleRows(summary).imagesBody)) as { id: number }[];
    expect(panos.map((p) => p.imageId)).toEqual(images.map((i) => i.id));
    expect(maskPanosOf({ ...summary, datasets: [] })).toEqual([]);
  });
});
