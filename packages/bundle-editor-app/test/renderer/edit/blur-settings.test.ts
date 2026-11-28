// renderer/edit/blur-settings.ts(詳細設計 §2.19・§4.41・§4.42。test-unit/app-blur-settings.yml の UT-902・UT-903・UT-907・UT-908・UT-1240・UT-1241)。
import { describe, expect, it } from 'vitest';
import { FILL_SWATCHES, parseStrengthCm, parseStrengthDeg, settingsEditable } from '../../../src/renderer/edit/blur-settings.ts';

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

describe('UT-908 押せるかの判定: 書き出し中は押せない', () => {
  it('UT-908 1〜2', () => {
    // 1. 道具の行・属性の欄・ダイアログはどれも settingsEditable で決める(部品の配線は UT-911・UT-913・UT-914)。
    expect([settingsEditable(true), settingsEditable(false)]).toEqual([false, true]);
    // 2.
  });
});

