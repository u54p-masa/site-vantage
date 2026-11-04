// プレートの読み取りの見本(正常系 1 本。詳細設計 §16.13、機能設計 §15.11)。偽の推論の部品(e2e/fake-inference/。プレートはグループの色の連結成分、
// 読みは切り出しの中央の色で引く)を OCR まで導入済みの状態で起動し、偽 IVION の見本のサイト(plate-pano.ts。壁の部屋名の札 2 枚と機器の銘板 1 枚)で、
// グループを選んで実行 → 済み → 一覧に記録が出る(文字列・確度が筋書きどおり)→ 選ぶと詳細(代表の切り出しの画像)が出る、を見る。
// 試験の口 plates()・plateRun()・ai() で、データベースの記録の数・推論の口への投入の数・通り道ごとの同時の投入の最大を確かめ、
// 偽の推論の部品の控え(要求ごとの 1 行)で cpu と gpu の通り道が並んだことを確かめる。ケース全部の実装と結果の記録は試験実行者の担当。
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { AiProbe, PlateRunProbe, PlatesProbe } from '../src/shared/test-probe.ts';
import { writeFakeInstall } from './fake-inference/install.ts';
import type { ReadTextEntry, Scenario } from './fake-inference/scenario.ts';
import { PLATE_BOARDS, PLATE_GROUP_COLORS, PLATE_SITE_NAME, plateSite } from './fake-ivion/plate-pano.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { AppHandle, REPO_ROOT, WAIT_MS } from './support/app.ts';

const CASE_ID = 'plate-sample';
/** 選ぶグループ(初めのグループの ID)。 */
const GROUPS = ['room-sign', 'equipment-nameplate'] as const;
/** 通り道ごとの遅れ(vlm と ocr を並べて投入したことを偽の推論の部品の控えで見るため)。 */
const LANE_DELAY_MS = 300;

/** 板ごとの読みの筋書きと、一覧に出るはずの確度(機能設計 §15.6.4)。 */
const READS: Readonly<Record<string, { readonly items: Readonly<Record<string, string>>; readonly ocr: boolean; readonly confidence: 'high' | 'review' }>> = {
  // 2 本の鍵が一致 → 高。
  'sign-a': { items: { location: 'MEETING ROOM A', number: '201' }, ocr: true, confidence: 'high' },
  // OCR が空(片方だけが読めた)→ 要確認。
  'sign-b': { items: { location: 'STORAGE', number: 'B105' }, ocr: false, confidence: 'review' },
  'nameplate': { items: { maker: 'ACME', product: 'PUMP', model: 'P-200' }, ocr: true, confidence: 'high' },
};

function scenario(logPath: string): Scenario {
  const readText: ReadTextEntry[] = PLATE_BOARDS.map((b) => ({
    rgb: b.rgb,
    tolerance: 20,
    vlm: { lines: b.lines, items: READS[b.key]!.items },
    ocr: READS[b.key]!.ocr ? b.lines.map((text) => ({ text, score: 0.96 })) : [],
  }));
  return {
    prompts: {},
    loadingMs: 200,
    plates: Object.fromEntries(GROUPS.map((g) => [g, { rgb: PLATE_GROUP_COLORS[g], tolerance: 40, score: 0.9 }])),
    readText,
    laneDelayMs: { gpu: LANE_DELAY_MS, cpu: LANE_DELAY_MS },
    log: logPath,
  };
}

let fake: FakeIvion;
let app: AppHandle | null = null;

test.beforeEach(async () => {
  fake = await FakeIvion.start({ catalog: 'none', extraSites: [await plateSite()] });
});

test.afterEach(async ({}, info) => {
  // 落ちたときはレンダラのコンソールの誤りを出す(画面が組めなかったのか、口が答えなかったのかを分けるため)。
  if (info.status !== info.expectedStatus) for (const l of app?.consoleLines.filter((x) => /error/i.test(x)).slice(0, 20) ?? []) console.log(`console: ${l.slice(0, 400)}`);
  await app?.cleanup();
  app = null;
  await fake.stop();
});

const mainHook = <T>(a: AppHandle, name: 'plates' | 'plateRun' | 'ai'): Promise<T> =>
  a.app.evaluate((_e, n) => (globalThis as unknown as { __siteVantageTest: Record<string, () => unknown> }).__siteVantageTest[n]!(), name) as Promise<T>;

test('プレートの読み取りの見本 グループを選んで実行し、一覧に筋書きどおりの文字列と確度の記録が出て、選ぶと代表の切り出しが出る', async () => {
  test.setTimeout(6 * 60_000);
  const workDir = join(REPO_ROOT, 'temp', 'site-vantage-ft', CASE_ID);
  rmSync(workDir, { recursive: true, force: true });
  mkdirSync(workDir, { recursive: true });
  const logPath = join(workDir, 'fake-inference-requests.log');
  const install = writeFakeInstall(workDir, scenario(logPath));
  const launched = new AppHandle({ caseId: CASE_ID, extraEnv: install.env });
  expect(launched.workDir).toBe(workDir);
  app = launched;
  await launched.launch();
  await launched.loginWithMandate(fake, fake.F1, 'inst1');
  await launched.openSite(PLATE_SITE_NAME);
  await launched.waitSettled();

  // 推論の部品が使える(AI のラベル付けの節が使える)と、プレートの読み取りの節が「使える」になる(OCR まで導入済み・調べが通った)。
  await expect(launched.testId('ai-label-section')).toHaveAttribute('data-state', 'usable', { timeout: WAIT_MS });
  const section = launched.testId('plate-section');
  await expect(section).toHaveAttribute('data-state', 'usable', { timeout: WAIT_MS });
  await launched.openSection('plate');
  await launched.shot('opened');

  // グループを 2 つだけ選ぶ(他の初めのグループは外す)。
  const groups = launched.testId('plate-group');
  await expect(groups.first()).toBeVisible();
  // 外すのを先にする(選べる数の上限で、選ぶ欄が押せないことがあるため)。
  const ids = await groups.evaluateAll((els) => els.map((e) => e.getAttribute('data-group-id') ?? ''));
  for (const id of [...ids.filter((i) => !GROUPS.includes(i as (typeof GROUPS)[number])), ...GROUPS]) {
    await launched.testId(`plate-group-${id}`).setChecked(GROUPS.includes(id as (typeof GROUPS)[number]));
  }
  // 対象は全部のパノラマ(1 枚)。
  await launched.testId('plate-target-all').check();
  await expect(launched.testId('plate-run')).toBeEnabled();
  await launched.testId('plate-run').click();
  await expect(launched.testId('plate-result')).toHaveAttribute('data-kind', 'saved', { timeout: 4 * 60_000 });
  await launched.shot('saved');

  // renderer の進捗: 1 枚を探し、3 つのまとめを読み、飛ばし・場所の条件の外し・読みの失敗が無い。
  const run = await mainHook<PlateRunProbe | null>(launched, 'plateRun');
  expect(run).not.toBeNull();
  expect(run!.progress.panosDone).toBe(1);
  expect(run!.progress.panosTotal).toBe(1);
  expect(Object.values(run!.progress.skipped).reduce((a, b) => a + b, 0)).toBe(0);
  expect(run!.progress.placeMismatch).toBe(0);
  expect(run!.progress.readFailed).toBe(0);
  expect(run!.clusters).toBe(PLATE_BOARDS.length);
  expect(run!.progress.clustersRead).toBe(PLATE_BOARDS.length);

  // main: データベースに 3 件、読みは まとめごとに vlm と ocr を 1 回ずつ、通り道の中は 1 つずつ。
  const plates = await mainHook<PlatesProbe>(launched, 'plates');
  console.log(`plate: ${JSON.stringify({ submitted: plates.submitted, lanesMax: plates.lanesMax, db: plates.db, commits: plates.commits })}`);
  expect(plates.db?.records).toBe(PLATE_BOARDS.length);
  expect(plates.db!.readings).toBeGreaterThanOrEqual(PLATE_BOARDS.length);
  expect(plates.db!.images).toBeGreaterThanOrEqual(PLATE_BOARDS.length);
  expect(plates.submitted.plateDetect).toBeGreaterThanOrEqual(1);
  expect(plates.submitted.vlm).toBe(PLATE_BOARDS.length);
  expect(plates.submitted.ocr).toBe(PLATE_BOARDS.length);
  expect(plates.lanesMax).toEqual({ gpu: 1, cpu: 1 });
  expect(plates.commits).toBeGreaterThanOrEqual(1);
  const ai = await mainHook<AiProbe>(launched, 'ai');
  expect(ai.requests['/v1/plate-detect']).toBe(plates.submitted.plateDetect);
  expect(ai.requests['/v1/read-text']).toBe(PLATE_BOARDS.length * 2);

  // 偽の推論の部品の控え: read-text を受けた時点で gpu と cpu の両方が使用中だったことがある(cpu と gpu が並んだ)。
  const log = readFileSync(logPath, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { path?: string; status?: number; busy?: { gpu: number; cpu: number } });
  const reads = log.filter((l) => l.path === '/v1/read-text');
  expect(reads.every((l) => l.status === 200)).toBe(true);
  expect(reads.some((l) => l.busy?.gpu === 1 && l.busy.cpu === 1), 'vlm と ocr が並ばなかった').toBe(true);

  // 一覧: 3 行。文字列と確度が筋書きどおり。
  const rows = launched.testId('plate-row');
  await expect(rows).toHaveCount(PLATE_BOARDS.length);
  for (const b of PLATE_BOARDS) {
    const row = rows.filter({ hasText: b.lines[0]! });
    await expect(row, b.key).toHaveCount(1);
    await expect(row.getByTestId('plate-row-confidence'), b.key).toHaveAttribute('data-confidence', READS[b.key]!.confidence);
  }

  // 選ぶと詳細に替わり、代表の切り出しの画像が出る。
  await rows.filter({ hasText: 'MEETING ROOM A' }).click();
  await expect(launched.testId('plate-detail')).toBeVisible();
  const image = launched.testId('plate-detail-crop');
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate((el) => (el as HTMLImageElement).naturalWidth), { message: '代表の切り出しの画像が読めない' }).toBeGreaterThan(0);
  await launched.shot('detail');
});
