// CloudSettings.cloudStates と ViewController の準備の結果(詳細設計 §4.75.8。test-unit/nvd.yml の UT-2028・UT-2029)。
import { describe, expect, it } from 'vitest';
import type { BundleSummary } from '../../../src/shared/summary.ts';
import { equirectHarness, pano, summaryOf } from './equirect-harness.ts';

const PREPARED = { box: { min: [0, 0, 0], max: [1, 1, 1] }, nodes: [], colorDivisor: 1, spacing: 1 };
function two(): BundleSummary {
  const s = summaryOf([pano('P')]);
  const d = { ...s.datasets[0]!, points: 1 };
  return { ...s, datasets: [d, { ...d, position: 1, folder: 'e' }] };
}
const prepares = (h: ReturnType<typeof equirectHarness>) => h.sent.filter((r) => r.op === 'cloudPrepare');
const datasetOf = (r: { readonly args: unknown }): number => (r.args as { dataset: number }).dataset;
const entries = (h: ReturnType<typeof equirectHarness>) => [...(h.settings.cloudStates()?.states ?? [])].sort((a, b) => a[0] - b[0]);

describe('UT-2028 cloudStates は ViewController の準備の結果をデータセットごとに持ち、prepared を戻す所で null に戻る', () => {
  it('UT-2028 a 成功と失敗', async () => {
    const s = two();
    const h = equirectHarness({ summary: s });
    await h.open();
    const [p0, p1] = prepares(h);
    expect(h.settings.cloudStates()).toBeNull();
    await h.respond(p0!.id, PREPARED);
    expect(h.settings.cloudStates()!.summary).toBe(s);
    expect(entries(h)).toEqual([[datasetOf(p0!), 'ready']]);
    await h.failRequest(p1!.id);
    expect(entries(h)).toEqual([[datasetOf(p0!), 'ready'], [datasetOf(p1!), 'failed']].sort((a, b) => (a[0] as number) - (b[0] as number)));
    h.controller.setSummary(null);
    expect(h.settings.prepared()).toBeNull();
    expect(h.settings.cloudStates()).toBeNull();
  });
  it('UT-2028 b 準備の途中で閉じる', async () => {
    const h = equirectHarness({ summary: two() });
    await h.open();
    const [p0] = prepares(h);
    h.controller.setSummary(null);
    await h.respond(p0!.id, PREPARED);
    expect(h.settings.cloudStates()).toBeNull();
  });
});

describe('UT-2029 cloudStates の summary で前の入力の結果と今の要約を見分けられる', () => {
  it('UT-2029 S1 → S2', async () => {
    const s1 = two();
    const h = equirectHarness({ summary: s1 });
    await h.open();
    const [old] = prepares(h);
    const before = h.sent.length;
    const s2 = two();
    h.controller.setSummary(s2);
    await h.respond(old!.id, PREPARED);
    expect(h.settings.cloudStates()).toBeNull();
    await h.settle();
    for (const r of h.pending()) await h.answer(r);
    const fresh = h.sent.slice(before).filter((r) => r.op === 'cloudPrepare');
    expect(fresh.length).toBeGreaterThan(0);
    await h.respond(fresh[0]!.id, PREPARED);
    expect(h.settings.cloudStates()!.summary).toBe(s2);
    expect(entries(h)).toEqual([[datasetOf(fresh[0]!), 'ready']]);
  });
});
