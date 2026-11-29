// bundle の読み取りプロセスの束(詳細設計 §72.2・§72.3)。実物の esbuild を write: false で流し、metafile の入力を見る。
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';

describe('UT-9280 読み取りプロセスの入口を束ねられ、束に sharp が入らない', () => {
  it('external は electron だけで、core の依存は直下の node_modules から解決される', { timeout: 60_000 }, async () => {
    const r = await build({ entryPoints: [join(process.cwd(), 'src/main/bundle/reader/reader-entry.ts')], bundle: true, write: false, metafile: true, external: ['electron'], platform: 'node', target: 'node24', format: 'esm', logLevel: 'silent' });
    expect(r.errors).toEqual([]);
    const inputs = Object.keys(r.metafile.inputs).map((p) => resolve(process.cwd(), p).replaceAll('\\', '/'));
    expect(inputs.filter((p) => p.includes('node_modules/sharp'))).toEqual([]);
    // core は相対パスで読み、読むだけの入口を通る(§72.2)。
    expect(inputs.some((p) => p.endsWith('/packages/core/src/read.ts'))).toBe(true);
    // core の依存(yauzl など)は packages/app/node_modules ではなく、直下の node_modules から来る。
    const root = resolve(process.cwd(), '../..').replaceAll('\\', '/');
    const modules = inputs.filter((p) => p.includes('/node_modules/'));
    expect(modules.some((p) => p.startsWith(`${root}/node_modules/yauzl/`))).toBe(true);
    expect(modules.filter((p) => p.includes('/packages/app/node_modules/'))).toEqual([]);
    for (const name of ['yauzl', 'fast-png']) {
      for (const p of modules.filter((m) => m.includes(`/node_modules/${name}/`))) expect(p.startsWith(`${root}/node_modules/${name}/`), p).toBe(true);
    }
    expect(r.outputFiles[0]!.text).toContain('BundleReader');
  });
});
