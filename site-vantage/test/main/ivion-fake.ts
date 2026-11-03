// 偽の IVION(試験用)。実物の Response を返す FetchFn を、URL の表で組み立てる。
import type { FetchFn } from '../../src/main/ivion-client.ts';

export interface Call {
  readonly url: string;
  readonly init: RequestInit;
}

export type Route = (call: Call) => Response | Promise<Response>;

export const json = (value: unknown, status = 200): Response => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });

/** 表にない URL は 404。関数は呼ばれるたびに応答を作る。 */
export function fakeFetch(routes: Readonly<Record<string, Route>>): { readonly fetch: FetchFn; readonly calls: Call[] } {
  const calls: Call[] = [];
  const keys = Object.keys(routes).sort((a, b) => b.length - a.length);
  const fetch: FetchFn = async (url, init) => {
    const call = { url, init };
    calls.push(call);
    const key = keys.find((k) => url.includes(k));
    return key === undefined ? new Response('', { status: 404 }) : routes[key]!(call);
  };
  return { fetch, calls };
}

/** 署名なしの JWT の形。 */
export function jwt(claims: Record<string, number>): string {
  return `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
}
