// app-protocol.ts(詳細設計 §1.2)。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_BASE_URL, CSP, createAppHandler, resolveAppPath } from '../../src/main/app-protocol.ts';
import { useTmp } from './helpers.ts';

const tmp = useTmp();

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
    expect(CSP).toContain("connect-src 'self'");
    expect(CSP).toContain("script-src 'self'");
    expect(CSP).not.toMatch(/https?:/);
  });
  it('UT-186 index.html の CSP の meta が app-protocol.ts の値と同じ', () => {
    const html = readFileSync(join(process.cwd(), 'src/renderer/index.html'), 'utf8');
    const content = /<meta http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(html)?.[1];
    expect(content).toBe(CSP);
  });
});
