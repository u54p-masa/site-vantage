// renderer/app/split-ratio.ts(詳細設計 §2.20・§4.47。test-unit/app-dataset-list.yml の UT-1015・UT-1016)。
// localStorage は getItem の答えを試験が決め、setItem の呼び出しを記録する偽物(throws の口は例外を投げる)。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readRatio, topPaneRatio, writeRatio } from '../../../src/renderer/app/split-ratio.ts';

afterEach(() => vi.unstubAllGlobals());

function storage(value: string | null, throws = false) {
  const sets: (readonly [string, string])[] = [];
  const gets: string[] = [];
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => {
      gets.push(k);
      if (throws) throw new Error('blocked');
      return value;
    },
    setItem: (k: string, v: string) => {
      if (throws) throw new Error('blocked');
      sets.push([k, v]);
    },
  });
  return { sets, gets };
}

describe('UT-1015 覚えた比率は 0 < r < 1 の数だけを採り、無い・数でない・範囲の外・例外なら既定、書きは例外を外へ出さない', () => {
  it('UT-1015 a〜h', () => {
    const got: number[] = [];
    for (const v of ['0.5', null, 'abc', '0', '1', '-0.2', '1.5']) {
      storage(v);
      got.push(readRatio('k', 0.35));
    }
    const s = storage('0.6', true);
    got.push(readRatio('k', 0.35));
    expect(got).toEqual([0.5, 0.35, 0.35, 0.35, 0.35, 0.35, 0.35, 0.35]);
    expect(() => writeRatio('k', 0.4)).not.toThrow();
    expect(s.sets).toEqual([]);
    const ok = storage(null);
    writeRatio('bundle-editor.listRatio', 0.25);
    expect(ok.sets).toEqual([['bundle-editor.listRatio', '0.25']]);
  });
});

describe('UT-1016 上の枠の比率は高さを [最小, 使える高さ − 最小] に挟んで求め、使える高さが最小の 2 倍以下なら null', () => {
  it('UT-1016 a〜f', () => {
    // 箱の上端 100・高さ 406・境目 6・最小 80 → 使える高さ 400。
    const r = (y: number, h = 406) => topPaneRatio(y, 100, h, 6, 80, 0);
    expect([r(240), r(150), r(100), r(460), r(900), r(240, 166), r(240, 167)]).toEqual([0.35, 0.2, 0.2, 0.8, 0.8, null, 81 / 161]);
  });
});

describe('UT-1231 上の枠の比率は、押したときの境目の上端からのずれを引いた位置で求め、境目は動かした量だけ動く(つかんだ所で跳ねない)', () => {
  it('UT-1231 a 中央を押して 100 px・b 上端を押して 100 px・c 挟む', () => {
    // 箱の上端 100・高さ 406・境目 6・最小 80 → 使える高さ 400。境目の上端は 240(上の枠 140)。
    const r = (y: number, grab: number) => topPaneRatio(y, 100, 406, 6, 80, grab);
    // a: 境目の中央(上端 + 3)を押して 100 px 下へ → 上の枠 240 = 140 + 100。
    expect(r(243 + 100, 3)! * 400).toBeCloseTo(240, 9);
    // 動かさなければ比率は変わらない。
    expect(r(243, 3)! * 400).toBeCloseTo(140, 9);
    // b: 上端を押せば従来と同じ。
    expect(r(240 + 100, 0)! * 400).toBeCloseTo(240, 9);
    // c: ずれを引いた後で [80, 320] に挟む。
    expect([r(243 - 2000, 3), r(243 + 4000, 3)]).toEqual([0.2, 0.8]);
  });
});
