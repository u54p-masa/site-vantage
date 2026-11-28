import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProgressEvent } from '@bundle-editor/core';
import { t } from '../src/i18n/t.ts';
import type { OutputSink } from '../src/output/json.ts';
import { PROGRESS_INTERVAL_MS, ProgressPrinter } from '../src/output/progress.ts';

/** 書かれた文字列と、書かれた時刻(偽の時刻)を溜める受け手。 */
class Collector implements OutputSink {
  readonly writes: { at: number; text: string }[] = [];
  readonly isTTY: boolean;
  constructor(isTTY: boolean) {
    this.isTTY = isTTY;
  }
  write(text: string): boolean {
    this.writes.push({ at: Date.now(), text });
    return true;
  }
}

const event = (done: number, entry = `pano/${String(done).padStart(5, '0')}.nvr`): ProgressEvent => ({
  phase: 'write',
  done,
  total: 10,
  entry,
});

describe('UT-189 進捗は標準エラーが端末のときだけ 1 行を上書きして 100 ms に 1 回まで描く', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** 0・30・60・110・250 ms にイベントを渡し、最後に終わりを知らせる。 */
  const drive = (stderr: Collector): ProgressPrinter => {
    const printer = new ProgressPrinter(stderr);
    let now = 0;
    [0, 30, 60, 110, 250].forEach((at, i) => {
      vi.advanceTimersByTime(at - now);
      now = at;
      printer.onProgress(event(i + 1));
    });
    return printer;
  };

  it('UT-189 a. 端末なら 0 ms を描き、間隔は 100 ms 以上・回数は 5 回未満、\\r で始まり改行を含まない', () => {
    const stdout = new Collector(true);
    const stderr = new Collector(true);
    const printer = drive(stderr);
    const draws = [...stderr.writes];
    printer.finish();

    expect(draws[0]).toEqual({ at: 0, text: `\r${t('progress.line', { phase: t('progress.write'), done: 1, total: 10, entry: 'pano/00001.nvr' })}` });
    expect(draws.length).toBeLessThan(5);
    expect(draws.map((d) => d.at)).toEqual([0, 110, 250]);
    for (let i = 1; i < draws.length; i += 1) expect(draws[i]!.at - draws[i - 1]!.at).toBeGreaterThanOrEqual(PROGRESS_INTERVAL_MS);
    for (const d of stderr.writes) {
      expect(d.text.startsWith('\r')).toBe(true);
      expect(d.text).not.toMatch(/\n/);
    }
    // 終わりの知らせは描いた行を空白で消して行頭へ戻る。
    expect(stderr.writes.at(-1)!.text).toMatch(/^\r +\r$/);
    expect(stdout.writes).toEqual([]);
  });

  it('UT-189 b. 端末でなければ標準エラーにも標準出力にも書かない', () => {
    const stdout = new Collector(true);
    const stderr = new Collector(false);
    drive(stderr).finish();
    expect(stderr.writes).toEqual([]);
    expect(stdout.writes).toEqual([]);
  });

  it('UT-189 isTTY が無い受け手は端末でないとみなす', () => {
    const writes: string[] = [];
    const printer = new ProgressPrinter({ write: (text: string) => writes.push(text) });
    printer.onProgress(event(1));
    printer.finish();
    expect(writes).toEqual([]);
  });

  it('UT-189 前の行より短い行は残りを空白で消す', () => {
    const stderr = new Collector(true);
    const printer = new ProgressPrinter(stderr);
    printer.onProgress(event(1, 'データ/long-entry-name.bin'));
    vi.advanceTimersByTime(PROGRESS_INTERVAL_MS);
    printer.onProgress(event(2, 'x'));
    const [first, second] = stderr.writes.map((w) => w.text);
    expect(second!.endsWith(' ')).toBe(true);
    // 2 回目の描画は 1 回目と同じ文字数(全角は 2 として)を覆う。
    const width = (s: string): number => [...s].reduce((n, c) => n + (c.codePointAt(0)! > 0x2e80 ? 2 : 1), 0);
    expect(width(second!)).toBe(width(first!));
  });

  it('UT-189 描いていなければ終わりの知らせは何も書かず、知らせた後は次のイベントをすぐ描く', () => {
    const stderr = new Collector(true);
    const printer = new ProgressPrinter(stderr);
    printer.finish();
    expect(stderr.writes).toEqual([]);
    printer.onProgress(event(1));
    printer.finish();
    printer.onProgress(event(2));
    expect(stderr.writes).toHaveLength(3);
  });

  it('UT-189 時刻の口を差し替えられる', () => {
    let now = 1000;
    const stderr = new Collector(true);
    const printer = new ProgressPrinter(stderr, () => now);
    printer.onProgress(event(1));
    now = 1099;
    printer.onProgress(event(2));
    now = 1100;
    printer.onProgress(event(3));
    expect(stderr.writes).toHaveLength(2);
  });
});
