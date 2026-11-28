// 簡易物理の節の見た目(機能試験 FT-4885、test-functional/model-physics.yml。共通の手順は test-functional.md §2.19)。
// 節は既定で畳み、畳んでいても入切を押せる。本文に「下に落とす」の押せない ON のスイッチと「詳細設定」を持ち、詳細設定の入切 4 つは左にラベル・右にスイッチの行。
// 判定の行の「当たっています」はライト・ダークとも文字と地のコントラスト比 4.5 以上。
import { expect, test } from '@playwright/test';
import { DOLLHOUSE_SITE_ID, DOLLHOUSE_SITE_NAME, dollhouseRoomSite } from './fake-ivion/dollhouse-room.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { type AppHandle, launchApp } from './support/app.ts';
import { type PhysicsSite, judgeJ, openPhysicsSection, openPhysicsSettings, openPhysicsSite, placeShape, pressMove, setMoveStep, statusOf, waitReady } from './physics-helpers.ts';

const ROOM: PhysicsSite = { name: DOLLHOUSE_SITE_NAME, id: DOLLHOUSE_SITE_ID };

let fake: FakeIvion;
let app: AppHandle | null = null;

test.beforeEach(async () => {
  fake = await FakeIvion.start({ extraSites: [dollhouseRoomSite()] });
});

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
  await fake.stop();
});

/** 要素の文字の色と地の色(地は親をたどって最初の不透明な色)を sRGB の 0〜255 で読む。canvas に塗って読むので color-mix の値もそのまま比べられる。 */
async function colorsOf(a: AppHandle, testId: string): Promise<{ fg: number[]; bg: number[]; weight: number; shadow: string }> {
  return a.testId(testId).evaluate((el) => {
    const c = document.createElement('canvas');
    c.width = 1;
    c.height = 1;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    const rgba = (color: string): number[] => {
      g.clearRect(0, 0, 1, 1);
      g.fillStyle = '#000';
      g.fillStyle = color;
      g.fillRect(0, 0, 1, 1);
      return [...g.getImageData(0, 0, 1, 1).data];
    };
    const st = getComputedStyle(el);
    let bg = rgba(st.backgroundColor);
    for (let p: Element | null = el.parentElement; bg[3]! < 255 && p !== null; p = p.parentElement) bg = rgba(getComputedStyle(p).backgroundColor);
    return { fg: rgba(st.color).slice(0, 3), bg: bg.slice(0, 3), weight: Number(st.fontWeight), shadow: st.boxShadow };
  });
}

/** WCAG の相対輝度によるコントラスト比。 */
function contrast(a: readonly number[], b: readonly number[]): number {
  const lum = (c: readonly number[]): number => {
    const [r, g, bl] = c.map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

test('FT-4885 簡易物理の節は既定で畳み、畳んでいても入切を押せ、本文に「下に落とす」の押せない ON のスイッチと「詳細設定」、詳細設定の入切 4 つは左にラベル・右にスイッチの行で、当たりの判定の行はライト・ダークとも読める', async () => {
  test.setTimeout(8 * 60_000);
  app = await launchApp({ caseId: 'FT-4885' });
  const a = app;
  await openPhysicsSite(a, fake, ROOM, undefined, { enable: false, open: false });
  console.log(`FT-4885 renderer=${await a.webglRenderer()}`);

  // 1 段目: 既定で畳み、題と入切だけが見える。畳んだまま入れると構築が始まり、開くと構築済み。
  const collapse = a.testId('model-physics-collapse');
  await expect(collapse).toHaveAttribute('aria-expanded', 'false');
  await expect(collapse).toContainText('簡易物理');
  for (const id of ['model-physics-status', 'model-physics-rebuild', 'model-physics-drop-down', 'model-physics-settings', 'model-physics-judgement']) await expect(a.testId(id), id).toHaveCount(0);
  await expect(a.testId('model-physics-toggle')).toBeVisible();
  await expect(a.testId('model-physics-toggle')).not.toBeChecked();
  await a.testId('model-physics-toggle').check();
  await expect(a.testId('model-physics-toggle')).toBeChecked();
  await expect(collapse).toHaveAttribute('aria-expanded', 'false');
  await a.shot('ft4885-collapsed');
  await collapse.click();
  await expect(collapse).toHaveAttribute('aria-expanded', 'true');
  const n = await waitReady(a, 60_000);
  console.log(`FT-4885 構築済み ${n} 点 ${JSON.stringify(await statusOf(a))}`);

  // 2 段目: 「下に落とす」は ON で押せない switch。「詳細設定」は既定で畳み、開くと入切 4 つが左にラベル・右にスイッチの行。
  const drop = a.testId('model-physics-drop-down');
  await expect(drop).toHaveAttribute('role', 'switch');
  await expect(drop).toBeChecked();
  await expect(drop).toBeDisabled();
  await expect(drop).toHaveAttribute('aria-disabled', 'true');
  await expect(a.page.getByRole('switch', { name: '下に落とす' })).toHaveCount(1);
  const settings = a.testId('model-physics-settings');
  await expect(settings).toHaveAttribute('aria-expanded', 'false');
  await expect(settings).toContainText('詳細設定');
  await openPhysicsSettings(a);
  const rows: Record<string, string> = { 'model-physics-slide': '壁ずり', 'model-physics-stack': '積み重ね', 'model-physics-target-cloud': '点群', 'model-physics-target-models': '3D モデル' };
  for (const [id, text] of Object.entries(rows)) {
    const sw = a.testId(id);
    await expect(sw, id).toHaveAttribute('role', 'switch');
    await expect(sw, id).toBeChecked();
    const box = await sw.evaluate((el) => {
      const row = el.closest('.row')!;
      const name = row.querySelector('.name')!;
      const r = row.getBoundingClientRect();
      const n = name.getBoundingClientRect();
      const s = el.getBoundingClientRect();
      return { nameRight: n.right, switchLeft: s.left, switchRight: s.right, rowRight: r.right, name: name.textContent ?? '' };
    });
    console.log(`FT-4885 ${id} ${JSON.stringify(box)}`);
    expect(box.name, id).toContain(text);
    expect(box.nameRight, id).toBeLessThanOrEqual(box.switchLeft + 0.5);
    expect(Math.abs(box.rowRight - box.switchRight), id).toBeLessThanOrEqual(1);
  }
  await expect(a.testId('model-physics-voxel')).toBeVisible();
  await a.shot('ft4885-advanced');
  await a.testId('model-physics-slide').setChecked(false);
  await expect(a.testId('model-physics-slide')).not.toBeChecked();

  // 3 段目: 節を畳むと本文が消え、入切は入のまま。開き直すと壁ずりの切が残る。
  await collapse.click();
  await expect(collapse).toHaveAttribute('aria-expanded', 'false');
  await expect(a.testId('model-physics-status')).toHaveCount(0);
  await expect(a.testId('model-physics-toggle')).toBeChecked();
  await openPhysicsSettings(a);
  await expect(a.testId('model-physics-slide')).not.toBeChecked();
  await a.testId('model-physics-slide').setChecked(true);

  // 4 段目: 壁へ押して当たりの判定の行を出し、ライト・ダークで文字と地のコントラスト比を読む。
  await placeShape(a, 'box-a', 'c1', 56, 67.3);
  await setMoveStep(a, 10);
  for (let i = 0; i < 40 && (await judgeJ(a)).kind !== 'hit'; i++) await pressMove(a, 'y', 1);
  expect((await judgeJ(a)).kind).toBe('hit');
  await openPhysicsSection(a);
  for (const theme of ['light', 'dark'] as const) {
    await a.setTheme(theme);
    const c = await colorsOf(a, 'model-physics-judgement');
    const title = await colorsOf(a, 'model-physics-collapse');
    const ratio = contrast(c.fg, c.bg);
    console.log(`FT-4885 ${theme} judgement ${JSON.stringify(c)} title ${JSON.stringify(title.fg)} ratio ${ratio.toFixed(2)}`);
    expect(c.fg, theme).toEqual(title.fg);
    expect(c.weight, theme).toBeGreaterThanOrEqual(600);
    expect(c.shadow, theme).toContain('inset');
    expect(ratio, theme).toBeGreaterThanOrEqual(4.5);
    await a.shot(`ft4885-judgement-${theme}`);
  }
});
