// 残りの点群のオブジェクト化の見本(正常系 1 本。詳細設計 §20.8、機能設計 §19.13.1、機能試験仕様 §2.11)。環境 I(cpu の形で inference/.venv の
// 本物の推論の部品)で起動し、偽 IVION の Room+ 棟(箱 A〜C と足したパノラマを入れた合成の部屋を点の間隔 2 cm で dump したもの)を開いて、
// 手順(機能設計 §19.13.1): 階「1F」に部材を当てはめて候補をすべて承認 → 同じ階をオブジェクト化 → 済み → 記録・一覧・3D の重ね(口 B)に
// 箱 A〜C のオブジェクトが 1 つずつ出る → 3 つを承認する → 起こし直して開くと承認したオブジェクトが戻る、を見る。ラベルは与えない。
// 箱の外の余りの塊(開口の側面の点・2 cm で拾わない細い配管・H 形鋼の柱の残り)はオブジェクトになりうるので、数は 3 以上とし、箱ごとに 1 つ組めることを見る
// (箱の寸法・接触面・体積の合格線は単体試験 UT-2781・UT-2782 の 5 mm の部屋で見る)。ケース全部の実装と結果の記録は試験実行者の担当。
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { BIM_OBJECTS_SITE_NAME, BIM_SAMPLE_SPACING, type BimRoomSite } from './fake-ivion/bim-room.ts';
import type { FakeIvion } from './fake-ivion/server.ts';
import { APP_ROOT, AppHandle, REPO_ROOT, WAIT_MS } from './support/app.ts';
import { approveRows, printSidecarLog, bimLayer, fitFloor, objectifyFloor, openRoom, readBimRecord, relaunchAndOpen, roomInstall, startRoomFake, type RecordMember } from './support/bim.ts';

const CASE_ID = 'bim-residual-sample';
/** 外接箱の寸法の許容(m。2 cm の点の間隔の分を見込む)。 */
const SIZE_TOL = 0.06;

interface TruthBox {
  readonly name: string;
  readonly center: readonly [number, number];
  readonly size: readonly [number, number, number];
  readonly yaw: number;
  readonly bottom: number;
}
const TRUTH = (JSON.parse(readFileSync(join(APP_ROOT, 'inference', 'tests', 'fixtures', 'bim-room-objects.json'), 'utf8')) as { boxes: TruthBox[] }).boxes;

let fake: FakeIvion;
let room: BimRoomSite;
let app: AppHandle | null = null;

test.beforeEach(async () => {
  ({ fake, room } = await startRoomFake({ objects: true, spacing: BIM_SAMPLE_SPACING }));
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

/** 部屋の座標の点 p(x, y, z)が真の箱(回した直方体)の中にあるか。 */
function insideBox(b: TruthBox, p: readonly number[]): boolean {
  const yaw = (b.yaw * Math.PI) / 180;
  const dx = p[0]! - b.center[0];
  const dy = p[1]! - b.center[1];
  const u = dx * Math.cos(yaw) + dy * Math.sin(yaw);
  const v = -dx * Math.sin(yaw) + dy * Math.cos(yaw);
  return Math.abs(u) <= b.size[0] / 2 && Math.abs(v) <= b.size[1] / 2 && p[2]! >= b.bottom && p[2]! <= b.bottom + b.size[2];
}

test('オブジェクト化の見本 当てはめて承認した後に階をオブジェクト化し、箱 A〜C が一覧と 3D に出て、承認して起こし直すと戻る', async () => {
  test.setTimeout(30 * 60_000);
  const workDir = join(REPO_ROOT, 'temp', 'site-vantage-ft', CASE_ID);
  rmSync(workDir, { recursive: true, force: true });
  mkdirSync(workDir, { recursive: true });
  const install = roomInstall(workDir);
  const launched = new AppHandle({ caseId: CASE_ID, extraEnv: install.env });
  expect(launched.workDir).toBe(workDir);
  app = launched;
  await launched.launch();
  await launched.loginWithMandate(fake, fake.F1, 'inst1');
  await openRoom(launched, BIM_OBJECTS_SITE_NAME);
  await launched.shot('opened');

  // 部材を当てはめ(手順 F)、候補をすべて承認する(手順 V)。
  await fitFloor(launched);
  const fitted = (await readBimRecord(launched, room.site.id))!.members;
  expect(fitted.length).toBeGreaterThan(0);
  await expect(launched.testId('bim-member-row')).toHaveCount(fitted.length, { timeout: WAIT_MS });
  await approveRows(launched, fitted.map((m) => m.id));
  await expect.poll(async () => (await readBimRecord(launched, room.site.id))!.members.every((m) => m.state === 'approved'), { message: '部材の承認が記録に残らない' }).toBe(true);

  // オブジェクト化する(手順 O)。
  const started = Date.now();
  await objectifyFloor(launched);
  const seconds = (Date.now() - started) / 1000;
  await expect(launched.testId('bim-object-result')).toHaveAttribute('data-kind', 'committed');
  console.log(`bim-residual: オブジェクト化 ${seconds.toFixed(0)} 秒`);
  await launched.shot('objectified');

  // 記録: オブジェクトが 3 つ以上あり、箱 A〜C に外接箱の中心が入るものが 1 つずつ。寸法は真の値に近い。
  const record = (await readBimRecord(launched, room.site.id))!;
  const objects = record.members.filter((m) => m.kind === 'object') as (RecordMember & { box: NonNullable<RecordMember['box']> })[];
  const origin = room.dump.meta.origin;
  const relCenter = (o: (typeof objects)[number]): number[] => o.box.center.map((v, i) => v - origin[i]!);
  console.log(`bim-residual: ${JSON.stringify(objects.map((o) => ({ center: relCenter(o).map((v) => +v.toFixed(2)), size: o.box.size.map((v) => +v.toFixed(2)), state: o.state })))}`);
  expect(objects.length).toBeGreaterThanOrEqual(TRUTH.length);
  expect(objects.every((o) => o.state === 'candidate')).toBe(true);
  const matched: string[] = [];
  for (const b of TRUTH) {
    const hits = objects.filter((o) => insideBox(b, relCenter(o)));
    expect(hits, `箱 ${b.name} に組めるオブジェクトの数`).toHaveLength(1);
    const size = hits[0]!.box.size;
    const [long, short] = [Math.max(size[0]!, size[1]!), Math.min(size[0]!, size[1]!)];
    expect(Math.abs(long - Math.max(b.size[0], b.size[1])), `箱 ${b.name} の長い辺`).toBeLessThanOrEqual(SIZE_TOL);
    expect(Math.abs(short - Math.min(b.size[0], b.size[1])), `箱 ${b.name} の短い辺`).toBeLessThanOrEqual(SIZE_TOL);
    expect(Math.abs(size[2]! - b.size[2]), `箱 ${b.name} の高さ`).toBeLessThanOrEqual(SIZE_TOL);
    matched.push(hits[0]!.id);
  }

  // 一覧と 3D の重ね: オブジェクトの行が出て、描いているオブジェクトの数が記録と同じで、三角形がある。
  for (const id of matched) await expect(launched.page.locator(`[data-testid="bim-member-row"][data-id="${id}"]`)).toBeVisible();
  await expect.poll(async () => (await bimLayer(launched))?.objects, { message: '3D の重ねにオブジェクトが描かれない' }).toBe(objects.length);
  expect((await bimLayer(launched))!.triangles).toBeGreaterThan(0);

  // 箱 A〜C のオブジェクトを承認する(保存は操作ごとに走る)。
  await approveRows(launched, matched);
  await expect.poll(async () => (await readBimRecord(launched, room.site.id))!.members.filter((m) => matched.includes(m.id)).map((m) => m.state), { message: 'オブジェクトの承認が記録に残らない' }).toEqual(['approved', 'approved', 'approved']);
  await launched.shot('approved');

  // 起こし直して開くと、承認したオブジェクトが一覧と 3D に戻る。
  await relaunchAndOpen(launched, fake, BIM_OBJECTS_SITE_NAME);
  for (const id of matched) await expect(launched.page.locator(`[data-testid="bim-member-row"][data-id="${id}"]`)).toBeVisible({ timeout: WAIT_MS });
  const reopened = (await readBimRecord(launched, room.site.id))!;
  expect(reopened.members.filter((m) => matched.includes(m.id)).map((m) => m.state)).toEqual(['approved', 'approved', 'approved']);
  await expect.poll(async () => (await bimLayer(launched))?.objects, { message: '開き直した後に 3D の重ねにオブジェクトが戻らない' }).toBe(objects.length);
  await launched.shot('reopened');
});
