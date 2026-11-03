// app:// での画面の配信(詳細設計 §1.2)。host が site-vantage のときだけ dist/renderer/browser の下へ解決し、
// 外へ出るパス(..・エンコードした区切り)と無いファイルは 404。全応答に CSP を付ける。
import { promises as fsp } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';

export const APP_SCHEME = 'app';
export const APP_HOST = 'site-vantage';
export const APP_BASE_URL = `${APP_SCHEME}://${APP_HOST}/`;

/**
 * CSP(機能設計 §1.4)。index.html の meta と同じ値。
 * 'wasm-unsafe-eval' は WebAssembly のコンパイルだけを許し、connect-src の blob: は GLTFLoader が埋め込み画像の blob の URL を fetch するため(詳細設計 §14.5.3)。
 */
export const CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; worker-src 'self' blob:; connect-src 'self' blob:";

/** ready の前に registerSchemesAsPrivileged へ渡す値。 */
export const APP_SCHEME_PRIVILEGES = [
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
] as const;

const MIME: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  // instantiateStreaming が型を見る(詳細設計 §14.5.3)。
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
};

/** URL を root の下のファイルのパスにする。外へ出る・host が違うなら null。 */
export function resolveAppPath(url: string, root: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== `${APP_SCHEME}:` || parsed.host !== APP_HOST) return null;
  const raw = parsed.pathname;
  // エンコードした . と区切り(/ と \)は受けない(解決の後で外へ出る道を作らないため)。
  if (/%2e|%2f|%5c/i.test(raw) || raw.includes('\\')) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  const segments = decoded.split('/').filter((s) => s !== '');
  if (segments.some((s) => s === '..' || s === '.' || s.includes('\0'))) return null;
  const rel = segments.length === 0 ? 'index.html' : segments.join('/');
  const base = resolve(root);
  const path = resolve(join(base, rel));
  if (path !== base && !path.startsWith(base + sep)) return null;
  return path;
}

function notFound(): Response {
  return new Response('Not Found', { status: 404, headers: { 'Content-Security-Policy': CSP, 'Content-Type': 'text/plain; charset=utf-8' } });
}

/** protocol.handle に渡す関数。 */
export function createAppHandler(root: string): (request: Request) => Promise<Response> {
  return async (request) => {
    const path = resolveAppPath(request.url, root);
    if (path === null) return notFound();
    try {
      const stat = await fsp.stat(path);
      if (!stat.isFile()) return notFound();
      const body = await fsp.readFile(path);
      return new Response(body, {
        status: 200,
        headers: { 'Content-Type': MIME[extname(path).toLowerCase()] ?? 'application/octet-stream', 'Content-Security-Policy': CSP },
      });
    } catch {
      return notFound();
    }
  };
}
