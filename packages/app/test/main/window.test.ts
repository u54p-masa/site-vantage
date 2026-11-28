// window.ts(詳細設計 §1.2・§5.9、機能設計 §1.4)。
import { EventEmitter } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Session, WebContents } from 'electron';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { APP_BASE_URL } from '../../src/main/app-protocol.ts';
import { APP_BG, hardenSession, hardenWebContents, windowOptions } from '../../src/main/window.ts';
import { bootMain } from './fake-electron.ts';
import { useTmp } from './helpers.ts';
import { fakeFetch } from './ivion-fake.ts';

const tmp = useTmp();
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('window', () => {
  it('UT-183 ウィンドウの設定は sandbox と contextIsolation を有効にする', () => {
    for (const devTools of [true, false]) {
      const o = windowOptions('/p.cjs', devTools, '#fff');
      expect(o.backgroundColor).toBe('#fff');
      expect([o.minWidth, o.minHeight]).toEqual([960, 640]);
      expect(o.webPreferences).toMatchObject({ preload: '/p.cjs', sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInWorker: false, webviewTag: false, devTools });
    }
  });
  it('UT-184 移動・新しいウィンドウ・権限を拒む', () => {
    const c = Object.assign(new EventEmitter(), { setWindowOpenHandler: vi.fn() });
    hardenWebContents(c as unknown as WebContents);
    for (const name of ['will-navigate', 'will-redirect', 'will-attach-webview']) {
      const e = { preventDefault: vi.fn() };
      c.emit(name, e);
      expect(e.preventDefault, name).toHaveBeenCalledOnce();
    }
    expect((c.setWindowOpenHandler.mock.calls[0]![0] as () => unknown)()).toEqual({ action: 'deny' });
    const s = { setPermissionRequestHandler: vi.fn(), setPermissionCheckHandler: vi.fn(), setSpellCheckerDictionaryDownloadURL: vi.fn() };
    hardenSession(s as unknown as Session);
    const cb = vi.fn();
    (s.setPermissionRequestHandler.mock.calls[0]![0] as (a: unknown, b: unknown, c: unknown) => void)(null, 'x', cb);
    expect(cb).toHaveBeenCalledWith(false);
    expect((s.setPermissionCheckHandler.mock.calls[0]![0] as () => boolean)()).toBe(false);
    expect(s.setSpellCheckerDictionaryDownloadURL).toHaveBeenCalledWith(APP_BASE_URL);
    expect(APP_BASE_URL).toBe('app://site-vantage/');
  });
  it('UT-202 ウィンドウの backgroundColor の定数が _tokens.scss の --app-bg と一致する', async () => {
    const scss = readFileSync(join(process.cwd(), '../../ng-apps/projects/lib/styles/_tokens.scss'), 'utf8');
    const values = [...scss.matchAll(/--app-bg:\s*([^;]+);/g)].map((m) => m[1]);
    expect(values).toEqual([APP_BG.light, APP_BG.dark]);
    for (const [theme, expected] of [['light', values[0]], ['dark', values[1]]] as const) {
      const userData = tmp();
      writeFileSync(join(userData, 'settings.json'), JSON.stringify({ version: 1, theme }));
      const fake = await bootMain({ buildFlag: false, userData, fetch: fakeFetch({}).fetch });
      expect(fake.windowOptions[0]!.backgroundColor, theme).toBe(expected);
    }
  });
  it('UT-203 多重起動は 1 つに絞り、2 つ目は既存のウィンドウを前へ出す', () => {
    const main = readFileSync(join(process.cwd(), 'src/main/main.ts'), 'utf8');
    expect(main).toContain('requestSingleInstanceLock');
    expect(main).toMatch(/app\.on\('second-instance'[\s\S]*?win\.focus\(\)/);
  });
});
