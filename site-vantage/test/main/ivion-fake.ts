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

/** Range の要求に 0 のバイト列で 206 を返す(dataset:open の根の塊の読み)。HEAD は 404 にして版を求めない(キャッシュを使わない従来の経路)。 */
export const zeroRange: Route = (call) => {
  if (call.init.method === 'HEAD') return new Response(null, { status: 404 });
  const m = /^bytes=(\d+)-(\d+)$/.exec(new Headers(call.init.headers).get('Range') ?? '');
  if (m === null) return new Response('', { status: 404 });
  const start = Number(m[1]);
  const end = Number(m[2]);
  return new Response(new Uint8Array(end - start + 1), { status: 206, headers: { 'Content-Range': `bytes ${start}-${end}/${end + 1}` } });
};

/** 大きさ total のファイル(中身は位置の下位 8 bit)。HEAD は Content-Length と ETag、Range は 206。etag が null なら ETag を付けない。 */
export function fileRoute(total: number, etag: string | null = '"e1"'): Route {
  const body = Uint8Array.from({ length: total }, (_, i) => i & 0xff);
  const tag: Record<string, string> = etag === null ? {} : { ETag: etag };
  return (call) => {
    if (call.init.method === 'HEAD') return new Response(null, { status: 200, headers: { 'Content-Length': String(total), ...tag } });
    const m = /^bytes=(\d+)-(\d+)$/.exec(new Headers(call.init.headers).get('Range') ?? '');
    if (m === null) return new Response(body, { status: 200, headers: tag });
    const start = Number(m[1]);
    const end = Math.min(Number(m[2]), total - 1);
    return new Response(body.slice(start, end + 1), { status: 206, headers: { 'Content-Range': `bytes ${start}-${end}/${total}`, ...tag } });
  };
}
