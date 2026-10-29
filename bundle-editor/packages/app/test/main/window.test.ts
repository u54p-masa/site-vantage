// main/window.ts・main/main.ts(詳細設計 §4.20・§4.25。test-unit/app-main.yml の UT-520・UT-525・UT-532・UT-542)。
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CloseGuard, SaveRequests } from '../../src/main/window.ts';
import type { ConfirmResult } from '../../src/shared/bridge-api.ts';
import { bootMain } from './boot.ts';
import { FakeWebContents } from './fake-electron.ts';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.doUnmock('electron');
});

describe('UT-520 ウィンドウは sandbox・contextIsolation を有効、nodeIntegration・spellcheck・devTools を無効で作り、メニューを null にし、2 つ目の起動は断る', () => {
  it('UT-520 a ロックが取れたとき', async () => {
    const { fake, window } = await bootMain({ env: { BUNDLE_EDITOR_DEVTOOLS: undefined } });
    expect(window).toBeDefined();
    const wp = window!.options.webPreferences;
    expect(wp).toMatchObject({ sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false, devTools: false });
    expect(String(wp['preload'])).toMatch(/preload[\\/]preload\.cjs$/);
    expect(fake.calls).toContain('setApplicationMenu:null');
    expect(fake.calls.indexOf('setName:bundle-editor')).toBeLessThan(fake.calls.indexOf('whenReady'));
  });

  it('UT-520 b ロックが取れないとき', async () => {
    const { fake, window } = await bootMain({ lock: false });
    expect(fake.calls).toContain('quit');
    expect(window).toBeUndefined();
  });
});

describe('UT-542 外へ出る Chromium の機能は、ready の前のスイッチと ready の直後の既定セッションの辞書の取得先で止め、その集合は決めたものと完全一致する', () => {
  // 起動時に Chromium へ渡す設定(スイッチ・引数・名前解決・セッションのスペルチェック)だけを拾う。
  const startupSettings = (calls: readonly string[]): string[] => calls.filter((c) => /^(appendSwitch|appendArgument|configureHostResolver|session):/.test(c));

  it('UT-542 a ready を止めた状態: スイッチの集合だけが付いている', async () => {
    const { fake } = await bootMain({ holdReady: true });
    expect(startupSettings(fake.calls)).toEqual(['appendSwitch:disable-background-networking']);
    expect(fake.calls.indexOf('appendSwitch:disable-background-networking')).toBeLessThan(fake.calls.indexOf('whenReady'));
  });

  it('UT-542 b ready の後: 辞書の取得先を app://bundle-editor/ に向け、それはウィンドウを作る前', async () => {
    const { fake, window } = await bootMain();
    expect(window).toBeDefined();
    expect(startupSettings(fake.calls)).toEqual(['appendSwitch:disable-background-networking', 'session:setSpellCheckerDictionaryDownloadURL:app://bundle-editor/']);
    expect(fake.calls.indexOf('session:setSpellCheckerDictionaryDownloadURL:app://bundle-editor/')).toBeLessThan(fake.calls.indexOf('BrowserWindow'));
  });
});

describe('UT-525 全 webContents でページの移動と webview を止め、新しい窓は deny、権限は断り、shell.openExternal は使わない', () => {
  it('UT-525 a〜d', async () => {
    const { fake } = await bootMain();
    const contents = new FakeWebContents();
    fake.app.emit('web-contents-created', {}, contents);
    for (const name of ['will-navigate', 'will-redirect', 'will-attach-webview']) {
      const event = { preventDefault: vi.fn() };
      contents.emit(name, event);
      expect(event.preventDefault).toHaveBeenCalled();
    }
    expect(contents.windowOpenHandler!({ url: 'https://example.com/' })).toEqual({ action: 'deny' });
    expect(contents.windowOpenHandler!({ url: 'app://bundle-editor/x' })).toEqual({ action: 'deny' });
    for (const p of ['media', 'geolocation', 'notifications']) {
      const cb = vi.fn();
      fake.permission.request!({}, p, cb);
      expect(cb).toHaveBeenCalledWith(false);
    }
    expect(fake.permission.check!({}, 'media')).toBe(false);
    const files = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? files(join(dir, d.name)) : d.name.endsWith('.ts') ? [join(dir, d.name)] : []));
    const offenders = files(join(process.cwd(), 'packages/app/src')).filter((f) => readFileSync(f, 'utf8').includes('openExternal'));
    expect(offenders).toEqual([]);
  });
});

describe('UT-532 閉じる確認は未保存のときだけ出し、保存はレンダラの成功のときだけ閉じ、30 秒応えなければ閉じずに戻る', () => {
  function setup(answer: ConfirmResult, renderer: 'ok' | 'fail' | 'silent', dirty = true) {
    const saves = new SaveRequests();
    const sent: number[] = [];
    let closed = 0;
    const confirm = vi.fn(async () => answer);
    const guard = new CloseGuard({
      confirm,
      requestSave: () =>
        saves.request((id) => {
          sent.push(id);
          if (renderer !== 'silent') queueMicrotask(() => saves.settle(id, renderer === 'ok'));
        }),
      close: () => {
        closed++;
        fire();
      },
    });
    guard.dirty = dirty;
    const fire = (): boolean => {
      const event = { prevented: false, preventDefault() { this.prevented = true; } };
      guard.onClose(event);
      return !event.prevented;
    };
    return { fire, confirm, sent, saves, closed: () => closed };
  }
  const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };

  it('UT-532 a〜e', async () => {
    const results: Record<string, boolean> = {};
    const a = setup('save', 'ok', false);
    results['a'] = a.fire();
    expect(a.confirm).not.toHaveBeenCalled();
    for (const [label, answer, renderer] of [['b', 'save', 'ok'], ['c', 'save', 'fail'], ['d', 'discard', 'ok'], ['e', 'cancel', 'ok']] as const) {
      const s = setup(answer, renderer);
      s.fire();
      await flush();
      await new Promise((r) => setTimeout(r, 0));
      results[label] = s.closed() > 0;
    }
    expect(Object.entries(results).filter(([, v]) => v).map(([k]) => k)).toEqual(['a', 'b', 'd']);
  });

  it('UT-532 f 30 秒応えなければ閉じずに戻り、もう 1 度確認を出す', async () => {
    vi.useFakeTimers();
    const s = setup('save', 'silent');
    s.fire();
    await flush();
    await vi.advanceTimersByTimeAsync(29_999);
    expect(s.closed()).toBe(0);
    s.fire();
    expect(s.confirm).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await flush();
    expect(s.closed()).toBe(0);
    s.fire();
    await flush();
    expect(s.confirm).toHaveBeenCalledTimes(2);
    // 別の番号の応答では閉じない。
    s.saves.settle(999, true);
    await flush();
    expect(s.closed()).toBe(0);
    s.saves.settle(s.sent.at(-1)!, true);
    await flush();
    expect(s.closed()).toBe(1);
  });
});
