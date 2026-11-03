// result.ts(詳細設計 §3.3)。
import { describe, expect, it } from 'vitest';
import { ERROR_KINDS, INVALID_REASONS, err, ok } from '../../src/shared/result.ts';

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
    expect([...ERROR_KINDS].sort()).toEqual(['network', 'tls', 'forbidden', 'notFound', 'server', 'invalid', 'unsupported', 'busy', 'aborted', 'invalidArgument', 'invalidUrl', 'notHttps', 'duplicate', 'cacheTooSmall', 'diskFull', 'diskError', 'offline', 'storage'].sort());
  });
  it('UT-529 結果の種別に cacheTooSmall・diskFull・diskError・offline があり、detail は数値だけ', () => {
    for (const k of ['cacheTooSmall', 'diskFull', 'diskError', 'offline'] as const) expect(ERROR_KINDS).toContain(k);
    const small = err('cacheTooSmall', { detail: 5_000_000_000 });
    expect(small).toEqual({ ok: false, error: { kind: 'cacheTooSmall', detail: 5_000_000_000 } });
    for (const k of ['diskFull', 'diskError', 'offline'] as const) {
      const r = err(k);
      expect(r).toEqual({ ok: false, error: { kind: k } });
      if (!r.ok) expect('detail' in r.error).toBe(false);
    }
    if (!small.ok) expect(typeof small.error.detail).toBe('number');
    expect(JSON.stringify(small)).not.toMatch(/https?:|\/|\\/);
    expect([...INVALID_REASONS].sort()).toEqual(['encoding', 'noPosition', 'noRgb', 'metadata', 'transform', 'range', 'length', 'decompress', 'signedUrl', 'response', 'icon'].sort());
  });
});
