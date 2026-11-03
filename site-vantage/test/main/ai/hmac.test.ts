// hmac.ts(詳細設計 §15.2.3)。期待の署名は本体を通さず node:crypto の createHmac で作る。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

// timingSafeEqual を呼んだかを数える(UT-1603)。実物へ委ねる。
const cryptoSpy = vi.hoisted(() => ({ timingSafeEqual: 0 }));
vi.mock('node:crypto', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:crypto')>();
  return {
    ...actual,
    timingSafeEqual: (a: NodeJS.ArrayBufferView, b: NodeJS.ArrayBufferView): boolean => {
      cryptoSpy.timingSafeEqual++;
      return actual.timingSafeEqual(a, b);
    },
  };
});

const { createHash, createHmac } = await import('node:crypto');
const { bodySha256, randomNonce, requestCanonical, responseCanonical, signRequest, signResponse, signatureMatches, verifyResponse } = await import('../../../src/main/ai/hmac.ts');

interface ReqVector {
  readonly key: string; readonly method: string; readonly path: string; readonly host: string; readonly time: string; readonly nonce: string;
  readonly bodyBase64: string; readonly bodySha256: string; readonly canonical: string; readonly signature: string;
}
interface ResVector {
  readonly key: string; readonly nonce: string; readonly status: number; readonly bodyBase64: string; readonly bodySha256: string; readonly canonical: string; readonly signature: string;
}
const vectors = JSON.parse(readFileSync(join(process.cwd(), 'inference/tests/vectors/hmac.json'), 'utf8')) as { requests: ReqVector[]; responses: ResVector[] };

const KEY = Buffer.alloc(32, 0x5a);
const expectedHmac = (key: Uint8Array, text: string | Buffer): string => createHmac('sha256', key).update(text).digest('hex');
const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');

afterEach(() => {
  cryptoSpy.timingSafeEqual = 0;
});

describe('hmac.ts', () => {
  it('UT-1600 要求と応答の署名が共有の試験ベクトルと一致する', () => {
    expect(vectors.requests.length).toBeGreaterThan(0);
    expect(vectors.responses.length).toBeGreaterThan(0);
    for (const v of vectors.requests) {
      const parts = { method: v.method, path: v.path, host: v.host, time: v.time, nonce: v.nonce, body: Buffer.from(v.bodyBase64, 'base64') };
      expect(requestCanonical(parts)).toBe(v.canonical);
      const sig = signRequest(Buffer.from(v.key, 'hex'), parts);
      expect(sig).toBe(v.signature);
      expect(sig).toMatch(/^[0-9a-f]{64}$/);
    }
    for (const v of vectors.responses) {
      const parts = { nonce: v.nonce, status: v.status, body: Buffer.from(v.bodyBase64, 'base64') };
      expect(responseCanonical(parts)).toBe(v.canonical);
      expect(signResponse(Buffer.from(v.key, 'hex'), parts)).toBe(v.signature);
      expect(verifyResponse(Buffer.from(v.key, 'hex'), parts, v.signature)).toBe(true);
    }
  });

  it('UT-1601 要求の正規の文字列は 7 要素を改行でつなぎ、末尾に改行を付けない', () => {
    const base = { method: 'POST', path: '/v1/segment', host: '127.0.0.1:50123', time: '1700000000000', nonce: '0123456789abcdef0123456789abcdef' };
    const cases: { body: Uint8Array | null; bytes: Uint8Array }[] = [
      { body: Buffer.from([1, 2, 3]), bytes: Buffer.from([1, 2, 3]) },
      { body: null, bytes: new Uint8Array(0) },
    ];
    for (const c of cases) {
      const text = ['SV1-REQ', base.method, base.path, base.host, base.time, base.nonce, sha(c.bytes)].join('\n');
      const raw = Buffer.from(text, 'utf8');
      expect(raw[raw.length - 1]).not.toBe(0x0a);
      expect(signRequest(KEY, { ...base, body: c.body })).toBe(expectedHmac(KEY, raw));
      expect(signRequest(KEY, { ...base, body: c.body })).not.toBe(expectedHmac(KEY, Buffer.concat([raw, Buffer.from([0x0a])])));
    }
    expect(bodySha256(null).startsWith('e3b0c442')).toBe(true);
  });

  it('UT-1602 応答の正規の文字列は SV1-RES・使い捨ての値・状態の 3 桁・本文の SHA-256 の 4 要素', () => {
    const nonce = 'ffeeddccbbaa99887766554433221100';
    const other = '00112233445566778899aabbccddeeff';
    for (const status of [200, 503]) {
      for (const body of [Buffer.from('{"a":1}'), Buffer.alloc(0)]) {
        const expected = expectedHmac(KEY, ['SV1-RES', nonce, String(status), sha(body)].join('\n'));
        expect(signResponse(KEY, { nonce, status, body })).toBe(expected);
        expect(verifyResponse(KEY, { nonce, status, body }, expected)).toBe(true);
        // 使い捨ての値か状態のコードが違えば一致しない。
        expect(verifyResponse(KEY, { nonce: other, status, body }, expected)).toBe(false);
        expect(verifyResponse(KEY, { nonce, status: status === 200 ? 503 : 200, body }, expected)).toBe(false);
      }
    }
  });

  it('UT-1603 署名の照合は 16 進の形と長さを先に見て、時間の一定な比較で行う', () => {
    const good = signResponse(KEY, { nonce: 'aa'.repeat(16), status: 200, body: null });
    const flip = (good[0] === '0' ? '1' : '0') + good.slice(1);
    const malformed = [good.toUpperCase(), good.slice(0, 63), `${good}0`, `g${good.slice(1)}`, ''];
    cryptoSpy.timingSafeEqual = 0;
    expect(signatureMatches(good, good)).toBe(true);
    expect(cryptoSpy.timingSafeEqual).toBe(1);
    for (const bad of malformed) {
      cryptoSpy.timingSafeEqual = 0;
      expect(signatureMatches(good, bad)).toBe(false);
      expect(cryptoSpy.timingSafeEqual).toBe(0);
    }
    cryptoSpy.timingSafeEqual = 0;
    expect(signatureMatches(good, flip)).toBe(false);
    expect(cryptoSpy.timingSafeEqual).toBe(1);
  });

  it('UT-W900 本文の表し方と照合の分岐', () => {
    const base = { method: 'GET', path: '/v1/health', host: '127.0.0.1:1', time: '0', nonce: 'ab'.repeat(16) };
    // 本文が null・空の Uint8Array・空の Buffer で同じ署名、中身のある Uint8Array と Buffer で同じ署名。
    const empty = [null, new Uint8Array(0), Buffer.alloc(0)].map((body) => signRequest(KEY, { ...base, body }));
    expect(new Set(empty).size).toBe(1);
    expect(signRequest(KEY, { ...base, body: new Uint8Array([9, 8]) })).toBe(signRequest(KEY, { ...base, body: Buffer.from([9, 8]) }));
    // 照合の相手が string 以外。
    const good = signRequest(KEY, { ...base, body: null });
    for (const v of [undefined, null, 1, ['x'], Buffer.from(good)]) expect(signatureMatches(good, v)).toBe(false);
    // 自分の側の値の形が崩れていれば比べない(長さ一致でも)。
    expect(signatureMatches('Z'.repeat(64), 'a'.repeat(64))).toBe(false);
    expect(signatureMatches(good, good)).toBe(true);
    expect(randomNonce()).toMatch(/^[0-9a-f]{32}$/);
    expect(randomNonce()).not.toBe(randomNonce());
  });
});
