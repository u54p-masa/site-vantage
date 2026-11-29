// 幾何の入口 @bundle-editor/core/geometry(詳細設計 §1.9・§5.27。単体試験仕様 test-unit/app-edit-core.yml の UT-550・UT-551。test-unit/core-vertical-volume.yml の UT-1176)。
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as g from '@bundle-editor/core/geometry';
import * as transform from '../src/bundle/transform.ts';
import * as geometry from '../src/mask/geometry.ts';
import * as normalize from '../src/mask/normalize.ts';
import * as projection from '../src/mask/projection.ts';
import * as cloudPreview from '../src/mask/cloud-preview.ts';
import * as frame from '../src/mask/frame.ts';
import * as layout from '../src/nvr/layout.ts';
import * as report from '../src/mask/report.ts';
import * as settings from '../src/mask/settings.ts';

/** §1.9 の表の値の名前と元のモジュール。 */
const EXPECTED: Record<string, Record<string, unknown>> = {
  rotateByQuat: projection,
  // SiteVantage が写しをやめて使う値(§1.9。packages/app/src/shared/be-core.ts)
  FACE: projection,
  wrapEquirectPixel: projection,
  wrapCubePixel: projection,
  NVR_ENTRY_COUNT: layout,
  equirectDirection: projection,
  equirectPosition: projection,
  cubeDirection: projection,
  cubePosition: projection,
  levelGeometry: projection,
  LEVEL_COUNT: projection,
  latLonOf: geometry,
  equirectPixelLatLon: geometry,
  cubePixelLatLon: geometry,
  rectPolygon: geometry,
  pointInPolygon: geometry,
  pointInPrism: geometry,
  rayEntry: geometry,
  sphereCone: geometry,
  inCone: geometry,
  isSelfIntersecting: geometry,
  toCounterClockwise: geometry,
  normalizeVolume: normalize,
  normalizeMask2d: normalize,
  normalizeMask2dShape: normalize,
  unwrapLongitudes: geometry,
  enclosesPole: geometry,
  mask2dContains: geometry,
  siteTransformOf: transform,
  toSite: geometry,
  transformBox: geometry,
  EXPORT_DEFAULTS: settings,
  resolveExportSettings: settings,
  resolveVolumePanorama: settings,
  resolveVolumePointCloud: settings,
  newMaskPanorama: settings,
  newVolumeProcesses: settings,
  defaultStrengthDeg: settings,
  STRENGTH_DEG_MAX: settings,
  STRENGTH_CM_MIN: settings,
  STRENGTH_CM_MAX: settings,
  fillColorRgb: settings,
  reportPathFor: report,
  CLOUD_PREVIEW_CUT: cloudPreview,
  CLOUD_PREVIEW_KEEP: cloudPreview,
  CloudPreviewJudge: cloudPreview,
  localCloudPaint: cloudPreview,
  needsCloudCollect: cloudPreview,
  frameOf: frame,
  volumeOrientation: frame,
  toLocal: frame,
  fromLocal: frame,
  dirToLocal: frame,
  volumeCorners: frame,
};

describe('UT-550 幾何の入口 @bundle-editor/core/geometry は §1.9 の表の値だけを出し、どれも元のモジュールと同じ参照', () => {
  it('UT-550 1. 値の名前の集合が §1.9 の表の 54 個と完全一致する', () => {
    expect(Object.keys(EXPECTED)).toHaveLength(54);
    expect(Object.keys(g).sort()).toEqual(Object.keys(EXPECTED).sort());
  });

  it('UT-550 2. 各値が元のモジュールの値と === で等しい', () => {
    for (const [name, mod] of Object.entries(EXPECTED)) {
      expect((g as Record<string, unknown>)[name], name).toBe(mod[name]);
    }
  });

  it('UT-550 3. exports のキーの集合が {".", "./geometry"} と完全一致する', () => {
    const pkg = JSON.parse(readFileSync(join(process.cwd(), 'packages/core/package.json'), 'utf8')) as { exports: Record<string, unknown> };
    expect(Object.keys(pkg.exports).sort()).toEqual(['.', './geometry']);
  });
});

/** 禁じた指定子(node: で始まるもの・sharp・yauzl・zod・fast-png)。 */
const FORBIDDEN = (spec: string): boolean => spec.startsWith('node:') || ['sharp', 'yauzl', 'zod', 'fast-png'].includes(spec);

/** 値の import の指定子を拾う(import type・export type は飛ばす)。 */
function valueSpecifiers(text: string): string[] {
  const out: string[] = [];
  const statement = /(^|\n)\s*(import|export)\s+(type\s+)?([^'";]*?)\s*from\s*['"]([^'"]+)['"]/g;
  for (const m of text.matchAll(statement)) {
    if (m[3] !== undefined) continue;
    out.push(m[5] as string);
  }
  for (const m of text.matchAll(/(^|\n)\s*import\s+['"]([^'"]+)['"]/g)) out.push(m[2] as string);
  for (const m of text.matchAll(/import\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) out.push(m[1] as string);
  return out;
}

/** 起点から値の import を辿り、辿ったファイルと禁じた指定子(どのファイルからか)を返す。 */
function trace(entry: string): { readonly files: Set<string>; readonly forbidden: { readonly file: string; readonly spec: string }[] } {
  const files = new Set<string>();
  const forbidden: { file: string; spec: string }[] = [];
  const queue = [resolve(entry)];
  while (queue.length > 0) {
    const file = queue.pop() as string;
    if (files.has(file)) continue;
    files.add(file);
    for (const spec of valueSpecifiers(readFileSync(file, 'utf8'))) {
      if (spec.startsWith('.')) {
        const next = resolve(dirname(file), spec);
        queue.push(next.endsWith('.ts') ? next : `${next}.ts`);
      } else if (FORBIDDEN(spec)) {
        forbidden.push({ file, spec });
      }
    }
  }
  return { files, forbidden };
}

describe('UT-551 入口から値の import で辿れるモジュールは node:・sharp・yauzl・zod・fast-png を import しない(型だけの import は辿らない)', () => {
  let tmp: string;
  beforeAll(async () => {
    tmp = await mkdtemp(join(tmpdir(), 'be-geometry-'));
    await writeFile(join(tmp, 'a.ts'), "import { b } from './b.ts';\nexport const a = b;\n");
    await writeFile(join(tmp, 'b.ts'), "import { readFileSync } from 'node:fs';\nexport const b = readFileSync;\n");
    await writeFile(join(tmp, 'c.ts'), "import type { Z } from 'zod';\nexport type C = Z;\n");
    await writeFile(join(tmp, 'd.ts'), "export type { S } from 'sharp';\n");
    await writeFile(join(tmp, 'e.ts'), "export async function e() {\n  return await import('yauzl');\n}\n");
  });
  afterAll(async () => {
    await rm(tmp, { recursive: true, force: true });
  });

  it('UT-551 1. 入口から辿った禁じた指定子は 0 件で、表のモジュールを含み project/schema.ts を含まない', () => {
    const src = join(process.cwd(), 'packages/core/src');
    const { files, forbidden } = trace(join(src, 'geometry.ts'));
    expect(forbidden).toEqual([]);
    for (const m of ['mask/projection.ts', 'mask/geometry.ts', 'mask/normalize.ts', 'mask/settings.ts', 'mask/report.ts', 'bundle/transform.ts']) {
      expect(files.has(join(src, m)), m).toBe(true);
    }
    expect(files.has(join(src, 'project/schema.ts'))).toBe(false);
  });

  it('UT-551 2. 辿る関数は値の import の違反だけを報告する(a は b 経由の node:fs、e は yauzl、c・d は 0 件)', () => {
    expect(trace(join(tmp, 'a.ts')).forbidden).toEqual([{ file: join(tmp, 'b.ts'), spec: 'node:fs' }]);
    expect(trace(join(tmp, 'c.ts')).forbidden).toEqual([]);
    expect(trace(join(tmp, 'd.ts')).forbidden).toEqual([]);
    expect(trace(join(tmp, 'e.ts')).forbidden).toEqual([{ file: join(tmp, 'e.ts'), spec: 'yauzl' }]);
  });
});

describe('UT-1176 幾何の入口は frame.ts の 6 つの値を元のモジュールと同じ参照で出し、入口から辿る import に frame.ts が入っても禁じた指定子は 0 件', () => {
  it('UT-1176 1. 入口の 6 つの値は frame.ts の値と === で等しい', () => {
    for (const name of ['frameOf', 'volumeOrientation', 'toLocal', 'fromLocal', 'dirToLocal', 'volumeCorners'] as const) {
      expect((g as Record<string, unknown>)[name], name).toBe(frame[name]);
    }
  });

  it('UT-1176 2. 辿った集合は mask/frame.ts を含み、禁じた指定子は 0 件', () => {
    const src = join(process.cwd(), 'packages/core/src');
    const { files, forbidden } = trace(join(src, 'geometry.ts'));
    expect(files.has(join(src, 'mask/frame.ts'))).toBe(true);
    expect(forbidden).toEqual([]);
  });
});
