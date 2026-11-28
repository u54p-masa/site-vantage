// shared/plate-text.ts(詳細設計 §16.6.1)。正規化・照合の鍵・近さ。期待は手で決めた文字列と、手で数えた距離から求めた値。
import { describe, expect, it } from 'vitest';
import { KEY_MAX_CHARS, keySimilarity, levenshtein, matchKey, normalizeText, similarity, sortedMatchKey } from '../../src/shared/plate-text.ts';

describe('UT-1860 normalizeText', () => {
  it('a. 全角の英数字とハイフンを NFKC で寄せ、前後の空白を除く', () => {
    expect(normalizeText([' ＡＢＣ－１２３ '])).toBe('ABC-123');
  });
  it('b. 空白を詰めて英字を大文字にし、空の行を除く', () => {
    expect(normalizeText(['ab  c', '', ' '])).toBe('AB C');
  });
  it('c. 英数字に挟まれたハイフン類だけを - にする(挟まれない長音は残す)', () => {
    expect(normalizeText(['XY‐12', 'XYー12', 'ポンプー', 'A−B', '12–34'])).toBe('XY-12\nXY-12\nポンプー\nA-B\n12-34');
  });
  it('d. 全角の数字と U+3000 の空白', () => {
    expect(normalizeText(['第１　機械室'])).toBe('第1 機械室');
  });
  it('e. 半角のカナを NFKC で全角に寄せる', () => {
    expect(normalizeText(['ｶﾞｽ'])).toBe('ガス');
  });
});

describe('UT-1861 matchKey', () => {
  it.each([
    ['a', 'MODEL', 'M0DEL'],
    ['b', 'SB-1O0', '58-100'],
    ['c', 'O 型', 'O型'],
    ['d', 'OIS BZ', '01582'],
    ['e', 'ポンプ・NO.I', 'ポンプN0.I'],
    ['f', '機械室 2', '機械室2'],
  ])('%s. %s → %s', (_, input, expected) => {
    expect(matchKey(input)).toBe(expected);
  });
});

describe('UT-1862 similarity', () => {
  it('a. 1 字違いの 6 字は 1 − 1/6', () => {
    expect(similarity('ABC123', 'ABC124')).toBeCloseTo(1 - 1 / 6, 12);
  });
  it('b・c. 空と空、空と ABC は 0', () => {
    expect(similarity('', '')).toBe(0);
    expect(similarity('', 'ABC')).toBe(0);
  });
  it('d. 行の順が違うだけなら並べ替えた鍵で一致して 1', () => {
    expect(similarity('機械室\n2F', '2F\n機械室')).toBe(1);
  });
  it('e. 絵文字はコードポイントで数える(3 字と 2 字、距離 1)', () => {
    expect(similarity('😀😁😂', '😀😁')).toBeCloseTo(1 - 1 / 3, 12);
  });
  it('f. 鍵を 1,000 字で切るので 1,001 字と 1,000 字の同じ先頭は 1', () => {
    const k1000 = 'A'.repeat(1000);
    expect(similarity(`${k1000}C`, k1000)).toBe(1);
    expect([...matchKey(`${k1000}C`)].length).toBe(KEY_MAX_CHARS);
  });
});

describe('UT-W1030 plate-text の分岐', () => {
  it('空の行の列と 1 字だけ', () => {
    expect(normalizeText([])).toBe('');
    expect(normalizeText(['', '   '])).toBe('');
    expect(normalizeText(['a'])).toBe('A');
    expect(matchKey('')).toBe('');
    // 1 字の取り違えやすい字は寄せない。
    expect(matchKey('O')).toBe('O');
  });
  it('行の先頭と末尾のハイフン類は寄せない', () => {
    expect(normalizeText(['‐AB‐'])).toBe('‐AB‐');
  });
  it('英数字の並びの境の取り違えやすい字(日本語に挟まれた 1 字は寄せず、並びの端は寄せる)', () => {
    expect(matchKey('型O番')).toBe('型O番');
    expect(matchKey('型OA番')).toBe('型0A番');
    expect(matchKey('AS')).toBe('A5');
  });
  it('片方だけ並べ替えで近さが上がる組と、上がらない組', () => {
    // そのままの鍵: ACDE と DEAC の距離 4(全部置換)で 0、並べ替えると一致して 1。
    expect(keySimilarity(matchKey('AC\nDE'), matchKey('DE\nAC'))).toBe(0);
    expect(similarity('AC\nDE', 'DE\nAC')).toBe(1);
    // 並べ替えで変わらない組はそのままの値(ACDE と ACDF の距離 1 で 0.75)。
    expect(similarity('ACDE', 'ACDF')).toBe(0.75);
    expect(sortedMatchKey('DE\nAC')).toBe('ACDE');
  });
  it('levenshtein の空の側', () => {
    expect(levenshtein([], ['a', 'b'])).toBe(2);
    expect(levenshtein(['a'], [])).toBe(1);
    expect(levenshtein(['k', 'i', 't'], ['s', 'i', 't', 't'])).toBe(2);
  });
});
