// サイトの読み込みの口 SiteSource と、出所ごとの機能の有無(詳細設計 §72.1)。
import { describe, expect, it } from 'vitest';
import { BUNDLE_CAPABILITIES, IVION_CAPABILITIES } from '../../src/shared/bridge-api.ts';
import type { SiteSource } from '../../src/main/site-source.ts';
import { siteFixture } from './site-fixture.ts';

describe('SiteSource', () => {
  it('UT-9261 SiteSession は SiteSource を満たし、capabilities は IVION のもの(mask・overlap のほか全部 true)。BUNDLE_CAPABILITIES は mask・overlap のほか全部 false', () => {
    const session: SiteSource = siteFixture().session;
    expect(session.capabilities).toEqual(IVION_CAPABILITIES);
    const { mask: ivionMask, overlap: ivionOverlap, ...ivion } = IVION_CAPABILITIES;
    expect([ivionMask, ivionOverlap]).toEqual([false, false]);
    expect(Object.values(ivion).every((v) => v === true)).toBe(true);
    expect(Object.keys(BUNDLE_CAPABILITIES).sort()).toEqual(Object.keys(IVION_CAPABILITIES).sort());
    const { mask: bundleMask, overlap: bundleOverlap, ...bundle } = BUNDLE_CAPABILITIES;
    expect([bundleMask, bundleOverlap]).toEqual([true, true]);
    expect(Object.values(bundle).every((v) => v === false)).toBe(true);
  });
});
