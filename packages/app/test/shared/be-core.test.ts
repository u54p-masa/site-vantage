// shared/be-core.ts(core を読む口。詳細設計 §15.13・§73.16)。レンダラが読む値(点群のプレビューの判定を含む)が sharp と Node の API に届かないことを、
// 実物の esbuild を write: false・platform: 'browser' で流した metafile で確かめる。単体試験仕様 test-unit/mask-6.yml の UT-9620。
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';
import * as core from '../../src/shared/be-core.ts';

describe('UT-9620 be-core.ts は点群のプレビューの値(CloudPreviewJudge・localCloudPaint・needsCloudCollect・CLOUD_PREVIEW_KEEP・CLOUD_PREVIEW_CUT・toSite)を出し、束が sharp と node: に届かない', () => {
  it('UT-9620', { timeout: 60_000 }, async () => {
    for (const name of ['CloudPreviewJudge', 'localCloudPaint', 'needsCloudCollect', 'toSite'] as const) expect(typeof core[name], name).toBe('function');
    expect([core.CLOUD_PREVIEW_KEEP, core.CLOUD_PREVIEW_CUT]).toEqual([-1, -2]);
    const r = await build({ entryPoints: [join(process.cwd(), 'src/shared/be-core.ts')], bundle: true, write: false, metafile: true, platform: 'browser', format: 'esm', logLevel: 'silent' });
    expect(r.errors).toEqual([]);
    const inputs = Object.keys(r.metafile.inputs).map((p) => resolve(process.cwd(), p).replaceAll('\\', '/'));
    expect(inputs.some((p) => p.endsWith('/packages/core/src/mask/cloud-preview.ts'))).toBe(true);
    expect(inputs.filter((p) => p.includes('/node_modules/'))).toEqual([]);
    const imports = Object.values(r.metafile.inputs).flatMap((i) => i.imports.map((x) => x.path));
    expect(imports.filter((p) => p.startsWith('node:') || p.includes('sharp'))).toEqual([]);
  });
});
