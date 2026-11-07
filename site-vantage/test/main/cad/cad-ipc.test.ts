// cad-ipc.ts(詳細設計 §67.3)。受け口の引数の検証と、成功の値・失敗の種別 cad。サービスは偽(実物の口の型だけ)。
import type { IpcMainInvokeEvent, WebContents } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { type CadHandlers, registerCadIpc } from '../../../src/main/cad/cad-ipc.ts';
import { CAD_CHANNELS as C, CAD_LIMITS, type CadStatus } from '../../../src/shared/cad-api.ts';
import type { OcctReadResult } from '../../../src/shared/occt-result.ts';
import { err, ok } from '../../../src/shared/result.ts';
import { fakeIpcMain } from '../fake-electron.ts';

const STATUS: CadStatus = { installed: true, version: '0.1.0', pythonVersion: '3.12.8', ocpVersion: '8.0.1.1.0', bundledVersion: '0.1.0', updateOffered: false, diskBytes: 10, broken: null, job: null, converting: false };
const RESULT: OcctReadResult = { success: true, root: { name: 'root', meshes: [], children: [] }, meshes: [{ attributes: { position: { array: new Float32Array(9) } }, index: { array: new Uint32Array([0, 1, 2]) } }] };

function harness(over: Partial<CadHandlers> = {}) {
  const handlers = {
    status: vi.fn<CadHandlers['status']>(() => ok(STATUS)),
    install: vi.fn<CadHandlers['install']>(async () => ok(undefined)),
    installCancel: vi.fn<CadHandlers['installCancel']>(async () => ok(undefined)),
    convert: vi.fn<CadHandlers['convert']>(async () => ok(RESULT)),
    convertCancel: vi.fn<CadHandlers['convertCancel']>(async () => ok(undefined)),
    hasRequest: vi.fn<CadHandlers['hasRequest']>(() => false),
  };
  Object.assign(handlers, over);
  const { ipcMain, routes } = fakeIpcMain();
  const mainFrame = { url: 'app://site-vantage/index.html' };
  const contents = { mainFrame } as unknown as WebContents;
  registerCadIpc(ipcMain, () => contents, handlers);
  const call = (channel: string, ...args: unknown[]): Promise<unknown> => routes.get(channel)!({ sender: contents, senderFrame: mainFrame } as unknown as IpcMainInvokeEvent, ...args);
  const foreign = (channel: string, ...args: unknown[]): Promise<unknown> => routes.get(channel)!({ sender: {}, senderFrame: { url: 'https://evil.example/' } } as unknown as IpcMainInvokeEvent, ...args);
  return { handlers, call, foreign, routes };
}

const INVALID = { ok: false, error: { kind: 'invalidArgument' } };

describe('UT-7153 cad:* の受け口は引数を検証し、パスと原文を返さない', () => {
  it('a〜e', async () => {
    const h = harness();
    expect([...h.routes.keys()].sort()).toEqual(Object.values(C).sort());
    expect(await h.call(C.status)).toEqual({ ok: true, value: STATUS });
    for (const op of ['install', 'update', 'remove']) expect(await h.call(C.install, op)).toEqual({ ok: true, value: undefined });
    expect(h.handlers.install.mock.calls.map((c) => c[0])).toEqual(['install', 'update', 'remove']);
    for (const op of ['rollback', '', 1, undefined]) expect(await h.call(C.install, op)).toEqual(INVALID);
    expect(h.handlers.install).toHaveBeenCalledTimes(3);
    const bytes = new Uint8Array([1, 2, 3]);
    expect(await h.call(C.convert, 'req-1', 'step', bytes)).toEqual({ ok: true, value: RESULT });
    expect(h.handlers.convert).toHaveBeenLastCalledWith('req-1', 'step', bytes);
    const ab = new ArrayBuffer(4);
    await h.call(C.convert, 'req-2', 'iges', ab);
    expect(h.handlers.convert.mock.calls.at(-1)![2]).toBeInstanceOf(Uint8Array);
    expect(h.handlers.convert.mock.calls.at(-1)![2].byteLength).toBe(4);
    const tooBig = Object.defineProperty(Object.create(Uint8Array.prototype) as Uint8Array, 'byteLength', { value: CAD_LIMITS.maxBytes + 1 });
    const bad: unknown[][] = [
      ['', 'step', bytes],
      ['a/b', 'step', bytes],
      ['x'.repeat(65), 'step', bytes],
      ['r', 'obj', bytes],
      ['r', 'STEP', bytes],
      ['r', 'step', new Uint8Array(0)],
      ['r', 'step', tooBig],
      ['r', 'step', [1, 2]],
      ['r', 'step', 'abc'],
    ];
    const before = h.handlers.convert.mock.calls.length;
    for (const args of bad) expect(await h.call(C.convert, ...args), JSON.stringify(args.slice(0, 2))).toEqual(INVALID);
    expect(h.handlers.convert).toHaveBeenCalledTimes(before);
    // 未完了の要求 ID と同じ ID。
    h.handlers.hasRequest.mockReturnValue(true);
    expect(await h.call(C.convert, 'req-1', 'step', bytes)).toEqual(INVALID);
    expect(h.handlers.convert).toHaveBeenCalledTimes(before);
    // d. 中止。
    expect(await h.call(C.installCancel)).toEqual({ ok: true, value: undefined });
    expect(h.handlers.installCancel).toHaveBeenCalledTimes(1);
    expect(await h.call(C.convertCancel, 'req-1')).toEqual({ ok: true, value: undefined });
    expect(h.handlers.convertCancel).toHaveBeenCalledWith('req-1');
    expect(await h.call(C.convertCancel, '../x')).toEqual(INVALID);
    // e. 許可していない送り手。
    await expect(h.foreign(C.convert, 'r', 'step', bytes)).rejects.toThrow();
    expect(JSON.stringify(await h.call(C.status))).not.toMatch(/SiteVantage[\\/]cad|\/home\//);
  });
});

describe('UT-7154 cad:convert の成功の値と失敗の種別 cad', () => {
  it('a〜d', async () => {
    const bytes = new Uint8Array([1]);
    const a = harness();
    const value = (await a.call(C.convert, 'r', 'step', bytes)) as { ok: true; value: OcctReadResult };
    expect(value.value.meshes[0]!.attributes.position.array).toBeInstanceOf(Float32Array);
    expect(value.value.meshes[0]!.index.array).toBeInstanceOf(Uint32Array);
    const b = harness({ convert: async () => err('cad', { reason: 'readFailed' }) });
    expect(await b.call(C.convert, 'r', 'step', bytes)).toEqual({ ok: false, error: { kind: 'cad', reason: 'readFailed' } });
    const c = harness({ convert: async () => err('cad', { reason: 'cancelled' }) });
    expect(await c.call(C.convert, 'r', 'step', bytes)).toEqual({ ok: false, error: { kind: 'cad', reason: 'cancelled' } });
    const d = harness({
      convert: async () => {
        throw new Error('/home/u/.local/share/SiteVantage/cad/work/x failed');
      },
    });
    const r = await d.call(C.convert, 'r', 'step', bytes);
    expect(r).toEqual({ ok: false, error: { kind: 'invalid', reason: 'response' } });
    expect(JSON.stringify(r)).not.toContain('/home');
  });
});
