// Mask2d の省略できる名前(詳細設計 §2.6・§3.6。test-unit/app-mask-thumbnails.yml の UT-1929)。
import { describe, expect, it } from 'vitest';
import { normalizeMask2d } from '../src/mask/normalize.ts';
import { buildReport } from '../src/mask/report.ts';
import { resolveExportSettings } from '../src/mask/settings.ts';
import { validateProject } from '../src/project/schema.ts';

const source = { fileName: 's.bundle', size: 1, serial: '1' };
const mask = { id: 'M', target: { dataset: 'd', index: 0 }, shape: { type: 'rect', latMin: 1, latMax: 2, lonMin: 3, lonMax: 4 }, panorama: { method: 'gaussian' } } as const;
const project = (m: unknown): unknown => ({ version: 3, source, volumes: [], masks2d: [m], export: {} });

describe('UT-1929 版 3 の 2D マスクの name は省略でき、文字列以外は拒み、正規化を通ってレポートへ届く', () => {
  it('UT-1929 スキーマと正規化', () => {
    expect('name' in validateProject(project(mask)).masks2d[0]!).toBe(false);
    expect(validateProject(project({ ...mask, name: '入口' })).masks2d[0]!.name).toBe('入口');
    expect(() => validateProject(project({ ...mask, name: 1 }))).toThrow();
    expect('name' in normalizeMask2d(mask)).toBe(false);
    expect(normalizeMask2d({ ...mask, name: '入口' }).name).toBe('入口');
  });

  it('UT-1929 レポートのキーの並びは id・name・panorama・panoramas で、名前が無ければ name を持たない', () => {
    const plan = { settings: resolveExportSettings({}), volumes: [], masks2d: [normalizeMask2d({ ...mask, name: '入口' }), normalizeMask2d({ ...mask, id: 'N' })] } as unknown as Parameters<typeof buildReport>[0]['plan'];
    const report = buildReport({
      source,
      project: { fileName: 'p.mask.json', sha256: '0' },
      output: { fileName: 'o.bundle', size: 1 },
      startedAt: '2026-11-01T00:00:00.000Z',
      elapsedMs: 0,
      plan,
      results: { panoramas: [], clouds: [], plys: [], colors: [null, null] },
      warnings: [],
    });
    expect(report.masks2d.map((m) => Object.keys(m))).toEqual([
      ['id', 'name', 'panorama', 'panoramas'],
      ['id', 'panorama', 'panoramas'],
    ]);
    expect(report.masks2d[0]!.name).toBe('入口');
  });
});
