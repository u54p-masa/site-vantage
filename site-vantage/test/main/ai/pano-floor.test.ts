// 画像の一覧の床の高さ(詳細設計 §21.4.12。単体試験仕様 test-unit/pano-map.yml)。kke の images の行の scs_floor_location を読む。
import { describe, expect, it } from 'vitest';
import { parseImageRow } from '../../../src/main/ai/pano-source.ts';
import { viewImagesBody } from '../../../src/main/cache/pin-job.ts';

const row = (extra: Record<string, unknown> = {}) => ({ id: 1, dataset_id: 2, storage_file_path: '7/datasets_web/d/pano/00001.nvr', hidden: false, scs_location: [1, 2, 0.93], scs_orientation: [1, 0, 0, 0], ...extra });

describe('UT-2997 画像の一覧の行は scs_floor_location の z を floorZ に読み、PIN の削った本文にも残す', () => {
  it('a・b・c', () => {
    expect(parseImageRow(row({ scs_floor_location: [1, 2, -0.92] }))?.floorZ).toBe(-0.92);
    expect(parseImageRow(row())?.floorZ).toBeNull();
    expect(parseImageRow(row({ scs_floor_location: [1, 2] }))?.floorZ).toBeNull();
    const out = JSON.parse(new TextDecoder().decode(viewImagesBody(new TextEncoder().encode(JSON.stringify([row({ scs_floor_location: [1, 2, -0.92] })])))!)) as Record<string, unknown>[];
    expect(out[0]!['scs_floor_location']).toEqual([1, 2, -0.92]);
  });
});
