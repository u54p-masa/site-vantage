// shared/build-info.ts parseBuildInfo(詳細設計 §2.14。test-unit/app-package.yml の UT-696・UT-W214)。
import { describe, expect, it } from 'vitest';
import { parseBuildInfo } from '../../src/shared/build-info.ts';
import { V } from '../scripts/package/fixtures.ts';

const KEYS = Object.keys(V) as (keyof typeof V)[];

describe('UT-696 parseBuildInfo は 8 つのキーが全部決めた型で在るときだけ値を返し、欠け・型違いは null、知らないキーは無視する', () => {
  it('UT-696 a〜d', () => {
    // a・b(JSON の文字列を解いた値で渡す)。
    expect(parseBuildInfo(JSON.parse(JSON.stringify(V)))).toEqual(V);
    expect(parseBuildInfo(JSON.parse(JSON.stringify({ ...V, extra: 1 })))).toEqual(V);
    // c. 1 つずつ抜いた 8 個。
    const missing = KEYS.map((k) => {
      const o: Record<string, unknown> = { ...V };
      delete o[k];
      return o;
    });
    // d. 型を違えた 8 個。
    const wrong: Record<keyof typeof V, unknown> = { name: 1, version: null, commit: 7, dirty: 'false', builtAt: 0, electron: [], node: {}, target: true };
    const typed = KEYS.map((k) => ({ ...V, [k]: wrong[k] }));
    const results = [...missing, ...typed].map((v) => parseBuildInfo(v));
    expect(results).toHaveLength(16);
    expect(results.every((r) => r === null)).toBe(true);
  });
});

describe('UT-W214 parseBuildInfo は物でない値・配列を null にする', () => {
  it('UT-W214', () => {
    for (const v of [null, 1, 'x', [], [V]]) expect(parseBuildInfo(v)).toBeNull();
  });
});
