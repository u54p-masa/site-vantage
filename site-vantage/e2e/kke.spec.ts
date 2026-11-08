// 実 IVION kke のケースの見本(機能試験仕様 §2.4、FT-53)。承認画面を実際に通してログインする(support/kke.ts)。
// アカウントは docs/testing/test-environments.json の dev-site-vantage。パスワードの環境変数が無ければ skip する。読み取りだけ。
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import * as XLSX from 'xlsx';
import { type AppHandle, launchApp } from './support/app.ts';
import { chooseViewOp, closeDisplaySettings, openDisplayDetail } from './support/display.ts';
import { kkeAccount, kkeSecrets, loginKke } from './support/kke.ts';
import { decodePng } from './support/pixels.ts';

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
    await app.openLeftSection('site');
    await expect(app.testId('site-info')).toContainText(account!.site);
    // 右ツールバーと右パネルの区画の見え方を残す(機能設計 §21。サイトの情報の区画を開いた画面)。
    await app.shot('right-toolbar');
    expect(await app.blocked()).toBe(0);
    expect(await app.findLeaks(kkeSecrets(account!))).toEqual([]);
  } finally {
    await app?.cleanup();
  }
});

// 実 IVION の POIツールの見本(機能設計 §26、FT-1911)。読み取りだけ: 一覧・エクスポート(手元のファイル)・一括編集の権限の選択肢を見て、削除・配置・インポート・更新は押さない。
test('FT-1911 実 IVION のサイト RVCテスト２で POIツールに一覧が出て、エクスポートと一括編集の選択肢が読める', async () => {
  const account = kkeAccount();
  test.skip(account === null, 'dev-site-vantage のパスワードの環境変数がありません');
  let app: AppHandle | null = null;
  try {
    app = await launchApp({ caseId: 'FT-1911', loopback: false });
    await loginKke(app, account!);
    await app.openSite(account!.site);
    await app.openSection('poi');
    await expect.poll(() => app!.testId('poi-tool-row').count(), { timeout: 120_000 }).toBeGreaterThan(0);
    const shown = await app.testId('poi-tool-row').count();
    console.log(`[FT-1911] rows=${shown} head=${await app.testId('poi-tools-head').innerText()}`);
    await app.shot('poi-tools');
    // エクスポート(手元のファイルへ書くだけ)。
    const dir = join(app.workDir, 'files');
    mkdirSync(dir, { recursive: true });
    const out = join(dir, 'exported-pois.xlsx');
    await app.app.evaluate(({ dialog }, p) => {
      (dialog as unknown as Record<string, unknown>)['showSaveDialog'] = async () => ({ canceled: false, filePath: p });
    }, out);
    await app.testId('poi-export').click();
    await app.testId('poi-format-xlsx').click();
    await expect(app.testId('poi-tools-message')).toBeVisible();
    await expect.poll(() => existsSync(out)).toBe(true);
    const sheet = XLSX.read(readFileSync(out), { type: 'buffer' }).Sheets['ExportedPOIs']!;
    const exported = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1 });
    expect(exported.length - 1).toBe(shown);
    expect(String(exported[1]![9])).toContain(`${account!.url}/?site=`);
    // 一括編集: 権限の選択肢(GET groups・GET user)を読み、キャンセルで閉じる。
    await app.testId('poi-batch-edit').click();
    await expect.poll(() => app!.testId('poi-batch-bulk-view').locator('option').count(), { timeout: 60_000 }).toBeGreaterThan(1);
    console.log(`[FT-1911] groups=${JSON.stringify(await app.testId('poi-batch-bulk-view').locator('option').allInnerTexts())}`);
    await app.shot('poi-batch');
    await app.testId('poi-batch-cancel').click();
    expect(await app.blocked()).toBe(0);
    expect(await app.findLeaks(kkeSecrets(account!))).toEqual([]);
  } finally {
    await app?.cleanup();
  }
});

// 実 IVION の POI の表示の木の見本(機能設計 §33、FT-2003)。読み取りだけ。既定は印が無く、「すべて」で印が出ることを見る。
test('FT-2003 実 IVION のサイト RVCテスト２で表示の木が出て、すべてを入れると印が出る', async () => {
  const account = kkeAccount();
  test.skip(account === null, 'dev-site-vantage のパスワードの環境変数がありません');
  let app: AppHandle | null = null;
  try {
    app = await launchApp({ caseId: 'FT-2003', loopback: false });
    await loginKke(app, account!);
    await app.openSite(account!.site);
    await expect.poll(() => app!.drawnPoints(), { timeout: 300_000 }).toBeGreaterThan(0);
    await app.openLeftSection('poi');
    await expect(app.testId('poi-tree-all')).toBeVisible({ timeout: 120_000 });
    const groups = await app.testId('poi-tree-group').count();
    const head = await app.testId('poi-tree-head').innerText();
    console.log(`[FT-2003] groups=${groups} head=${head.replace(/\s+/g, ' ')}`);
    expect(groups).toBeGreaterThan(0);
    expect(head).toMatch(/表示 0 \/ [1-9]\d* 件|Showing 0 \/ [1-9]/);
    const markers = (): Promise<number> => app!.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer?: { poiMarkers(): unknown[] | null } }).__siteVantageTestRenderer?.poiMarkers()?.length ?? 0);
    expect(await markers()).toBe(0);
    await app.shot('poi-tree');
    await app.testId('poi-tree-select-all').click();
    await expect.poll(markers, { timeout: 60_000 }).toBeGreaterThan(0);
    console.log(`[FT-2003] markers=${await markers()} head=${(await app.testId('poi-tree-head').innerText()).replace(/\s+/g, ' ')}`);
    await app.page.waitForTimeout(5_000);
    await app.shot('poi-all');
    expect(await app.blocked()).toBe(0);
    expect(await app.findLeaks(kkeSecrets(account!))).toEqual([]);
  } finally {
    await app?.cleanup();
  }
});

// 実 IVION のパノラマの表示と 2D フロアマップの見本(機能設計 §20.4・§20.5、2026-11-04)。読み取りだけ。パスワードの環境変数が無ければ skip する。
// 画像の一覧が kke の形(scs_location・scs_orientation)で読め、地図に地図(カラーのタイルか墨)・パノラマの印・視点の扇が出て、地図の印で撮影位置へ動き、上部の切り替えでパノラマへ入れることを見る。
// 写真と点群の向きのそろいは、同じ向きの写真と点群の画面(pano-y*.png・cloud-y*.png)を残して人が見比べる。
test('実 IVION のサイト RVCテスト２でパノラマへ入れ、地図に印が出る', async () => {
  test.setTimeout(10 * 60_000);
  const account = kkeAccount();
  test.skip(account === null, 'dev-site-vantage のパスワードの環境変数がありません');
  type Probe = {
    panoView(): { kind: string; stage: string | null; panos: number; look: { yaw: number; pitch: number; fov: number } | null } | null;
    floorMap(): { state: string; reason: string | null; floors: number; drawn: { maps: number; tiles: number; panos: { imageId: number; x: number; y: number }[]; camera: { x: number; y: number; outside: boolean } | null } | null } | null;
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
    await expect.poll(async () => ((await map()).drawn?.maps ?? 0) + ((await map()).drawn?.tiles ?? 0), { message: '地図の画像が描かれない' }).toBeGreaterThan(0);
    const m = await map();
    expect(m.reason).toBeNull();
    expect(m.drawn!.panos.length).toBeGreaterThan(0);
    expect(m.drawn!.camera).not.toBeNull();
    await a.shot('map');

    // 地図の真ん中あたりの印をクリックすると点群のまま撮影位置へ動き(機能設計 §20.3.7)、上部の切り替えでそのパノラマへ入る。
    const marks = m.drawn!.panos;
    const target = marks[Math.floor(marks.length / 2)]!;
    const box = (await a.testId('floor-map-canvas').boundingBox())!;
    await a.page.mouse.click(box.x + target.x, box.y + target.y);
    await a.page.waitForTimeout(3_000);
    expect((await pano()).kind).toBe('cloud');
    await a.testId('view-kind-pano').click();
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

// 実 IVION のドールハウス・点の大きさの方式・背景色の見本(機能設計 §11.10・§2.5.2、2026-11-04)。読み取りだけ。パスワードの環境変数が無ければ skip する。
// 本物の点群は normal_oct16 を持つので、オービットで外から見てドールハウスにすると、裏側の点(手前の壁)が描かれなくなる。
// 同じ視点の通常・ドールハウス、固定・減衰、黒・白の背景の画面(kke-dollhouse の normal・dollhouse・fixed・attenuated・white)を残して人が見比べる。
test('実 IVION のサイト RVCテスト２でドールハウスにすると手前の壁が消え、減衰と背景色が効く', async () => {
  test.setTimeout(10 * 60_000);
  const account = kkeAccount();
  test.skip(account === null, 'dev-site-vantage のパスワードの環境変数がありません');
  type Dollhouse = { mode: string; camera: string; withNormals: number; backfacing: number; orbit: { yaw: number; pitch: number; distance: number } | null };
  let app: AppHandle | null = null;
  try {
    app = await launchApp({ caseId: 'kke-dollhouse', loopback: false });
    const a = app;
    const probe = () => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: { dollhouse(): Dollhouse } }).__siteVantageTestRenderer.dollhouse());
    const canvasPng = async () => decodePng(await a.testId('view-canvas').screenshot());
    await loginKke(a, account!);
    await a.openSite(account!.site);
    await expect.poll(() => a.drawnPoints(), { timeout: 300_000 }).toBeGreaterThan(0);
    // 表示の設定は帯の ▾ のポップオーバー(2026-11-07 に右パネルの表示の区画から移した)。canvas に重なるので、触るときだけ開いて閉じる。
    const inDisplay = async (f: () => Promise<void>): Promise<void> => { await openDisplayDetail(a.page); await f(); await closeDisplaySettings(a.page); };
    await inDisplay(async () => { await expect(a.testId('point-size-mode')).toHaveValue('attenuated'); });
    // 外から斜めに見下ろし、読み込みが落ち着くまで待つ(オービットは帯の「視点の操作」のパネルの中。2026-11-07 に移した)。
    await chooseViewOp(a.page, 'view-orbit');
    await expect.poll(async () => (await probe()).camera).toBe('orbit');
    // 印を隠し、部屋の壁が画面を占めるまで寄る(ホイールで注視点の近くへ)。
    // POI の印は既定で出ない(機能設計 §33.6)。印のトグルは帯にある。
    if ((await a.testId('pano-markers-toggle').getAttribute('aria-pressed')) === 'true') await a.testId('pano-markers-toggle').click();
    const box = (await a.testId('view-canvas').boundingBox())!;
    await a.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    for (let i = 0; i < 6; i++) await a.page.mouse.wheel(0, -200);
    await a.page.waitForTimeout(45_000);
    const normal = await probe();
    console.log(`kke-dollhouse: 法線つき ${normal.withNormals} 点・今の視点で裏側 ${normal.backfacing} 点`);
    expect(normal.withNormals).toBeGreaterThan(0);
    expect(normal.backfacing).toBeGreaterThan(0);
    await a.shot('normal');
    const before = await canvasPng();

    await inDisplay(async () => { await a.testId('view-dollhouse-toggle').click(); });
    await expect.poll(async () => (await probe()).mode).toBe('dollhouse');
    await a.page.waitForTimeout(3_000);
    expect((await probe()).orbit).toEqual(normal.orbit);
    await a.shot('dollhouse');
    const after = await canvasPng();
    // 中央の半分で画素の替わった割合(裏側の点が消えた分)。
    let changed = 0;
    let all = 0;
    for (let y = Math.floor(before.height / 4); y < (before.height * 3) / 4; y++) for (let x = Math.floor(before.width / 4); x < (before.width * 3) / 4; x++) {
      const o = (y * before.width + x) * 3;
      all++;
      if (Math.abs(before.rgb[o]! - after.rgb[o]!) + Math.abs(before.rgb[o + 1]! - after.rgb[o + 1]!) + Math.abs(before.rgb[o + 2]! - after.rgb[o + 2]!) > 30) changed++;
    }
    console.log(`kke-dollhouse: 中央の半分で替わった画素 ${((changed / all) * 100).toFixed(1)}%`);
    expect(changed / all).toBeGreaterThan(0.02);

    // 点の大きさ: 同じ視点で固定と減衰。背景: 白。
    await inDisplay(async () => { await a.testId('view-dollhouse-toggle').click(); });
    await a.shot('attenuated');
    await inDisplay(async () => { await a.testId('point-size-mode').selectOption('fixed'); });
    await a.page.waitForTimeout(2_000);
    await a.shot('fixed');
    await inDisplay(async () => { await a.testId('point-size-mode').selectOption('attenuated'); });
    // 黒と白の背景で、パノラマの円盤・POI・地図の区画が読めるかを人が見る(印を出し直す)。
    await a.showAllPois();
    if ((await a.testId('pano-markers-toggle').getAttribute('aria-pressed')) !== 'true') await a.testId('pano-markers-toggle').click();
    await a.page.waitForTimeout(2_000);
    await a.shot('black-markers');
    await inDisplay(async () => { await a.testId('view-dollhouse-toggle').click(); });
    await a.page.waitForTimeout(2_000);
    await a.shot('black-dollhouse-markers');
    await inDisplay(async () => { await a.testId('view-dollhouse-toggle').click(); });
    await inDisplay(async () => { await a.testId('background-preset-white').click(); });
    await a.page.waitForTimeout(2_000);
    await a.shot('white');
    await inDisplay(async () => { await a.testId('view-dollhouse-toggle').click(); });
    await a.page.waitForTimeout(2_000);
    await a.shot('white-dollhouse');
    await inDisplay(async () => { await a.testId('view-dollhouse-toggle').click(); });
    await inDisplay(async () => { await a.testId('background-reset').click(); });
    expect(await a.blocked()).toBe(0);
    expect(await a.findLeaks(kkeSecrets(account!))).toEqual([]);
  } finally {
    await app?.cleanup();
  }
});

// 実 IVION のカラーの地図と印の見本(FT-1513。機能設計 §20.5.5・§20.5.8、2026-11-04)。読み取りだけ。パスワードの環境変数が無ければ skip する。
// 地図の区画(中央パネルの下)に 10FL のカラーのタイルとパノラマの印が描かれ、3D 表示に床の円盤の印が出ることを見て、画面を残す。
const KKE_SHOTS = '/tmp/claude-1000/-workspace/2e2aede7-c9e4-4e9d-b459-0623f48c1d55/scratchpad/maptiles';
// 地図の階の選びはカラーの地図を持つ階だけ(FT-1514。機能設計 §20.5.2、2026-11-05)。RVCテストサイトのサイトのモデルにだけ在る「◇▽ビル / 1FL」は出ない。読み取りだけ。
test('FT-1514 実 IVION のサイト RVCテストサイトで、地図の階の選びにカラーの地図を持つ階だけが出る', async () => {
  test.setTimeout(10 * 60_000);
  const account = kkeAccount();
  test.skip(account === null, 'dev-site-vantage のパスワードの環境変数がありません');
  let app: AppHandle | null = null;
  try {
    app = await launchApp({ caseId: 'FT-1514', loopback: false });
    const a = app;
    await loginKke(a, account!);
    await a.openSite('RVCテストサイト');
    await expect.poll(() => a.drawnPoints(), { timeout: 300_000 }).toBeGreaterThan(0);
    await expect(a.testId('floor-map-floor')).toBeVisible({ timeout: 120_000 });
    const options = () => a.testId('floor-map-floor').locator('option').allTextContents();
    await expect.poll(options, { timeout: 120_000, message: 'カラーの地図の一覧が届いて階が 2 つに縮まない' }).toHaveLength(3);
    const floors = (await options()).slice(1);
    console.log(`[FT-1514] floors=${JSON.stringify(floors)}`);
    // 残る階が 1 つの建物だけになると、札は建物名を省く(floorLabel)。
    expect(floors.map((t) => t.replace(/^〇〇事務所 \/ /, ''))).toEqual(['B1F', '1FL']);
    expect(floors.some((t) => t.includes('◇▽ビル'))).toBe(false);
    expect(await a.blocked()).toBe(0);
    expect(await a.findLeaks(kkeSecrets(account!))).toEqual([]);
  } finally {
    await app?.cleanup();
  }
});

test('FT-1513 実 IVION のサイト RVCテスト２でカラーの地図のタイルと印が描かれる', async () => {
  test.setTimeout(10 * 60_000);
  const account = kkeAccount();
  test.skip(account === null, 'dev-site-vantage のパスワードの環境変数がありません');
  type Probe = {
    panoView(): { panos: number; markers: { imageId: number; x: number; y: number; r: number }[]; hover: number | null; decor: boolean } | null;
    floorMap(): { reason: string | null; floor: number | null; drawn: { maps: number; tiles: number; hidden: number; panos: { imageId: number; x: number; y: number; r: number }[] } | null } | null;
  };
  let app: AppHandle | null = null;
  try {
    app = await launchApp({ caseId: 'kke-map-tiles', loopback: false });
    const a = app;
    const pano = () => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.panoView()!);
    const map = () => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.floorMap()!);
    await loginKke(a, account!);
    await a.openSite(account!.site);
    await expect.poll(() => a.drawnPoints(), { timeout: 300_000 }).toBeGreaterThan(0);
    await expect.poll(async () => (await pano()).panos, { message: '画像の一覧が読めない' }).toBeGreaterThan(0);
    await expect.poll(async () => (await map()).drawn?.tiles ?? 0, { timeout: 180_000, message: 'カラーの地図のタイルが描かれない' }).toBeGreaterThan(0);
    await a.page.waitForTimeout(20_000);
    const m = await map();
    console.log(`kke-map-tiles: floor ${m.floor} tiles ${m.drawn!.tiles} maps ${m.drawn!.maps} panos ${m.drawn!.panos.length} hidden ${m.drawn!.hidden}`);
    expect(m.reason).toBeNull();
    expect(m.drawn!.panos.length).toBeGreaterThan(0);
    const discs = (await pano()).markers;
    expect(discs.length).toBeGreaterThan(0);
    mkdirSync(KKE_SHOTS, { recursive: true });
    await a.page.screenshot({ path: join(KKE_SHOTS, 'kke-split-overview.png') });
    await a.testId('floor-map-canvas').screenshot({ path: join(KKE_SHOTS, 'kke-map-tiles.png') });
    // 地図の真ん中で拡大して、細かい段のタイルと間引かれない印を見る。
    const box = (await a.testId('floor-map-canvas').boundingBox())!;
    const mid = m.drawn!.panos[Math.floor(m.drawn!.panos.length / 2)]!;
    await a.page.mouse.move(box.x + mid.x, box.y + mid.y);
    for (let i = 0; i < 6; i++) await a.page.mouse.wheel(0, -300);
    await a.page.waitForTimeout(8_000);
    await a.testId('floor-map-canvas').screenshot({ path: join(KKE_SHOTS, 'kke-map-tiles-zoom.png') });
    // 3D 表示の床の円盤のホバー(球・カメラのアイコン・垂線)。画面の中で最も大きい円盤に載せる。
    const view = (await a.testId('view-canvas').boundingBox())!;
    const inView = (await pano()).markers.filter((d) => d.x > 0 && d.y > 0 && d.x < view.width && d.y < view.height).sort((p, q) => q.r - p.r);
    if (inView[0] !== undefined) {
      await a.page.mouse.move(view.x + inView[0].x, view.y + inView[0].y);
      await expect.poll(async () => (await pano()).hover).toBe(inView[0].imageId);
      expect((await pano()).decor).toBe(true);
    }
    await a.page.screenshot({ path: join(KKE_SHOTS, 'kke-3d-discs.png') });
    expect(await a.blocked()).toBe(0);
    expect(await a.findLeaks(kkeSecrets(account!))).toEqual([]);
  } finally {
    await app?.cleanup();
  }
});

// 実 IVION で地図の最初の絵が出るまでの時間を測る(機能設計 §37.2、FT-2401。AC-1082 は 8 秒未満)。サイトの行を押した時から、地図の区画にタイルが 1 枚でも描かれるまでと、
// 見えているタイルが全部自分の画像で描かれる(祖先の代わりが無くなる)までを、renderer の中で 50 ms ごとに見て記録する。読み取りだけ。
test('FT-2401 実 IVION のサイト RVCテスト２で地図の最初のタイルが早く出る', async () => {
  test.setTimeout(10 * 60_000);
  const account = kkeAccount();
  test.skip(account === null, 'dev-site-vantage のパスワードの環境変数がありません');
  let app: AppHandle | null = null;
  try {
    app = await launchApp({ caseId: 'FT-2401', loopback: false });
    const a = app;
    await loginKke(a, account!);
    await a.openLeftSection('site');
    await a.page.evaluate(() => {
      type Probe = { floorMap(): { state: string; drawn: { tiles: number; maps: number; pending?: number } | null } | null };
      const g = globalThis as unknown as { __siteVantageTestRenderer: Probe; __mapTimes: Record<string, number> };
      const t0 = performance.now();
      const times: Record<string, number> = {};
      g.__mapTimes = times;
      const timer = setInterval(() => {
        const m = g.__siteVantageTestRenderer.floorMap();
        const t = Math.round(performance.now() - t0);
        if (m === null) return;
        if (m.state === 'ready' && times['ready'] === undefined) times['ready'] = t;
        const d = m.drawn;
        if (d !== null && d.maps > 0 && times['gridmap'] === undefined) times['gridmap'] = t;
        if (d !== null && d.tiles > 0 && times['first'] === undefined) times['first'] = t;
        if (d !== null && d.tiles > 0 && (d.pending ?? 0) === 0 && times['full'] === undefined) times['full'] = t;
        if (times['full'] !== undefined) clearInterval(timer);
      }, 50);
    });
    await a.siteItem(account!.site).getByTestId('site-open').click();
    const times = () => a.page.evaluate(() => (globalThis as unknown as { __mapTimes: Record<string, number> }).__mapTimes);
    await expect.poll(async () => (await times())['full'] ?? null, { timeout: 300_000, intervals: [500], message: '地図のタイルが出そろわない' }).not.toBeNull();
    const t = await times();
    const points = await a.drawnPoints();
    console.log(`FT-2401 map times(ms from site click): ${JSON.stringify(t)} points ${points}`);
    expect(t['first']).toBeLessThan(8_000);
    expect(await a.blocked()).toBe(0);
    expect(await a.findLeaks(kkeSecrets(account!))).toEqual([]);
  } finally {
    await app?.cleanup();
  }
});

// 実 IVION の奥行きの画像と印の遮蔽の見本(FT-2208。機能設計 §20.5.12、2026-11-05)。読み取りだけ。パスワードの環境変数が無ければ skip する。
// 遮蔽 ON でパノラマへ入り、今のパノラマの .nvr の奥行きの段が届いて奥行きの球を描き、壁の向こうの印の画素が描かれない(画素ごとに隠れる)ことを、
// 画面の中の円盤の中心の画素が透明の数と画面で残す。
test('FT-2208 実 IVION のサイト RVCテスト２で、パノラマの奥行きの画像が届き、遮蔽 ON で壁の向こうの印の画素が描かれず、点群の表示でも点群の深度で隠してホバーで点群を描き直さない', async () => {
  test.setTimeout(10 * 60_000);
  const account = kkeAccount();
  test.skip(account === null, 'dev-site-vantage のパスワードの環境変数がありません');
  type Probe = { panoView(): { kind: string; currentId: number | null; shown: number[]; occluded: number[]; depthImageId: number | null; depthSphere: boolean; cloudDepth: boolean; hover: number | null; hoverTimes: number[][]; renderTimes: number[]; markers: { imageId: number; x: number; y: number }[] } | null };
  let app: AppHandle | null = null;
  try {
    app = await launchApp({ caseId: 'FT-2208', loopback: false });
    const a = app;
    const pano = () => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.panoView()!);
    /** 画面の中の円盤の中心の、印の重ねの不透明度が 0 の数と、画面の中の円盤の数。 */
    const hiddenCenters = () =>
      a.page.evaluate(async () => {
        const p = (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.panoView()!;
        const c = document.querySelector<HTMLCanvasElement>('[data-testid="mark-canvas"]')!;
        const r = c.getBoundingClientRect();
        const inside = p.markers.filter((m) => m.x >= 1 && m.y >= 1 && m.x < r.width - 1 && m.y < r.height - 1);
        const img = new Image();
        img.src = c.toDataURL('image/png');
        await img.decode();
        const k = c.width / r.width;
        const ctx = document.createElement('canvas').getContext('2d')!;
        ctx.canvas.width = c.width;
        ctx.canvas.height = c.height;
        ctx.drawImage(img, 0, 0);
        const hidden = inside.filter((m) => ctx.getImageData(Math.round(m.x * k), Math.round(m.y * k), 1, 1).data[3] === 0).length;
        return { hidden, inside: inside.length };
      });
    await loginKke(a, account!);
    await a.openSite(account!.site);
    await expect.poll(() => a.drawnPoints(), { timeout: 300_000 }).toBeGreaterThan(0);
    // 遮蔽は 3D 表示の帯の pano-markers-occlusion(印のトグルが ON のときだけ押せる。状態は aria-pressed。2026-11-07 に右パネルの表示の区画から移した)。
    await expect(a.testId('pano-markers-toggle')).toHaveAttribute('aria-pressed', 'true');
    const occlusion = a.testId('pano-markers-occlusion');
    await expect(occlusion).toBeEnabled();
    if ((await occlusion.getAttribute('aria-pressed')) !== 'true') await occlusion.click();
    await expect(occlusion).toHaveAttribute('aria-pressed', 'true');
    await expect(a.testId('view-kind-pano')).toBeEnabled();
    await a.testId('view-kind-pano').click();
    await expect.poll(async () => (await pano()).kind).toBe('pano');
    await expect.poll(async () => { const p = await pano(); return p.depthImageId !== null && p.depthImageId === p.currentId; }, { timeout: 180_000, message: '奥行きの画像が届かない' }).toBe(true);
    await expect.poll(async () => (await pano()).depthSphere, { message: '奥行きの球を描かない' }).toBe(true);
    await a.page.waitForTimeout(3_000);
    const p = await pano();
    const on = await hiddenCenters();
    console.log(`FT-2208 ON: パノラマ ${p.currentId}・出した印 ${p.shown.length}・画面の中の円盤 ${on.inside}・中心が透明 ${on.hidden}`);
    expect(p.occluded).toEqual([]);
    expect(on.hidden, '壁の向こうの印の画素が 1 つも隠れない').toBeGreaterThan(0);
    await a.shot('pano-occlusion-on');
    await occlusion.click();
    await expect(occlusion).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(async () => (await pano()).depthSphere).toBe(false);
    await a.page.waitForTimeout(1_000);
    const off = await hiddenCenters();
    console.log(`FT-2208 OFF: 画面の中の円盤 ${off.inside}・中心が透明 ${off.hidden}`);
    expect(off.hidden).toBeLessThan(on.hidden);
    await a.shot('pano-occlusion-off');
    // 点群の表示: 遮蔽 ON で点群の深度で隠し、ホバーでは点群を描き直さない(renderTimes が増えない)。
    await occlusion.click();
    await expect(occlusion).toHaveAttribute('aria-pressed', 'true');
    await a.testId('view-kind-cloud').click();
    await expect.poll(async () => (await pano()).kind).toBe('cloud');
    await expect.poll(async () => (await pano()).cloudDepth, { message: '点群の深度で隠さない' }).toBe(true);
    await a.waitSettled();
    await a.page.waitForTimeout(2_000);
    const c = await pano();
    expect(c.occluded).toEqual([]);
    await a.shot('cloud-occlusion-on');
    const view = (await a.testId('view-canvas').boundingBox())!;
    const target = c.markers.find((m) => m.x > 20 && m.y > 20 && m.x < view.width - 20 && m.y < view.height - 20);
    if (target !== undefined) {
      // 読み込みの描き直しが止まるまで待つ(1.5 秒の間に描いた回数が変わらない)。
      let last = -1;
      await expect
        .poll(async () => {
          const n = (await pano()).renderTimes.length;
          const same = n === last;
          last = n;
          return same;
        }, { timeout: 120_000, intervals: [1_500] })
        .toBe(true);
      const renders = (await pano()).renderTimes.length;
      const hovers = c.hoverTimes.length;
      await a.page.mouse.move(view.x + target.x, view.y + target.y);
      await expect.poll(async () => (await pano()).hoverTimes.length, { message: 'ホバーが変わらない' }).toBeGreaterThan(hovers);
      await a.page.waitForTimeout(500);
      const h = await pano();
      console.log(`FT-2208 cloud: 描いた回数 ${renders} → ${h.renderTimes.length}・ホバーの遅れ ${JSON.stringify(h.hoverTimes.at(-1)?.map((v) => Math.round(v)))} ms`);
      expect(h.renderTimes.length, 'ホバーで点群を描き直した').toBe(renders);
      await a.shot('cloud-occlusion-hover');
    } else console.log('FT-2208 cloud: 画面の中に印が無い');
    expect(await a.blocked()).toBe(0);
    expect(await a.findLeaks(kkeSecrets(account!))).toEqual([]);
  } finally {
    await app?.cleanup();
  }
});

// 実 IVION の 2D フロアマップの POI の見本(機能設計 §41、FT-2703)。読み取りだけ。「すべて」を入れると地図にその階の POI が出て、階を替えると替わることを見る。
test('FT-2703 実 IVION のサイト RVCテスト２で、すべてを入れると地図にその階の POI が出て、階を替えると替わる', async () => {
  test.setTimeout(10 * 60_000);
  const account = kkeAccount();
  test.skip(account === null, 'dev-site-vantage のパスワードの環境変数がありません');
  type Drawn = { pois: { id: number; icon: boolean }[] };
  type Probe = { floorMap(): { floor: number | null; floors: number; drawn: Drawn | null } | null };
  let app: AppHandle | null = null;
  try {
    app = await launchApp({ caseId: 'FT-2703', loopback: false });
    await loginKke(app, account!);
    await app.openSite(account!.site);
    await expect.poll(() => app!.drawnPoints(), { timeout: 300_000 }).toBeGreaterThan(0);
    const probe = () => app!.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.floorMap());
    await expect.poll(async () => (await probe())?.floors ?? 0, { timeout: 120_000 }).toBeGreaterThan(1);
    await app.openLeftSection('poi');
    await expect(app.testId('poi-tree-all')).toBeVisible({ timeout: 120_000 });
    await app.testId('poi-tree-select-all').click();
    await expect.poll(async () => (await probe())?.drawn?.pois.length ?? 0, { timeout: 60_000 }).toBeGreaterThan(0);
    await app.page.waitForTimeout(5_000);
    const first = (await probe())!;
    const firstIds = first.drawn!.pois.map((p) => p.id);
    console.log(`[FT-2703] floor=${first.floor} pois=${firstIds.length} icons=${first.drawn!.pois.filter((p) => p.icon).length}`);
    await app.shot('map-poi-first');
    // 別の階を選ぶ(選びの値は階の番号)。
    const other = first.floor === 0 ? 1 : 0;
    await app.testId('floor-map-floor').selectOption(String(other));
    await expect.poll(async () => (await probe())?.floor, { timeout: 30_000 }).toBe(other);
    await app.page.waitForTimeout(3_000);
    const second = (await probe())!;
    const secondIds = second.drawn!.pois.map((p) => p.id);
    console.log(`[FT-2703] floor=${second.floor} pois=${secondIds.length}`);
    await app.shot('map-poi-other');
    expect(secondIds.some((id) => firstIds.includes(id)), '別の階に初めの階の POI が出ている').toBe(false);
    expect(secondIds.join(',')).not.toBe(firstIds.join(','));
    expect(await app.blocked()).toBe(0);
    expect(await app.findLeaks(kkeSecrets(account!))).toEqual([]);
  } finally {
    await app?.cleanup();
  }
});

// 実 IVION の点群の表示の設定の見本(FT-3004。機能設計 §47、2026-11-05)。読み取りだけ。パスワードの環境変数が無ければ skip する。
// 点の色・エッジの強調・点の透明度を替えると、点の画素の色が替わることを見て、画面を残す(kke-cloud-settings の rgb・dataset・edl・transparency-50)。
test('FT-3004 実 IVION のサイト RVCテスト２で点の色・エッジの強調・点の透明度を替えると描画が変わる', async () => {
  test.setTimeout(10 * 60_000);
  const account = kkeAccount();
  test.skip(account === null, 'dev-site-vantage のパスワードの環境変数がありません');
  type Probe = { colorMode: string; datasetColors: unknown[]; opacity: number; edl: boolean };
  let app: AppHandle | null = null;
  try {
    app = await launchApp({ caseId: 'kke-cloud-settings', loopback: false });
    const a = app;
    const probe = () => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: { cloudDisplay(): Probe } }).__siteVantageTestRenderer.cloudDisplay());
    const png = async () => decodePng(await a.testId('view-canvas').screenshot());
    const changed = (x: { width: number; height: number; rgb: Uint8Array }, y: { rgb: Uint8Array }): number => {
      // 元の画面の点の画素(地の黒でない画素)のうち、色が 30 より替わった割合(点群は画面の一部にしか出ないため)。
      let n = 0;
      let points = 0;
      for (let i = 0; i < x.width * x.height; i++) {
        if (x.rgb[i * 3]! + x.rgb[i * 3 + 1]! + x.rgb[i * 3 + 2]! <= 60) continue;
        points++;
        if (Math.abs(x.rgb[i * 3]! - y.rgb[i * 3]!) + Math.abs(x.rgb[i * 3 + 1]! - y.rgb[i * 3 + 1]!) + Math.abs(x.rgb[i * 3 + 2]! - y.rgb[i * 3 + 2]!) > 30) n++;
      }
      return points === 0 ? 0 : n / points;
    };
    await loginKke(a, account!);
    await a.openSite(account!.site);
    await expect.poll(() => a.drawnPoints(), { timeout: 300_000 }).toBeGreaterThan(0);
    await a.page.waitForTimeout(45_000);
    // 表示の設定は帯の ▾ のポップオーバー(2026-11-07 に移した)。canvas に重なるので、値を変えるときだけ開いて閉じる。
    const inDisplay = async (f: () => Promise<void>): Promise<void> => { await openDisplayDetail(a.page); await f(); await closeDisplaySettings(a.page); };
    await a.shot('rgb');
    const base = await png();
    await inDisplay(async () => { await a.testId('point-color-mode').selectOption('dataset'); });
    await expect.poll(async () => (await probe()).colorMode).toBe('dataset');
    await a.page.waitForTimeout(2_000);
    const ds = await png();
    await a.shot('dataset');
    const p = await probe();
    console.log(`kke-cloud-settings: データセットの色 ${p.datasetColors.length} 個・替わった画素 ${(changed(base, ds) * 100).toFixed(1)}%`);
    expect(p.datasetColors.length).toBeGreaterThan(0);
    expect(changed(base, ds)).toBeGreaterThan(0.15);
    await inDisplay(async () => { await a.testId('point-color-mode').selectOption('rgb'); await a.testId('cloud-edl').check(); });
    await expect.poll(async () => (await probe()).edl).toBe(true);
    await a.page.waitForTimeout(2_000);
    const edl = await png();
    await a.shot('edl');
    console.log(`kke-cloud-settings: エッジの強調で替わった画素 ${(changed(base, edl) * 100).toFixed(1)}%`);
    expect(changed(base, edl)).toBeGreaterThan(0.05);
    await inDisplay(async () => { await a.testId('cloud-edl').uncheck(); await a.testId('point-transparency-input').fill('50'); await a.testId('point-transparency-input').press('Tab'); });
    await expect.poll(async () => (await probe()).opacity).toBe(0.5);
    await a.page.waitForTimeout(2_000);
    const tp = await png();
    await a.shot('transparency-50');
    console.log(`kke-cloud-settings: 透明度 50 で替わった画素 ${(changed(base, tp) * 100).toFixed(1)}%`);
    expect(changed(base, tp)).toBeGreaterThan(0.05);
    await inDisplay(async () => { await a.testId('point-transparency-input').fill('0'); await a.testId('point-transparency-input').press('Tab'); });
    expect(await a.blocked()).toBe(0);
    expect(await a.findLeaks(kkeSecrets(account!))).toEqual([]);
  } finally {
    await app?.cleanup();
  }
});

// 実 IVION のサイトごとのダウンロードの見本(機能設計 §49、FT-3103、2026-11-06 の不具合の確認)。読み取りだけ。パスワードの環境変数が無ければ skip する。
// kke のアップロードした POI のアイコン(poi/image/…)は HEAD に 403 を返すので、GET の大きさで取ってダウンロードが完了で終わることを見る。
test('FT-3103 実 IVION のサイト RVCテスト２を行のメニューからダウンロードすると完了で終わる', async () => {
  test.setTimeout(30 * 60_000);
  const account = kkeAccount();
  test.skip(account === null, 'dev-site-vantage のパスワードの環境変数がありません');
  let app: AppHandle | null = null;
  try {
    app = await launchApp({ caseId: 'FT-3103', loopback: false });
    await loginKke(app, account!);
    const item = app.page.locator('li.item', { has: app.page.getByTestId('site-row').filter({ hasText: account!.site }) });
    await item.click({ button: 'right' });
    await item.getByTestId('site-download-download').click();
    const badge = item.getByTestId('site-download');
    const started = Date.now();
    await expect.poll(async () => badge.getAttribute('data-state'), { timeout: 25 * 60_000, intervals: [2_000] }).toMatch(/^(done|diff|stopped|shortage)$/);
    const state = await badge.getAttribute('data-state');
    const title = (await badge.getAttribute('title')) ?? '';
    const stats = await app.app.evaluate(() => (globalThis as unknown as { __siteVantageTest: { cacheStats(): Record<'cloud' | 'pano', { writes: number; usedBytes: number }> } }).__siteVantageTest.cacheStats());
    console.log(`[FT-3103] state=${state} ${Math.round((Date.now() - started) / 1000)}s badge=${(await badge.innerText()).replace(/\s+/g, ' ')} title=${title} cloud=${stats.cloud.writes}件/${stats.cloud.usedBytes}B pano=${stats.pano.writes}件/${stats.pano.usedBytes}B`);
    expect(state).toBe('done');
    expect(stats.pano.writes).toBeGreaterThan(0);
    await app.shot('download-done');
    expect(await app.blocked()).toBe(0);
    expect(await app.findLeaks(kkeSecrets(account!))).toEqual([]);
  } finally {
    await app?.cleanup();
  }
});
