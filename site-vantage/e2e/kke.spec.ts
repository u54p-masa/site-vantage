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
    await app.openSection('site');
    await expect(app.testId('site-info')).toContainText(account!.site);
    // 右ツールバーと右パネルの区画の見え方を残す(機能設計 §21。サイトの情報の区画を開いた画面)。
    await app.shot('right-toolbar');
    expect(await app.blocked()).toBe(0);
    expect(await app.findLeaks(kkeSecrets(account!))).toEqual([]);
  } finally {
    await app?.cleanup();
  }
});

// 実 IVION のパノラマの表示と 2D フロアマップの見本(機能設計 §20.4・§20.5、2026-11-04)。読み取りだけ。パスワードの環境変数が無ければ skip する。
// 画像の一覧が kke の形(scs_location・scs_orientation)で読め、地図に墨の画像・パノラマの印・視点の扇が出て、地図の印からパノラマへ入れることを見る。
// 写真と点群の向きのそろいは、同じ向きの写真と点群の画面(pano-y*.png・cloud-y*.png)を残して人が見比べる。
test('実 IVION のサイト RVCテスト２でパノラマへ入れ、地図に印が出る', async () => {
  test.setTimeout(10 * 60_000);
  const account = kkeAccount();
  test.skip(account === null, 'dev-site-vantage のパスワードの環境変数がありません');
  type Probe = {
    panoView(): { kind: string; stage: string | null; panos: number; look: { yaw: number; pitch: number; fov: number } | null } | null;
    floorMap(): { state: string; reason: string | null; floors: number; drawn: { maps: number; panos: { imageId: number; x: number; y: number }[]; camera: { x: number; y: number; outside: boolean } | null } | null } | null;
  };
  let app: AppHandle | null = null;
  try {
    app = await launchApp({ caseId: 'kke-pano-map', loopback: false });
    const a = app;
    const pano = () => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.panoView()!);
    const map = () => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.floorMap()!);
    await loginKke(a, account!);
    await a.openSite(account!.site);
    await expect.poll(() => a.drawnPoints(), { timeout: 300_000 }).toBeGreaterThan(0);
    await expect.poll(async () => (await pano()).panos, { message: '画像の一覧が読めない' }).toBeGreaterThan(0);
    await expect(a.testId('view-kind-pano')).toBeEnabled();
    await expect.poll(async () => (await map()).drawn?.maps ?? 0, { message: '地図の画像が描かれない' }).toBeGreaterThan(0);
    const m = await map();
    expect(m.reason).toBeNull();
    expect(m.drawn!.panos.length).toBeGreaterThan(0);
    expect(m.drawn!.camera).not.toBeNull();
    await a.shot('map');

    // 地図の真ん中あたりの印をクリックしてパノラマへ入る。
    const marks = m.drawn!.panos;
    const target = marks[Math.floor(marks.length / 2)]!;
    const box = (await a.testId('floor-map-canvas').boundingBox())!;
    await a.page.mouse.click(box.x + target.x, box.y + target.y);
    await expect.poll(async () => (await pano()).kind).toBe('pano');
    await expect.poll(async () => (await pano()).stage, { timeout: 180_000, message: '細かい写真に替わらない' }).toBe('fine');
    expect((await map()).drawn!.camera!.outside).toBe(false);

    // 水平の 2 つの向きで、写真と、Escape で戻った同じ視点の点群の画面を残す。
    const canvas = (await a.testId('view-canvas').boundingBox())!;
    for (const yaw of [0, 180]) {
      for (let k = 0; k < 3; k++) {
        const look = (await pano()).look!;
        const perPx = look.fov / canvas.height;
        const dyaw = ((yaw - look.yaw + 540) % 360) - 180;
        if (Math.abs(dyaw) < 0.5 && Math.abs(look.pitch) < 0.5) break;
        const x = canvas.x + canvas.width / 2;
        const y = canvas.y + canvas.height / 2;
        await a.page.mouse.move(x, y);
        await a.page.mouse.down();
        for (let i = 1; i <= 10; i++) await a.page.mouse.move(x + ((dyaw / perPx) * i) / 10, y + ((-look.pitch / perPx) * i) / 10);
        await a.page.mouse.up();
      }
      await a.shot(`pano-y${yaw}`);
      await a.page.keyboard.press('Escape');
      await expect.poll(async () => (await pano()).kind).toBe('cloud');
      await a.page.waitForTimeout(15_000);
      await a.shot(`cloud-y${yaw}`);
      await a.testId('view-kind-pano').click();
      await expect.poll(async () => (await pano()).stage, { timeout: 180_000 }).toBe('fine');
    }
    expect(await a.blocked()).toBe(0);
    expect(await a.findLeaks(kkeSecrets(account!))).toEqual([]);
  } finally {
    await app?.cleanup();
  }
});
