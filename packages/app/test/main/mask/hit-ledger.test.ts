// main/mask/hit-ledger.ts HitLedger(詳細設計 §73.12.2。単体試験仕様 test-unit/mask-4.yml の UT-9503)。bundle-editor の hit-ledger.test.ts(UT-665)を、地点を imageId にして移したもの。
import { describe, expect, it } from 'vitest';
import { HitLedger } from '../../../src/main/mask/hit-ledger.ts';

const P = 1_000_000;
const Q = 1_000_001;
const R = 2_000_005;

describe('UT-9503 HitLedger は (地点, 鍵) ごとに当たった・当たらない・読めないを持ち、残りの組と鍵ごとの数えた数・全数・写る地点・読めない地点の数を返す', () => {
  it('UT-9503 a〜d', () => {
    const ledger = new HitLedger([P, Q, R]);
    ledger.record(P, 'k1', 'hit');
    ledger.record(P, 'k2', 'miss');
    ledger.record(Q, 'k1', 'unreadable');
    expect(ledger.has(P, 'k1')).toBe(true);
    expect(ledger.has(R, 'k1')).toBe(false);
    expect(ledger.remaining(['k1', 'k2'])).toEqual([
      { pano: Q, key: 'k2' },
      { pano: R, key: 'k1' },
      { pano: R, key: 'k2' },
    ]);
    // 読めない地点は数えた数に入り、unreadable に数える(当たらないと区別する)。
    expect(ledger.status('k1')).toEqual({ done: 2, total: 3, found: [P], unreadable: 1 });
    expect(ledger.status('k2')).toEqual({ done: 1, total: 3, found: [], unreadable: 0 });
    expect(ledger.status('k3')).toEqual({ done: 0, total: 3, found: [], unreadable: 0 });
    expect(ledger.remaining(['k1'])).toEqual([{ pano: R, key: 'k1' }]);
  });
});
