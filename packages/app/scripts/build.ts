// アプリのビルド(詳細設計 §1.6): esbuild(main・preload・パノラマの worker・プレートのデータベースの worker・bundle の読み取りプロセスと重なりの整理・上面図の worker)→ ng build(レンダラ)。依存は electron だけを外して束ねる(プレートのデータベースの worker は node:sqlite も外す)。
// パノラマの worker が読む復号器の .wasm は node_modules から dist/main/wasm/ へ写す(詳細設計 §15.1.4)。
// esbuild の前に、マスクの書き出しが子プロセスで起こす CLI(packages/cli/dist。core の dist も参照で一緒にできる)を tsc -b で作る(詳細設計 §73.7)。
// node scripts/build.ts [--production] [--test-hooks]
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { ESM_REQUIRE_BANNER } from './esm-require.ts';
import { DECODER_WASM_FILES, DECODER_WASM_SOURCES, ENCODER_WASM_FILE, ENCODER_WASM_SOURCE } from '../src/main/ai/image-decode.ts';

const appRoot = fileURLToPath(new URL('..', import.meta.url));
const production = process.argv.includes('--production');
const testHooks = process.argv.includes('--test-hooks');

// CLI のビルド(§73.7)。失敗したらビルドを止める。
const cli = spawnSync('npx', ['tsc', '-b', '../cli'], { cwd: appRoot, stdio: 'inherit' });
if (cli.status !== 0) process.exit(cli.status ?? 1);

for (const dir of ['main', 'preload']) rmSync(join(appRoot, 'dist', dir), { recursive: true, force: true });

const common = {
  bundle: true,
  sourcemap: !production,
  minify: false,
  external: ['electron'],
  // 偽のビルドでは試験の口の分岐ごと落ちる(詳細設計 §1.6)。
  define: { __SV_TEST_HOOKS__: testHooks ? 'true' : 'false' },
  logLevel: 'warning' as const,
};

await build({ ...common, entryPoints: [join(appRoot, 'src/main/main.ts')], outfile: join(appRoot, 'dist/main/main.mjs'), platform: 'node', target: 'node24', format: 'esm' });
await build({ ...common, entryPoints: [join(appRoot, 'src/preload/preload.ts')], outfile: join(appRoot, 'dist/preload/preload.cjs'), platform: 'browser', target: 'chrome140', format: 'cjs' });
await build({ ...common, entryPoints: [join(appRoot, 'src/main/ai/pano-worker.ts')], outfile: join(appRoot, 'dist/main/pano-worker.mjs'), platform: 'node', target: 'node24', format: 'esm' });
// プレートのデータベースの worker(詳細設計 §16.8.6)。node:sqlite は Node の組み込みなので束ねない(§16.1.4)。
await build({ ...common, external: ['electron', 'node:sqlite'], entryPoints: [join(appRoot, 'src/main/plates/plate-db-worker.ts')], outfile: join(appRoot, 'dist/main/plate-db-worker.mjs'), platform: 'node', target: 'node24', format: 'esm' });
// bundle の読み取りプロセス(詳細設計 §72.3)。core(packages/core/src)の依存の yauzl などは直下の node_modules から束ねる。sharp は辿らない(§72.2)。
// yauzl は CommonJS で fs などを require するので、ESM の束の先頭に require を置く(§72.6.6)。
await build({ ...common, banner: { js: ESM_REQUIRE_BANNER }, entryPoints: [join(appRoot, 'src/main/bundle/reader/reader-entry.ts')], outfile: join(appRoot, 'dist/main/bundle-reader.mjs'), platform: 'node', target: 'node24', format: 'esm' });
// 重なりの整理の worker(詳細設計 §74.2.4)。読み取りプロセスと同じ設定で、bundle-reader.mjs の隣に置く(読み取りプロセスが隣のファイルとして起こす)。
await build({ ...common, banner: { js: ESM_REQUIRE_BANNER }, entryPoints: [join(appRoot, 'src/main/bundle/reader/overlap-worker.ts')], outfile: join(appRoot, 'dist/main/overlap-worker.mjs'), platform: 'node', target: 'node24', format: 'esm' });
// 上面図の worker(詳細設計 §76.1.3)。重なりの整理の worker と同じ設定で、bundle-reader.mjs の隣に置く。
await build({ ...common, banner: { js: ESM_REQUIRE_BANNER }, entryPoints: [join(appRoot, 'src/main/bundle/reader/top-view-worker.ts')], outfile: join(appRoot, 'dist/main/top-view-worker.mjs'), platform: 'node', target: 'node24', format: 'esm' });
mkdirSync(join(appRoot, 'dist/main/wasm'), { recursive: true });
for (const format of ['jpeg', 'webp'] as const) copyFileSync(join(appRoot, DECODER_WASM_SOURCES[format]), join(appRoot, 'dist/main/wasm', DECODER_WASM_FILES[format]));
// JPEG の符号化器(プレートの切り出し §16.5.4・見比べの写真 §17.1.2 で共有)。
copyFileSync(join(appRoot, ENCODER_WASM_SOURCE), join(appRoot, 'dist/main/wasm', ENCODER_WASM_FILE));

// レンダラも同じ定数を angular.json の define で受ける(testHooks の構成で真)。
const configuration = [production ? 'production' : 'development', ...(testHooks ? ['testHooks'] : [])].join(',');
const ng = spawnSync('npx', ['ng', 'build', '--configuration', configuration], {
  cwd: appRoot,
  stdio: 'inherit',
  env: { ...process.env, NG_CLI_ANALYTICS: 'false' },
});
if (ng.status !== 0) process.exit(ng.status ?? 1);
