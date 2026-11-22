// 計測の書き出し(機能設計 §12.14。FT-4855〜FT-4858)。偽 IVION の計測の棟で距離・面積・高さを測り、高さの表示を切ってから CSV・DXF・PDF に書き出し、ファイルの中身を見る。
// 保存の画面は dialog.showSaveDialog を差し替えて作業の置き場のパスを返す。点の位置は見本 e2e/measure.spec.ts と同じく口の measurePick で画面を走査して決める。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { MEASURE_POINTS, MEASURE_SHIFT } from './fake-ivion/catalog.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { type AppHandle, launchApp } from './support/app.ts';

type Vec3 = readonly [number, number, number];
type PointName = keyof typeof MEASURE_POINTS;

/** 種類の既定の名前(日本語の辞書の値)と、DXF の文字の置き換え(ASCII の外は \\U+XXXX)。 */
const POLY = 'ポリライン';
const AREA = '多角形(自由)';
const dxfEscape = (text: string): string => [...text].map((c) => (c.charCodeAt(0) < 0x80 ? c : `\\U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`)).join('');

let fake: FakeIvion;
let app: AppHandle | null = null;

test.beforeEach(async () => {
  fake = await FakeIvion.start({ catalog: 'measure' });
});

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
  await fake.stop();
});

const site = (name: PointName): Vec3 => {
  const p = MEASURE_POINTS[name];
  return [p[0] + MEASURE_SHIFT[0], p[1] + MEASURE_SHIFT[1], p[2] + MEASURE_SHIFT[2]];
};
const f4 = (v: number): string => v.toFixed(4);
const f6 = (v: number): string => v.toFixed(6);

async function measureCount(a: AppHandle): Promise<number> {
  return a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: { measure(): { items: unknown[] } } }).__siteVantageTestRenderer.measure().items.length);
}

/** 既知の点ごとに、口のピックで画面を走査して当たった px の重心を求める(見本 measure.spec.ts と同じ)。 */
async function locate(a: AppHandle): Promise<Record<PointName, { x: number; y: number }>> {
  const targets = Object.fromEntries((Object.keys(MEASURE_POINTS) as PointName[]).map((n) => [n, site(n)]));
  const box = (await a.testId('view-canvas').boundingBox())!;
  const found = await a.page.evaluate(
    ({ targets, width, height }) => {
      const probe = (globalThis as unknown as { __siteVantageTestRenderer: { measurePick(x: number, y: number): { point: number[] } | null } }).__siteVantageTestRenderer;
      const sums: Record<string, { x: number; y: number; n: number }> = {};
      for (let y = 2; y < height; y += 2) {
        for (let x = 2; x < width; x += 2) {
          const hit = probe.measurePick(x, y);
          if (hit === null) continue;
          for (const [name, p] of Object.entries(targets)) {
            if (Math.hypot(hit.point[0]! - p[0]!, hit.point[1]! - p[1]!, hit.point[2]! - p[2]!) > 1e-6) continue;
            const s = (sums[name] ??= { x: 0, y: 0, n: 0 });
            s.x += x;
            s.y += y;
            s.n++;
          }
        }
      }
      return Object.fromEntries(Object.entries(sums).map(([k, s]) => [k, { x: s.x / s.n, y: s.y / s.n }]));
    },
    { targets, width: Math.floor(box.width), height: Math.floor(box.height) },
  );
  for (const n of Object.keys(MEASURE_POINTS)) expect(found[n], `点 ${n} が画面に見つからない`).toBeDefined();
  return found as Record<PointName, { x: number; y: number }>;
}

/** ポリライン A→B・多角形(自由) A→B→C→D・直交 A→E を測り、直交の表示を切る。 */
async function measureThree(a: AppHandle): Promise<void> {
  await a.loginWithMandate(fake, fake.F1, 'inst1');
  await a.setLanguage('ja');
  await a.openSite('Measure 棟');
  await a.waitSettled();
  await a.openSection('measure');
  await expect(a.testId('measure-panel')).toBeVisible();
  const at = await locate(a);
  const box = (await a.testId('view-canvas').boundingBox())!;
  const click = (n: PointName) => a.page.mouse.click(box.x + at[n].x, box.y + at[n].y);
  // 種類のボタンを押し、道具が選ばれるのを待つ(見本 measure.spec.ts の pickTool と同じ)。
  const pickTool = async (kind: string): Promise<void> => {
    await a.testId(`measure-kind-${kind}`).click();
    await expect.poll(() => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: { measure(): { tool: { kind: string | null } } } }).__siteVantageTestRenderer.measure().tool.kind)).toBe(kind);
  };
  await pickTool('polyline');
  await click('A');
  await click('B');
  await a.page.keyboard.press('Enter');
  await pickTool('areaFree');
  for (const n of ['A', 'B', 'C', 'D'] as const) await click(n);
  await a.page.keyboard.press('Enter');
  await pickTool('orthogonal');
  await click('A');
  await click('E');
  await a.page.keyboard.press('Escape');
  await expect.poll(() => measureCount(a)).toBe(3);
  await a.testId('measure-visible').nth(2).uncheck();
}

/** 保存の画面を差し替える(null はキャンセル)。 */
async function stubSave(a: AppHandle, path: string | null): Promise<void> {
  await a.app.evaluate(({ dialog }, p) => {
    (dialog as unknown as Record<string, unknown>)['showSaveDialog'] = async () => (p === null ? { canceled: true, filePath: '' } : { canceled: false, filePath: p });
  }, path);
}

async function exportAs(a: AppHandle, format: 'csv' | 'dxf' | 'pdf'): Promise<void> {
  await a.testId('measure-export').click();
  await expect(a.testId('measure-export-menu')).toBeVisible();
  await expect(a.testId('measure-export-menu').getByRole('menuitem')).toHaveText(['CSV', 'DXF', 'PDF']);
  await a.testId(`measure-export-${format}`).click();
  await expect(a.testId('measure-export-menu')).toHaveCount(0);
}

test('FT-4855 CSV に表示中の計測の点を 1 行ずつ書き出す', async () => {
  app = await launchApp({ caseId: 'measure-export-csv' });
  await measureThree(app);
  await stubSave(app, join(app.workDir, 'out'));
  await exportAs(app, 'csv');
  await expect(app.testId('measure-export-status')).toHaveText('書き出しました: out.csv');
  const bytes = readFileSync(join(app.workDir, 'out.csv'));
  expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  const lines = bytes.subarray(3).toString('utf8').split('\r\n');
  expect(lines.at(-1)).toBe('');
  const p = (n: PointName): string => site(n).map(f4).join(',');
  expect(lines.slice(0, -1)).toEqual([
    'name,kind,value,unit,point,x,y,z',
    `${POLY} 1,polyline,10.0000,m,1,${p('A')}`,
    `${POLY} 1,polyline,10.0000,m,2,${p('B')}`,
    `${AREA} 1,areaFree,80.0000,m2,1,${p('A')}`,
    `${AREA} 1,areaFree,80.0000,m2,2,${p('B')}`,
    `${AREA} 1,areaFree,80.0000,m2,3,${p('C')}`,
    `${AREA} 1,areaFree,80.0000,m2,4,${p('D')}`,
  ]);
  await app.shot('csv');
});

test('FT-4856 DXF に表示中の計測を種類ごとの画層の図形と文字で書き出す', async () => {
  app = await launchApp({ caseId: 'measure-export-dxf' });
  await measureThree(app);
  await stubSave(app, join(app.workDir, 'plan.dxf'));
  await exportAs(app, 'dxf');
  await expect(app.testId('measure-export-status')).toHaveText('書き出しました: plan.dxf');
  const text = readFileSync(join(app.workDir, 'plan.dxf'), 'latin1');
  expect([...Buffer.from(text, 'latin1')].every((b) => b < 0x80)).toBe(true);
  expect(text.startsWith('  0\r\nSECTION\r\n  2\r\nHEADER\r\n  9\r\n$ACADVER\r\n  1\r\nAC1009\r\n')).toBe(true);
  expect(text.endsWith('  0\r\nEOF\r\n')).toBe(true);
  expect(text).toContain('  0\r\nLAYER\r\n  2\r\nSV_POLYLINE\r\n');
  expect(text).toContain('  0\r\nLAYER\r\n  2\r\nSV_AREA_FREE\r\n');
  expect(text).not.toContain('SV_ORTHOGONAL');
  expect(text.match(/\r\nPOLYLINE\r\n/g)).toHaveLength(2);
  expect(text.match(/\r\nVERTEX\r\n/g)).toHaveLength(6);
  const a = site('A');
  expect(text).toContain(`  8\r\nSV_POLYLINE\r\n 10\r\n${f6(a[0])}\r\n 20\r\n${f6(a[1])}\r\n 30\r\n${f6(a[2])}\r\n`);
  expect(text).toContain(`  1\r\n${dxfEscape(POLY)} 1 10.000 m\r\n`);
  expect(text).toContain(`  1\r\n${dxfEscape(AREA)} 1 80.00 m\\U+00B2\r\n`);
});

test('FT-4857 PDF に 3D 表示の図と表示中の計測の表を書き出す', async () => {
  app = await launchApp({ caseId: 'measure-export-pdf' });
  await measureThree(app);
  await stubSave(app, join(app.workDir, 'report'));
  await exportAs(app, 'pdf');
  await expect(app.testId('measure-export-status')).toHaveText('書き出しました: report.pdf', { timeout: 30_000 });
  const pdf = readFileSync(join(app.workDir, 'report.pdf'));
  expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  expect(pdf.byteLength).toBeGreaterThan(10_000);
  expect(/\/Subtype\s*\/Image/.test(pdf.toString('latin1'))).toBe(true);
  // 1 ページ(A4 縦 = 595 × 842 pt)。
  expect(pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g)).toHaveLength(1);
  const box = /\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(pdf.toString('latin1'));
  expect(box, 'MediaBox が無い').not.toBeNull();
  expect(Math.abs(Number(box![1]) - 595)).toBeLessThan(2);
  expect(Math.abs(Number(box![2]) - 842)).toBeLessThan(2);
  await app.shot('pdf');
});

test('FT-4858 表示中の計測が無ければ押せず、保存の画面でやめたら何も書かない', async () => {
  app = await launchApp({ caseId: 'measure-export-none' });
  await measureThree(app);
  // キャンセル: ファイルも結果の行も出さない。
  await stubSave(app, null);
  await exportAs(app, 'csv');
  await expect(app.testId('measure-export')).toBeEnabled();
  await expect(app.testId('measure-export-status')).toHaveCount(0);
  expect(existsSync(join(app.workDir, 'out.csv'))).toBe(false);
  // メニューは外の押下と Escape で閉じる。
  await app.testId('measure-export').click();
  await expect(app.testId('measure-export-menu')).toBeVisible();
  // 節の下端(メニューの外)を押す。
  const panel = (await app.testId('measure-panel').boundingBox())!;
  await app.page.mouse.click(panel.x + 4, panel.y + panel.height - 4);
  await expect(app.testId('measure-export-menu')).toHaveCount(0);
  await app.testId('measure-export').click();
  await app.testId('measure-export-csv').press('Escape');
  await expect(app.testId('measure-export-menu')).toHaveCount(0);
  // 全部の表示を切ると押せない。
  await app.testId('measure-visible').nth(0).uncheck();
  await app.testId('measure-visible').nth(1).uncheck();
  await expect(app.testId('measure-export')).toBeDisabled();
  await expect(app.testId('measure-export')).toHaveAttribute('title', '表示している計測がありません');
});
