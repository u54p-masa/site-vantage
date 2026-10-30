// --progress-json の行の読み手 shared/export-lines.ts と CLI の書み手の突き合わせ(詳細設計 §1.8・§3.5.1。test-unit/app-edit-process.yml の UT-581・UT-W156)。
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
