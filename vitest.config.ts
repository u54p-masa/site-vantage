import { fileURLToPath } from 'node:url';
import { configDefaults, defineConfig } from 'vitest/config';

const ALL = 'packages/{core,cli}/test/**/*.test.ts';
// ほかの試験と並べて流すと CPU を取り合い、制限の時間を越える試験(詳細設計 §1.3)。worker スレッドのプール・
// マスクのサービスの子のプロセス・パノラマの全画素の判定を走らせる。足すときは単独で流した時間と制限を見比べる。
const HEAVY = [
  'packages/core/test/mask-pano-session.test.ts', // UT-W203
  'packages/core/test/pano-mask.test.ts', // UT-W79
  'packages/core/test/pool.test.ts', // UT-310・UT-W91
];
// カバレッジの計測は試験を遅くし、単独で流しても制限の時間を越える試験がある。
// --coverage のときだけ制限の時間を 3 倍にする(詳細設計 §1.3)。試験の中で数を書いた制限には
// BE_TIMEOUT_SCALE を通して同じ倍率を掛ける(packages/core/test/timeout.ts)。
const TIMEOUT_SCALE = process.argv.some((a) => a.startsWith('--coverage')) ? 3 : 1;

// 全パッケージの試験を 1 つの設定で走らせる(詳細設計 §1.3)。
// @bundle-editor/core はソースへ alias し、試験の前にビルドを要らなくする。
export default defineConfig({
  resolve: {
    // 幾何の入口と読むだけの入口を先に置き、完全一致で引く(@bundle-editor/core は前方一致で部分パスまで掴むため。詳細設計 §1.9・§1.37)。
    alias: [
      { find: /^@bundle-editor\/core\/geometry$/, replacement: fileURLToPath(new URL('./packages/core/src/geometry.ts', import.meta.url)) },
      { find: /^@bundle-editor\/core\/read$/, replacement: fileURLToPath(new URL('./packages/core/src/read.ts', import.meta.url)) },
      { find: /^@bundle-editor\/core$/, replacement: fileURLToPath(new URL('./packages/core/src/index.ts', import.meta.url)) },
    ],
  },
  // レンダラのサービスの @Injectable を読めるよう、decorator を変換する(既定の oxc の変換は decorator を残す)。
  oxc: { decorator: { legacy: true } },
  test: {
    passWithNoTests: true,
    testTimeout: 5_000 * TIMEOUT_SCALE,
    hookTimeout: 10_000 * TIMEOUT_SCALE,
    env: { BE_TIMEOUT_SCALE: String(TIMEOUT_SCALE) },
    // worker スレッドや子のプロセスを起こす重い試験は、ほかと並べずに後で 1 ファイルずつ流す(詳細設計 §1.3)。
    // include は各 project に置く(extends の project は親の配列を足し合わせて引き継ぐので、親に置くと heavy にも全部が入る)。
    projects: [
      { extends: true, test: { name: 'unit', include: [ALL], exclude: [...configDefaults.exclude, ...HEAVY] } },
      { extends: true, test: { name: 'heavy', include: HEAVY, fileParallelism: false, sequence: { groupOrder: 1 } } },
    ],
    coverage: {
      provider: 'v8',
      // 除外は worker スレッドの入口(core の workers と CLI の mask-service)。
      include: ['packages/{core,cli}/src/**/*.ts'],
      exclude: [
        'packages/core/src/workers/worker-entry.ts',
        'packages/cli/src/mask-service/worker-entry.ts',
      ],
      reportsDirectory: 'coverage',
    },
  },
});
