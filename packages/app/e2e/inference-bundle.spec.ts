// 推論の部品の導入の画面の見本(機能設計 §14.5.7・§14.2.8、詳細設計 §15.5.6)。
// 同梱の置き場(試験の差し込み口 SITE_VANTAGE_TEST_INFERENCE_BUNDLE)に偽の配布物の名前の zip とガイドを置き、
// 未導入のまま設定の「推論の部品」を開くと、同梱の版の導入が主の操作として出て、ガイドのリンクで ai:open-guide が送られることを見る。
// 導入そのもの(tar.exe・uv・推論の部品)は流さない(Windows の実機の確かめ)。
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { AppHandle, REPO_ROOT } from './support/app.ts';

const CASE_ID = 'inference-bundle-sample';
let app: AppHandle | null = null;

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
});

interface LogEntry {
  readonly direction: string;
  readonly channel: string;
}

test('推論の部品の導入の画面の見本 同梱の版で導入を勧め、ガイドを開く口を送る', async () => {
  const workDir = join(REPO_ROOT, 'temp', 'site-vantage-ft', CASE_ID);
  rmSync(workDir, { recursive: true, force: true });
  const bundle = join(workDir, 'bundle');
  mkdirSync(bundle, { recursive: true });
  writeFileSync(join(bundle, 'site-vantage-inference-0.2.0.zip'), 'zip');
  writeFileSync(join(bundle, 'SETUP.md'), '# guide\n');
  const launched = new AppHandle({ caseId: CASE_ID, extraEnv: { SITE_VANTAGE_TEST_INFERENCE_ROOT: join(workDir, 'inference'), SITE_VANTAGE_TEST_INFERENCE_BUNDLE: bundle } });
  app = launched;
  await launched.launch();

  // 推論の部品の画面の入口は AI のラベル付けの区画に在る(機能設計 §21.11)。
  await launched.openSection('aiLabel');
  await launched.testId('inference-open').click();
  await expect(launched.testId('inference-dialog')).toBeVisible();
  await expect(launched.testId('inference-bundled')).toContainText('0.2.0');
  const bundled = launched.testId('inference-op-installBundled');
  await expect(bundled).toBeVisible();
  await expect(bundled).toContainText('0.2.0');
  await expect(bundled).toHaveClass(/btn-primary/);
  await expect(launched.testId('inference-op-installFile')).toBeVisible();
  await expect(launched.testId('inference-op-installFile')).not.toHaveClass(/btn-primary/);
  await launched.shot('dialog');

  await launched.testId('inference-guide').click();
  await expect
    .poll(async () => {
      const log = (await launched.app.evaluate(() => (globalThis as unknown as { __siteVantageTest: { ipcLog(): LogEntry[] } }).__siteVantageTest.ipcLog())) as LogEntry[];
      return log.filter((e) => e.channel === 'ai:open-guide').map((e) => e.direction).sort();
    })
    .toEqual(['toMain', 'toRenderer']);
  await expect(launched.testId('inference-error')).toHaveCount(0);
});
