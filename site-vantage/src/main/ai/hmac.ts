// 推論の部品との HMAC(詳細設計 §15.2.3)。正規の文字列と HMAC-SHA256 の計算・照合だけを持つ。
// 推論の部品の Python(auth.py)と同じ試験ベクトル inference/tests/vectors/hmac.json で確かめる。鍵は返り値・例外に載せない。
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** 署名の形(小文字 16 進 64 字)。 */
const SIGNATURE_RE = /^[0-9a-f]{64}$/;

/** 本文。null は本文なし(空のバイト列と同じ扱い)。Buffer は Uint8Array として受ける。 */
export type HmacBody = Uint8Array | null;

export interface RequestParts {
  /** 大文字のメソッド。 */
  readonly method: string;
  /** 要求の行のままのパス(クエリを持たない)。 */
  readonly path: string;
  /** 送ったままの Host の値。 */
  readonly host: string;
  /** X-SV-Time の値(10 進の整数の文字列)。 */
  readonly time: string;
  readonly nonce: string;
  readonly body: HmacBody;
}

export interface ResponseParts {
  /** 要求の X-SV-Nonce の値。 */
  readonly nonce: string;
  readonly status: number;
  readonly body: HmacBody;
}

const EMPTY = new Uint8Array(0);

/** 本文の SHA-256 の小文字 16 進。本文が無ければ空のバイト列の SHA-256。 */
export function bodySha256(body: HmacBody): string {
  return createHash('sha256').update(body ?? EMPTY).digest('hex');
}

/** 要求の正規の文字列。7 つを \n でつなぎ、末尾に改行を付けない。 */
export function requestCanonical(parts: RequestParts): string {
  return ['SV1-REQ', parts.method, parts.path, parts.host, parts.time, parts.nonce, bodySha256(parts.body)].join('\n');
}

/** 応答の正規の文字列。状態のコードは 3 桁の 10 進。 */
export function responseCanonical(parts: ResponseParts): string {
  return ['SV1-RES', parts.nonce, String(parts.status).padStart(3, '0'), bodySha256(parts.body)].join('\n');
}

const hmacHex = (key: Uint8Array, canonical: string): string => createHmac('sha256', key).update(canonical, 'utf8').digest('hex');

export function signRequest(key: Uint8Array, parts: RequestParts): string {
  return hmacHex(key, requestCanonical(parts));
}

export function signResponse(key: Uint8Array, parts: ResponseParts): string {
  return hmacHex(key, responseCanonical(parts));
}

/**
 * 署名の照合。受けた値が小文字 16 進 64 字でなければ比べる前に不一致とし、形が合えば時間の一定な比較を行う。
 * expected は自分で計算した署名(形は常に正しい)。
 */
export function signatureMatches(expected: string, received: unknown): boolean {
  if (typeof received !== 'string' || !SIGNATURE_RE.test(received) || !SIGNATURE_RE.test(expected)) return false;
  return timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(received, 'hex'));
}

export function verifyResponse(key: Uint8Array, parts: ResponseParts, received: unknown): boolean {
  return signatureMatches(signResponse(key, parts), received);
}

/** 使い捨ての値・hello の challenge(16 バイトの乱数の小文字 16 進 32 字)。 */
export function randomNonce(): string {
  return randomBytes(16).toString('hex');
}
