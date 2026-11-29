// main/mask/progress-throttle.ts(詳細設計 §73.8。単体試験仕様 test-unit/mask.yml の UT-9451)。bundle-editor の progress-throttle.test.ts を移したもの。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProgressThrottle } from '../../../src/main/mask/progress-throttle.ts';

afterEach(() => vi.useRealTimers());

describe('UT-9451 進捗は 100 ms に 1 回までにまとめ、終わりのメッセージの前に保留中の最後の進捗を必ず送る', () => {
  it('UT-9451 p1〜p6 と終わり、q1 と終わり', async () => {
    vi.useFakeTimers({ now: 0 });
    const sent: [string, number][] = [];
    const throttle = new ProgressThrottle<string>((v) => sent.push([v, Date.now()]));
    const at = async (ms: number, f: () => void): Promise<void> => {
      await vi.advanceTimersByTimeAsync(ms - Date.now());
      f();
    };
    await at(0, () => throttle.push('p1'));
    await at(30, () => throttle.push('p2'));
    await at(60, () => throttle.push('p3'));
    await at(99, () => throttle.push('p4'));
    await at(150, () => throttle.push('p5'));
    await at(250, () => throttle.push('p6'));
    await at(260, () => {
      throttle.flush();
      sent.push(['end', Date.now()]);
    });
    expect(sent).toEqual([
      ['p1', 0],
      ['p4', 100],
      ['p5', 200],
      ['p6', 260],
      ['end', 260],
    ]);

    const second: string[] = [];
    const q = new ProgressThrottle<string>((v) => second.push(v));
    q.push('q1');
    await vi.advanceTimersByTimeAsync(10);
    q.flush();
    second.push('end');
    await vi.advanceTimersByTimeAsync(1000);
    expect(second).toEqual(['q1', 'end']);
  });
});
