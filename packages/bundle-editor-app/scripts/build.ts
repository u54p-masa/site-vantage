// アプリのビルド(詳細設計 §1.6・§1.8): 辞書の合成 → CLI の tsc -b → esbuild(main・preload・reader)→ ng build(レンダラ)。
// アプリが起こすのは packages/cli/dist/main.js(書き出しの CLI とマスクのヘルパー)で、束を足さない(tsc の出力のまま動く)。
// node scripts/build.ts [--production]
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { mergeI18n } from './merge-i18n.ts';

const appRoot = fileURLToPath(new URL('..', import.meta.url));
const production = process.argv.includes('--production');
const core = join(appRoot, '..', 'core', 'src', 'index.ts');
const coreGeometry = join(appRoot, '..', 'core', 'src', 'geometry.ts');
const coreRead = join(appRoot, '..', 'core', 'src', 'read.ts');
const external = ['electron', 'yauzl', 'zod', 'fast-png', 'sharp'];

mergeI18n(appRoot);
// CLI(core も参照で一緒に)をビルドする。失敗したらその終了コードで止める。
const tsc = spawnSync('npx', ['tsc', '-b', join(appRoot, '..', 'cli')], { cwd: appRoot, stdio: 'inherit' });
if (tsc.status !== 0) process.exit(tsc.status ?? 1);
for (const dir of ['main', 'preload', 'reader']) rmSync(join(appRoot, 'dist', dir), { recursive: true, force: true });

const common = {
  bundle: true,
  sourcemap: !production,
  minify: false,
  target: 'node24',
  // 幾何の入口と読むだけの入口を先に置く(@bundle-editor/core の別名は前方一致で部分パスまで掴むため。詳細設計 §1.9・§1.37)。
  alias: { '@bundle-editor/core/geometry': coreGeometry, '@bundle-editor/core/read': coreRead, '@bundle-editor/core': core },
  external,
  logLevel: 'warning' as const,
};

await build({ ...common, entryPoints: [join(appRoot, 'src/main/main.ts')], outfile: join(appRoot, 'dist/main/main.mjs'), platform: 'node', format: 'esm' });
await build({ ...common, entryPoints: [join(appRoot, 'src/reader/reader-entry.ts')], outfile: join(appRoot, 'dist/reader/reader.mjs'), platform: 'node', format: 'esm' });
await build({ ...common, entryPoints: [join(appRoot, 'src/reader/overlap-worker.ts')], outfile: join(appRoot, 'dist/reader/overlap-worker.mjs'), platform: 'node', format: 'esm' });
await build({ ...common, entryPoints: [join(appRoot, 'src/reader/top-view-worker.ts')], outfile: join(appRoot, 'dist/reader/top-view-worker.mjs'), platform: 'node', format: 'esm' });
await build({
  ...common,
  entryPoints: [join(appRoot, 'src/preload/preload.ts')],
  outfile: join(appRoot, 'dist/preload/preload.cjs'),
  platform: 'browser',
  target: 'chrome140',
  format: 'cjs',
});

const ng = spawnSync('npx', ['ng', 'build', '--configuration', production ? 'production' : 'development'], {
  cwd: appRoot,
  stdio: 'inherit',
  env: { ...process.env, NG_CLI_ANALYTICS: 'false' },
});
if (ng.status !== 0) process.exit(ng.status ?? 1);
