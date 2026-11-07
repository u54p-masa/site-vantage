// shared/cad-api.ts(詳細設計 §67.2.4・§67.3)。口の引数の検証・イベントの形の検査・cadUsable。
import { describe, expect, it } from 'vitest';
import { CAD_LIMITS, type CadStatus, acceptsCadBytes, cadUsable, isCadFormat, isCadInstallOp, isCadInstallProgress, isCadRequestId, isCadStatus } from '../../src/shared/cad-api.ts';

/** byteLength だけを持つ偽(4 GiB を確保しない)。 */
function fakeBytes(byteLength: number): Uint8Array {
  return Object.defineProperty(Object.create(Uint8Array.prototype) as Uint8Array, 'byteLength', { value: byteLength });
}

const NOT_INSTALLED: CadStatus = { installed: false, version: null, pythonVersion: null, ocpVersion: null, bundledVersion: '0.1.0', updateOffered: false, diskBytes: null, broken: null, job: null, converting: false };
const INSTALLED: CadStatus = { ...NOT_INSTALLED, installed: true, version: '0.1.0', pythonVersion: '3.12.8', ocpVersion: '8.0.1.1.0', diskBytes: 1024 };

describe('UT-7120 cad:convert の要求 ID と形式の検証', () => {
  it('a・c は真、b・d は偽', () => {
    for (const v of ['a', 'A-z_09', 'x'.repeat(64)]) expect(isCadRequestId(v), v).toBe(true);
    for (const v of ['', 'x'.repeat(65), 'a/b', 'a.b', 'a b', 1, null, undefined]) expect(isCadRequestId(v), String(v)).toBe(false);
    for (const v of ['step', 'iges', 'brep']) expect(isCadFormat(v)).toBe(true);
    for (const v of ['obj', 'STEP', '', 1, null]) expect(isCadFormat(v)).toBe(false);
  });
});

describe('UT-7121 cad:convert のバイト列の上限 4 GiB の境界と型', () => {
  it('a・b は真、c・d・e は偽。maxBytes が 4 GiB', () => {
    expect(CAD_LIMITS.maxBytes).toBe(4294967296);
    expect(acceptsCadBytes(new ArrayBuffer(1))).toBe(true);
    expect(acceptsCadBytes(new Uint8Array(1))).toBe(true);
    expect(acceptsCadBytes(fakeBytes(CAD_LIMITS.maxBytes))).toBe(true);
    expect(acceptsCadBytes(fakeBytes(CAD_LIMITS.maxBytes + 1))).toBe(false);
    expect(acceptsCadBytes(new ArrayBuffer(0))).toBe(false);
    expect(acceptsCadBytes(new Uint8Array(0))).toBe(false);
    for (const v of [[1, 2], 'abc', null, undefined, { byteLength: 10 }]) expect(acceptsCadBytes(v)).toBe(false);
  });
});

describe('UT-7122 導入の操作の検証と、イベントの形の検査', () => {
  it('a・c・e は真、b・d・f は偽', () => {
    for (const v of ['install', 'update', 'remove']) expect(isCadInstallOp(v)).toBe(true);
    for (const v of ['rollback', '', 1, undefined]) expect(isCadInstallOp(v)).toBe(false);
    const statuses: CadStatus[] = [
      NOT_INSTALLED,
      INSTALLED,
      { ...INSTALLED, version: '0.0.9', updateOffered: true },
      { ...NOT_INSTALLED, broken: 'recordBroken', diskBytes: 10 },
      { ...INSTALLED, broken: 'envBroken' },
      { ...NOT_INSTALLED, job: { op: 'install', stage: 'env' } },
      { ...INSTALLED, converting: true },
    ];
    for (const s of statuses) expect(isCadStatus(s), JSON.stringify(s)).toBe(true);
    for (const key of Object.keys(INSTALLED)) {
      const { [key]: _omit, ...missing } = INSTALLED as unknown as Record<string, unknown>;
      expect(isCadStatus(missing), `欠け ${key}`).toBe(false);
    }
    // UT-W3025 各キーの型違い(数・null・オブジェクト)。
    const wrong: Record<string, unknown[]> = {
      installed: [1, null, {}],
      version: [1, {}],
      pythonVersion: [1, {}],
      ocpVersion: [1, {}],
      bundledVersion: [1, {}],
      updateOffered: [1, null, {}],
      diskBytes: ['1', -1, 1.5, {}],
      broken: ['other', 1, {}],
      job: [1, 'x', { op: 'rollback', stage: 'env' }, { op: 'install', stage: 'fetch' }],
      converting: [1, null, {}],
    };
    for (const [key, values] of Object.entries(wrong)) for (const v of values) expect(isCadStatus({ ...INSTALLED, [key]: v }), `${key}=${JSON.stringify(v)}`).toBe(false);
    expect(isCadStatus(null)).toBe(false);
    expect(isCadStatus([])).toBe(false);

    const progress = { stage: 'check', done: 1, total: 1, checks: [{ item: 'os', ok: true }, { item: 'disk', ok: false, reason: 'noDisk' }], failure: 'noDisk' };
    expect(isCadInstallProgress(progress)).toBe(true);
    expect(isCadInstallProgress({ stage: 'env', done: 0, total: 3 })).toBe(true);
    for (const stage of ['check', 'env', 'verify', 'record', 'cleanup']) expect(isCadInstallProgress({ stage, done: 0, total: 1 })).toBe(true);
    expect(isCadInstallProgress({ stage: 'fetch', done: 0, total: 1 })).toBe(false);
    // UT-W3025 checks・failure の有無と形違い。
    expect(isCadInstallProgress({ ...progress, checks: 'x' })).toBe(false);
    expect(isCadInstallProgress({ ...progress, checks: [{ item: 'gpu', ok: true }] })).toBe(false);
    expect(isCadInstallProgress({ ...progress, checks: [{ item: 'os', ok: 'yes' }] })).toBe(false);
    expect(isCadInstallProgress({ ...progress, checks: [{ item: 'os', ok: false, reason: 'gpu' }] })).toBe(false);
    expect(isCadInstallProgress({ ...progress, failure: 'unknown' })).toBe(false);
    expect(isCadInstallProgress({ stage: 'env', done: -1, total: 1 })).toBe(false);
    expect(isCadInstallProgress({ stage: 'env', done: 0, total: 1.5 })).toBe(false);
    expect(isCadInstallProgress(null)).toBe(false);
  });
});

describe('UT-7123 cadUsable は導入済み・版が合う・壊れなし・ジョブなしのときだけ真', () => {
  it('a・g は真、b〜f は偽', () => {
    expect(cadUsable(INSTALLED)).toBe(true);
    expect(cadUsable({ ...INSTALLED, updateOffered: true })).toBe(false);
    expect(cadUsable(NOT_INSTALLED)).toBe(false);
    expect(cadUsable({ ...INSTALLED, broken: 'recordBroken' })).toBe(false);
    expect(cadUsable({ ...INSTALLED, broken: 'envBroken' })).toBe(false);
    expect(cadUsable({ ...INSTALLED, job: { op: 'install', stage: 'env' } })).toBe(false);
    const converting: CadStatus = { ...INSTALLED, converting: true };
    expect(cadUsable(converting)).toBe(true);
    expect(cadUsable(null)).toBe(false);
  });
});

describe('UT-W3025 shared の口の検証の分岐', () => {
  it('UT-7120〜UT-7123 の分岐を通る(上の各ケースで型違いと checks・failure の有無を足した)', () => {
    expect(isCadStatus({ ...INSTALLED, diskBytes: null })).toBe(true);
    expect(isCadInstallProgress({ stage: 'env', done: 0, total: 1, checks: [] })).toBe(true);
  });
});
