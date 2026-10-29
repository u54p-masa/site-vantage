// エントリの仕分け(詳細設計 §4.8・§2.2)。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Bundle } from '../src/bundle/bundle.ts';
import { planEntries, type EntryPlan } from '../src/pipeline/plan.ts';
import { makeBundle, makeBundleM, makeTempDir, type TempDir } from './synth/index.ts';

let dir: TempDir;

beforeEach(async () => {
  dir = await makeTempDir('be-plan-');
});

afterEach(async () => {
  await dir.dispose();
});

/** 仕分けを「名前 → 扱い」の並びにする(エントリの番号の順)。 */
const describePlan = (plans: readonly EntryPlan[]): [string, string][] =>
  plans.map((p) => {
    switch (p.kind) {
      case 'copy':
        return [p.entry.name, 'copy'];
      case 'nvr':
        return [p.entry.name, `nvr ${p.dataset} ${p.panorama}`];
      case 'cloud':
        return [p.entry.name, `cloud ${p.dataset} ${p.role}`];
      case 'ply':
        return [p.entry.name, `ply ${p.dataset}`];
    }
  });

describe('UT-130 仕分けは nvr・cloud(役割)・ply・copy をエントリごとに決め、export の空の計画では全部 copy', () => {
  it('UT-130 a. roundtrip は info.list のパノラマの nvr・cloud の 3 エントリ・PLY を変換に、それ以外を copy にする', async () => {
    const bundle = makeBundleM({ duplicateEntry: true });
    const opened = await Bundle.open(await dir.write('m.bundle', bundle.bytes));
    try {
      const plans = planEntries(opened, 'roundtrip');
      expect(plans.map((p) => p.entry.index)).toEqual(opened.reader.entries.map((e) => e.index));
      const transforms = describePlan(plans).filter(([, kind]) => kind !== 'copy');
      expect(transforms.sort()).toEqual(
        [
          ['ds-a/pano/00000.nvr', 'nvr 0 0'],
          ['ds-a/pano/00001.nvr', 'nvr 0 1'],
          ['ds-b/pano/00000.nvr', 'nvr 1 0'],
          ['ds-b/pano/00001.nvr', 'nvr 1 1'],
          ['ds-a/cloud/metadata.json', 'cloud 0 metadata'],
          ['ds-a/cloud/hierarchy.bin', 'cloud 0 hierarchy'],
          ['ds-a/cloud/octree.bin', 'cloud 0 octree'],
          ['ds-b/cloud/metadata.json', 'cloud 1 metadata'],
          ['ds-b/cloud/hierarchy.bin', 'cloud 1 hierarchy'],
          ['ds-b/cloud/octree.bin', 'cloud 1 octree'],
          ['ds-a/pointcloud-pcs.ply', 'ply 0'],
          ['ds-b/pointcloud-pcs.ply', 'ply 1'],
        ].sort(),
      );
      const copies = describePlan(plans)
        .filter(([, kind]) => kind === 'copy')
        .map(([name]) => name);
      // 地図 nvr・metadata-backup/・構造の JSON・同名のエントリ(両方)は copy
      for (const name of ['maps/building_1/maps-0.nvr', 'ds-a/metadata-backup/dataset.json', 'bundle_123.json', 'ds-a/dataset.json', 'ds-a/pano/info.list']) {
        expect(copies).toContain(name);
      }
      expect(copies.filter((n) => n === 'extra/dup.txt')).toHaveLength(2);
    } finally {
      await opened.close();
    }
  });

  it('UT-130 b. export(空の計画)は全エントリが copy', async () => {
    const opened = await Bundle.open(await dir.write('m.bundle', makeBundleM({ duplicateEntry: true }).bytes));
    try {
      const plans = planEntries(opened, 'export');
      expect(plans).toHaveLength(opened.reader.entries.length);
      expect(plans.every((p) => p.kind === 'copy')).toBe(true);
    } finally {
      await opened.close();
    }
  });

  it('UT-130 同名の nvr は最初のものだけ変換し、pano/ の数字でない名前・一覧に無いフォルダの nvr は copy', async () => {
    const bundle = makeBundle({
      datasets: [
        {
          folder: 'ds',
          panoramas: [{ name: '00000' }],
          cloud: null,
          ply: null,
          extraEntries: [
            { name: 'pano/00000.nvr', data: 'dup' },
            { name: 'pano/thumb.nvr', data: 'x' },
            { name: 'pano/sub/00001.nvr', data: 'x' },
          ],
        },
      ],
      extraEntries: [{ name: 'other/pano/00000.nvr', data: 'x' }],
    });
    const path = await dir.write('d.bundle', bundle.bytes);
    const opened = await Bundle.open(path, { onWarning: () => undefined });
    try {
      const plans = describePlan(planEntries(opened, 'roundtrip'));
      expect(plans.filter(([, kind]) => kind !== 'copy')).toEqual([['ds/pano/00000.nvr', 'nvr 0 0']]);
      expect(plans.filter(([name]) => name === 'ds/pano/00000.nvr').map(([, kind]) => kind)).toEqual(['nvr 0 0', 'copy']);
    } finally {
      await opened.close();
    }
  });
});
