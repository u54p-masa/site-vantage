// reader/summary-builder.ts(詳細設計 §2.8。test-unit/app-reader.yml の UT-451)。core の Bundle.open で読んだ値と比べる。
import { afterEach, describe, expect, it } from 'vitest';
import { Bundle } from '@bundle-editor/core';
import { buildSummary } from '../../src/reader/summary-builder.ts';
import { datasetMapFloor } from '../../src/shared/floors.ts';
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

describe('UT-2000 要約の bundle.kind は Bundle.kind を写す', () => {
  it('UT-2000 bundle・nvd', async () => {
    opened = await openViewer();
    expect(opened.summary.bundle.kind).toBe('bundle');
    const bundle = { path: '/d/x.nvd', kind: 'nvd', datasets: [], warnings: [], site: { serial: '1', name: '' }, reader: { fileSize: 1 } } as unknown as Bundle;
    expect(buildSummary(bundle, { floors: [], maps: new Map(), warnings: [] }).bundle.kind).toBe('nvd');
  });
});

describe('UT-2001 mapFloor は hasMap か点群と地点を持つデータセットで求め、hasMap は素材の有無のまま', () => {
  const floor = (id: string) => ({ id, name: id, building: null, zMin: id === 'F0' ? 0 : 3, zMax: id === 'F0' ? 3 : 6, polygon: [], siteMap: null });
  const p = (z: number) => ({ name: String(z), index: 0, position: [0, 0, z], quaternion: [1, 0, 0, 0], sitePosition: [0, 0, z], siteQuaternion: [1, 0, 0, 0], siteFootprint: [0, 0, z], nvrEntry: {}, hidden: false });
  const d = (position: number, cloud: boolean, panoramas: unknown[]) => ({ position, folder: `d${position}`, name: '', panoramaFormat: 'equirect', siteTransform: { rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [0, 0, 0] }, cloud: cloud ? { points: 1 } : null, panoramas });
  const of = (datasets: unknown[]) => ({ path: '/x', kind: 'bundle', datasets, warnings: [], site: { serial: '1', name: '' }, reader: { fileSize: 1 } }) as unknown as Bundle;
  it('UT-2001 a〜e', () => {
    const near = [p(4), p(4), p(1)];
    const set = of([d(0, false, []), d(1, true, near), d(2, false, near), d(3, true, [])]);
    const s = buildSummary(set, { floors: [floor('F0'), floor('F1')], maps: new Map([[0, true]]), warnings: [] });
    expect(s.datasets.map((x) => x.hasMap)).toEqual([true, false, false, false]);
    expect(s.datasets.map((x) => x.mapFloor)).toEqual([datasetMapFloor(2, []), 1, null, null]);
    const e = buildSummary(of([d(0, true, near)]), { floors: [], maps: new Map(), warnings: [] });
    expect(e.datasets[0]!.mapFloor).toBeNull();
  });
});
