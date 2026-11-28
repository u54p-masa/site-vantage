// reader/hit-ledger.ts HitLedger(詳細設計 §2.12・§4.28。test-unit/app-edit-helper.yml の UT-665)。
import { describe, expect, it } from 'vitest';
import { HitLedger } from '../../src/reader/hit-ledger.ts';

describe('UT-665 HitLedger は (地点, 鍵) ごとに当たった・当たらない・読めないを持ち、残りの組と鍵ごとの数えた数・全数・写る地点を返す', () => {
  it('UT-665 a〜d', () => {
    const ledger = new HitLedger(['P', 'Q', 'R']);
    ledger.record('P', 'k1', 'hit');
    ledger.record('P', 'k2', 'miss');
    ledger.record('Q', 'k1', 'unreadable');
    expect(ledger.remaining(['k1', 'k2'])).toEqual([
      { pano: 'Q', key: 'k2' },
      { pano: 'R', key: 'k1' },
      { pano: 'R', key: 'k2' },
    ]);
    expect(ledger.status('k1')).toEqual({ done: 2, total: 3, found: ['P'] });
    expect(ledger.status('k2')).toEqual({ done: 1, total: 3, found: [] });
    expect(ledger.remaining(['k1'])).toEqual([{ pano: 'R', key: 'k1' }]);
  });
});
