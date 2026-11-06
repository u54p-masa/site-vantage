// 署名付き URL の先の検証(詳細設計 §5.3)。IVION の応答を信じて内部ネットワークへ要求を出さないため。
import { IvionError } from './ivion-client.ts';

/** IPv4 の 4 つの数が拒む範囲か。 */
function isBlockedV4(a: number, b: number): boolean {
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/** IPv6 を 8 つの 16 ビットへ展開する(読めなければ null)。末尾のドット形式の IPv4 も受ける。 */
function expandV6(text: string): number[] | null {
  let host = text;
  const dotted = /^(.*:)(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(host);
  if (dotted !== null) {
    const [p, a, b, c, d] = [dotted[1]!, Number(dotted[2]), Number(dotted[3]), Number(dotted[4]), Number(dotted[5])];
    host = `${p}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = host.split('::');
  if (halves.length > 2) return null;
  const parse = (s: string | undefined): number[] | null => {
    if (s === undefined || s === '') return [];
    const out: number[] = [];
    for (const part of s.split(':')) {
      if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
      out.push(Number.parseInt(part, 16));
    }
    return out;
  };
  const head = parse(halves[0]);
  const tail = parse(halves[1]);
  if (head === null || tail === null) return null;
  if (halves.length === 1) return head.length === 8 ? head : null;
  if (head.length + tail.length > 7) return null;
  return [...head, ...new Array<number>(8 - head.length - tail.length).fill(0), ...tail];
}

/** IP のリテラルが拒む範囲か。IP でなければ null(名前)。 */
export function isBlockedIp(address: string): boolean | null {
  const host = address.toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (v4 !== null) return isBlockedV4(Number(v4[1]), Number(v4[2]));
  if (!host.includes(':')) return null;
  const w = expandV6(host);
  if (w === null) return true; // IPv6 の形に読めないものは通さない。
  if (w.every((x) => x === 0)) return true; // ::
  if (w.slice(0, 7).every((x) => x === 0) && w[7] === 1) return true; // ::1
  if (((w[0] as number) & 0xfe00) === 0xfc00) return true; // fc00::/7
  if (((w[0] as number) & 0xffc0) === 0xfe80) return true; // fe80::/10
  if (w.slice(0, 5).every((x) => x === 0) && w[5] === 0xffff) return isBlockedV4((w[6] as number) >> 8, (w[6] as number) & 255); // ::ffff:0:0/96
  return false;
}

const isBlockedName = (host: string): boolean => host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local');

/** 名前を引く口(ses.resolveHost の形。アドレスの列を返す)。 */
export type ResolveHost = (host: string) => Promise<readonly string[]>;

/** 発行された URL を解決して検証する。外れたら invalid、引けなければ network。試験の口(ALLOW_LOOPBACK_HTTP)でも緩めない(詳細設計 §5.3)。 */
export async function checkSignedUrl(raw: string, instanceUrl: string, resolveHost: ResolveHost): Promise<URL> {
  const reject = (): IvionError => new IvionError('invalid', { reason: 'signedUrl' });
  let url: URL;
  try {
    url = new URL(raw, `${instanceUrl}/`);
  } catch {
    throw reject();
  }
  if (url.origin === new URL(instanceUrl).origin) return url;
  if (url.protocol !== 'https:') throw reject();
  const host = url.hostname.toLowerCase();
  const literal = isBlockedIp(host);
  if (literal === true) throw reject();
  if (literal === false) return url;
  if (isBlockedName(host)) throw reject();
  let addresses: readonly string[];
  try {
    addresses = await resolveHost(host);
  } catch {
    throw new IvionError('network');
  }
  if (addresses.length === 0) throw new IvionError('network');
  if (addresses.some((a) => isBlockedIp(a) !== false)) throw reject();
  return url;
}

/**
 * IVION のフロントエンドの CDN(詳細設計 §49.9)。IVION 12 のフロントエンドは版ごとにここから配られ、POI の種類の既定のアイコンの置き場にもなる
 * (kke の IVION 12.1.6 は `https://frontend.iv-cdn.navvis.com/12.1.6/…`。2026-11-06)。認証なしの読み取り専用の GET・HEAD だけを通し、X-Authorization を渡さない。
 */
export const IVION_CDN_ORIGIN = 'https://frontend.iv-cdn.navvis.com';

/** IVION のフロントエンドの CDN の下の URL か(https・既定のポート・利用者情報なし・ホストの完全一致)。 */
export function isIvionCdnUrl(url: URL): boolean {
  return url.origin === IVION_CDN_ORIGIN && url.username === '' && url.password === '';
}
