// result.ts(詳細設計 §3.3)。
import { describe, expect, it } from 'vitest';
import { isMeshReason } from '../../src/shared/mesh-api.ts';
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
    const kinds = ['network', 'tls', 'forbidden', 'notFound', 'server', 'invalid', 'unsupported', 'busy', 'aborted', 'invalidArgument', 'invalidUrl', 'notHttps', 'duplicate'];
    const cache = ['cacheTooSmall', 'diskFull', 'diskError', 'offline', 'storage'];
    const storage = ['readOnly', 'conflict', 'outcomeUnknown', 'rateLimited', 'noSpace', 'authRequired', 'reauthResumable', 'corrupt', 'storageUnavailable'];
    // AI のラベル付け(詳細設計 §15.9.2)。
    const ai = ['inference', 'skipped'];
    // メッシュ化(詳細設計 §17.3.2)。
    const mesh = ['mesh', 'bim'];
    // CAD 変換の部品(詳細設計 §67.3)。
    const cad = ['cad'];
    expect(ERROR_KINDS).toHaveLength(32);
    expect([...ERROR_KINDS].sort()).toEqual([...kinds, ...cache, ...storage, ...ai, ...mesh, ...cad].sort());
    // 4. rateLimited は待つ時間を持つ。
    expect(err('rateLimited', { retryAfterMs: 1500 })).toEqual({ ok: false, error: { kind: 'rateLimited', retryAfterMs: 1500 } });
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

  it('UT-2065 Result の種別 mesh は理由のコードと要る量を添え、表に無い理由のコードは検証で拒む', () => {
    expect(ERROR_KINDS).toContain('mesh');
    const r = err('mesh', { reason: 'disk', detail: 12_000_000_000 });
    expect(r).toEqual({ ok: false, error: { kind: 'mesh', reason: 'disk', detail: 12_000_000_000 } });
    expect(isMeshReason('disk')).toBe(true);
    // b. 表に無いコード
    expect(isMeshReason('diskFull')).toBe(false);
    expect(isMeshReason('')).toBe(false);
    expect(isMeshReason(undefined)).toBe(false);
  });
});
