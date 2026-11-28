// main/splash.ts と main.ts の起動中の窓(詳細設計 §4.20。test-unit/app-main.yml の UT-1621・UT-1622)。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bootMain } from './boot.ts';
import { FakeBrowserWindow } from './fake-electron.ts';
import { SPLASH_CALM_CSS, SPLASH_CALM_MS, SPLASH_MIN_MS, SPLASH_URL, splashOptions } from '../../src/main/splash.ts';
import { NetworkGuard } from '../../src/main/network-guard.ts';

afterEach(() => {
  vi.doUnmock('electron');
  vi.unstubAllEnvs();
});

describe('UT-1621 起動中の窓は枠なしで閉じられず、スクリプトも外への要求も持たない', () => {
  it('UT-1621', () => {
    const o = splashOptions();
    expect([o.frame, o.resizable, o.closable, o.show]).toEqual([false, false, false, true]);
    expect(o.webPreferences).toEqual({ sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInWorker: false, webviewTag: false, spellcheck: false, devTools: false });
    expect(new NetworkGuard().isAllowed(SPLASH_URL)).toBe(true);
    const html = decodeURIComponent(SPLASH_URL.slice(SPLASH_URL.indexOf(',') + 1));
    expect(html).toContain('起動しています…');
    expect(html).toContain('<h1>IVION Bundle Editor</h1>');
    expect(html).not.toMatch(/<script|https?:|src=|@import/);
    expect(SPLASH_CALM_MS).toBe(1000);
    expect(SPLASH_CALM_CSS).toContain('animation:none!important');
    expect(SPLASH_CALM_CSS).not.toMatch(/https?:|url\(|@import/);
  });
});

describe('UT-1622 配布物だけ起動中の窓を本体の次に作り、本体を見せるときに壊す', () => {
  it('UT-1622 a. 配布物', async () => {
    const { window } = await bootMain({ isPackaged: true });
    const created = FakeBrowserWindow.created;
    expect(created.length).toBe(2);
    expect(created[0]).toBe(window);
    const splash = created[1]!;
    expect(splash.loadURL.mock.calls).toEqual([[SPLASH_URL]]);
    expect(splash.destroyed).toBe(false);
    expect(window!.show).not.toHaveBeenCalled();
    vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] });
    window!.emit('ready-to-show');
    expect(window!.show).not.toHaveBeenCalled();
    expect(splash.destroyed).toBe(false);
    expect(splash.webContents.insertCSS).not.toHaveBeenCalled();
    vi.advanceTimersByTime(SPLASH_MIN_MS);
    // 最短の時間の後は乱れを止めて綺麗に見せ、さらに待ってから本体を見せる。
    expect(splash.webContents.insertCSS.mock.calls).toEqual([[SPLASH_CALM_CSS]]);
    expect(window!.show).not.toHaveBeenCalled();
    expect(splash.destroyed).toBe(false);
    vi.advanceTimersByTime(SPLASH_CALM_MS);
    vi.useRealTimers();
    expect(window!.show).toHaveBeenCalledTimes(1);
    expect(splash.destroyed).toBe(true);
    expect(window!.destroyed).toBe(false);
  });

  it('UT-1622 b. 開発の起動では作らない', async () => {
    const { window } = await bootMain({ isPackaged: false });
    expect(FakeBrowserWindow.created).toEqual([window]);
    window!.emit('ready-to-show');
    expect(window!.show).toHaveBeenCalledTimes(1);
  });
});
