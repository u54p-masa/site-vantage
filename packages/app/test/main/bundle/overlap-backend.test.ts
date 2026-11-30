// main の重なりの整理の中継(詳細設計 §74.3。test-unit/overlap.yml の UT-9760〜UT-9764)。開いている bundle は偽物で渡す。
import type { IpcMainInvokeEvent, WebContents } from 'electron';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OverlapBackend, type OverlapBackendDeps, type OverlapBundle, registerOverlapIpc } from '../../../src/main/bundle/overlap-backend.ts';
import type { IpcRecord } from '../../../src/main/ipc.ts';
import { IvionError } from '../../../src/main/ivion-client.ts';
import { CHANNELS } from '../../../src/shared/bridge-api.ts';
import type { OverlapEvent, OverlapTableView, ReaderOverlapMessage } from '../../../src/shared/overlap-api.ts';
import { WinnerTable, plainWinnerWire } from '../../../src/shared/overlap-table.ts';
import { fakeIpcMain } from '../fake-electron.ts';

const kindOf = (fn: () => unknown): string | null => {
  try {
    fn();
    return null;
  } catch (error) {
    if (!(error instanceof IvionError)) throw error;
    return error.kind;
  }
};

/** 世代 generation の正しい表。 */
const view = (generation: number, cell = 3): OverlapTableView => ({
  generation,
  grid: { origin: [0, 0, 0], interval: 0.05, dims: [10, 10, 1], floors: [{ zMin: 0, zMax: 3, polygon: [] }] },
  table: plainWinnerWire(WinnerTable.build([[cell, 1]]).wire),
});

const message = (over: Partial<ReaderOverlapMessage> = {}): ReaderOverlapMessage => ({ t: 'overlap', generation: 0, state: 'counting', percent: 10, levelsDone: 1, levelsTotal: 4, table: null, ...over });

interface Setup {
  readonly backend: OverlapBackend;
  readonly sent: OverlapEvent[];
  readonly reader: { overlapStart: ReturnType<typeof vi.fn>; overlapHidden: ReturnType<typeof vi.fn> };
  /** 開いている bundle を替える(null は閉じている)。 */
  open(bundle: Partial<OverlapBundle> | null): void;
}

function setup(datasetCount = 3, handle = 5): Setup {
  const reader = { overlapStart: vi.fn(), overlapHidden: vi.fn() };
  let current: OverlapBundle | null = { handle, reader, datasetCount };
  const sent: OverlapEvent[] = [];
  const deps: OverlapBackendDeps = { current: () => current, send: (e) => void sent.push(e) };
  return {
    backend: new OverlapBackend(deps),
    sent,
    reader,
    open: (b) => void (current = b === null ? null : { handle, reader, datasetCount, ...b }),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('UT-9760 start は handle ごとに読み取りプロセスへ 1 度だけ送り、開いていない handle は aborted(詳細設計 §74.3.1)', () => {
  it('2 度の start で overlapStart は 1 度。別の handle・閉じている間は aborted で送らない。開き直した新しい handle では 1 度送る', () => {
    const s = setup();
    expect(s.backend.start(5)).toBeNull();
    expect(s.backend.start(5)).toBeNull();
    expect(s.reader.overlapStart).toHaveBeenCalledTimes(1);
    expect(kindOf(() => s.backend.start(6))).toBe('aborted');
    s.open(null);
    expect(kindOf(() => s.backend.start(5))).toBe('aborted');
    expect(s.reader.overlapStart).toHaveBeenCalledTimes(1);
    s.backend.bundleClosed();
    s.open({ handle: 6 });
    s.backend.start(6);
    s.backend.start(6);
    expect(s.reader.overlapStart).toHaveBeenCalledTimes(2);
  });
});

describe('UT-9761 hidden はデータセットの id を要約の位置(id − 1)にして送り、範囲の外・整数でない id は invalidArgument(詳細設計 §74.3.1)', () => {
  it('[1, 3] は [0, 2]、空は []、同じ id は 1 つにする。始める前でも送るが start は送らない', () => {
    const s = setup(3);
    expect(s.backend.hidden(5, [1, 3])).toBeNull();
    expect(s.reader.overlapHidden).toHaveBeenLastCalledWith([0, 2]);
    s.backend.hidden(5, []);
    expect(s.reader.overlapHidden).toHaveBeenLastCalledWith([]);
    s.backend.hidden(5, [2, 2, 1]);
    expect(s.reader.overlapHidden).toHaveBeenLastCalledWith([1, 0]);
    expect(s.reader.overlapStart).not.toHaveBeenCalled();
  });

  it.each<[string, readonly unknown[]]>([
    ['0', [0]],
    ['データセットの数を越える', [4]],
    ['整数でない', [1.5]],
    ['負', [-1]],
    ['数でない', ['1']],
  ])('%s は invalidArgument で送らない', (_name, ids) => {
    const s = setup(3);
    expect(kindOf(() => s.backend.hidden(5, ids as readonly number[]))).toBe('invalidArgument');
    expect(s.reader.overlapHidden).not.toHaveBeenCalled();
  });

  it('開いていない handle は aborted', () => {
    const s = setup(3);
    expect(kindOf(() => s.backend.hidden(9, [1]))).toBe('aborted');
    s.open(null);
    expect(kindOf(() => s.backend.hidden(5, [1]))).toBe('aborted');
    expect(s.reader.overlapHidden).not.toHaveBeenCalled();
  });
});

describe('UT-9762 received は表のある知らせで最後の表を替え、表の無い知らせ・形の合わない表では替えず、どれも知らせを送る(詳細設計 §74.3.1)', () => {
  it('a 表の無い知らせは世代 0 のまま知らせる。表のある知らせで替え、知らせの世代は持っている表の世代', () => {
    const s = setup();
    s.backend.received(5, message({ state: 'preparing', percent: 0, levelsDone: 0 }));
    expect(s.sent).toEqual([{ handle: 5, generation: 0, state: 'preparing', percent: 0, levelsDone: 0, levelsTotal: 4 }]);
    expect(s.backend.table(5)).toBeNull();
    s.backend.received(5, message({ generation: 1, table: view(1) }));
    expect(s.backend.table(5)?.generation).toBe(1);
    s.backend.received(5, message({ generation: 1, state: 'done', percent: 100, levelsDone: 4 }));
    expect(s.backend.table(5)?.generation).toBe(1);
    expect(s.sent.slice(1)).toEqual([
      { handle: 5, generation: 1, state: 'counting', percent: 10, levelsDone: 1, levelsTotal: 4 },
      { handle: 5, generation: 1, state: 'done', percent: 100, levelsDone: 4, levelsTotal: 4 },
    ]);
  });

  it('b 形の合わない表は捨てて前の表のまま、記録を 1 行出し、知らせ(世代は前のまま)は送る。次の正しい表は受ける', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const s = setup();
    s.backend.received(5, message({ generation: 1, table: view(1, 3) }));
    const broken = { ...view(2), table: { ...view(2).table, keys: new Uint32Array(24) } };
    s.backend.received(5, message({ generation: 2, table: broken }));
    expect(s.backend.table(5)?.generation).toBe(1);
    expect(new WinnerTable(s.backend.table(5)!.table).get(3)).toBe(1);
    expect(s.sent.at(-1)).toEqual({ handle: 5, generation: 1, state: 'counting', percent: 10, levelsDone: 1, levelsTotal: 4 });
    expect(errors.mock.calls.map(([line]) => String(line))).toEqual(['[site-vantage] overlapTableRejected']);
    s.backend.received(5, message({ generation: 3, table: view(3, 9) }));
    expect(s.backend.table(5)?.generation).toBe(3);
    expect(s.sent.at(-1)?.generation).toBe(3);
  });

  it('c 開いていない handle の知らせ・形の合わない知らせは捨てて送らない', () => {
    const s = setup();
    s.backend.received(6, message({ generation: 1, table: view(1) }));
    s.backend.received(5, { ...message(), state: 'other' } as unknown as ReaderOverlapMessage);
    s.backend.received(5, message({ percent: Number.NaN }));
    s.open(null);
    s.backend.received(5, message({ generation: 1, table: view(1) }));
    expect(s.sent).toEqual([]);
    s.open({});
    expect(s.backend.table(5)).toBeNull();
  });
});

describe('UT-9763 table は持っている最後の表を返し、bundleClosed で表を捨てる。開いていない handle は aborted(詳細設計 §74.3.1)', () => {
  it('最後の表 → bundleClosed の後は null。別の bundle を開いても前の表を返さない', () => {
    const s = setup();
    expect(s.backend.table(5)).toBeNull();
    const v = view(2);
    s.backend.received(5, message({ generation: 2, table: v }));
    expect(s.backend.table(5)).toEqual(v);
    s.backend.bundleClosed();
    expect(s.backend.table(5)).toBeNull();
    s.backend.received(5, message({ generation: 3, table: view(3) }));
    s.open({ handle: 6 });
    expect(s.backend.table(6)).toBeNull();
    expect(kindOf(() => s.backend.table(5))).toBe('aborted');
    s.open(null);
    expect(kindOf(() => s.backend.table(6))).toBe('aborted');
  });
});

describe('UT-9764 registerOverlapIpc は overlap:start・overlap:hidden・overlap:table を受け、引数の型の違いは invalidArgument(詳細設計 §74.3.1)', () => {
  it('3 本のチャネルが Result で返り、記録に残る', async () => {
    const s = setup();
    const { ipcMain, routes } = fakeIpcMain();
    const mainFrame = { url: 'app://site-vantage/index.html' };
    const contents = { mainFrame } as unknown as WebContents;
    const records: IpcRecord[] = [];
    registerOverlapIpc(ipcMain, () => contents, s.backend, (r) => void records.push(r));
    expect([...routes.keys()].filter((c) => c.startsWith('overlap:')).sort()).toEqual([CHANNELS.overlapHidden, CHANNELS.overlapStart, CHANNELS.overlapTable].sort());
    const call = (ch: string, ...a: unknown[]) => routes.get(ch)!({ sender: contents, senderFrame: mainFrame } as unknown as IpcMainInvokeEvent, ...a);
    expect(await call(CHANNELS.overlapStart, 5)).toEqual({ ok: true, value: null });
    expect(await call(CHANNELS.overlapStart, 'x')).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await call(CHANNELS.overlapStart, 6)).toEqual({ ok: false, error: { kind: 'aborted' } });
    expect(await call(CHANNELS.overlapHidden, 5, [2])).toEqual({ ok: true, value: null });
    expect(s.reader.overlapHidden).toHaveBeenLastCalledWith([1]);
    expect(await call(CHANNELS.overlapHidden, 5, 2)).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await call(CHANNELS.overlapHidden, 5, [9])).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await call(CHANNELS.overlapTable, 5)).toEqual({ ok: true, value: null });
    s.backend.received(5, message({ generation: 1, table: view(1) }));
    const got = (await call(CHANNELS.overlapTable, 5)) as { ok: true; value: OverlapTableView };
    expect(got.ok).toBe(true);
    expect(got.value.generation).toBe(1);
    expect(await call(CHANNELS.overlapTable, -1)).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(records.map((r) => r.channel)).toContain(CHANNELS.overlapHidden);
    expect(s.reader.overlapStart).toHaveBeenCalledTimes(1);
  });
});
