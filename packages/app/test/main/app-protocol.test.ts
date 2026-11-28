// app-protocol.ts(詳細設計 §1.2)。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_BASE_URL, CSP, createAppHandler, resolveAppPath } from '../../src/main/app-protocol.ts';
import { useTmp } from './helpers.ts';

const tmp = useTmp();

/** CSP を指令ごとに分ける。 */
const directivesOf = (csp: string): Map<string, string[]> =>
  new Map(csp.split(';').map((d) => d.trim().split(/\s+/)).filter((p) => p[0] !== '').map(([name, ...values]) => [name!, values]));
const metaCsp = (): string => /<meta http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(readFileSync(join(process.cwd(), 'src/renderer/index.html'), 'utf8'))?.[1] ?? '';

describe('app-protocol', () => {
  it('host は site-vantage で、外へ出るパスと違う host は null', () => {
    expect(APP_BASE_URL).toBe('app://site-vantage/');
    expect(resolveAppPath('app://site-vantage/', '/r')).toBe('/r/index.html');
    expect(resolveAppPath('app://site-vantage/a/b.js?x', '/r')).toBe('/r/a/b.js');
    for (const u of ['app://other/', 'https://site-vantage/', 'app://site-vantage/a%2fb', 'app://site-vantage/a%5cb', 'app://site-vantage/%ff', 'nope']) expect(resolveAppPath(u, '/r'), u).toBeNull();
  });
  it('UT-185 app:// の配信は host が site-vantage で、外へ出るパスを 404 にして CSP を付ける', async () => {
    const base = tmp();
    // root の外に置いたファイルへ届かないことを見る。
    writeFileSync(join(base, 'outside.txt'), 'outside');
    const r = join(base, 'root');
    mkdirSync(join(r, 'd'), { recursive: true });
    writeFileSync(join(r, 'index.html'), '<p>');
    writeFileSync(join(r, 'a.js'), '1');
    const h = createAppHandler(r);
    const req = (url: string) => ({ url }) as Request;
    for (const u of ['app://site-vantage/', 'app://site-vantage/a.js']) {
      const hit = await h(req(u));
      expect(hit.status, u).toBe(200);
      expect(hit.headers.get('Content-Security-Policy'), u).toBe(CSP);
    }
    expect((await h(req('app://site-vantage/'))).headers.get('Content-Type')).toContain('text/html');
    for (const u of [
      'app://other/a.js',
      'app://site-vantage/../outside.txt',
      'app://site-vantage/%2e%2e/outside.txt',
      'app://site-vantage/d/%2e%2e%2f..%2foutside.txt',
      'app://site-vantage/a%2fb.js',
      'app://site-vantage/d%5ca.js',
      'app://site-vantage/d\\a.js',
      'app://site-vantage/none.js',
      'app://site-vantage/d',
    ]) {
      const miss = await h(req(u));
      expect(miss.status, u).toBe(404);
      expect(miss.headers.get('Content-Security-Policy'), u).toBe(CSP);
    }
    const directives = directivesOf(CSP);
    expect(directives.get('connect-src')).toEqual(["'self'", 'blob:']);
    expect(directives.get('script-src')).toEqual(["'self'", "'wasm-unsafe-eval'"]);
    expect(CSP).not.toMatch(/https?:/);
  });
  it('UT-186 index.html の CSP の meta が app-protocol.ts の値と同じ', () => {
    const html = readFileSync(join(process.cwd(), 'src/renderer/index.html'), 'utf8');
    const content = /<meta http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(html)?.[1];
    expect(content).toBe(CSP);
  });
});

describe('UT-1319 CSP は wasm-unsafe-eval と connect-src blob: を足し、unsafe-eval を持たず、.wasm を application/wasm で配る', () => {
  it('1〜4. 指令と 2 か所の一致', () => {
    for (const csp of [CSP, metaCsp()]) {
      const d = directivesOf(csp);
      expect(d.get('script-src')).toEqual(["'self'", "'wasm-unsafe-eval'"]);
      expect(d.get('connect-src')).toEqual(["'self'", 'blob:']);
      expect(csp.split(/[\s;]+/)).not.toContain("'unsafe-eval'");
    }
    expect(metaCsp()).toBe(CSP);
  });

  it('5. .wasm は application/wasm で、worker の応答にも CSP が付く', async () => {
    const r = tmp();
    mkdirSync(join(r, 'wasm', 'occt'), { recursive: true });
    writeFileSync(join(r, 'wasm', 'occt', 'occt-import-js.wasm'), new Uint8Array([0, 0x61, 0x73, 0x6d]));
    writeFileSync(join(r, 'occt.worker-ABC.js'), 'self.onmessage = () => {};');
    const h = createAppHandler(r);
    const wasm = await h({ url: 'app://site-vantage/wasm/occt/occt-import-js.wasm' } as Request);
    expect(wasm.status).toBe(200);
    expect(wasm.headers.get('Content-Type')).toBe('application/wasm');
    expect(wasm.headers.get('Content-Security-Policy')).toBe(CSP);
    const worker = await h({ url: 'app://site-vantage/occt.worker-ABC.js' } as Request);
    expect(worker.headers.get('Content-Type')).toContain('text/javascript');
    expect(worker.headers.get('Content-Security-Policy')).toBe(CSP);
  });
});
