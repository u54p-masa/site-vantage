import { describe, expect, it } from 'vitest';
import { displayWidth, renderTable } from '../src/output/table.ts';

/** 行の中で、ある列の文字列が始まる位置の表示幅。 */
const startWidthOf = (line: string, cell: string): number => displayWidth(line.slice(0, line.lastIndexOf(cell)));

describe('UT-188 表は全角を幅 2 として列をそろえる', () => {
  const lines = renderTable(['名前', '点数'], [['abc', '1'], ['データ', '22,904,258']]);

  it('UT-188 各行で 2 列目の始まりの表示幅が同じ', () => {
    expect(lines).toHaveLength(3);
    const starts = [startWidthOf(lines[0]!, '点数'), startWidthOf(lines[1]!, '1'), startWidthOf(lines[2]!, '22,904,258')];
    expect(new Set(starts).size).toBe(1);
    // 1 列目の最も広い「データ」(幅 6)の後に列の間が来る。
    expect(starts[0]).toBeGreaterThan(displayWidth('データ'));
  });

  it('UT-188 「データ」の行と「abc」の行の 1 列目の表示幅が同じ', () => {
    const firstColumnWidth = (line: string, second: string): number => startWidthOf(line, second);
    expect(firstColumnWidth(lines[1]!, '1')).toBe(firstColumnWidth(lines[2]!, '22,904,258'));
  });

  it('UT-188 行は改行を含まず、行末に空白を残さない', () => {
    for (const line of lines) {
      expect(line).not.toMatch(/\n/);
      expect(line).toBe(line.trimEnd());
    }
  });
});

describe('UT-188 displayWidth は全角 2・半角 1 で数える', () => {
  it.each([
    ['', 0],
    ['abc', 3],
    ['データ', 6],
    ['点数', 4],
    ['ＡＢ', 4],
    ['ｱｲ', 2],
    ['á', 1],
    ['\t', 0],
    ['𠮷', 2],
  ])('UT-188 %j の幅は %i', (text, width) => {
    expect(displayWidth(text)).toBe(width);
  });
});

describe('UT-188 列の数がそろわない行', () => {
  it('UT-188 足りない列は空として扱い、余る列も表に入る', () => {
    const lines = renderTable(['a', 'b'], [['xx'], ['y', 'z', 'w']]);
    expect(lines).toEqual(['a   b', 'xx', 'y   z  w']);
  });

  it('UT-188 見出しも行も無ければ空の行 1 つ', () => {
    expect(renderTable([], [])).toEqual(['']);
  });
});
