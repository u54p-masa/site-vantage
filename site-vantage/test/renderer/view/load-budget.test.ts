// 読み込み途中と保持のバイトの予算(詳細設計 §4.1)。
import { describe, expect, it } from 'vitest';
import { LoadBudget, chunkLoadBytes, nodeLoadBytes, retainedNodeBytes, retainedTreeBytes, IN_FLIGHT_BUDGET_BYTES, RETAINED_BUDGET_BYTES } from '../../../src/renderer/view/load-budget.ts';

describe('load-budget', () => {
  it('UT-353 読み込み途中の見積もりの式', () => {
    expect(nodeLoadBytes(1000, 2400, 100)).toBe(4900);
    expect(chunkLoadBytes(1000)).toBe(2000);
  });

  it('UT-354 保持の数え方の式', () => {
    expect(retainedNodeBytes(1000)).toBe(30000);
    expect(retainedTreeBytes(1000)).toBe(128000);
  });

  it('UT-355 読み込み途中の予約は 1 GiB ちょうどまで', () => {
    expect(IN_FLIGHT_BUDGET_BYTES).toBe(1073741824);
    expect(RETAINED_BUDGET_BYTES).toBe(4294967296);
    const b = new LoadBudget();
    expect(b.reserve(1073741824)).toBe(true);
    expect(b.reserve(1)).toBe(false);
    b.release(1073741824);
    expect(b.reserve(1)).toBe(true);
    expect(b.used).toBe(1);
  });

  it('上限は 1 GiB と 4 GiB、見積もりは設計の式', () => {
    expect(IN_FLIGHT_BUDGET_BYTES).toBe(2 ** 30);
    expect(RETAINED_BUDGET_BYTES).toBe(2 ** 32);
    expect(nodeLoadBytes(10, 20, 2)).toBe(60);
    expect(chunkLoadBytes(22)).toBe(44);
    expect(retainedNodeBytes(2)).toBe(60);
    expect(retainedTreeBytes(2)).toBe(256);
  });

  it('予約できない間は偽で、返すと通る', () => {
    const b = new LoadBudget(10);
    expect(b.reserve(8)).toBe(true);
    expect(b.reserve(3)).toBe(false);
    b.release(8);
    expect(b.reserve(3)).toBe(true);
    b.release(100);
    expect(b.used).toBe(0);
  });
});
