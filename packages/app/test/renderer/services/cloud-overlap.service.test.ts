// 重なりの整理のレンダラのサービス(詳細設計 §74.5)。単体試験仕様 test-unit/overlap-2.yml の UT-9782〜UT-9789・UT-9980・UT-9981・UT-9986・UT-9988、model-physics-7.yml の UT-9926。
// bridge は作り物(表は待たせて試験が返す)、サイトと設定は signal の作り物。sync() は app.config の effect の代わりに試験が直に呼ぶ。
import { signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type AppSettings, type SettingsPatch } from '../../../src/shared/bridge-api.ts';
import type { OverlapEvent, OverlapState, OverlapTableView } from '../../../src/shared/overlap-api.ts';
import type { OverlapGrid } from '../../../src/shared/overlap-grid.ts';
import { WinnerTable } from '../../../src/shared/overlap-table.ts';
import { err, ok, type Result } from '../../../src/shared/result.ts';
import { CloudOverlapService, OverlapJudgeLink } from '../../../src/renderer/services/cloud-overlap.service.ts';
import { mergeSettings } from '../../../src/renderer/services/settings.service.ts';
import type { OverlapJudge } from '../../../src/renderer/view/cloud-overlap.ts';

const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

const GRID: OverlapGrid = { origin: [0, 0, 0], interval: 0.05, dims: [4, 4, 4] };
/** 空の表(普通の ArrayBuffer の wire。レンダラは build を呼ばない)。 */
const view = (generation: number): OverlapTableView => ({ generation, grid: GRID, table: { keys: new Uint32Array(16), values: new Uint8Array(16), heights: new Uint32Array(16), size: 0, survivors: [] } });

type TableAnswer = Result<OverlapTableView | null>;

function setup(opts: { overlap?: boolean; handle?: number | null; on?: boolean } = {}) {
  const handle = signal<number | null>(opts.handle === undefined ? 7 : opts.handle);
  const overlap = signal(opts.overlap ?? true);
  const datasets = signal<readonly { id: number; visible: boolean }[]>([
    { id: 1, visible: true },
    { id: 2, visible: true },
    { id: 3, visible: true },
  ]);
  const settings = signal<AppSettings>(mergeSettings(DEFAULT_SETTINGS, { cloudOverlap: opts.on ?? true }));
  const tables: { readonly handle: number; readonly resolve: (r: TableAnswer) => void }[] = [];
  const bridge = {
    overlapStart: vi.fn(async (_h: number): Promise<Result<null>> => ok(null)),
    overlapHidden: vi.fn(async (_h: number, _ids: readonly number[]): Promise<Result<null>> => ok(null)),
    overlapTable: vi.fn((h: number) => new Promise<TableAnswer>((resolve) => tables.push({ handle: h, resolve }))),
  };
  const patch = vi.fn(async (p: SettingsPatch) => {
    settings.set(mergeSettings(settings(), p));
    return true;
  });
  const svc = new CloudOverlapService({ bridge, site: { handle, overlap, datasets }, settings: { settings, patch } });
  const ev = (generation: number, state: OverlapState = 'counting', percent = 0, h = handle() ?? 0, levelsDone = 0, levelsTotal = 5): void => svc.event({ handle: h, generation, state, percent, levelsDone, levelsTotal } satisfies OverlapEvent);
  return { svc, bridge, handle, overlap, datasets, settings, patch, tables, ev };
}

describe('UT-9782 機能の口が偽(IVION)のサイトでは行が null で、overlap: の IPC を 1 つも出さない', () => {
  it('入・隠した行・知らせ・入切があっても、ブリッジの overlap* を呼ばない', async () => {
    const t = setup({ overlap: false });
    t.svc.sync();
    t.datasets.set([{ id: 1, visible: false }]);
    t.svc.sync();
    t.ev(1, 'done', 100);
    t.svc.setEnabled(false);
    t.svc.sync();
    t.svc.setEnabled(true);
    t.svc.sync();
    await flush();
    expect(t.svc.row()).toBeNull();
    expect(t.bridge.overlapStart).not.toHaveBeenCalled();
    expect(t.bridge.overlapHidden).not.toHaveBeenCalled();
    expect(t.bridge.overlapTable).not.toHaveBeenCalled();
    expect(t.svc.state()).toBeNull();
    expect(t.svc.judge()).toBeNull();
  });
});

describe('UT-9783 overlapStart は入のときだけ handle ごとに 1 度(切にしても止めず、入 → 切 → 入でも送り直さない)', () => {
  it('a. 開いて入なら 1 度、sync を重ねても 1 度', () => {
    const t = setup();
    t.svc.sync();
    t.svc.sync();
    expect(t.bridge.overlapStart).toHaveBeenCalledTimes(1);
    expect(t.bridge.overlapStart).toHaveBeenLastCalledWith(7);
  });
  it('b. 切で開けば送らず、切 → 入で 1 度', async () => {
    const t = setup({ on: false });
    t.svc.sync();
    expect(t.bridge.overlapStart).not.toHaveBeenCalled();
    t.svc.setEnabled(true);
    await flush();
    expect(t.patch).toHaveBeenCalledWith({ cloudOverlap: true });
    t.svc.sync();
    expect(t.bridge.overlapStart).toHaveBeenCalledTimes(1);
  });
  it('c. 入 → 切 → 入でも 1 度だけ。別の handle を開けばその handle で 1 度', async () => {
    const t = setup();
    t.svc.sync();
    t.svc.setEnabled(false);
    await flush();
    t.svc.sync();
    t.svc.setEnabled(true);
    await flush();
    t.svc.sync();
    expect(t.bridge.overlapStart).toHaveBeenCalledTimes(1);
    t.handle.set(null);
    t.svc.sync();
    t.handle.set(8);
    t.svc.sync();
    expect(t.bridge.overlapStart).toHaveBeenCalledTimes(2);
    expect(t.bridge.overlapStart).toHaveBeenLastCalledWith(8);
  });
  it('d. handle が無ければ送らない', () => {
    const t = setup({ handle: null });
    t.svc.sync();
    expect(t.bridge.overlapStart).not.toHaveBeenCalled();
  });
});

describe('UT-9784 隠した行の id が変わるたび、入切によらず overlapHidden を送り、隠すだけでは始めない', () => {
  it('a. 切の間も送る。何も隠していなければ送らない。同じ列では送り直さない', () => {
    const t = setup({ on: false });
    t.svc.sync();
    expect(t.bridge.overlapHidden).not.toHaveBeenCalled();
    t.datasets.set([
      { id: 1, visible: true },
      { id: 3, visible: false },
      { id: 2, visible: false },
    ]);
    t.svc.sync();
    t.svc.sync();
    expect(t.bridge.overlapHidden).toHaveBeenCalledTimes(1);
    expect(t.bridge.overlapHidden).toHaveBeenLastCalledWith(7, [2, 3]);
    expect(t.bridge.overlapStart).not.toHaveBeenCalled();
    t.datasets.set([
      { id: 1, visible: true },
      { id: 2, visible: true },
      { id: 3, visible: true },
    ]);
    t.svc.sync();
    expect(t.bridge.overlapHidden).toHaveBeenCalledTimes(2);
    expect(t.bridge.overlapHidden).toHaveBeenLastCalledWith(7, []);
  });
  it('b. 別の handle では、その handle の読み取りプロセスへ今の列を送り直す', () => {
    const t = setup();
    t.datasets.set([{ id: 1, visible: false }]);
    t.svc.sync();
    t.handle.set(9);
    t.svc.sync();
    expect(t.bridge.overlapHidden.mock.calls).toEqual([
      [7, [1]],
      [9, [1]],
    ]);
  });
});

describe('UT-9785 知らせの世代が持っている表より新しいときだけ overlap:table で引き、wire から判定を作る', () => {
  it('a. 世代 1 で 1 度引いて判定を作り、同じ世代の知らせ(進み具合だけ)では引かない', async () => {
    const t = setup();
    t.svc.sync();
    t.ev(0, 'counting', 10);
    expect(t.bridge.overlapTable).not.toHaveBeenCalled();
    t.ev(1, 'counting', 20);
    expect(t.bridge.overlapTable).toHaveBeenCalledTimes(1);
    expect(t.bridge.overlapTable).toHaveBeenLastCalledWith(7);
    t.tables[0]!.resolve(ok(view(1)));
    await flush();
    const judge = t.svc.judge()!;
    expect(judge.generation).toBe(1);
    expect(judge.grid).toEqual(GRID);
    expect(judge.table).toBeInstanceOf(WinnerTable);
    expect(judge.table.size).toBe(0);
    t.ev(1, 'counting', 30);
    t.ev(1, 'done', 100);
    await flush();
    expect(t.bridge.overlapTable).toHaveBeenCalledTimes(1);
  });
  it('b. 引いている間に世代 2・3 が来ると、終わった後に 1 度だけ引き直す', async () => {
    const t = setup();
    t.svc.sync();
    t.ev(1);
    t.ev(2);
    t.ev(3);
    expect(t.bridge.overlapTable).toHaveBeenCalledTimes(1);
    t.tables[0]!.resolve(ok(view(1)));
    await flush();
    expect(t.bridge.overlapTable).toHaveBeenCalledTimes(2);
    t.tables[1]!.resolve(ok(view(3)));
    await flush();
    expect(t.bridge.overlapTable).toHaveBeenCalledTimes(2);
    expect(t.svc.judge()?.generation).toBe(3);
  });
  it('c. 引いた表が待っている世代まで届いていれば引き直さない', async () => {
    const t = setup();
    t.svc.sync();
    t.ev(1);
    t.ev(2);
    t.tables[0]!.resolve(ok(view(2)));
    await flush();
    expect(t.bridge.overlapTable).toHaveBeenCalledTimes(1);
    expect(t.svc.judge()?.generation).toBe(2);
  });
  it('d. aborted は捨てる(判定はそのまま、引き直さない)。表が無い(null)なら判定は null のまま', async () => {
    const t = setup();
    t.svc.sync();
    t.ev(1);
    t.ev(2);
    t.tables[0]!.resolve(err('aborted'));
    await flush();
    expect(t.bridge.overlapTable).toHaveBeenCalledTimes(1);
    expect(t.svc.judge()).toBeNull();
    t.ev(2);
    expect(t.bridge.overlapTable).toHaveBeenCalledTimes(2);
    t.tables[1]!.resolve(ok(null));
    await flush();
    expect(t.svc.judge()).toBeNull();
  });
  it('e. 古い世代の表が返っても、持っている判定を替えない', async () => {
    const t = setup();
    t.svc.sync();
    t.ev(2);
    t.tables[0]!.resolve(ok(view(2)));
    await flush();
    const before = t.svc.judge();
    t.ev(3);
    t.tables[1]!.resolve(ok(view(1)));
    await flush();
    expect(t.svc.judge()).toBe(before);
  });
});

describe('UT-9786 吹き出しの行: preparing・counting は入切によらず「数え中」と percent、tooMany・stopped は知らせ、done は status が null', () => {
  it('状態ごとの行', async () => {
    const t = setup();
    t.svc.sync();
    expect(t.svc.row()).toEqual({ on: true, status: null });
    t.ev(0, 'preparing', 0);
    expect(t.svc.row()).toEqual({ on: true, status: { kind: 'counting', percent: 0 } });
    t.ev(0, 'counting', 37);
    expect(t.svc.row()).toEqual({ on: true, status: { kind: 'counting', percent: 37 } });
    t.svc.setEnabled(false);
    await flush();
    expect(t.svc.row()).toEqual({ on: false, status: { kind: 'counting', percent: 37 } });
    expect(t.svc.percent()).toBe(37);
    t.ev(0, 'done', 100);
    expect(t.svc.row()).toEqual({ on: false, status: null });
    t.ev(0, 'tooMany', 0);
    expect(t.svc.row()?.status).toEqual({ kind: 'tooMany' });
    t.ev(0, 'stopped', 40);
    expect(t.svc.row()?.status).toEqual({ kind: 'stopped' });
  });
});

describe('UT-9787 handle が替わる・閉じると判定と状態を捨て、別の handle の知らせと前の handle の表の応えを捨てる', () => {
  it('a. 別の handle の知らせは捨てる', () => {
    const t = setup();
    t.svc.sync();
    t.ev(1, 'counting', 50, 99);
    expect(t.svc.state()).toBeNull();
    expect(t.bridge.overlapTable).not.toHaveBeenCalled();
  });
  it('b. 閉じると判定・状態・進み具合が消え、開き直した handle は世代 1 からまた引く', async () => {
    const t = setup();
    t.svc.sync();
    t.ev(1, 'done', 100);
    t.tables[0]!.resolve(ok(view(1)));
    await flush();
    expect(t.svc.judge()?.generation).toBe(1);
    t.handle.set(null);
    t.svc.sync();
    expect(t.svc.judge()).toBeNull();
    expect(t.svc.state()).toBeNull();
    expect(t.svc.percent()).toBe(0);
    t.handle.set(8);
    t.svc.sync();
    t.ev(1, 'done', 100);
    expect(t.bridge.overlapTable).toHaveBeenLastCalledWith(8);
  });
  it('c. 引いている間に handle が替わると、前の handle の応えは捨てる(新しい handle の引き方を止めない)', async () => {
    const t = setup();
    t.svc.sync();
    t.ev(1);
    t.handle.set(8);
    t.svc.sync();
    t.ev(1);
    expect(t.bridge.overlapTable).toHaveBeenCalledTimes(2);
    t.tables[0]!.resolve(ok(view(5)));
    await flush();
    expect(t.svc.judge()).toBeNull();
    t.tables[1]!.resolve(ok(view(1)));
    await flush();
    expect(t.svc.judge()?.generation).toBe(1);
  });
  it('d. 機能の口が偽になっても(IVION のサイトへ替えた)判定と状態を捨てる', async () => {
    const t = setup();
    t.svc.sync();
    t.ev(1, 'done', 100);
    t.tables[0]!.resolve(ok(view(1)));
    await flush();
    t.overlap.set(false);
    t.svc.sync();
    expect(t.svc.judge()).toBeNull();
    expect(t.svc.row()).toBeNull();
  });
});

describe('UT-9788 OverlapJudgeLink は handle が替わる・閉じるたび、新しい判定の前に null を渡して前の印を外す', () => {
  const judge = (generation: number): OverlapJudge => ({ generation, grid: GRID, table: new WinnerTable(view(generation).table) });
  it('同じ handle では判定だけ、替われば null → 判定、閉じれば null、view が無ければ何もしない', () => {
    const link = new OverlapJudgeLink();
    const calls: (number | null)[] = [];
    const target = { setOverlapJudge: (j: OverlapJudge | null) => calls.push(j?.generation ?? null) };
    link.apply(target, 7, null);
    expect(calls).toEqual([null, null]);
    calls.length = 0;
    link.apply(target, 7, judge(1));
    link.apply(target, 7, judge(2));
    expect(calls).toEqual([1, 2]);
    calls.length = 0;
    // 新しい handle の最初の表(世代 1)が、前の handle で押した世代と重なっても古い印が残らない。
    link.apply(target, 8, judge(1));
    expect(calls).toEqual([null, 1]);
    calls.length = 0;
    link.apply(target, null, null);
    expect(calls).toEqual([null, null]);
    expect(() => link.apply(null, 9, judge(1))).not.toThrow();
  });
});

describe('UT-9789 setEnabled は設定の cloudOverlap へ書き、probe は試験の口の形で返す', () => {
  it('a. 今と同じ値は書かない', async () => {
    const t = setup();
    t.svc.setEnabled(true);
    expect(t.patch).not.toHaveBeenCalled();
    t.svc.setEnabled(false);
    await flush();
    expect(t.patch).toHaveBeenCalledWith({ cloudOverlap: false });
    expect(t.svc.enabled()).toBe(false);
  });
  it('b. 知らせが無ければ state は off。resumedLevels は最初の counting・done の levelsDone、generation は当てている表の世代', async () => {
    const t = setup();
    t.svc.sync();
    expect(t.svc.probe()).toEqual({ on: true, state: 'off', percent: 0, generation: 0, resumedLevels: null, levelsTotal: 0 });
    t.ev(0, 'preparing', 0, 7, 0, 6);
    expect(t.svc.probe().resumedLevels).toBeNull();
    t.ev(1, 'counting', 40, 7, 3, 6);
    t.ev(1, 'counting', 70, 7, 5, 6);
    t.tables[0]!.resolve(ok(view(1)));
    await flush();
    expect(t.svc.probe()).toEqual({ on: true, state: 'counting', percent: 70, generation: 1, resumedLevels: 3, levelsTotal: 6 });
  });
});

describe('UT-9926 pending は入で数え終えていない・表を引いている途中・追い始めていない handle の間だけ真で、done・stopped・tooMany・始められなかったとき、切・IVION では偽', () => {
  it('a. 入で開くと知らせの前・preparing・counting は真、done で表を引いている間は真、引き終えると偽', async () => {
    const t = setup();
    expect(t.svc.pending()).toBe(true);
    t.svc.sync();
    expect(t.svc.pending()).toBe(true);
    t.ev(1, 'preparing');
    expect(t.svc.pending()).toBe(true);
    t.ev(2, 'counting', 40);
    expect(t.svc.pending()).toBe(true);
    t.tables[0]!.resolve(ok(view(2)));
    await flush();
    expect(t.svc.pending()).toBe(true);
    t.ev(3, 'done', 100);
    expect(t.svc.pending()).toBe(true);
    t.tables[1]!.resolve(ok(view(3)));
    await flush();
    expect(t.svc.pending()).toBe(false);
    expect(t.svc.judge()?.generation).toBe(3);
  });
  it('b. done で引く表が無い(世代が同じ)ならすぐ偽、stopped・tooMany も偽', () => {
    for (const state of ['done', 'stopped', 'tooMany'] as const) {
      const t = setup();
      t.svc.sync();
      t.ev(0, state);
      expect(t.svc.pending()).toBe(false);
    }
  });
  it('c. 表の引きが失敗しても偽(判定は前のまま)', async () => {
    const t = setup();
    t.svc.sync();
    t.ev(1, 'done', 100);
    expect(t.svc.pending()).toBe(true);
    t.tables[0]!.resolve(err('aborted'));
    await flush();
    expect(t.svc.pending()).toBe(false);
    expect(t.svc.judge()).toBeNull();
  });
  it('d. 切・機能の口が偽(IVION)・閉じていれば偽', () => {
    expect(setup({ on: false }).svc.pending()).toBe(false);
    const ivion = setup({ overlap: false });
    ivion.svc.sync();
    expect(ivion.svc.pending()).toBe(false);
    expect(setup({ handle: null }).svc.pending()).toBe(false);
  });
  it('e. overlapStart が失敗すれば偽', async () => {
    const t = setup();
    t.bridge.overlapStart.mockResolvedValueOnce(err('offline'));
    t.svc.sync();
    expect(t.svc.pending()).toBe(true);
    await flush();
    expect(t.svc.pending()).toBe(false);
  });
  it('f. 数え終えた後に別の handle を開くと、追い直すまで真', () => {
    const t = setup();
    t.svc.sync();
    t.ev(0, 'done');
    expect(t.svc.pending()).toBe(false);
    t.handle.set(8);
    expect(t.svc.pending()).toBe(true);
    t.svc.sync();
    expect(t.svc.pending()).toBe(true);
    t.ev(0, 'done', 100, 8);
    expect(t.svc.pending()).toBe(false);
  });
});

describe('UT-9980 overlapStart が失敗すると行は「止まった」を出し、次の sync(入切・隠し方の替わり)で頼み直す(§74.5.1)', () => {
  it('a. Result の誤り: 止まったを出し、切 → 入で 1 度だけ送り直す。送り直したら止まったを消し、待つ', async () => {
    const t = setup();
    t.bridge.overlapStart.mockResolvedValueOnce(err('offline'));
    t.svc.sync();
    await flush();
    expect(t.svc.row()).toEqual({ on: true, status: { kind: 'stopped' } });
    expect(t.svc.probe().state).toBe('off');
    t.svc.setEnabled(false);
    await flush();
    t.svc.sync();
    expect(t.bridge.overlapStart).toHaveBeenCalledTimes(1);
    t.svc.setEnabled(true);
    await flush();
    t.svc.sync();
    expect(t.bridge.overlapStart).toHaveBeenCalledTimes(2);
    expect(t.svc.row()?.status).toBeNull();
    expect(t.svc.pending()).toBe(true);
    await flush();
    t.svc.sync();
    expect(t.bridge.overlapStart).toHaveBeenCalledTimes(2);
  });
  it('b. 例外でも同じ。閉じるのと競った前の handle の失敗は今の handle に効かない', async () => {
    const t = setup();
    t.bridge.overlapStart.mockRejectedValueOnce(new Error('ipc'));
    t.svc.sync();
    await flush();
    expect(t.svc.row()?.status).toEqual({ kind: 'stopped' });
    t.svc.sync();
    expect(t.bridge.overlapStart).toHaveBeenCalledTimes(2);
    let fail!: (r: Result<null>) => void;
    t.bridge.overlapStart.mockImplementationOnce(() => new Promise<Result<null>>((r) => (fail = r)));
    t.handle.set(8);
    t.svc.sync();
    t.handle.set(9);
    t.svc.sync();
    fail(err('aborted'));
    await flush();
    expect(t.svc.row()?.status).toBeNull();
    t.svc.sync();
    expect(t.bridge.overlapStart).toHaveBeenCalledTimes(4);
  });
});

describe('UT-9981 overlapHidden が失敗すると、次の sync で今の隠した列を送り直す(§74.5.1)', () => {
  it('a. 失敗した列は次の sync で送り直し、届いた列は送り直さない', async () => {
    const t = setup();
    t.bridge.overlapHidden.mockResolvedValueOnce(err('offline'));
    t.datasets.set([
      { id: 1, visible: true },
      { id: 2, visible: false },
    ]);
    t.svc.sync();
    await flush();
    t.svc.sync();
    expect(t.bridge.overlapHidden).toHaveBeenCalledTimes(2);
    expect(t.bridge.overlapHidden).toHaveBeenLastCalledWith(7, [2]);
    await flush();
    t.svc.sync();
    expect(t.bridge.overlapHidden).toHaveBeenCalledTimes(2);
  });
  it('b. 例外でも送り直す。失敗が返る前に列が替わっていれば、替えた列を送り直さない', async () => {
    const t = setup();
    let fail!: (e: Error) => void;
    t.bridge.overlapHidden.mockImplementationOnce(() => new Promise<Result<null>>((_r, j) => (fail = j)));
    t.datasets.set([{ id: 1, visible: false }]);
    t.svc.sync();
    t.datasets.set([{ id: 2, visible: false }]);
    t.svc.sync();
    fail(new Error('ipc'));
    await flush();
    t.svc.sync();
    expect(t.bridge.overlapHidden).toHaveBeenCalledTimes(2);
    t.bridge.overlapHidden.mockRejectedValueOnce(new Error('ipc'));
    t.datasets.set([]);
    t.svc.sync();
    await flush();
    t.svc.sync();
    expect(t.bridge.overlapHidden).toHaveBeenCalledTimes(4);
    expect(t.bridge.overlapHidden).toHaveBeenLastCalledWith(7, []);
  });
});

describe('UT-9986 overlap:table の頼みが拒まれる(IPC の例外)と、引いている印を下ろし、判定を替えず、待っていた世代を引き直さない。次の知らせで引く(§74.5.1)', () => {
  it('拒まれた後は pending が偽に戻り、次の知らせで 1 度引く。前の handle の拒みは今の handle の引き方を止めない', async () => {
    const t = setup();
    t.bridge.overlapTable.mockImplementationOnce(() => Promise.reject(new Error('ipc')));
    t.svc.sync();
    t.ev(1, 'done', 100);
    expect(t.svc.pending()).toBe(true);
    t.ev(2, 'done', 100);
    await flush();
    expect(t.bridge.overlapTable).toHaveBeenCalledTimes(1);
    expect(t.svc.judge()).toBeNull();
    expect(t.svc.pending()).toBe(false);
    t.ev(2, 'done', 100);
    expect(t.bridge.overlapTable).toHaveBeenCalledTimes(2);
    t.tables[0]!.resolve(ok(view(2)));
    await flush();
    expect(t.svc.judge()?.generation).toBe(2);
    let reject!: (e: Error) => void;
    t.bridge.overlapTable.mockImplementationOnce(() => new Promise<TableAnswer>((_r, j) => (reject = j)));
    t.ev(3, 'done', 100);
    t.handle.set(8);
    t.svc.sync();
    t.ev(1, 'done', 100, 8);
    reject(new Error('ipc'));
    await flush();
    expect(t.svc.pending()).toBe(true);
    t.tables[1]!.resolve(ok(view(1)));
    await flush();
    expect(t.svc.judge()?.generation).toBe(1);
    expect(t.svc.pending()).toBe(false);
  });
});

describe('UT-9988 overlapStart が失敗と応えても、今の handle の知らせが来れば「止まった」を消し、知らせの状態を出す(§74.5.2)', () => {
  it('失敗の後の counting の知らせで数え中、done で null。前の handle の知らせでは消さない', async () => {
    const t = setup();
    t.bridge.overlapStart.mockResolvedValueOnce(err('offline'));
    t.svc.sync();
    await flush();
    expect(t.svc.row()?.status).toEqual({ kind: 'stopped' });
    t.ev(0, 'counting', 20, 99);
    expect(t.svc.row()?.status).toEqual({ kind: 'stopped' });
    t.ev(0, 'counting', 20);
    expect(t.svc.row()?.status).toEqual({ kind: 'counting', percent: 20 });
    expect(t.svc.pending()).toBe(true);
    t.ev(0, 'done', 100);
    expect(t.svc.row()?.status).toBeNull();
    expect(t.svc.pending()).toBe(false);
  });
});
