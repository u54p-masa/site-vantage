// renderer/services/cloud-settings.service.ts(機能設計 §2.10。test-unit/app-renderer.yml の UT-498)。
import { describe, expect, it } from 'vitest';
import { CloudSettings } from '../../../src/renderer/services/cloud-settings.service.ts';

describe('UT-498 点の大きさは既定 2 px で 1〜5 px、表示点数の上限は既定 100 万で 50 万〜500 万の 5 つから選び、起動ごとに既定へ戻す', () => {
  it('UT-498 a〜c', () => {
    const a = new CloudSettings();
    expect(a.pointSize()).toBe(2);
    expect(new Set(a.pointSizeOptions)).toEqual(new Set([1, 2, 3, 4, 5]));
    expect(a.budget()).toBe(1_000_000);
    expect(new Set(a.budgetOptions)).toEqual(new Set([500_000, 1_000_000, 2_000_000, 3_000_000, 5_000_000]));
    a.setPointSize(5);
    a.setBudget(5_000_000);
    expect([a.pointSize(), a.budget()]).toEqual([5, 5_000_000]);
    const b = new CloudSettings();
    expect([b.pointSize(), b.budget()]).toEqual([2, 1_000_000]);
    // c. 選び口に無い値(範囲の外・間の値)は無視して今の値を保つ
    for (const size of [0, 6, 2.5]) a.setPointSize(size);
    for (const budget of [400_000, 1_500_000, 6_000_000]) a.setBudget(budget);
    expect([a.pointSize(), a.budget()]).toEqual([5, 5_000_000]);
  });
});
