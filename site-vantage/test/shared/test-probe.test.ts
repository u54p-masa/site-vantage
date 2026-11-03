// shared/test-probe.ts(詳細設計 §3.4)。レンダラの側の試験の口は view の口から値を読み、メインはその戻りを確かめて使う。
import { describe, expect, it } from 'vitest';
import { RENDERER_BUDGET_EXPRESSION, RENDERER_PROBE_GLOBAL, createRendererProbe, installRendererProbe, parseRendererBudget } from '../../src/shared/test-probe.ts';

describe('UT-373 レンダラの口は 3D 表示ができるまで null で、できたら読み込み途中の予約を返す', () => {
  it('view が無ければ null、あれば inFlightBytes を読み、口を持たない値は null', () => {
    let view: { inFlightBytes: number } | null = null;
    const probe = createRendererProbe(() => view);
    expect(probe.memoryBudget()).toBeNull();
    view = { inFlightBytes: 42 };
    expect(probe.memoryBudget()).toEqual({ inFlightBytes: 42, retainedBytes: null, evictedNodes: null, deferredRequests: null });
    view.inFlightBytes = 0;
    expect(probe.memoryBudget()?.inFlightBytes).toBe(0);
  });

  it('決まった名前で置き、メインの式はその名前を読む', () => {
    const target = {};
    const probe = createRendererProbe(() => null);
    installRendererProbe(target, probe);
    expect((target as Record<string, unknown>)[RENDERER_PROBE_GLOBAL]).toBe(probe);
    expect(RENDERER_BUDGET_EXPRESSION).toBe(`globalThis.${RENDERER_PROBE_GLOBAL}?.memoryBudget() ?? null`);
  });

  it('戻りの形を確かめる', () => {
    const good = { inFlightBytes: 1, retainedBytes: 2, evictedNodes: null, deferredRequests: 0, extra: 'x' };
    expect(parseRendererBudget(good)).toEqual({ inFlightBytes: 1, retainedBytes: 2, evictedNodes: null, deferredRequests: 0 });
    for (const bad of [null, undefined, 1, 'x', {}, { ...good, inFlightBytes: null }, { ...good, retainedBytes: -1 }, { ...good, evictedNodes: Infinity }, { ...good, deferredRequests: '0' }]) {
      expect(parseRendererBudget(bad), JSON.stringify(bad)).toBeNull();
    }
  });
});
