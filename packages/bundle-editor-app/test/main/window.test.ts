// main/window.ts・main/main.ts(詳細設計 §4.20・§4.25・§4.29。test-unit/app-main.yml の UT-520・UT-525・UT-532・UT-542、test-unit/app-edit-process.yml の UT-577)。
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CloseGuard, QuitGuard, SaveRequests, type ExportControl } from '../../src/main/window.ts';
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
    const offenders = files(join(process.cwd(), 'packages/bundle-editor-app/src')).filter((f) => readFileSync(f, 'utf8').includes('openExternal'));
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

describe('UT-577 書き出し中に閉じると先に中止を訊き、中止を選べば ExportHost が無しに戻ってから未保存の確認へ進む', () => {
  /** 偽の ExportHost(abort で中止を始め、ms 後に無しへ戻る)。 */
  function fakeExporter(busy: boolean, log: string[], idleAfterMs = 3000): ExportControl & { busy: boolean } {
    const waiters: (() => void)[] = [];
    const e = {
      busy,
      abort: () => {
        log.push('exportAbort');
        setTimeout(() => {
          e.busy = false;
          log.push('idle');
          for (const w of waiters.splice(0)) w();
        }, idleAfterMs);
      },
      whenIdle: () => (e.busy ? new Promise<void>((r) => waiters.push(r)) : Promise.resolve()),
    };
    return e;
  }
  const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };

  function setup(busy: boolean, abortAnswer: boolean) {
    const log: string[] = [];
    const exporter = fakeExporter(busy, log);
    let closed = 0;
    const guard = new CloseGuard({
      confirm: async () => (log.push('confirmUnsaved'), 'discard'),
      requestSave: async () => true,
      close: () => {
        closed++;
        log.push('close');
        guard.onClose({ preventDefault: () => undefined });
      },
      exporter,
      confirmAbortExport: async () => (log.push('confirmAbort'), abortAnswer),
    });
    guard.dirty = true;
    return { guard, log, closed: () => closed };
  }

  it('UT-577 a. 中止して閉じる: 中止の確認 → exportAbort → 無しへ戻る → 未保存の確認', async () => {
    vi.useFakeTimers();
    const a = setup(true, true);
    a.guard.onClose({ preventDefault: () => undefined });
    await flush();
    await vi.advanceTimersByTimeAsync(2999);
    expect(a.log).toEqual(['confirmAbort', 'exportAbort']);
    await vi.advanceTimersByTimeAsync(1);
    await flush();
    expect(a.log).toEqual(['confirmAbort', 'exportAbort', 'idle', 'confirmUnsaved', 'close']);
  });

  it('UT-577 b・c. キャンセルは閉じない、書き出し中でなければ中止を訊かない', async () => {
    const b = setup(true, false);
    b.guard.onClose({ preventDefault: () => undefined });
    await flush();
    expect(b.log).toEqual(['confirmAbort']);
    expect(b.closed()).toBe(0);
    const c = setup(false, true);
    c.guard.onClose({ preventDefault: () => undefined });
    await flush();
    expect(c.log).toEqual(['confirmUnsaved', 'close']);
  });

  it('UT-577 d. before-quit は終了を止め、中止と後片付けを終えてから終了を進める', async () => {
    vi.useFakeTimers();
    const log: string[] = [];
    const exporter = fakeExporter(true, log);
    const quit = new QuitGuard({ exporter, stopReaders: async () => void log.push('stopReaders'), quit: () => log.push('quit') });
    const event = { preventDefault: vi.fn() };
    quit.onBeforeQuit(event);
    expect(event.preventDefault).toHaveBeenCalled();
    await flush();
    expect(log).toEqual(['exportAbort']);
    await vi.advanceTimersByTimeAsync(3000);
    await flush();
    expect(log).toEqual(['exportAbort', 'idle', 'stopReaders', 'quit']);
    // 進めた後の before-quit は止めない。
    const again = { preventDefault: vi.fn() };
    quit.onBeforeQuit(again);
    expect(again.preventDefault).not.toHaveBeenCalled();
  });
});
