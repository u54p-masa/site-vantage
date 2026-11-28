// 部材の当てはめの見本(正常系 1 本。詳細設計 §18.8、機能設計 §17.14、機能試験仕様 §2.11)。環境 I(cpu の形で inference/.venv の本物の推論の部品。
// 当てはめは機械学習のモデルを使わない)で起動し、偽 IVION の Room 棟(合成の部屋を点の間隔 2 cm で dump したもの。約 50 万点)を開いて、
// 階「1F」を範囲に当てはめ → 済み → 記録・一覧・3D の重ね(口 B)に壁・開口・床・天井・柱・配管の候補が出る → 壁・柱・配管だけを承認する
// → IFC に書き出すと承認した壁・柱・配管・開口だけが入る → 起こし直して開くと承認した部材が戻る、を見る。ラベルは与えない(開口は opening)。
// 点の間隔を 2 cm にするのは時間を抑えるため(5 mm では約 780 万点)。2 cm では径 50 mm の鉛直の配管を拾わないので、配管は 1 本以上とする
// (精度の合格線は単体試験 UT-2394 ほかの 5 mm の部屋で見る)。ケース全部の実装と結果の記録は試験実行者の担当。
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { BIM_SAMPLE_SPACING, BIM_SITE_NAME, type BimRoomSite } from './fake-ivion/bim-room.ts';
import type { FakeIvion } from './fake-ivion/server.ts';
import { AppHandle, REPO_ROOT, WAIT_MS } from './support/app.ts';
import { approveRows, bimRecordPath, printSidecarLog, bimLayer, fitFloor, openRoom, readBimRecord, relaunchAndOpen, roomInstall, startRoomFake, stubSaveDialog, type RecordMember } from './support/bim.ts';

const CASE_ID = 'bim-sample';
/** 承認する種類(床と天井は候補のまま残し、書き出しに入らないことを見る)。 */
const APPROVE = new Set(['wall', 'column', 'pipe']);

let fake: FakeIvion;
let room: BimRoomSite;
let app: AppHandle | null = null;

test.beforeEach(async () => {
  ({ fake, room } = await startRoomFake({ objects: false, spacing: BIM_SAMPLE_SPACING }));
});

test.afterEach(async ({}, info) => {
  if (info.status !== info.expectedStatus) {
    for (const l of app?.consoleLines.filter((x) => /error/i.test(x)).slice(0, 20) ?? []) console.log(`console: ${l.slice(0, 400)}`);
    if (app !== null) printSidecarLog(app.workDir);
  }
  await app?.cleanup();
  app = null;
  await fake.stop();
});

/** 部屋の座標(サイト座標から原点を引いた値)。 */
const rel = (p: readonly number[], i: number): number => p[i]! - room.dump.meta.origin[i]!;
const count = (members: readonly RecordMember[], kind: string): number => members.filter((m) => m.kind === kind).length;

test('部材の当てはめの見本 階を範囲に当てはめ、候補が一覧と 3D に出て、承認した壁・柱・配管が IFC に書き出され、起こし直すと戻る', async () => {
  test.setTimeout(20 * 60_000);
  const workDir = join(REPO_ROOT, 'temp', 'site-vantage-ft', CASE_ID);
  rmSync(workDir, { recursive: true, force: true });
  mkdirSync(join(workDir, 'out'), { recursive: true });
  const install = roomInstall(workDir);
  const launched = new AppHandle({ caseId: CASE_ID, extraEnv: install.env });
  expect(launched.workDir).toBe(workDir);
  app = launched;
  await launched.launch();
  await launched.loginWithMandate(fake, fake.F1, 'inst1');
  await openRoom(launched, BIM_SITE_NAME);
  await expect(launched.testId('bim-no-labels')).toBeVisible();
  await launched.shot('opened');

  // 当てはめる(手順 F)。
  const started = Date.now();
  await fitFloor(launched);
  const seconds = (Date.now() - started) / 1000;
  await expect(launched.testId('bim-result')).toHaveAttribute('data-kind', 'committed');
  console.log(`bim: 当てはめ ${seconds.toFixed(0)} 秒`);
  await launched.shot('fitted');

  // 記録: すべて候補。壁 4 枚以上(部屋の 4 辺)、床と天井 1 枚ずつ、柱 2 本以上、配管 1 本以上。南と北の壁に開口が 1 つずつ。
  const record = await readBimRecord(launched, room.site.id);
  console.log(`bim: 記録 ${bimRecordPath(launched.userData, room.site.id)?.slice(launched.userData.length)}`);
  expect(record).not.toBeNull();
  const members = record!.members;
  console.log(`bim: ${JSON.stringify(Object.fromEntries(['wall', 'floor', 'ceiling', 'column', 'pipe'].map((k) => [k, count(members, k)])))}`);
  expect(members.every((m) => m.state === 'candidate')).toBe(true);
  expect(count(members, 'wall')).toBeGreaterThanOrEqual(4);
  expect(count(members, 'floor')).toBe(1);
  expect(count(members, 'ceiling')).toBe(1);
  expect(count(members, 'column')).toBeGreaterThanOrEqual(2);
  expect(count(members, 'pipe')).toBeGreaterThanOrEqual(1);
  const walls = members.filter((m) => m.kind === 'wall') as (RecordMember & { params: { start: number[]; end: number[]; openings: { kind: string }[] } })[];
  const wallAtY = (y: number) => walls.find((w) => Math.abs(rel(w.params.start, 1) - y) < 0.2 && Math.abs(rel(w.params.end, 1) - y) < 0.2);
  for (const [name, y] of [['south', 0], ['north', 6]] as const) {
    const w = wallAtY(y);
    expect(w, `${name} の壁が無い`).toBeDefined();
    expect(w!.params.openings.map((o) => o.kind), name).toEqual(['opening']);
  }

  // 一覧と 3D の重ね: 行の数と描いている部材の数が記録と同じ。
  await expect(launched.testId('bim-member-row')).toHaveCount(members.length, { timeout: WAIT_MS });
  await expect.poll(async () => (await bimLayer(launched))?.members, { message: '3D の重ねに部材が描かれない' }).toBe(members.length);
  expect((await bimLayer(launched))!.groups).toBeGreaterThan(0);

  // 壁・柱・配管だけを承認する(手順 V の一部)。保存は操作ごとに走る。
  const approved = members.filter((m) => APPROVE.has(m.kind)).map((m) => m.id);
  await approveRows(launched, approved);
  await expect.poll(async () => (await readBimRecord(launched, room.site.id))!.members.filter((m) => m.state === 'approved').map((m) => m.id).sort(), { message: '承認が記録に残らない' }).toEqual([...approved].sort());
  await launched.shot('approved');

  // IFC に書き出す(保存のダイアログは差し替え)。承認した壁・柱・配管と開口が入り、候補の床と天井は入らない。
  const ifcPath = join(workDir, 'out', 'room.ifc');
  await stubSaveDialog(launched, ifcPath);
  await launched.testId('bim-menu').locator('summary').click();
  await launched.testId('bim-export-ifc').click();
  await expect(launched.testId('bim-result')).toHaveAttribute('data-kind', 'exported', { timeout: 300_000 });
  const ifc = readFileSync(ifcPath, 'latin1');
  const entities = (name: string): number => (ifc.match(new RegExp(`=\\s*${name}\\(`, 'g')) ?? []).length;
  console.log(`bim: IFC ${JSON.stringify(Object.fromEntries(['IFCWALL', 'IFCCOLUMN', 'IFCPIPESEGMENT', 'IFCOPENINGELEMENT', 'IFCSLAB', 'IFCCOVERING'].map((n) => [n, entities(n)])))}`);
  expect(ifc.startsWith('ISO-10303-21;')).toBe(true);
  expect(entities('IFCWALL')).toBe(count(members, 'wall'));
  expect(entities('IFCCOLUMN')).toBe(count(members, 'column'));
  expect(entities('IFCPIPESEGMENT')).toBeGreaterThanOrEqual(count(members, 'pipe'));
  expect(entities('IFCOPENINGELEMENT')).toBeGreaterThanOrEqual(2);
  expect(entities('IFCSLAB')).toBe(0);
  expect(entities('IFCCOVERING')).toBe(0);

  // 起こし直して開くと、同じ部材が承認の状態のまま一覧と 3D に戻る。
  await relaunchAndOpen(launched, fake, BIM_SITE_NAME);
  await expect(launched.testId('bim-member-row')).toHaveCount(members.length, { timeout: WAIT_MS });
  for (const id of approved) await expect(launched.page.locator(`[data-testid="bim-member-row"][data-id="${id}"]`)).toBeVisible();
  const reopened = await readBimRecord(launched, room.site.id);
  expect(reopened!.members.filter((m) => m.state === 'approved').map((m) => m.id).sort()).toEqual([...approved].sort());
  await expect.poll(async () => (await bimLayer(launched))?.members, { message: '開き直した後に 3D の重ねが戻らない' }).toBe(members.length);
  await launched.shot('reopened');
});
