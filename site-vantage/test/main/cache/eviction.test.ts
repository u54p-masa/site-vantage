// eviction.ts(詳細設計 §8.3・§8.5)。書き込みの受け入れ・追い出し・上限の検査・推奨値・換算。
import { describe, expect, it } from 'vitest';
import { CacheService } from '../../../src/main/cache/cache-service.ts';
import { type EvictCandidate, checkPinCapacity, hasFreeSpace, limitCovers, planWrite, raisedLimit, recommend } from '../../../src/main/cache/eviction.ts';
import { newPin, serializeLedger } from '../../../src/main/cache/pin-ledger.ts';
import { DEFAULT_SETTINGS, SETTINGS_LIMITS, type AppSettings } from '../../../src/shared/bridge-api.ts';
import { gbToBytes } from '../../../src/shared/cache-api.ts';
import { fakeFs } from './fake-fs.ts';

const G = 1e9;
const RECORDS: EvictCandidate[] = [
  { key: 'a', length: 10, lastUsed: 1, pinned: false },
  { key: 'b', length: 20, lastUsed: 2, pinned: false },
  { key: 'c', length: 30, lastUsed: 3, pinned: false },
  { key: 'p', length: 25, lastUsed: 0, pinned: true },
];

describe('eviction', () => {
  it('UT-440 普段使いの書き込みは「上限 − PIN の見積もり」に収まるまで古い順に追い出す', () => {
    expect(planWrite(RECORDS, 100, 30, 10)).toEqual({ fits: true, evict: [] });
    expect(planWrite(RECORDS, 100, 30, 11)).toEqual({ fits: true, evict: ['a'] });
    expect(planWrite(RECORDS, 100, 30, 31)).toEqual({ fits: true, evict: ['a', 'b'] });
    expect(planWrite(RECORDS, 100, 30, 71)).toEqual({ fits: false, evict: [] });
  });

  it('UT-441 上限の変更と PIN の解除と見積もりの増加で同じ追い出しを行い、上限 0 は全部消す', () => {
    expect(planWrite(RECORDS, 80, 30, 0).evict).toEqual(['a']);
    expect(planWrite(RECORDS, 100, 60, 0).evict).toEqual(['a', 'b']);
    const unpinned = RECORDS.map((r) => ({ ...r, pinned: false }));
    expect(planWrite(unpinned, 60, 0, 0).evict).toEqual(['p']);
    expect(planWrite(unpinned, 0, 0, 0).evict.sort()).toEqual(['a', 'b', 'c', 'p']);
  });

  it('UT-442 上限の検査はその側の PIN の見積もりの合計より小さい値を拒む', async () => {
    expect([limitCovers(5, 5 * G), limitCovers(2, 5 * G)]).toEqual([true, false]);
    expect([limitCovers(1, 1), limitCovers(0, 1)]).toEqual([true, false]);
    expect(limitCovers(0, 0)).toBe(true);
    expect([limitCovers(1, 0.6 * G), limitCovers(0.5, 0.6 * G)]).toEqual([true, false]);
    // 拒むときはその側の合計を返す(CacheService.checkLimits の cacheTooSmall の detail)。
    const f = fakeFs();
    const pin = { ...newPin('p', 'i', 1, 'S', false), state: 'done' as const, estimateBytes: { cloud: 5 * G, pano: 0.6 * G } };
    f.put('/c/pins.json', serializeLedger([pin]));
    let settings: AppSettings = { ...DEFAULT_SETTINGS, cacheLimits: { cloud: 10, pano: 1 } };
    const service = new CacheService({ dir: '/c', fs: f.fs, send: () => undefined, settings: { get settings() { return settings; }, patch: (p) => (settings = { ...settings, cacheLimits: { ...settings.cacheLimits, ...p.cacheLimits } }) } });
    await service.ready;
    expect(() => service.checkLimits({ cloud: 5 })).not.toThrow();
    expect(() => service.checkLimits({ cloud: 2 })).toThrow(expect.objectContaining({ kind: 'cacheTooSmall', detail: 5 * G }));
    expect(() => service.checkLimits({ pano: 1 })).not.toThrow();
    expect(() => service.checkLimits({ pano: 0.5 })).toThrow(expect.objectContaining({ kind: 'cacheTooSmall', detail: 0.6 * G }));
  });

  it('UT-443 推奨値は今回を含むその側の PIN の合計に余白を足し、推奨の選択肢は推奨値以上で最小', () => {
    expect(recommend('cloud', 3 * G + 5 * G)).toEqual({ recommendedBytes: 18 * G, recommendedGb: 20 });
    expect(recommend('cloud', 10 * G)).toEqual({ recommendedBytes: 20 * G, recommendedGb: 20 });
    expect(recommend('cloud', 490 * G + 1)).toEqual({ recommendedBytes: 500 * G + 1, recommendedGb: null });
    expect(recommend('pano', 0.4 * G)).toEqual({ recommendedBytes: 1.4 * G, recommendedGb: 2 });
    expect(recommend('pano', G)).toEqual({ recommendedBytes: 2 * G, recommendedGb: 2 });
  });

  it('UT-444 PIN の容量の検査は両側で行い、落ちた側ごとに shortage を置く。空きは両側の残りの和', () => {
    const check = (cloud: number, pano: number) => ({ cloud: checkPinCapacity('cloud', 10 * G, 4 * G, cloud), pano: checkPinCapacity('pano', 2 * G, G, pano) });
    expect(check(6 * G, G)).toEqual({ cloud: null, pano: null });
    const b = check(6 * G + 1, G);
    expect(b.pano).toBeNull();
    expect(b.cloud).toMatchObject({ neededBytes: 6 * G + 1, availableBytes: 6 * G });
    const c = check(6 * G, G + 1);
    expect(c.cloud).toBeNull();
    expect(c.pano).toMatchObject({ neededBytes: G + 1, availableBytes: G });
    const d = check(6 * G + 1, G + 1);
    expect([d.cloud !== null, d.pano !== null]).toEqual([true, true]);
    // 空き: 両側の取得の残り(見積もり − すでにある記録)の和。
    expect(hasFreeSpace(6 * G + G, 2 * G + 0.5 * G, 4.5 * G)).toBe(true);
    expect(hasFreeSpace(6 * G + G, 2 * G + 0.5 * G, 4.5 * G - 1)).toBe(false);
  });

  it('UT-445 上限の選択肢と GB の換算と、起動時の引き上げ先', () => {
    expect(SETTINGS_LIMITS.cacheLimits.cloud.options).toEqual([0, 1, 2, 5, 10, 20, 50, 100, 200, 500]);
    expect(SETTINGS_LIMITS.cacheLimits.cloud.default).toBe(10);
    expect(SETTINGS_LIMITS.cacheLimits.pano.options).toEqual([0, 0.5, 1, 2, 5, 10, 20, 50]);
    expect(SETTINGS_LIMITS.cacheLimits.pano.default).toBe(1);
    expect([gbToBytes(0.5), gbToBytes(1), gbToBytes(500)]).toEqual([5e8, 1e9, 5e11]);
    expect([raisedLimit('cloud', 12 * G), raisedLimit('cloud', 600 * G), raisedLimit('pano', 1.2 * G)]).toEqual([20, 500, 2]);
  });

  it('UT-W202 追い出しの選定の端の分岐', () => {
    expect(planWrite([], 100, 0, 0)).toEqual({ fits: true, evict: [] });
    expect(planWrite([{ key: 'p', length: 50, lastUsed: 0, pinned: true }], 10, 50, 0).evict).toEqual([]);
    const tie = [
      { key: 'x', length: 10, lastUsed: 5, pinned: false },
      { key: 'y', length: 10, lastUsed: 5, pinned: false },
    ];
    expect(planWrite(tie, 10, 0, 0).evict).toHaveLength(1);
  });
});
