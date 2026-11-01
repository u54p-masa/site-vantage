// reader/summary-builder.ts(詳細設計 §2.8。test-unit/app-reader.yml の UT-451)。core の Bundle.open で読んだ値と比べる。
import { afterEach, describe, expect, it } from 'vitest';
import { Bundle } from '@bundle-editor/core';
import { openViewer, type Opened } from './helpers.ts';

let opened: Opened | null = null;
afterEach(async () => {
  await opened?.dispose();
  opened = null;
});

describe('UT-451 要約の地点はサイト座標の cam_head と footprint(無ければ cam_head)・hidden(null は偽)・nvr の有無・階を持つ', () => {
  it('UT-451 core の値と比べる', async () => {
    opened = await openViewer({
      datasets: [
        {
          folder: 'ds-a',
          name: 'A',
          panoramas: [
            { name: '00000', camHead: [0, 0, 1.5], footprint: [0, 0, 0] },
            { name: '00001', hidden: true, footprint: [1, 0, 3] },
            { name: '00002', nvr: null, footprint: [2, 0, 0] },
            { name: '00003', camHead: [3, 0, 3.5], footprint: null },
          ],
          cloud: {},
        },
        { folder: 'ds-b', name: '', visibility: 'absent', panoramas: [{ name: '00000' }], map: null },
      ],
    });
    const { summary, path } = opened;
    const bundle = await Bundle.open(path);
    try {
      const corePanos = bundle.datasets.flatMap((d) => d.panoramas);
      expect(summary.panoramas).toHaveLength(corePanos.length);
      summary.panoramas.forEach((p, i) => {
        const c = corePanos[i]!;
        expect(p.position).toEqual([...c.sitePosition]);
        expect(p.quaternion).toEqual([...c.siteQuaternion]);
        expect(p.footprint).toEqual([...(c.siteFootprint ?? c.sitePosition)]);
        expect(p.hidden).toBe(c.hidden === true);
        expect(p.hasNvr).toBe(c.nvrEntry !== null);
      });
      expect(summary.panoramas.map((p) => p.floor)).toEqual([0, 1, 0, 1, 0]);
      expect(summary.panoramas[3]!.footprint).toEqual([3, 0, 3.5]);
      expect(summary.datasets.map((d) => d.displayName)).toEqual(['A', 'ds-b']);
      expect(summary.datasets.map((d) => d.points === null)).toEqual([false, true]);
      expect(summary.datasets.map((d) => d.hasMap)).toEqual([false, false]);
      const codes = new Set(summary.warnings.map((w) => w.code));
      expect(codes.has('PANO_NVR_MISSING')).toBe(true);
      expect(codes.has('VISIBILITY_MISSING')).toBe(true);
      // 階は識別子・表示名・高さの範囲・外周・siteMap だけを持つ(hash は要約に出さない)。
      for (const f of summary.floors) {
        expect(new Set(Object.keys(f))).toEqual(new Set(['id', 'name', 'building', 'zMin', 'zMax', 'polygon', 'siteMap']));
        expect(f.siteMap).toBeNull();
      }
      expect(summary.floors).toHaveLength(2);
    } finally {
      await bundle.close();
    }
  });
});
