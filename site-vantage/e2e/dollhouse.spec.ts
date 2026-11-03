// ドールハウス表示の見本(機能設計 §11、詳細設計 §12)。偽 IVION の Alpha 現場(赤の D1・緑の D2 とも 16 m の箱で、根と子 8 個、子の z の下端は 0 か 8)に
// 階を 3 つ(1F 0〜4 m・2F 4〜8 m・3F 8〜12 m)持つ site_model を置き、通常 → ドールハウス → 高さのスライダー → 階の選択 → 通常と正常系だけを流す。
// 天井より上だけのノードは選ばない(詳細設計 §12.6)ので、天井を 8 m より下げると z が 8〜16 の子(データセットごとに 4 個 × 1,000 点)が表示点数から外れる。
// ケース全部の実装と結果の記録は試験実行者の担当。表示の状態はレンダラの試験の口(shared/test-probe.ts の dollhouse)で読む。
import { expect, test } from '@playwright/test';
import { FakeIvion } from './fake-ivion/server.ts';
import { type AppHandle, launchApp } from './support/app.ts';

interface ProbeDollhouse {
  readonly mode: string;
  readonly ceiling: number | null;
  readonly orbit: { readonly target: readonly number[]; readonly distance: number; readonly yaw: number; readonly pitch: number } | null;
  readonly floors: number;
}

/** 偽 IVION の既定の site_model は詳細設計 §12.2.1 の形(配列・children・scs_z_min)でないので、見本の階を置く。 */
const SITE_MODEL = [
  {
    name: 'Building A',
    children: [
      { name: '1F', scs_z_min: 0, scs_z_max: 4 },
      { name: '2F', scs_z_min: 4, scs_z_max: 8 },
      { name: '3F', scs_z_min: 8, scs_z_max: 12 },
    ],
  },
];
/** 全部のノードを描いたときと、z が 8〜16 の子を除いたときの表示点数。 */
const ALL = 18_000;
const LOWER = 10_000;

let fake: FakeIvion;
let app: AppHandle | null = null;

test.beforeEach(async () => {
  fake = await FakeIvion.start();
});

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
  await fake.stop();
});

function probeDollhouse(a: AppHandle): Promise<ProbeDollhouse | null> {
  return a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer?: { dollhouse(): ProbeDollhouse | null } }).__siteVantageTestRenderer?.dollhouse() ?? null);
}

/** 天井の高さが h(null は切らない)になり、読み込みが落ち着くまで待つ。 */
async function ceilingIs(a: AppHandle, h: number | null): Promise<void> {
  await expect.poll(async () => (await probeDollhouse(a))?.ceiling).toBe(h);
  await a.waitSettled();
}

test('ドールハウス(見本) 切り替えるとオービットになり、高さのスライダーと階の選択で天井より上のノードを外し、通常へ戻せる', async () => {
  app = await launchApp({ caseId: 'dollhouse-sample' });
  fake.setSiteModel(101, SITE_MODEL);
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Alpha 現場');
  await app.waitSettled();

  // 通常の表示: 一人称で天井は切らず、全部のノードを描く。階は site_model から 3 つ届く。
  await expect.poll(async () => (await probeDollhouse(app!))?.floors).toBe(3);
  expect(await probeDollhouse(app)).toMatchObject({ mode: 'normal', ceiling: null, orbit: null });
  await expect(app.testId('view-mode-normal')).toHaveAttribute('aria-pressed', 'true');
  await expect(app.testId('view-dollhouse')).toHaveCount(0);
  await expect(app.testId('dollhouse-floor')).toBeDisabled();
  await expect(app.testId('dollhouse-ceiling')).toBeDisabled();
  expect(await app.drawnPoints()).toBe(ALL);

  // ドールハウスへ: オービットになり、天井は既定(床の最も高い 3F の床 + 2.5 m = 10.5 m)。8 m より上なので全部描く。
  await app.testId('view-mode-dollhouse').click();
  await expect(app.testId('view-mode-dollhouse')).toHaveAttribute('aria-pressed', 'true');
  await ceilingIs(app, 10.5);
  const entered = (await probeDollhouse(app))!;
  expect(entered.mode).toBe('dollhouse');
  expect(entered.orbit).not.toBeNull();
  expect(entered.orbit!.pitch).toBeCloseTo(-35, 1);
  await expect(app.testId('view-dollhouse')).toContainText('10.5');
  await expect(app.testId('dollhouse-ceiling-value')).toContainText('10.5');
  await expect(app.testId('dollhouse-floor')).toBeEnabled();
  expect(await app.drawnPoints()).toBe(ALL);
  await app.shot('dollhouse');

  // スライダー: 段 i は z の下端 0 + 0.1 × i m。段 50 = 5.0 m へ下げると、z 8〜16 の子を外す。
  await app.testId('dollhouse-ceiling').fill('50');
  await ceilingIs(app, 5);
  await expect(app.testId('dollhouse-ceiling-value')).toContainText('5.0');
  await expect(app.testId('view-dollhouse')).toContainText('5.0');
  expect(await app.drawnPoints()).toBe(LOWER);
  await app.shot('slider-5m');
  // 右の端(最大の段)は「切らない」。
  const max = Number(await app.testId('dollhouse-ceiling').getAttribute('max'));
  await app.testId('dollhouse-ceiling').fill(String(max));
  await ceilingIs(app, null);
  await expect(app.testId('dollhouse-floor')).toHaveValue('none');
  expect(await app.drawnPoints()).toBe(ALL);

  // 階の選択: 天井はその階の床 + 2.5 m(上端が低ければ上端)。1F → 2.5 m で上の子を外し、3F → 10.5 m で戻る。
  await app.testId('dollhouse-floor').selectOption({ label: '1F' });
  await ceilingIs(app, 2.5);
  await expect(app.testId('dollhouse-ceiling-value')).toContainText('2.5');
  await expect(app.testId('dollhouse-ceiling')).toHaveValue('25');
  expect(await app.drawnPoints()).toBe(LOWER);
  await app.shot('floor-1f');
  await app.testId('dollhouse-floor').selectOption({ label: '2F' });
  await ceilingIs(app, 6.5);
  expect(await app.drawnPoints()).toBe(LOWER);
  await app.testId('dollhouse-floor').selectOption({ label: '3F' });
  await ceilingIs(app, 10.5);
  expect(await app.drawnPoints()).toBe(ALL);

  // 通常へ戻す: 一人称に戻り、天井を切らない。選んだ高さは覚えておく(次にドールハウスへ入ると 10.5 m)。
  await app.testId('view-mode-normal').click();
  await ceilingIs(app, null);
  expect(await probeDollhouse(app)).toMatchObject({ mode: 'normal', ceiling: null, orbit: null, floors: 3 });
  await expect(app.testId('view-dollhouse')).toHaveCount(0);
  await expect(app.testId('dollhouse-floor')).toBeDisabled();
  expect(await app.drawnPoints()).toBe(ALL);
  await app.shot('normal');
  expect(await app.findLeaks(fake.secrets())).toEqual([]);
});
