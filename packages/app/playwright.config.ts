// E2E(機能試験仕様 §2)。Electron を 1 本ずつ起こす。ソフトウェア描画で重いので並列にしない。
// トークンを evaluate の引数で渡すので trace・動画は切る(仕様 §2.2 口 H)。出力は gitignore 済みの temp/ の下へ置く。
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  outputDir: '../../temp/site-vantage-ft/_playwright-output',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  // 待ちの上限は 120 秒(仕様 §2.1)。ケースは起動と読み込みの待ちを重ねるので全体はその数倍とする。
  timeout: 10 * 60_000,
  expect: { timeout: 120_000 },
  reporter: [['list']],
  use: { trace: 'off', video: 'off', screenshot: 'off' },
});
