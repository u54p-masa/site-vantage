// shared/summary.ts(詳細設計 §2.8。test-unit/app-shared.yml の UT-433)。
import { describe, expect, it } from 'vitest';
import { firstPanorama, panoKey } from '../../src/shared/summary.ts';

describe('UT-433 地点の鍵は「データセットの位置 / 元の桁の文字列」で、最初の地点は一覧の順で最初の hidden でなく nvr のある地点', () => {
  it('UT-433 a〜d', () => {
    expect(panoKey(0, '00000')).toBe('0/00000');
    expect(panoKey(12, '00012')).toBe('12/00012');
    const p = (key: string, hidden: boolean, hasNvr: boolean) => ({ key, hidden, hasNvr });
    expect(firstPanorama([p('H', true, true), p('N', false, false), p('Q1', false, true), p('Q2', false, true)])?.key).toBe('Q1');
    expect(firstPanorama([p('H', true, true), p('N', false, false)])).toBeNull();
    expect(firstPanorama([])).toBeNull();
  });
});
