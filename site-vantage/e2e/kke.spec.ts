// 実 IVION kke のケースの見本(機能試験仕様 §2.4、FT-53)。承認画面を実際に通してログインする(support/kke.ts)。
// アカウントは docs/testing/test-environments.json の dev-site-vantage。パスワードの環境変数が無ければ skip する。読み取りだけ。
import { expect, test } from '@playwright/test';
import { type AppHandle, launchApp } from './support/app.ts';
import { kkeAccount, kkeSecrets, loginKke } from './support/kke.ts';

test('FT-53(抜粋) 実 IVION のサイト RVCテスト２の点群が描かれる', async () => {
  const account = kkeAccount();
  test.skip(account === null, 'dev-site-vantage のパスワードの環境変数がありません');
  let app: AppHandle | null = null;
  try {
    app = await launchApp({ caseId: 'FT-53', loopback: false });
    await loginKke(app, account!);
    await app.openSite(account!.site);
    await expect.poll(() => app!.drawnPoints(), { timeout: 300_000 }).toBeGreaterThan(0);
    await app.page.waitForTimeout(60_000);
    const drawn = await app.drawnPoints();
    expect(drawn).toBeGreaterThan(0);
    expect(drawn).toBeLessThanOrEqual(8_000_000);
    await expect(app.testId('site-info')).toContainText(account!.site);
    expect(await app.blocked()).toBe(0);
    expect(await app.findLeaks(kkeSecrets(account!))).toEqual([]);
  } finally {
    await app?.cleanup();
  }
});
