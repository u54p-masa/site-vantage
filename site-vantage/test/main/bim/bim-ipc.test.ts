// bim-ipc.ts の registerBimIpc(詳細設計 §18.3.1・§18.1.1)。受け口は fake-electron の ipcMain に登録し、BimService の口を記録の偽物にする。
import type { IpcMainInvokeEvent, WebContents } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { type BimHandlers, registerBimIpc } from '../../../src/main/bim/bim-ipc.ts';
import type { IpcRecord } from '../../../src/main/ipc.ts';
import { BIM_CHANNELS as C } from '../../../src/shared/bim-api.ts';
import type { CropBox } from '../../../src/shared/crop.ts';
import { err, ok } from '../../../src/shared/result.ts';
import { fakeIpcMain } from '../fake-electron.ts';

const UUID1 = '00000000-0000-4000-8000-0000000000aa';
const BOX: CropBox = { center: [0, 0, 1], size: [4, 4, 3], yaw: 0 };
const KIND_NAMES = { wall: '壁', floor: '床', ceiling: '天井', column: '柱', pipe: '配管', object: 'オブジェクト' };
const NAMES = ['load', 'prepare', 'points', 'fit', 'objectify', 'commit', 'cancel', 'discard', 'update', 'delete', 'export'] as const;

function routesFor(handlers: BimHandlers) {
  const { ipcMain, routes } = fakeIpcMain();
  const mainFrame = { url: 'app://site-vantage/index.html' };
  const contents = { mainFrame } as unknown as WebContents;
  const records: IpcRecord[] = [];
  registerBimIpc(ipcMain, () => contents, handlers, (r) => records.push(r));
  const call = (channel: string, ...args: unknown[]): Promise<unknown> => routes.get(channel)!({ sender: contents, senderFrame: mainFrame } as unknown as IpcMainInvokeEvent, ...args);
  const foreign = (channel: string, ...args: unknown[]): Promise<unknown> => routes.get(channel)!({ sender: {} as WebContents, senderFrame: { url: 'https://evil.example/' } } as unknown as IpcMainInvokeEvent, ...args);
  return { call, foreign, routes, records };
}

function recorder() {
  const calls: [string, unknown[]][] = [];
  const handlers = Object.fromEntries(NAMES.map((name) => [name, vi.fn(async (...args: unknown[]) => (calls.push([name, args]), ok(undefined)))])) as unknown as BimHandlers;
  return { calls, handlers };
}

describe('UT-2257 registerBimIpc は bim:* を createRegistrar で登録し、bim-api の検証を通したものだけを BimService へ渡す', () => {
  it('a. 登録されたチャネルが §18.3.1 の口と bim:objectify', () => {
    const { routes } = routesFor(recorder().handlers);
    expect([...routes.keys()].sort()).toEqual(Object.values(C).sort());
    expect([...routes.keys()].sort()).toEqual(['bim:cancel', 'bim:commit', 'bim:delete', 'bim:discard', 'bim:export', 'bim:fit', 'bim:load', 'bim:objectify', 'bim:points', 'bim:prepare', 'bim:update']);
  });
  it('b. 上限の外の引数は invalidArgument で BimService を呼ばない', async () => {
    const { calls, handlers } = recorder();
    const { call } = routesFor(handlers);
    const labels = (n: number, kind = 1) => Array.from({ length: n }, (_, i) => ({ labelId: `L${i}`, kind }));
    const change = (i: number) => ({ id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, op: 'approve', basis: '2026-11-01T00:00:00.000Z' });
    const bad: [string, unknown][] = [
      [C.prepare, { handle: 1, kind: 'fit', range: { kind: 'crop', box: BOX }, labels: labels(17), estimate: 10 }],
      [C.prepare, { handle: 1, kind: 'fit', range: { kind: 'crop', box: BOX }, labels: labels(1, 8), estimate: 10 }],
      [C.points, { runId: UUID1, seq: 0, count: 0, bytes: new Uint8Array(0) }],
      [C.points, { runId: UUID1, seq: 0, count: 2_000_001, bytes: new Uint8Array(13) }],
      [C.update, { handle: 1, changes: Array.from({ length: 10_001 }, (_, i) => change(i)), version: null, opId: UUID1 }],
      [C.export, { handle: 1, format: 'ifc', requestId: UUID1, kindNames: { ...KIND_NAMES, wall: 'x'.repeat(33) } }],
    ];
    for (const [channel, arg] of bad) expect(await call(channel, arg)).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(calls).toEqual([]);
  });
  it('c. 自分の窓でない送り手は invoke が拒否で終わり、BimService を呼ばず、記録が rejected', async () => {
    const { calls, handlers } = recorder();
    const { foreign, records } = routesFor(handlers);
    await expect(foreign(C.fit, { runId: UUID1, requestId: UUID1 })).rejects.toThrow();
    expect(calls).toEqual([]);
    expect(records).toEqual([expect.objectContaining({ channel: C.fit, rejected: true })]);
    expect(records[0]!.result).toBeUndefined();
  });
  it('d. 正しい引数の bim:fit は fit を 1 回呼び、その Result をそのまま返す', async () => {
    const { calls, handlers } = recorder();
    const stats = { members: 3, points: 12_000 };
    (handlers.fit as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (...args: unknown[]) => (calls.push(['fit', args]), ok({ stats })));
    const { call } = routesFor(handlers);
    expect(await call(C.fit, { runId: UUID1, requestId: UUID1 })).toEqual({ ok: true, value: { stats } });
    expect(calls).toEqual([['fit', [{ runId: UUID1, requestId: UUID1 }]]]);
    (handlers.fit as unknown as ReturnType<typeof vi.fn>).mockImplementation(async () => err('bim', { reason: 'timeout' }));
    expect(await call(C.fit, { runId: UUID1, requestId: UUID1 })).toEqual({ ok: false, error: { kind: 'bim', reason: 'timeout' } });
  });
});
