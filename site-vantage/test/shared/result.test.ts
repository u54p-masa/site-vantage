// result.ts(詳細設計 §3.3)。
import { describe, expect, it } from 'vitest';
import { ERROR_KINDS, err, ok } from '../../src/shared/result.ts';

describe('result', () => {
  it('UT-174 Result の組み立てと種別の一覧', () => {
    expect(ok(1)).toEqual({ ok: true, value: 1 });
    const withStatus = err('forbidden', { status: 403 });
    expect(withStatus).toEqual({ ok: false, error: { kind: 'forbidden', status: 403 } });
    expect(err('network')).toEqual({ ok: false, error: { kind: 'network' } });
    if (withStatus.ok) throw new Error('失敗のはず');
    expect(Object.keys(withStatus.error).sort()).toEqual(['kind', 'status']);
    expect(Object.keys(withStatus.error)).not.toEqual(expect.arrayContaining(['url']));
    expect(Object.keys(withStatus.error)).not.toEqual(expect.arrayContaining(['body']));
    const kinds = ['network', 'tls', 'forbidden', 'notFound', 'server', 'invalid', 'unsupported', 'busy', 'aborted', 'invalidArgument', 'invalidUrl', 'notHttps', 'duplicate'];
    const storage = ['readOnly', 'conflict', 'outcomeUnknown', 'rateLimited', 'noSpace', 'authRequired', 'reauthResumable', 'corrupt', 'storageUnavailable'];
    expect(ERROR_KINDS).toHaveLength(22);
    expect([...ERROR_KINDS].sort()).toEqual([...kinds, ...storage].sort());
    // 4. rateLimited は待つ時間を持つ。
    expect(err('rateLimited', { retryAfterMs: 1500 })).toEqual({ ok: false, error: { kind: 'rateLimited', retryAfterMs: 1500 } });
  });
});
