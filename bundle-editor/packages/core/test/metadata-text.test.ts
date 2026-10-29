// potree/metadata-text.ts の単体試験(test-unit/potree.yml の UT-85・UT-W24)。
import { describe, expect, it } from 'vitest';
import { BundleEditorError } from '../src/errors.ts';
import { findTopLevelPointsRange, replaceTopLevelPoints } from '../src/potree/metadata-text.ts';
import { makePotree, SYNTH_HASH } from './synth/index.ts';

describe('metadata-text', () => {
  it('UT-85 最上位の points の数字だけを置き換え、hash を含む他の文字は元のまま残す', () => {
    const text = makePotree({ points: 1234 }).metadataText;
    expect(SYNTH_HASH).toBe('18446744073709551557');
    expect(text).toContain(`"hash": ${SYNTH_HASH}`);
    expect(text).toContain('"points": 7');
    expect(text).toContain('\n    "points": 1234,');
    const range = findTopLevelPointsRange(text);
    expect(text.slice(range.start, range.end)).toBe('1234');
    const out = replaceTopLevelPoints(text, 1240);
    expect(out).toBe(text.slice(0, range.start) + '1240' + text.slice(range.end));
    expect(out).toContain(`"hash": ${SYNTH_HASH}`);
    expect(out).toContain('"points": 7');
    expect(replaceTopLevelPoints(text, 1234)).toBe(text);
  });

  const w24: [string, string, string][] = [
    [
      'a: 入れ子の points が最上位より前',
      '{"stats": {"points": 9}, "points": 10, "x": 1}',
      '{"stats": {"points": 9}, "points": 11, "x": 1}',
    ],
    [
      'b: 文字列の値に エスケープした引用符と points を含む',
      '{"name": "a\\"points\\": 5", "points": 10}',
      '{"name": "a\\"points\\": 5", "points": 11}',
    ],
    [
      'c: 配列の中のオブジェクトに points',
      '{"list": [{"points": 3}, [{"points": 4}]], "points": 10}',
      '{"list": [{"points": 3}, [{"points": 4}]], "points": 11}',
    ],
    ['d: 最上位の points が最後のキーで直後が改行と }', '{\n\t"a": 1,\n\t"points": 10\n}', '{\n\t"a": 1,\n\t"points": 11\n}'],
  ];

  it.each(w24)('UT-W24 %s', (_label, input, expected) => {
    expect(replaceTopLevelPoints(input, 11)).toBe(expected);
    expect(JSON.parse(expected)).toEqual({ ...JSON.parse(input), points: 11 });
  });

  it('UT-W24 キー : の前後の空白・文字列の値の points・負や指数の数も字句で扱う', () => {
    expect(replaceTopLevelPoints('{"v": "points", "points" :\r\n -1.5e3 }', 2)).toBe('{"v": "points", "points" :\r\n 2 }');
    // 同じキーが重なれば JSON.parse と同じく最後のもの。
    expect(replaceTopLevelPoints('{"points": 1, "points": 2}', 3)).toBe('{"points": 1, "points": 3}');
  });

  it('UT-W24 最上位の points が無い・数でない・文字列が閉じない・最上位が配列なら POTREE_FORMAT', () => {
    for (const bad of [
      '{"a": {"points": 1}}',
      '{"points": "1"}',
      '{"points": 1, "x": "abc',
      '[{"points": 1}]',
    ]) {
      let caught: unknown;
      try {
        findTopLevelPointsRange(bad);
      } catch (e) {
        caught = e;
      }
      expect(caught).toBeInstanceOf(BundleEditorError);
      expect((caught as BundleEditorError).code).toBe('POTREE_FORMAT');
    }
  });
});
