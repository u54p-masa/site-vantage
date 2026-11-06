// theme.service.ts(詳細設計 §1.4)。
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../../src/shared/bridge-api.ts';
import { err, ok } from '../../../src/shared/result.ts';
import { SettingsService, mergeSettings } from '../../../src/renderer/services/settings.service.ts';
import { ThemeService } from '../../../src/renderer/services/theme.service.ts';

describe('theme.service', () => {
  function make(theme: 'light' | 'dark' | null, dark: boolean) {
    const toggle = vi.fn();
    const listeners: ((e: Event) => void)[] = [];
    const settings = new SettingsService({ settingsGet: async () => err('network'), settingsUpdate: async (p) => ok({ settings: mergeSettings(DEFAULT_SETTINGS, { ...p }), saved: true }) });
    settings.settings.set({ ...DEFAULT_SETTINGS, theme });
    const s: ThemeService = new ThemeService({ settings, classList: { toggle } as never, media: { matches: dark, addEventListener: ((_: string, l: (e: Event) => void) => listeners.push(l)) as never }, readToken: () => (s.theme() === 'dark' ? ' #000 ' : ' #fff ') });
    return { s, toggle, listeners };
  }

  it('値が無ければ OS に追従し、背景はトークンを読む', () => {
    const h = make(null, true);
    h.s.apply();
    expect(h.toggle).toHaveBeenCalledWith('dark', true);
    expect(h.s.background()).toBe('#000');
    h.listeners[0]!({ matches: false } as unknown as Event);
    expect(h.s.theme()).toBe('light');
    expect(h.s.background()).toBe('#fff');
  });

  it('切り替えたら保存した値に固定する', () => {
    const h = make(null, false);
    h.s.toggle();
    expect(h.s.theme()).toBe('dark');
    h.listeners[0]!({ matches: false } as unknown as Event);
    expect(h.s.theme()).toBe('dark');
  });
});

describe('UT-284 テーマは既定が OS の設定で、切り替えて初めて値を持つ', () => {
  function themed(theme: 'light' | 'dark' | null, dark: boolean) {
    const toggle = vi.fn();
    const settingsUpdate = vi.fn(async (p: Parameters<typeof mergeSettings>[1]) => ok({ settings: mergeSettings({ ...DEFAULT_SETTINGS, theme }, p), saved: true }));
    const settings = new SettingsService({ settingsGet: async () => err('network'), settingsUpdate });
    settings.settings.set({ ...DEFAULT_SETTINGS, theme });
    const s: ThemeService = new ThemeService({ settings, classList: { toggle } as never, media: { matches: dark, addEventListener: (() => undefined) as never }, readToken: () => (s.theme() === 'dark' ? '#000' : '#fff') });
    return { s, toggle, settingsUpdate };
  }

  it('1・2 :root.dark の有無が a あり b なし c あり で、切り替えまで settings:update を出さない', () => {
    const rows = [themed(null, true), themed(null, false), themed('dark', false)];
    for (const r of rows) r.s.apply();
    expect(rows.map((r) => r.toggle.mock.lastCall)).toEqual([['dark', true], ['dark', false], ['dark', true]]);
    for (const r of rows) expect(r.settingsUpdate).not.toHaveBeenCalled();
  });

  it('3 切り替えで保存し、class と 3D の背景の通知が変わる', () => {
    const h = themed(null, false);
    h.s.apply();
    expect(h.s.background()).toBe('#fff');
    h.s.toggle();
    expect(h.settingsUpdate).toHaveBeenCalledExactlyOnceWith({ theme: 'dark' });
    expect(h.toggle).toHaveBeenLastCalledWith('dark', true);
    expect(h.s.background()).toBe('#000');
  });
});

describe('UT-6606 ThemeService.set', () => {
  it('指定のテーマを保存して当て、toggle は他方を set する', () => {
    const toggle = vi.fn();
    const settingsUpdate = vi.fn(async (p: Parameters<typeof mergeSettings>[1]) => ok({ settings: mergeSettings(DEFAULT_SETTINGS, p), saved: true }));
    const settings = new SettingsService({ settingsGet: async () => err('network'), settingsUpdate });
    settings.settings.set({ ...DEFAULT_SETTINGS, theme: null });
    const s = new ThemeService({ settings, classList: { toggle } as never, media: { matches: true, addEventListener: (() => undefined) as never }, readToken: () => '#000' });
    expect(s.theme()).toBe('dark');
    s.set('light');
    expect(s.theme()).toBe('light');
    expect(toggle).toHaveBeenLastCalledWith('dark', false);
    s.set('dark');
    expect(s.theme()).toBe('dark');
    expect(toggle).toHaveBeenLastCalledWith('dark', true);
    expect(settingsUpdate.mock.calls).toEqual([[{ theme: 'light' }], [{ theme: 'dark' }]]);
    s.toggle();
    expect(settingsUpdate).toHaveBeenLastCalledWith({ theme: 'light' });
  });
});
