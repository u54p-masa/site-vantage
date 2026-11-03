// 総合試験 ST-43(通信できない状態)。2 段で流す。
//   1) ST43_PHASE=prep: 通信できる状態で起こし、接続先を足して閉じる(作業フォルダを残す)。
//   2) ST43_PHASE=offline: unshare -rn(ループバックだけのネットワークの名前空間)の中で同じ userData で起こす。最後に作業フォルダを消す。
import { expect, test } from '@playwright/test';
import { AppHandle } from '../support/app.ts';
import { observe, sleep, stLaunch } from './st-support.ts';

const phase = process.env['ST43_PHASE'];

test('ST-43 通信できない状態でも起動でき、設定の変更と接続先の管理ができる', async () => {
  test.skip(phase !== 'prep' && phase !== 'offline', 'ST43_PHASE が無い');
  if (phase === 'prep') {
    const app = await stLaunch('ST-43');
    await app.addInstance('https://pre.example.invalid', 'pre');
    await sleep(500);
    await app.close();
    observe('ST-43', { prep: true });
    return;
  }
  const ja = { LANGUAGE: 'ja_JP:ja', LANG: 'ja_JP.UTF-8', LC_ALL: 'ja_JP.UTF-8' };
  const app = new AppHandle({ caseId: 'ST-43', suite: 'st', extraArgs: ['--lang=ja'], extraEnv: ja });
  try {
    await app.launch();
    const r: Record<string, unknown> = {};
    r['started'] = await app.testId('instance-add').isVisible();
    r['instances'] = await app.page.locator('[data-testid=instance-row] .name').allInnerTexts();
    await app.testId('language').click();
    r['language'] = (await app.testId('language').innerText()).trim();
    await app.testId('language').click();
    const dark = await app.page.evaluate(() => document.documentElement.classList.contains('dark'));
    await app.testId('theme').click();
    r['themeToggled'] = (await app.page.evaluate(() => document.documentElement.classList.contains('dark'))) !== dark;
    await app.testId('point-budget').selectOption(String(4_000_000));
    r['budget'] = await app.testId('point-budget').inputValue();
    await app.testId('point-size').focus();
    await app.page.keyboard.press('ArrowRight');
    r['size'] = (await app.testId('point-size-value').innerText()).trim();
    const sp = (await app.testId('left-splitter').boundingBox())!;
    await app.page.mouse.move(sp.x + 2, sp.y + 200);
    await app.page.mouse.down();
    await app.page.mouse.move(sp.x + 22, sp.y + 200, { steps: 5 });
    await app.page.mouse.up();
    r['leftWidth'] = (await app.testId('left-panel').boundingBox())!.width;
    await app.addInstance('https://offline.example.invalid', 'offline');
    await app.selectInstance('offline');
    await app.testId('login-start').click();
    await app.testId('login-action-error').waitFor({ timeout: 60_000 });
    r['loginError'] = (await app.testId('login-action-error').innerText()).trim();
    r['backToLoggedOut'] = await app.testId('login-start').isVisible();
    await app.testId('instance-row').filter({ hasText: 'offline' }).getByTestId('instance-menu').click();
    await app.testId('instance-remove').click();
    await app.testId('dialog-remove').click();
    await expect(app.testId('instance-row')).toHaveCount(1);
    r['instancesAfterRemove'] = await app.page.locator('[data-testid=instance-row] .name').allInnerTexts();
    r['stillOperable'] = await app.testId('instance-add').isEnabled();
    observe('ST-43', { offline: r });
    expect(r['started']).toBe(true);
    expect(r['instances']).toEqual(['pre']);
    expect(r['language']).toBe('English');
    expect(r['themeToggled']).toBe(true);
    expect(r['budget']).toBe('4000000');
    expect(r['size']).toBe('3 px');
    expect(r['leftWidth']).toBe(300);
    expect(String(r['loginError'])).toContain('通信できません');
    expect(r['backToLoggedOut']).toBe(true);
    expect(r['instancesAfterRemove']).toEqual(['pre']);
  } finally {
    await app.cleanup();
  }
});
