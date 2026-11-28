// 簡易物理の索引の方式(代表点 / ビットマップ)とタイル単位の構築・キャッシュの塊(FT-4781〜FT-4794)の機能試験(test-functional/model-physics-mode.yml、機能試験仕様 §2.19 の「方式」、機能設計 §65.4・§65.7.1・§65.9.1・§65.13)。
// 1 ケース 1 test で、どのケースも手順 PH から自己完結する。手順 PC・PD・PS・判定 J・口 PHY は physics-helpers.ts。部屋の面はサイト座標で −x 50・+x 62・−y 60・+y 68・床 0。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { DOLLHOUSE_POINTS, DOLLHOUSE_SITE_ID, DOLLHOUSE_SITE_NAME, DOLLHOUSE_SLANT_SITE_ID, DOLLHOUSE_SLANT_SITE_NAME, dollhouseRoofSite, dollhouseRoomSite, dollhouseSlantSite } from './fake-ivion/dollhouse-room.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import {
  type IndexMode,
  type PhysicsSite,
  dragHandleTo,
  EPS,
  judgeJ,
  openPhysicsSettings,
  openPhysicsSite,
  overlaysOf,
  physicsProbe,
  physicsTuning,
  placeShape,
  positionOf,
  probeCrop,
  readyBitmapCount,
  readyCount,
  selectMove,
  setPhysics,
  startStatusRecorder,
  statusOf,
  stopStatusRecorder,
  waitReady,
  waitReadyMode,
} from './physics-helpers.ts';
import { type AppHandle, launchApp } from './support/app.ts';
import { relaunch } from './support/mesh.ts';

const DH: PhysicsSite = { name: DOLLHOUSE_SITE_NAME, id: DOLLHOUSE_SITE_ID };
const SLANT: PhysicsSite = { name: DOLLHOUSE_SLANT_SITE_NAME, id: DOLLHOUSE_SLANT_SITE_ID };

type Dict = { modelPhysics: { mode: Record<IndexMode, string>; status: Record<string, string>; unreadable: string } };
const dict = (lang: 'ja' | 'en'): Dict => JSON.parse(readFileSync(join(process.cwd(), 'src/renderer/i18n', `${lang}.json`), 'utf8')) as Dict;
const JA = dict('ja');
const EN = dict('en');
const fill = (t: string, p: Record<string, string>): string => t.replace(/\{(\w+)\}/g, (_, k: string) => p[k] ?? `{${k}}`);

let fake: FakeIvion;
let app: AppHandle | null = null;

test.beforeEach(async () => {
  fake = await FakeIvion.start({ extraSites: [dollhouseRoomSite(), dollhouseRoofSite(), dollhouseSlantSite()] });
});

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
  await fake.stop();
});

async function start(caseId: string): Promise<AppHandle> {
  test.setTimeout(10 * 60_000);
  app = await launchApp({ caseId });
  return app;
}

function within(v: number, lo: number, hi: number, label: string): void {
  expect(v, `${label} = ${v}`).toBeGreaterThanOrEqual(lo - EPS);
  expect(v, `${label} = ${v}`).toBeLessThanOrEqual(hi + EPS);
}
const near = (v: number, c: number, tol: number, label: string): void => within(v, c - tol, c + tol, label);

/** 選択欄 model-physics-mode の値と選択肢(値・文字)。 */
async function modeSelect(a: AppHandle): Promise<{ value: string; options: { value: string; text: string }[] }> {
  await openPhysicsSettings(a);
  const sel = a.testId('model-physics-mode');
  const value = await sel.inputValue();
  const options = await sel.locator('option').evaluateAll((os) => os.map((o) => ({ value: (o as HTMLOptionElement).value, text: (o.textContent ?? '').trim() })));
  return { value, options };
}

/** 構築済みの状態行・data-points・口 PHY の index を読んで出す。 */
async function readIndex(a: AppHandle, label: string): Promise<{ text: string; points: number; index: { kind: string; count: number } | null }> {
  const st = await statusOf(a);
  const index = (await physicsProbe(a)).index;
  console.log(`${label} status=${JSON.stringify(st)} index=${JSON.stringify(index)}`);
  return { text: st.text, points: st.points, index: index === null ? null : { ...index } };
}

test('FT-4781 索引の方式をビットマップに変えると索引が作り直され、状態行が「索引: 構築済み(n ボクセル・v 1 cm・ビットマップ)」になる', async () => {
  const a = await start('FT-4781');
  const n0 = await openPhysicsSite(a, fake, DH);
  console.log(`FT-4781 renderer=${await a.webglRenderer()}`);
  const m = await modeSelect(a);
  console.log(`FT-4781 mode=${JSON.stringify(m)}`);
  expect(m.value).toBe('points');
  expect(m.options.map((o) => o.value)).toEqual(['points', 'bitmap']);
  expect(m.options[0]!.text).toContain('代表点(平均)');
  expect(m.options[1]!.text).toContain('ビットマップ');
  // v の欄(model-physics-voxel を包む label)の次の要素が方式の選択欄。
  const adjacent = await a.testId('model-physics-voxel').evaluate((el) => el.closest('label')?.nextElementSibling?.getAttribute('data-testid') ?? null);
  expect(adjacent).toBe('model-physics-mode');
  const r0 = await readIndex(a, 'FT-4781 代表点');
  expect(readyCount(r0.text)).toBe(n0);
  expect(r0.index).toEqual({ kind: 'points', count: n0 });

  await setPhysics(a, { mode: 'bitmap' });
  const r1 = await readIndex(a, 'FT-4781 ビットマップ');
  const nb = readyBitmapCount(r1.text);
  expect(nb, r1.text).not.toBeNull();
  console.log(`FT-4781 n0=${n0} nb=${nb} DOLLHOUSE_POINTS=${DOLLHOUSE_POINTS}`);
  within(nb!, 1, DOLLHOUSE_POINTS, 'nb');
  expect(r1.points).toBe(nb);
  expect(r1.index).toEqual({ kind: 'bitmap', count: nb });
  await expect(a.testId('model-physics')).not.toContainText(JA.modelPhysics.unreadable.split('{n}')[0]!);
  await a.shot('ft4781-bitmap');
});

test('FT-4782 索引の方式はサイトごとに持ち、ドールハウス棟をビットマップにしても斜め仕切り棟は代表点のまま', async () => {
  const a = await start('FT-4782');
  await openPhysicsSite(a, fake, DH, undefined, { alsoCrop: [SLANT.id] });
  await setPhysics(a, { mode: 'bitmap' });
  expect(readyBitmapCount((await statusOf(a)).text)).not.toBeNull();

  await a.openSite(SLANT.name);
  await a.waitSettled();
  await a.openSection('models');
  await waitReady(a, 60_000, 1);
  const s = await modeSelect(a);
  const rs = await readIndex(a, 'FT-4782 斜め仕切り棟');
  expect(s.value).toBe('points');
  expect(readyCount(rs.text)).not.toBeNull();
  expect(rs.index?.kind).toBe('points');

  await a.openSite(DH.name);
  await a.waitSettled();
  await a.openSection('models');
  await waitReadyMode(a, 60_000, 1, 'bitmap');
  const d = await modeSelect(a);
  const rd = await readIndex(a, 'FT-4782 ドールハウス棟');
  expect(d.value).toBe('bitmap');
  expect(readyBitmapCount(rd.text)).not.toBeNull();
  expect(rd.index?.kind).toBe('bitmap');
});

test('FT-4783 ビットマップの索引を作ったサイトを再起動して同じ箱・同じ方式で開き直すと、作り直さずに構築済みになる', async () => {
  const a = await start('FT-4783');
  await openPhysicsSite(a, fake, DH);
  await setPhysics(a, { mode: 'bitmap' });
  const nb = readyBitmapCount((await statusOf(a)).text)!;
  const B0 = (await probeCrop(a))!.box!;
  console.log(`FT-4783 nb=${nb} B0=${JSON.stringify(B0)}`);

  await a.close();
  await relaunch(a, fake, 'inst1');
  // 手順の補正: 口 H の印を付け、MutationObserver の記録も取る(判定は expectNotRebuilt。2026-11-08 タイル化のタスク)。
  const mark = (await ipcLog(a)).length;
  await startStatusRecorder(a);
  await a.openSite(DH.name);
  const seen = new Set<string>();
  const deadline = Date.now() + 30_000;
  let st = { state: null as string | null, points: 0, text: '' };
  for (;;) {
    if ((await a.testId('model-physics-collapse').count()) > 0) {
      st = await statusOf(a);
      seen.add(st.text);
      if (st.state === 'ready') break;
    } else if ((await a.testId('right-tool-models').count()) > 0 && (await a.testId('model3d-list').count()) === 0) {
      // 右パネルの区画が閉じていれば開く(区画の開閉は設定に残るが、起動の後に閉じていることがある)。
      await a.openSection('models').catch(() => undefined);
    }
    if (Date.now() > deadline) break;
    await a.page.waitForTimeout(100);
  }
  const observed = await stopStatusRecorder(a);
  console.log(`FT-4783 seen=${JSON.stringify([...seen])} observed=${JSON.stringify(observed)}`);
  await expectNotRebuilt(a, mark, 'FT-4783', [...seen], observed);
  expect(st.state).toBe('ready');
  expect(readyBitmapCount(st.text)).toBe(nb);
  await a.waitSettled();
  const m = await modeSelect(a);
  const r = await readIndex(a, 'FT-4783 再起動の後');
  expect(m.value).toBe('bitmap');
  expect(r.index).toEqual({ kind: 'bitmap', count: nb });
  const box = (await probeCrop(a))!.box!;
  for (let k = 0; k < 3; k++) {
    expect(Math.abs(box.center[k]! - B0.center[k]!)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(box.size[k]! - B0.size[k]!)).toBeLessThanOrEqual(0.01);
  }
  expect(Math.abs(box.yaw - B0.yaw)).toBeLessThanOrEqual(0.001);
});

test('FT-4784 ビットマップで立方体を壁へドラッグすると、壁の手前で止まって赤と接触点が出て、壁を越えない', async () => {
  const a = await start('FT-4784');
  await openPhysicsSite(a, fake, DH);
  await setPhysics(a, { mode: 'bitmap' });
  const { position: A } = await placeShape(a, 'box-a', 'c1', 56, 66);
  near(A.x, 56, 0.01, 'xa');
  near(A.y, 66, 0.01, 'ya');
  let j = { kind: '', contacts: 0 };
  let o: [string, string][] = [];
  let contacts = 0;
  await dragHandleTo(a, 'box-a', 'y', [56, 69, A.z], {
    beforeUp: async () => {
      j = await judgeJ(a);
      const p = await physicsProbe(a);
      o = overlaysOf(p);
      contacts = p.contacts;
      await a.shot('ft4784-bitmap-wall');
    },
  });
  const s = await positionOf(a, 'box-a');
  console.log(`FT-4784 A=${JSON.stringify(A)} J=${JSON.stringify(j)} PHY=${JSON.stringify(o)} contacts=${contacts} 離した後 ${JSON.stringify(s)}`);
  expect(j.kind).toBe('hit');
  expect(j.contacts).toBeGreaterThanOrEqual(1);
  expect(o).toContainEqual(['box-a', 'hit']);
  expect(contacts).toBeGreaterThanOrEqual(1);
  within(s.y + 0.5, 67.91, 67.98, '+y の面');
  near(s.x, A.x, 0.01, 'x');
  near(s.z, A.z, 0.01, 'z');
});

test('FT-4785 ビットマップで床の点を指して立方体を置くと、床の上に浮いて置かれ、食い込まず当たりにならない', async () => {
  const a = await start('FT-4785');
  await openPhysicsSite(a, fake, DH);
  await setPhysics(a, { mode: 'bitmap' });
  const { hit: P, position: A } = await placeShape(a, 'box-a', 'c1', 56, 64);
  const j = await judgeJ(a);
  const p = await physicsProbe(a);
  await a.shot('ft4785-bitmap-floor');
  console.log(`FT-4785 P=${JSON.stringify(P.point)} A=${JSON.stringify(A)} 底=${A.z - 0.5} J=${JSON.stringify(j)} PHY=${JSON.stringify(overlaysOf(p))}`);
  expect(P.point.z).toBeLessThan(0.05);
  near(A.x, 56, 0.01, 'x');
  near(A.y, 64, 0.01, 'y');
  within(A.z - 0.5, 0.023, 0.035, '底');
  expect(j.contacts).toBe(0);
  expect(p.overlays).toEqual([]);
});

test('FT-4786 ビットマップでも、45° 斜めの仕切りへ立方体を Y の軸だけでドラッグすると仕切りに沿って滑る', async () => {
  const a = await start('FT-4786');
  await openPhysicsSite(a, fake, SLANT);
  await setPhysics(a, { mode: 'bitmap' });
  const { position: C } = await placeShape(a, 'box-c', 'c1', 57.5, 61.5);
  near(C.x, 57.5, 0.01, 'xc');
  near(C.y, 61.5, 0.01, 'yc');
  within(C.z - 0.5, 0.023, 0.035, '底');
  let j = { kind: '', contacts: 0 };
  await dragHandleTo(a, 'box-c', 'y', [C.x, 67.5, C.z], {
    beforeUp: async () => {
      j = await judgeJ(a);
      await a.shot('ft4786-bitmap-slant');
    },
  });
  const s = await positionOf(a, 'box-c');
  console.log(`FT-4786 C=${JSON.stringify(C)} J=${JSON.stringify(j)} 離した後 ${JSON.stringify(s)} x+y=${s.x + s.y} x-y=${s.x - s.y} x の減り=${C.x - s.x}`);
  expect(j.kind).toBe('hit');
  expect(j.contacts).toBeGreaterThanOrEqual(1);
  within(s.x + s.y, 120.87, 120.99, 'x + y');
  near(s.x - s.y, C.x - 67.5, 0.25, 'x − y');
  expect(C.x - s.x).toBeGreaterThanOrEqual(1.5 - EPS);
  near(s.z, C.z, 0.01, 'z');
});

test('FT-4787 ビットマップでも、段差の既定 3 cm で 2 cm の板は乗り越えて上に乗り、5 cm の板の手前では止まる', async () => {
  const a = await start('FT-4787');
  await openPhysicsSite(a, fake, DH);
  await setPhysics(a, { mode: 'bitmap' });
  const { position: SA } = await placeShape(a, 'slab-a', 's2', 56, 64);
  await placeShape(a, 'slab-b', 's5', 53, 64);
  await placeShape(a, 'box-a', 'c1', 56, 62);
  const za0 = SA.z - 0.01;
  within(za0, 0.023, 0.035, 'za0');
  await selectMove(a, 'box-a');
  await dragHandleTo(a, 'box-a', 'y', [56, 64, (await positionOf(a, 'box-a')).z]);
  const s1 = await positionOf(a, 'box-a');
  console.log(`FT-4787 za0=${za0} slab-a の上 ${JSON.stringify(s1)} 底=${s1.z - 0.5}`);
  near(s1.y, 64, 0.05, 'y');
  near(s1.z - 0.5, za0 + 0.04, 0.005, '底');
  let j = { kind: '', contacts: 0 };
  let o: [string, string][] = [];
  await dragHandleTo(a, 'box-a', 'x', [52, 64, s1.z], {
    beforeUp: async () => {
      j = await judgeJ(a);
      o = overlaysOf(await physicsProbe(a));
    },
  });
  const s2 = await positionOf(a, 'box-a');
  console.log(`FT-4787 slab-b の手前 J=${JSON.stringify(j)} PHY=${JSON.stringify(o)} ${JSON.stringify(s2)} 底=${s2.z - 0.5}`);
  expect(j.kind).toBe('hit');
  expect(o).toContainEqual(['slab-b', 'hit']);
  within(s2.x - 0.5, 53.5, 53.55, '−x の面');
  within(s2.z - 0.5, 0.023, 0.035, '底');
});

test('FT-4788 v 5 cm のビットマップでも、置いた立方体は床の上に、壁へのドラッグは壁の手前に止まり、ずれは v に応じた幅に収まる', async () => {
  const a = await start('FT-4788');
  await openPhysicsSite(a, fake, DH);
  await setPhysics(a, { voxelCm: 5, mode: 'bitmap' });
  const st = await statusOf(a);
  const n5 = readyBitmapCount(st.text, 5);
  console.log(`FT-4788 status=${JSON.stringify(st)}`);
  expect(n5, st.text).not.toBeNull();
  expect(n5!).toBeGreaterThanOrEqual(1);
  const { position: A } = await placeShape(a, 'box-a', 'c1', 56, 66);
  // 仕様の下限 0.039(0.4 v)を、機能設計 §65.7.1 の包む球の最小の浮き √3/2 − 1/2 ≈ 0.366 v に合わせて 0.02 + 0.366 × 0.05 ≈ 0.0383 へ補正(床の点の格子とボクセルの中心がそろうと最小になる。v 1 cm の FT-4785 も 0.366 v で 0.0237)。
  within(A.z - 0.5, 0.02 + ((Math.sqrt(3) - 1) / 2) * 0.05 - 0.0002, 0.091, '底');
  let j = { kind: '', contacts: 0 };
  await dragHandleTo(a, 'box-a', 'y', [56, 69, A.z], { beforeUp: async () => void (j = await judgeJ(a)) });
  const s = await positionOf(a, 'box-a');
  console.log(`FT-4788 A=${JSON.stringify(A)} J=${JSON.stringify(j)} 離した後 ${JSON.stringify(s)}`);
  expect(j.kind).toBe('hit');
  within(s.y + 0.5, 67.86, 67.98, '+y の面');
});

test('FT-4789 索引の方式を代表点へ戻すと作り直され、状態行が「n 点・v 1 cm」の形と元の点の数に戻る', async () => {
  const a = await start('FT-4789');
  const n0 = await openPhysicsSite(a, fake, DH);
  await setPhysics(a, { mode: 'bitmap' });
  const r1 = await readIndex(a, 'FT-4789 ビットマップ');
  expect(readyBitmapCount(r1.text)).not.toBeNull();
  expect(r1.index?.kind).toBe('bitmap');
  await setPhysics(a, { mode: 'points' });
  const m = await modeSelect(a);
  const r2 = await readIndex(a, 'FT-4789 代表点へ戻した後');
  expect(m.value).toBe('points');
  expect(readyCount(r2.text)).toBe(n0);
  expect(r2.index).toEqual({ kind: 'points', count: n0 });
});

test('FT-4790 索引の方式の選択欄とビットマップの状態行の文言が ja / en で替わる', async () => {
  const a = await start('FT-4790');
  await openPhysicsSite(a, fake, DH);
  await setPhysics(a, { mode: 'bitmap' });
  const nb = readyBitmapCount((await statusOf(a)).text)!;
  const count = nb.toLocaleString('en-US');
  const read = async (): Promise<{ options: string[]; value: string; status: string }> => {
    const m = await modeSelect(a);
    return { options: m.options.map((o) => o.text), value: m.value, status: (await statusOf(a)).text };
  };
  const ja1 = await read();
  console.log(`FT-4790 ja ${JSON.stringify(ja1)}`);
  expect(ja1.options).toEqual([JA.modelPhysics.mode.points, JA.modelPhysics.mode.bitmap]);
  expect(ja1.options[0]).toContain('代表点(平均)');
  expect(ja1.options[1]).toContain('ビットマップ');
  expect(ja1.status).toBe(fill(JA.modelPhysics.status['readyBitmap']!, { count, v: '1' }));

  await a.toggleLanguage();
  await expect(a.page.locator('html')).toHaveAttribute('lang', 'en');
  await expect.poll(async () => (await statusOf(a)).text).toBe(fill(EN.modelPhysics.status['readyBitmap']!, { count, v: '1' }));
  const en = await read();
  console.log(`FT-4790 en ${JSON.stringify(en)}`);
  expect(en.options).toEqual([EN.modelPhysics.mode.points, EN.modelPhysics.mode.bitmap]);
  expect(en.value).toBe('bitmap');
  const japanese = /[぀-ヿ一-鿿]/;
  for (const t of [...en.options, en.status]) expect(japanese.test(t), t).toBe(false);
  await a.shot('ft4790-en');

  await a.toggleLanguage();
  await expect(a.page.locator('html')).toHaveAttribute('lang', 'ja');
  await expect.poll(async () => (await statusOf(a)).text).toBe(ja1.status);
  const ja2 = await read();
  console.log(`FT-4790 ja に戻した後 ${JSON.stringify(ja2)}`);
  expect(ja2).toEqual(ja1);
});

type IpcEntry = { channel: string; args: unknown; result?: unknown };
const ipcLog = async (a: AppHandle): Promise<IpcEntry[]> => (await a.app.evaluate(() => (globalThis as unknown as { __siteVantageTest: { ipcLog(): unknown[] } }).__siteVantageTest.ipcLog())) as IpcEntry[];

/**
 * 「作り直していない」の判定(FT-4783・FT-4792・FT-4794 の手順の補正)。キャッシュを読む間の状態 loading も状態行は段階の無い「索引: 構築中 0%」を出す(パネルの statusText が loading と building を同じ文言で出す)ので、
 * 「構築中」の有無ではなく、(1) 段階の括弧の付いた構築中の行(構築の段階 hierarchy・points・voxel)が 100 ms の読み取りにも MutationObserver の記録にも無いこと、(2) 口 H の ipcLog で、印の後に physics:index-open が値を返し physics:index-read が 1 回以上あり、physics:index-put-begin(構築の後の保存)が無いこと、で見る。
 */
async function expectNotRebuilt(a: AppHandle, mark: number, label: string, seen: readonly string[], observed: readonly string[]): Promise<void> {
  const staged = /構築中.*[((]/;
  const after = (await ipcLog(a)).slice(mark).filter((e) => e.channel.startsWith('physics:index-'));
  const count = (ch: string): number => after.filter((e) => e.channel === ch).length;
  const opens = after.filter((e) => e.channel === 'physics:index-open').map((e) => e.result);
  console.log(`${label} 段階なしの構築中(loading): seen=${seen.filter((t) => t.includes('構築中')).length} observed=${observed.filter((t) => t.includes('構築中')).length}、ipc: open=${JSON.stringify(opens)} read=${count('physics:index-read')} put-begin=${count('physics:index-put-begin')} put-chunk=${count('physics:index-put-chunk')}`);
  expect(seen.filter((t) => staged.test(t)), 'seen の段階付きの構築中').toEqual([]);
  expect(observed.filter((t) => staged.test(t)), 'observed の段階付きの構築中').toEqual([]);
  expect(opens.length).toBeGreaterThanOrEqual(1);
  expect(JSON.stringify(opens.at(-1))).not.toMatch(/null|false/);
  expect(count('physics:index-read')).toBeGreaterThanOrEqual(1);
  expect(count('physics:index-put-begin')).toBe(0);
}

/** 再起動の後にサイトを開き、開いた時から 100 ms ごとに状態行を読んで構築済みまで待つ(上限 30 秒。FT-4783 と同じ読み方)。読んだ行と、MutationObserver で集めた行も返す。 */
async function openAndWatch(a: AppHandle, name: string): Promise<{ seen: string[]; observed: string[]; mark: number; st: { state: string | null; points: number; text: string } }> {
  const mark = (await ipcLog(a)).length;
  await startStatusRecorder(a);
  await a.openSite(name);
  const seen = new Set<string>();
  const deadline = Date.now() + 30_000;
  let st = { state: null as string | null, points: 0, text: '' };
  for (;;) {
    if ((await a.testId('model-physics-collapse').count()) > 0) {
      st = await statusOf(a);
      seen.add(st.text);
      if (st.state === 'ready') break;
    } else if ((await a.testId('right-tool-models').count()) > 0 && (await a.testId('model3d-list').count()) === 0) {
      await a.openSection('models').catch(() => undefined);
    }
    if (Date.now() > deadline) break;
    await a.page.waitForTimeout(100);
  }
  const observed = await stopStatusRecorder(a);
  return { seen: [...seen], observed, mark, st };
}

test('FT-4791 タイルの一辺を 3 m にしてビットマップで作り直すと、構築中の状態行に「タイル i / n」が出て、ボクセル数がタイルを切らないときと同じになる', async () => {
  const a = await start('FT-4791');
  await openPhysicsSite(a, fake, DH);
  await setPhysics(a, { mode: 'bitmap' });
  const nb = readyBitmapCount((await statusOf(a)).text)!;
  console.log(`FT-4791 nb=${nb}`);
  await physicsTuning(a, { tile: 3 });
  // 手順の補正: 100 ms ごとの読み取りに加え、状態行の変化を MutationObserver で集める(構築が速く、途中の行を 100 ms では拾えないことがある)。
  await startStatusRecorder(a);
  await a.testId('model-physics-rebuild').click();
  const seen = new Set<string>();
  const t0 = Date.now();
  let started = false;
  for (;;) {
    const st = await statusOf(a);
    seen.add(st.text);
    if (st.state !== 'ready') started = true;
    if ((started || Date.now() - t0 > 3_000) && st.state === 'ready' && readyBitmapCount(st.text) !== null) break;
    if (Date.now() - t0 > 60_000) break;
    await a.page.waitForTimeout(100);
  }
  const observed = await stopStatusRecorder(a);
  console.log(`FT-4791 seen=${JSON.stringify([...seen])} observed=${JSON.stringify(observed)}`);
  const re = /^索引: 構築中 .*%.*タイル (\d+) \/ (\d+)/;
  const tiles = [...new Set([...seen, ...observed])].map((t) => re.exec(t)).filter((m): m is RegExpExecArray => m !== null).map((m) => [Number(m[1]), Number(m[2])] as const);
  console.log(`FT-4791 tiles=${JSON.stringify(tiles)} (100 ms の読み取りで拾えた行: ${[...seen].filter((t) => re.test(t)).length})`);
  expect(tiles.length).toBeGreaterThanOrEqual(1);
  for (const [i, n] of tiles) {
    expect(n).toBeGreaterThanOrEqual(2);
    within(i, 1, n, 'i');
  }
  const r = await readIndex(a, 'FT-4791 タイル 3 m');
  expect(readyBitmapCount(r.text)).toBe(nb);
  expect(r.points).toBe(nb);
  expect(r.index).toEqual({ kind: 'bitmap', count: nb });
  await a.shot('ft4791-tiled');
});

test('FT-4792 塊を 1 MiB にしてビットマップの索引を保存し、再起動して塊 1 MiB のまま同じ箱・方式で開き直すと、作り直さずに構築済みになる', async () => {
  const a = await start('FT-4792');
  await openPhysicsSite(a, fake, DH);
  await physicsTuning(a, { chunk: 1048576 });
  await setPhysics(a, { mode: 'bitmap' });
  const st0 = await statusOf(a);
  const nb = readyBitmapCount(st0.text);
  console.log(`FT-4792 nb=${nb} status=${JSON.stringify(st0)}`);
  expect(nb, st0.text).not.toBeNull();
  await a.page.waitForTimeout(5_000);

  await a.close();
  await relaunch(a, fake, 'inst1');
  await physicsTuning(a, { chunk: 1048576 });
  const { seen, observed, mark, st } = await openAndWatch(a, DH.name);
  console.log(`FT-4792 seen=${JSON.stringify(seen)} observed=${JSON.stringify(observed)}`);
  await expectNotRebuilt(a, mark, 'FT-4792', seen, observed);
  expect(st.state).toBe('ready');
  expect(readyBitmapCount(st.text)).toBe(nb);
  await a.waitSettled();
  const m = await modeSelect(a);
  const r = await readIndex(a, 'FT-4792 再起動の後');
  expect(m.value).toBe('bitmap');
  expect(r.index).toEqual({ kind: 'bitmap', count: nb });
});

test('FT-4793 代表点の方式でもタイルの一辺を 3 m にして作り直すと、点の数がタイルを切らないときと同じになる', async () => {
  const a = await start('FT-4793');
  const n0 = await openPhysicsSite(a, fake, DH);
  console.log(`FT-4793 n0=${n0}`);
  await physicsTuning(a, { tile: 3 });
  await startStatusRecorder(a);
  await a.testId('model-physics-rebuild').click();
  // 押した後に構築中を経て構築済みへ戻るまで待つ(構築中を拾えなくても 3 秒経てば構築済みで抜ける)。
  const t0 = Date.now();
  await expect.poll(async () => {
    const st = await statusOf(a);
    return Date.now() - t0 > 3_000 && st.state === 'ready' && readyCount(st.text) !== null;
  }, { timeout: 60_000 }).toBe(true);
  const observed = await stopStatusRecorder(a);
  console.log(`FT-4793 observed=${JSON.stringify(observed)}`);
  expect(observed.some((t) => t.includes('構築中'))).toBe(true);
  const m = await modeSelect(a);
  const r = await readIndex(a, 'FT-4793 タイル 3 m');
  expect(m.value).toBe('points');
  expect(readyCount(r.text)).toBe(n0);
  expect(r.points).toBe(n0);
  expect(r.index).toEqual({ kind: 'points', count: n0 });
});

test('FT-4794 タイルを切らずに保存した索引を、再起動してタイルの一辺 3 m で同じ箱・方式で開き直すと、作り直さずに構築済みになる', async () => {
  const a = await start('FT-4794');
  await openPhysicsSite(a, fake, DH);
  await setPhysics(a, { mode: 'bitmap' });
  const nb = readyBitmapCount((await statusOf(a)).text)!;
  console.log(`FT-4794 nb=${nb}`);
  await a.page.waitForTimeout(5_000);

  await a.close();
  await relaunch(a, fake, 'inst1');
  await physicsTuning(a, { tile: 3 });
  const { seen, observed, mark, st } = await openAndWatch(a, DH.name);
  console.log(`FT-4794 seen=${JSON.stringify(seen)} observed=${JSON.stringify(observed)}`);
  await expectNotRebuilt(a, mark, 'FT-4794', seen, observed);
  expect(st.state).toBe('ready');
  expect(readyBitmapCount(st.text)).toBe(nb);
  const r = await readIndex(a, 'FT-4794 再起動の後');
  expect(r.index).toEqual({ kind: 'bitmap', count: nb });
});
