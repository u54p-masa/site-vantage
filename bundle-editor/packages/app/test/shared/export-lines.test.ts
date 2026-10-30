// --progress-json の行の読み手 shared/export-lines.ts と CLI の書み手の突き合わせ(詳細設計 §1.8・§3.5.1。test-unit/app-edit-process.yml の UT-581・UT-W156・UT-W202)。
import { describe, expect, it } from 'vitest';
import { ProgressJsonWriter } from '../../../cli/src/output/progress-json.ts';
import { LineSplitter, parseExportLine } from '../../src/shared/export-lines.ts';

describe('UT-581 --progress-json の行の読み手は CLI の書き手が出す 5 種類の行を同じ値に読み戻し、JSON でない行は捨てる', () => {
  it('UT-581 a. 書き手の 6 行を読み手に通す', () => {
    let text = '';
    const writer = new ProgressJsonWriter({ write: (s: string) => (text += s) });
    writer.progress({ phase: 'write', done: 3, total: 9, entry: 'd0/pano/00000.nvr' });
    writer.warning({ code: 'VOLUME_NOT_VISIBLE', params: { volume: 'v1' } });
    writer.renamed({ kind: 'bundle', path: '/o/out.bundle' });
    writer.renamed({ kind: 'report', path: '/o/out.report.json' });
    writer.error('NVR_FORMAT', { entry: 'd0/pano/00000.nvr' });
    writer.result(104_857_600, 1500);
    expect(text.endsWith('\n')).toBe(true);
    const lines = text.split('\n').slice(0, -1);
    expect(lines).toHaveLength(6);
    const read = lines.map(parseExportLine);
    expect(read.map((l) => l?.t)).toEqual(['progress', 'warning', 'renamed', 'renamed', 'error', 'result']);
    expect(read).toEqual([
      { t: 'progress', phase: 'write', done: 3, total: 9, entry: 'd0/pano/00000.nvr' },
      { t: 'warning', code: 'VOLUME_NOT_VISIBLE', params: { volume: 'v1' } },
      { t: 'renamed', kind: 'bundle', path: '/o/out.bundle' },
      { t: 'renamed', kind: 'report', path: '/o/out.report.json' },
      { t: 'error', code: 'NVR_FORMAT', params: { entry: 'd0/pano/00000.nvr' } },
      { t: 'result', maxRssBytes: 104_857_600, elapsedMs: 1500 },
    ]);
  });

  it('UT-581 b. JSON でない行・Node の警告・空の行は捨てる', () => {
    for (const line of ['not json', '(node:1) Warning: x', '', '{"t":"nope"}', '{"t":"progress","phase":1}', '[1]']) {
      expect(() => parseExportLine(line)).not.toThrow();
      expect(parseExportLine(line)).toBeNull();
    }
  });

  it('UT-581 補 塊に割れた行は 1 行に戻し、改行で終わらない残りは終わりで返す', () => {
    const splitter = new LineSplitter();
    expect(splitter.push('{"a":')).toEqual([]);
    expect(splitter.push('1}\n{"b"')).toEqual(['{"a":1}']);
    expect(splitter.end()).toEqual(['{"b"']);
    expect(splitter.end()).toEqual([]);
  });
});

describe('UT-W156 行の読み手は種類ごとの欄の形が違う行を捨て、同じ種類の正しい形の行だけを読む', () => {
  it('UT-W156 warning・error の params が物でない・renamed の kind が違う・result の数が数でない行は null、直すと読める', () => {
    const pairs: [string, unknown][] = [
      ['{"t":"warning","code":"W","params":[1]}', { t: 'warning', code: 'W', params: {} }],
      ['{"t":"error","code":"E","params":null}', { t: 'error', code: 'E', params: {} }],
      ['{"t":"renamed","kind":"cloud","path":"/o/x"}', { t: 'renamed', kind: 'report', path: '/o/x' }],
      ['{"t":"result","maxRssBytes":"1","elapsedMs":2}', { t: 'result', maxRssBytes: 1, elapsedMs: 2 }],
    ];
    for (const [bad, good] of pairs) {
      expect(parseExportLine(bad), bad).toBeNull();
      expect(parseExportLine(JSON.stringify(good))).toEqual(good);
    }
  });
});

describe('UT-W202 行の読み手は改行を含まない塊を溜め、改行が来た塊でだけつなぐ(返す行は全体をつないで分け直す形と同じ)', () => {
  /** 前の形(溜めた全体に塊をつないで改行で分け直す)。 */
  const reference = (chunks: readonly string[]): string[] => {
    let buffer = '';
    const out: string[] = [];
    for (const chunk of chunks) {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop() as string;
      out.push(...lines);
    }
    if (buffer !== '') out.push(buffer);
    return out;
  };
  const viaSplitter = (chunks: readonly string[]): { lines: string[]; perPush: number[] } => {
    const splitter = new LineSplitter();
    const lines: string[] = [];
    const perPush: number[] = [];
    for (const chunk of chunks) {
      const got = splitter.push(chunk);
      perPush.push(got.length);
      lines.push(...got);
    }
    lines.push(...splitter.end());
    return { lines, perPush };
  };

  it('UT-W202 a. 空の塊・改行だけの塊・改行で終わる塊・1 塊に複数の改行・改行の無い塊の連続を、前の形と同じ行に分ける', () => {
    const chunks = ['', 'ab', 'c', '', 'd\n', '\n', 'e\nf\ng', 'h', 'i', '\n', '\n\n', 'tail'];
    expect(viaSplitter(chunks).lines).toEqual(reference(chunks));
    expect(viaSplitter(chunks).lines).toEqual(['abcd', '', 'e', 'f', 'ghi', '', '', 'tail']);
  });

  it('UT-W202 b. 乱数で 1〜7 文字に割った 200 行(長い行を含む)を前の形と同じ行に戻し、改行の無い塊では行を返さない', () => {
    let seed = 5;
    const random = (): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const text = Array.from({ length: 200 }, (_, i) => (i % 17 === 0 ? 'x'.repeat(500) : `{"n":${i}}`)).join('\n');
    const chunks: string[] = [];
    for (let at = 0; at < text.length; ) {
      const size = 1 + Math.floor(random() * 7);
      chunks.push(text.slice(at, at + size));
      at += size;
    }
    const { lines, perPush } = viaSplitter(chunks);
    expect(lines).toEqual(reference(chunks));
    expect(lines).toHaveLength(200);
    chunks.forEach((chunk, i) => {
      if (!chunk.includes('\n')) expect(perPush[i]).toBe(0);
    });
  });
});
