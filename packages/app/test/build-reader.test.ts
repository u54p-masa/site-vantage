// bundle の読み取りプロセスと重なりの整理・上面図の worker の束(詳細設計 §72.2・§72.3・§74.2.4・§76.1.3)。実物の esbuild を write: false で流し、metafile の入力を見る。
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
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

describe('UT-9336 束ねた読み取りプロセスは、依存の CommonJS の require(yauzl の fs など)で落ちずに読み込める(詳細設計 §72.6.6)', () => {
  it('scripts/build.ts と同じ banner で束ねた .mjs を node で読み込むと、parentPort に聞き手を置いて終わる', { timeout: 60_000 }, async () => {
    const { ESM_REQUIRE_BANNER } = await import('../scripts/esm-require.ts');
    const dir = mkdtempSync(join(tmpdir(), 'sv-reader-'));
    try {
      const outfile = join(dir, 'bundle-reader.mjs');
      await build({ entryPoints: [join(process.cwd(), 'src/main/bundle/reader/reader-entry.ts')], bundle: true, outfile, external: ['electron'], platform: 'node', target: 'node24', format: 'esm', banner: { js: ESM_REQUIRE_BANNER }, logLevel: 'silent' });
      // utilityProcess の parentPort の代わりに、聞き手を受けるだけの偽物を置いてから読み込む。
      const script = `const seen = []; process.parentPort = { on: (e) => seen.push(e), postMessage() {} }; await import(${JSON.stringify(pathToFileURL(outfile).href)}); console.log('listening:' + seen.join(','));`;
      const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 30_000 });
      expect(r.stderr).not.toMatch(/Dynamic require/);
      expect(r.status).toBe(0);
      expect(r.stdout).toContain('listening:message');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('UT-9339 読み取りプロセスの入口は、聞き手を置いた後に起動の合図(ready)を送る(詳細設計 §72.5.1)', () => {
  it('束ねた .mjs を node で読み込むと、parentPort へ最初に { t: ready } を送る', { timeout: 60_000 }, async () => {
    const { ESM_REQUIRE_BANNER } = await import('../scripts/esm-require.ts');
    const dir = mkdtempSync(join(tmpdir(), 'sv-reader-'));
    try {
      const outfile = join(dir, 'bundle-reader.mjs');
      await build({ entryPoints: [join(process.cwd(), 'src/main/bundle/reader/reader-entry.ts')], bundle: true, outfile, external: ['electron'], platform: 'node', target: 'node24', format: 'esm', banner: { js: ESM_REQUIRE_BANNER }, logLevel: 'silent' });
      const script = `const log = []; process.parentPort = { on: (e) => log.push('on:' + e), postMessage: (m) => log.push('post:' + JSON.stringify(m)) }; await import(${JSON.stringify(pathToFileURL(outfile).href)}); console.log(JSON.stringify(log));`;
      const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 30_000 });
      expect(r.status).toBe(0);
      expect(JSON.parse(r.stdout.trim().split('\n').at(-1)!)).toEqual(['on:message', 'post:{"t":"ready"}']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('UT-9756 重なりの整理の worker の入口を束ねられ、束に sharp が入らず、core の点群の読みと復号が入る(詳細設計 §74.2.4)', () => {
  it('overlap-worker.ts を束ねると potree-cloud.ts と node-codec.ts を辿り、sharp を辿らない', { timeout: 60_000 }, async () => {
    const r = await build({ entryPoints: [join(process.cwd(), 'src/main/bundle/reader/overlap-worker.ts')], bundle: true, write: false, metafile: true, external: ['electron'], platform: 'node', target: 'node24', format: 'esm', logLevel: 'silent' });
    expect(r.errors).toEqual([]);
    const inputs = Object.keys(r.metafile.inputs).map((p) => resolve(process.cwd(), p).replaceAll('\\', '/'));
    expect(inputs.filter((p) => p.includes('sharp'))).toEqual([]);
    expect(inputs.some((p) => p.endsWith('/packages/core/src/potree/potree-cloud.ts'))).toBe(true);
    expect(inputs.some((p) => p.endsWith('/packages/core/src/potree/node-codec.ts'))).toBe(true);
    expect(r.outputFiles[0]!.text).toContain('OverlapEngine');
  });
});

describe('UT-9834 上面図の worker の入口を束ねられ、束に sharp が入らず、core の点群の読みと復号が入る(詳細設計 §76.1.3)', () => {
  it('top-view-worker.ts を束ねると potree-cloud.ts と node-codec.ts を辿り、sharp を辿らない', { timeout: 60_000 }, async () => {
    const r = await build({ entryPoints: [join(process.cwd(), 'src/main/bundle/reader/top-view-worker.ts')], bundle: true, write: false, metafile: true, external: ['electron'], platform: 'node', target: 'node24', format: 'esm', logLevel: 'silent' });
    expect(r.errors).toEqual([]);
    const inputs = Object.keys(r.metafile.inputs).map((p) => resolve(process.cwd(), p).replaceAll('\\', '/'));
    expect(inputs.filter((p) => p.includes('sharp'))).toEqual([]);
    expect(inputs.some((p) => p.endsWith('/packages/core/src/potree/potree-cloud.ts'))).toBe(true);
    expect(inputs.some((p) => p.endsWith('/packages/core/src/potree/node-codec.ts'))).toBe(true);
    expect(inputs.some((p) => p.endsWith('/src/main/bundle/reader/top-view.ts'))).toBe(true);
    expect(r.outputFiles[0]!.text).toContain('buildTopView');
  });
});
