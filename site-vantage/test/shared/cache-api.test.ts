// cache-api.ts の引数の検証と、キャッシュの口の受け口(詳細設計 §8.4.1)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { IpcMainInvokeEvent, WebContents } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { type IpcHandlers, registerIpc } from '../../src/main/ipc.ts';
import { CHANNELS } from '../../src/shared/bridge-api.ts';
import { isCacheKind, isPinHandle, isPinId } from '../../src/shared/cache-api.ts';
import { fakeIpcMain } from '../main/fake-electron.ts';

const mainFrame = { url: 'app://site-vantage/index.html' };
const app = { mainFrame } as unknown as WebContents;
const event = { sender: app, senderFrame: mainFrame } as unknown as IpcMainInvokeEvent;

function setup() {
  const { ipcMain, routes } = fakeIpcMain();
  const handlers = {
    cacheClear: vi.fn(async () => undefined),
    cachePin: vi.fn(async () => 'id'),
    cacheResume: vi.fn(async () => undefined),
    cacheCheck: vi.fn(async () => undefined),
    cacheCancelPin: vi.fn(async () => undefined),
    cacheUnpin: vi.fn(async () => undefined),
  } satisfies Partial<IpcHandlers>;
  registerIpc(ipcMain, () => app, handlers as unknown as IpcHandlers);
  const call = (ch: string, ...a: unknown[]) => routes.get(ch)!(event, ...a) as Promise<{ ok: boolean; error?: { kind: string } }>;
  return { call, handlers };
}

describe('UT-523 キャッシュの口の引数の検証', () => {
  it('kind は cloud と pano だけ', async () => {
    const { call, handlers } = setup();
    for (const v of ['cloud', 'pano']) expect(await call(CHANNELS.cacheClear, v)).toMatchObject({ ok: true });
    for (const v of ['other', 'Cloud', null, undefined]) expect(await call(CHANNELS.cacheClear, ...(v === undefined ? [] : [v])), String(v)).toMatchObject({ ok: false, error: { kind: 'invalidArgument' } });
    expect(handlers.cacheClear.mock.calls).toEqual([['cloud'], ['pano']]);
    expect([isCacheKind('cloud'), isCacheKind('pano'), isCacheKind('Cloud'), isCacheKind(null)]).toEqual([true, true, false, false]);
  });
  it('cache:pin の handle は正の整数、includePois は真偽と欠落(偽)', async () => {
    const { call, handlers } = setup();
    expect(await call(CHANNELS.cachePin, 1, true)).toMatchObject({ ok: true });
    expect(await call(CHANNELS.cachePin, 1, false)).toMatchObject({ ok: true });
    expect(await call(CHANNELS.cachePin, 1)).toMatchObject({ ok: true });
    expect(handlers.cachePin.mock.calls).toEqual([
      [1, true],
      [1, false],
      [1, false],
    ]);
    for (const args of [[0], [-1], [1.5], ['1'], [1, 'true'], [1, 1]]) expect(await call(CHANNELS.cachePin, ...args), JSON.stringify(args)).toMatchObject({ ok: false, error: { kind: 'invalidArgument' } });
    expect(handlers.cachePin).toHaveBeenCalledTimes(3);
    expect([isPinHandle(1), isPinHandle(0), isPinHandle(-1), isPinHandle(1.5), isPinHandle('1')]).toEqual([true, false, false, false, false]);
  });
  it('PIN の ID は空でない文字列だけ', async () => {
    const { call, handlers } = setup();
    const uuid = '0f8fad5b-d9cb-469f-a165-70867728950e';
    for (const ch of [CHANNELS.cacheResume, CHANNELS.cacheCheck, CHANNELS.cacheCancelPin, CHANNELS.cacheUnpin]) {
      expect(await call(ch, uuid)).toMatchObject({ ok: true });
      for (const v of ['', 1, null]) expect(await call(ch, v), `${ch} ${String(v)}`).toMatchObject({ ok: false, error: { kind: 'invalidArgument' } });
    }
    for (const fn of [handlers.cacheResume, handlers.cacheCheck, handlers.cacheCancelPin, handlers.cacheUnpin]) expect(fn.mock.calls).toEqual([[uuid]]);
    expect([isPinId(uuid), isPinId(''), isPinId(1), isPinId(null)]).toEqual([true, false, false, false]);
  });
  it('cache:pin は kind を受けず、どの口もパスとキーを引数に持たない', () => {
    const source = readFileSync(join(process.cwd(), 'src/shared/bridge-api.ts'), 'utf8');
    const bridge = /export interface SiteVantageBridge(?: extends [\w, ]+)? \{([\s\S]*?)\n\}/.exec(source)?.[1] ?? '';
    const cacheLines = bridge.split('\n').filter((l) => /^\s*cache\w*\(/.test(l));
    expect(cacheLines).toHaveLength(12);
    expect(cacheLines.find((l) => l.includes('cachePin('))).toMatch(/cachePin\(handle: number, includePois\?: boolean\)/);
    for (const l of cacheLines) expect(l).not.toMatch(/\b(path|key|url)\b/i);
  });
});
