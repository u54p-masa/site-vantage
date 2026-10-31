// renderer/edit/blur-settings.ts(詳細設計 §2.19・§4.41・§4.42。test-unit/app-blur-settings.yml の UT-902〜UT-908・UT-1240・UT-1241・UT-W327)。
import { describe, expect, it, vi } from 'vitest';
import type { ProjectExport, Volume } from '@bundle-editor/core/geometry';
import {
  FILL_SWATCHES,
  fillColorEnabled,
  parseStrengthCm,
  parseStrengthDeg,
  settingsEditable,
  writeBlurSettings,
} from '../../../src/renderer/edit/blur-settings.ts';
import { switchMethod } from '../../../src/renderer/edit/export-form.ts';
import { ProjectStore } from '../../../src/renderer/services/project-store.service.ts';
import { fakeProjectDeps } from '../services/fakes.ts';
import { v0 } from './fixtures.ts';

// 方式ごとの既定の強さを gaussian 1.0・mosaic 2.0 に差し替える(UT-615 と同じ)。UT-904 d は実物の既定値(どちらも 1.0)を使う。
const mocked = vi.hoisted(() => ({ on: false }));
vi.mock('@bundle-editor/core/geometry', async (original) => {
  const actual = await original<typeof import('@bundle-editor/core/geometry')>();
  const swapped = { ...actual.EXPORT_DEFAULTS, panorama: { ...actual.EXPORT_DEFAULTS.panorama, strengthDeg: { gaussian: 1.0, mosaic: 2.0 } } };
  const resolveExportSettings: typeof actual.resolveExportSettings = (value) => {
    const r = actual.resolveExportSettings(value);
    if (!mocked.on || r.panorama.method !== 'mosaic' || value.panorama?.strengthDeg !== undefined) return r;
    return { ...r, panorama: { ...r.panorama, strengthDeg: 2.0 } };
  };
  return {
    ...actual,
    get EXPORT_DEFAULTS() {
      return mocked.on ? swapped : actual.EXPORT_DEFAULTS;
    },
    resolveExportSettings,
  };
});

const close = (a: number | null, b: number): boolean => a !== null && Math.abs(a - b) <= 1e-9;

describe('UT-902 強さ(度)の入力は 0.1〜5.0 の内なら 0.1 に丸め、範囲の外・数でない値は拒む', () => {
  it('UT-902 1・2', () => {
    const accepted: [string, number][] = [
      ['1', 1],
      ['1.24', 1.2],
      ['1.26', 1.3],
      ['0.1', 0.1],
      ['5', 5],
    ];
    for (const [text, want] of accepted) expect(close(parseStrengthDeg(text), want), text).toBe(true);
    for (const text of ['0.04', '5.06', '0', '-1', 'abc', '', 'Infinity', '1e1']) expect(parseStrengthDeg(text), text).toBeNull();
  });
});

describe('UT-903 点群のぼかしの強さ(cm)の入力は 1〜30 の内の値を受け、範囲の外・数でない値は拒む', () => {
  it('UT-903 1・2', () => {
    expect(['1', '30', '5'].map(parseStrengthCm)).toEqual([1, 30, 5]);
    for (const text of ['0', '31', '-1', 'abc', '']) expect(parseStrengthCm(text), text).toBeNull();
  });
});

describe('UT-1240 強さ(度)の入力は生の値で 0.1〜5.0 の範囲を見てから 0.1 に丸め、丸めると範囲に入る値も範囲の外なら拒む', () => {
  it('UT-1240 1・2', () => {
    const accepted: [string, number][] = [
      ['0.1', 0.1],
      ['0.14', 0.1],
      ['2.34', 2.3],
      ['4.96', 5],
      ['5.0', 5],
    ];
    for (const [text, want] of accepted) expect(close(parseStrengthDeg(text), want), text).toBe(true);
    for (const text of ['0.05', '0.06', '0.09', '5.01', '5.04']) expect(parseStrengthDeg(text), text).toBeNull();
  });
});

describe('UT-1241 点群のぼかしの強さ(cm)の入力は生の値で 1〜30 の範囲を見てから整数に丸め、範囲の外は拒む', () => {
  it('UT-1241 1・2', () => {
    const accepted: [string, number][] = [
      ['12.6', 13],
      ['12.4', 12],
      ['1.5', 2],
      ['1', 1],
      ['29.6', 30],
      ['30', 30],
    ];
    for (const [text, want] of accepted) expect(parseStrengthCm(text), text).toBe(want);
    for (const text of ['0.6', '0.99', '30.4', '31', 'Infinity', ' ']) expect(parseStrengthCm(text), text).toBeNull();
  });
});

describe('UT-904 書き出し設定の書き込みは解決した値が変わる項目だけを書き、ほかの項目は同じ参照・キーの順のまま、無かった項目は末尾に足し、色は小文字で書く', () => {
  it('UT-904 1〜5', () => {
    const value = v0().export;
    // 1. 既定と同じ値だけなら同じ参照。
    expect(writeBlurSettings(value, { method: 'gaussian', strengthDeg: 1.0, fillColor: '#808080', strengthCm: 5, cloudFillColor: null })).toBe(value);
    // 2.
    const b = writeBlurSettings(value, { fillColor: '#1F2A44' });
    expect(Object.keys(b)).toEqual(['occlusion', 'x', 'panorama']);
    expect(b.panorama).toEqual({ fillColor: '#1f2a44' });
    expect(b.occlusion).toBe(value.occlusion);
    // 3.
    const c = writeBlurSettings(value, { strengthCm: 12 });
    expect(Object.keys(c)).toEqual(['occlusion', 'x', 'pointCloud']);
    expect(c.pointCloud).toEqual({ strengthCm: 12 });
    // 4. 実物の既定値(gaussian・mosaic とも 1.0)では強さを書かない。
    expect(writeBlurSettings(value, { method: 'mosaic' }).panorama).toEqual({ method: 'mosaic' });
    // 5.
    const e: ProjectExport = { panorama: { fillColor: '#000000', y: 2 } };
    expect(writeBlurSettings(e, { fillColor: '#123456' }).panorama).toEqual({ fillColor: '#123456', y: 2 });
    expect(Object.keys(writeBlurSettings(e, { fillColor: '#123456' }).panorama ?? {})).toEqual(['fillColor', 'y']);
    expect(writeBlurSettings(value, { fillColor: 'average' }).panorama).toEqual({ fillColor: 'average' });
  });
});

describe('UT-905 既定に戻すは fillColor を消し、export.panorama が空になれば枠ごと消すので、色を選んで戻すと保存した時点の文字列に戻り未保存の印が下りる', () => {
  it('UT-905 1〜3', () => {
    const { deps } = fakeProjectDeps();
    const store = new ProjectStore(deps);
    const value = v0();
    store.applyProbe({ kind: 'opened', defaultPath: '/d/s.mask.json', path: '/d/s.mask.json', value, migration: null }, '/d/s.bundle', value.source as never);
    const saved = JSON.stringify(value, null, 2);
    const push = vi.fn();
    const write = (patch: Parameters<typeof writeBlurSettings>[1]): void => {
      const current = store.value() as ReturnType<typeof v0>;
      store.setValue({ ...current, export: writeBlurSettings(current.export, patch) });
    };
    write({ fillColor: '#1f2a44' });
    const dirtyAfterWrite = store.dirty();
    write({ fillColor: null });
    const back = store.value() as ReturnType<typeof v0>;
    expect(back.export).toEqual(v0().export);
    expect(JSON.stringify(back, null, 2)).toBe(saved);
    // 2.
    expect(writeBlurSettings({ panorama: { method: 'fill', fillColor: 'average' } }, { fillColor: null })).toEqual({ panorama: { method: 'fill' } });
    // 3. 履歴(EditHistory)は通さない。
    expect([dirtyAfterWrite, store.dirty(), push.mock.calls.length]).toEqual([true, false, 0]);
  });
});

describe('UT-906 方式を変えたとき、強さが前の方式の既定値のままなら新しい方式の既定値に替え、fill へ変えても strengthDeg を消さず、export-form と同じ規則', () => {
  it('UT-906 1〜3', async () => {
    mocked.on = true;
    try {
      const { resolveExportSettings } = await import('@bundle-editor/core/geometry');
      const resolved = (e: ProjectExport): number | null => resolveExportSettings(e).panorama.strengthDeg;
      const a = writeBlurSettings({}, { method: 'mosaic' });
      const b = writeBlurSettings({ panorama: { method: 'gaussian', strengthDeg: 1.0 } }, { method: 'mosaic' });
      const c = writeBlurSettings({ panorama: { method: 'gaussian', strengthDeg: 1.5 } }, { method: 'mosaic' });
      expect([resolved(a), resolved(b), resolved(c)]).toEqual([2.0, 2.0, 1.5]);
      // 2.
      const d1 = writeBlurSettings({ panorama: { method: 'gaussian', strengthDeg: 1.5 } }, { method: 'fill' });
      expect(d1.panorama?.strengthDeg).toBe(1.5);
      const d2 = writeBlurSettings(d1, { method: 'gaussian' });
      expect(resolved(d2)).toBe(1.5);
      // 3. export-form の switchMethod も同じ強さ(a・b は強さ 1.0 = gaussian の既定値)。
      const form = (strengthDeg: number) => ({ method: 'gaussian' as const, strengthDeg, fillColor: null, strengthCm: 5, cloudFillColor: null });
      expect([switchMethod(form(1.0), 'mosaic').strengthDeg, switchMethod(form(1.0), 'mosaic').strengthDeg, switchMethod(form(1.5), 'mosaic').strengthDeg]).toEqual([2.0, 2.0, 1.5]);
    } finally {
      mocked.on = false;
    }
  });
});

describe('UT-907 塗りつぶしの色の見本の表は機能設計の 10 色をこの順で持つ', () => {
  it('UT-907 1', () => {
    expect(FILL_SWATCHES.map((s) => s.value)).toEqual([
      '#808080',
      'average',
      '#000000',
      '#ffffff',
      '#404040',
      '#c0c0c0',
      '#e8e4dc',
      '#b8a88a',
      '#6b5b4b',
      '#1f2a44',
    ]);
  });
});

describe('UT-908 押せるかの判定: 書き出し中は 3 か所とも押せず、ダイアログの 2D マスクのべた塗りの色は方式がべた塗りのときだけ押せる', () => {
  it('UT-908 1〜2', () => {
    // 1. 道具の行・属性の欄・ダイアログはどれも settingsEditable で決める(部品の配線は UT-911・UT-913・UT-914)。
    expect([settingsEditable(true), settingsEditable(false)]).toEqual([false, true]);
    // 2.
    expect((['gaussian', 'mosaic', 'fill'] as const).map(fillColorEnabled)).toEqual([false, false, true]);
  });
});

describe('UT-W327 書き込みの残りの枝: 枠の無い export で既定に戻す、ほかの項目の残る panorama で既定に戻す、同じ色を書く、明示の strengthCm を既定値へ変える', () => {
  it('UT-W327 1〜3', () => {
    const a = v0().export;
    expect(writeBlurSettings(a, { fillColor: null })).toBe(a);
    const c: ProjectExport = { panorama: { fillColor: 'average' } };
    expect(writeBlurSettings(c, { fillColor: 'average' })).toBe(c);
    expect(writeBlurSettings({ panorama: { method: 'mosaic', fillColor: '#000000' } }, { fillColor: null })).toEqual({ panorama: { method: 'mosaic' } });
    expect(writeBlurSettings({ pointCloud: { strengthCm: 12, z: 1 } }, { strengthCm: 5 })).toEqual({ pointCloud: { strengthCm: 5, z: 1 } });
  });
});
