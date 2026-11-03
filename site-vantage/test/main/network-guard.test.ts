// network-guard.ts(詳細設計 §4.3・§5.9)。
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NetworkGuard, OriginAllowlist, RECENT_BLOCKED_LIMIT } from '../../src/main/network-guard.ts';

const run = (g: Pick<NetworkGuard, 'handle'>, url: string): boolean => {
  let cancel = false;
  g.handle({ url }, (r) => (cancel = r.cancel));
  return cancel;
};

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

describe('NetworkGuard', () => {
  it('UT-187 アプリの中と blob・data だけを通す', () => {
    for (const allowDevtools of [true, false]) {
      const g = new NetworkGuard({ allowDevtools });
      for (const u of ['app://site-vantage/x', 'blob:x', 'data:x']) expect(run(g, u), u).toBe(false);
      expect(g.blockedCount).toBe(0);
      expect(run(g, 'https://ivion.example')).toBe(true);
      expect(g.blockedCount).toBe(1);
      expect(run(g, 'http://127.0.0.1')).toBe(true);
      expect(g.blockedCount).toBe(2);
      expect(run(g, 'devtools:x')).toBe(!allowDevtools);
      expect(g.blockedCount).toBe(allowDevtools ? 2 : 3);
    }
    expect(run(new NetworkGuard(), 'app://site-vantage.evil/')).toBe(true);
  });
  it('控えは上限まで', () => {
    const g = new NetworkGuard({ allowDevtools: true });
    for (let i = 0; i < RECENT_BLOCKED_LIMIT + 3; i++) run(g, `https://a/${i}`);
    expect(g.recentBlocked).toHaveLength(RECENT_BLOCKED_LIMIT);
  });
  it('UT-188 NetworkGuard は defaultSession に掛け、IVION の通信は非永続の ivion のセッション', () => {
    const dir = join(process.cwd(), 'src/main');
    const main = readFileSync(join(dir, 'main.ts'), 'utf8');
    expect(main).toMatch(/session\.fromPartition\('ivion'\)/);
    // src/main/model3d の下も含めて見る。
    const files = readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(10);
    for (const f of files) expect(readFileSync(join(dir, f), 'utf8'), f).not.toMatch(/['"`]persist:/);
    // NetworkGuard の受け手を掛けるのは defaultSession だけ。ivion のセッションの受け手は OriginAllowlist(UT-200)。
    expect(main).toMatch(/const rendererSession = session\.defaultSession;/);
    const hooked = [...main.matchAll(/(\w+)\.webRequest\.onBeforeRequest\([^\n]*?=> (\w+)\.handle\(/g)].map((m) => [m[1], m[2]]);
    expect(hooked).toEqual([['rendererSession', 'guard'], ['ivionSession', 'allowlist']]);
  });
  it('UT-189 証明書の検証を無効にする設定を入れない', () => {
    const files = [...walk(join(process.cwd(), 'src')), ...walk(join(process.cwd(), 'scripts'))];
    expect(files.length).toBeGreaterThan(10);
    for (const f of files) expect(readFileSync(f, 'latin1'), f).not.toMatch(/setCertificateVerifyProc|ignore-certificate-errors|certificate-error|NODE_TLS_REJECT_UNAUTHORIZED/);
  });
});

describe('OriginAllowlist', () => {
  it('UT-200 登録済みのインスタンスと開いているサイトの署名付き URL のオリジンだけを通す', () => {
    const a = new OriginAllowlist();
    a.setInstances(['https://ivion.example/app']);
    a.addSigned(1, 'https://cdn.example');
    for (const u of ['https://ivion.example/x', 'https://cdn.example/y?sig=1']) expect(run(a, u), u).toBe(false);
    for (const u of ['https://other.example/', 'https://ivion.example:8443/', 'http://ivion.example/', 'http://cdn.example/', 'not a url']) expect(run(a, u), u).toBe(true);
    // 受け手はリダイレクトの先にも同じ判定で呼ばれる。
    expect(run(a, 'https://other.example/redirected')).toBe(true);
    a.clearSigned(1);
    expect(run(a, 'https://cdn.example/y')).toBe(true);
    expect(run(a, 'https://ivion.example/x')).toBe(false);
    a.setInstances([]);
    expect(run(a, 'https://ivion.example/x')).toBe(true);
    // 取り消した回数を数える(other・8443・http・http・not a url・redirected・cdn・ivion の 8 回)。
    expect(a.blockedCount).toBe(8);
  });
  it('UT-201 インスタンスのオリジン以外への X-Authorization を外す', () => {
    const a = new OriginAllowlist();
    a.setInstances(['https://ivion.example']);
    a.addSigned(1, 'https://cdn.example');
    const send = (url: string, requestHeaders: Record<string, string>) => {
      let out: Record<string, string> = {};
      a.handleHeaders({ url, requestHeaders }, (r) => (out = r.requestHeaders));
      return out;
    };
    for (const name of ['X-Authorization', 'x-authorization']) {
      expect(send('https://ivion.example/api', { [name]: 'Bearer t', Accept: '*/*' }), name).toEqual({ [name]: 'Bearer t', Accept: '*/*' });
      expect(send('https://cdn.example/f', { [name]: 'Bearer t', Accept: '*/*', Range: 'bytes=0-1' }), name).toEqual({ Accept: '*/*', Range: 'bytes=0-1' });
    }
    expect(send('not a url', { 'X-Authorization': 'Bearer t' })).toEqual({});
  });
});

describe('UT-511 OriginAllowlist の署名付き URL のオリジンは持ち主ごとに付け外す', () => {
  it('他の持ち主が持つオリジンは通り続け、インスタンスのオリジンは消えない', () => {
    const a = new OriginAllowlist();
    a.setInstances(['https://ivion.example']);
    a.addSigned(1, 'https://cdn.example');
    a.addSigned(2, 'https://cdn.example');
    a.addSigned(2, 'https://cdn2.example');
    a.clearSigned(1);
    expect([a.isAllowed('https://cdn.example/a'), a.isAllowed('https://cdn2.example/a'), a.isAllowed('https://ivion.example/x')]).toEqual([true, true, true]);
    a.clearSigned(2);
    expect([a.isAllowed('https://cdn.example/a'), a.isAllowed('https://cdn2.example/a'), a.isAllowed('https://ivion.example/x')]).toEqual([false, false, true]);
  });
});
