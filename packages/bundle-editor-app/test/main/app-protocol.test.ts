// main/app-protocol.ts・main/main.ts の ready 前(詳細設計 §4.25。test-unit/app-main.yml の UT-521・UT-523・UT-524・UT-W140)。
import { readFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { makeTempDir, type TempDir } from '../../../core/test/synth/util.ts';
import { createAppHandler } from '../../src/main/app-protocol.ts';
import { bootMain } from './boot.ts';

let tmp: TempDir;
let root: string;
beforeAll(async () => {
  tmp = await makeTempDir('be-app-proto-');
  await mkdir(join(tmp.path, 'browser', 'i18n'), { recursive: true });
  await tmp.write('browser/index.html', '<html>index</html>');
  await tmp.write('browser/i18n/ja.json', '{"a":1}');
  await tmp.write('browser/data.bin', 'BIN');
  await tmp.write('secret.txt', 'TOP-SECRET');
  root = join(tmp.path, 'browser');
});
afterAll(async () => tmp.dispose());
afterEach(() => vi.doUnmock('electron'));

const get = async (url: string) => {
  const res = await createAppHandler(root)(new Request(url));
  return { status: res.status, body: Buffer.from(await res.arrayBuffer()), csp: res.headers.get('Content-Security-Policy') };
};
const directives = (csp: string) => new Set(csp.split(';').map((s) => s.trim()).filter(Boolean));
const EXPECTED = new Set(["default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' blob: data:", "worker-src 'self' blob:", "connect-src 'self'"]);

describe('UT-521 app:// の特権の登録と disable-background-networking のスイッチは ready の前に行う', () => {
  it('UT-521 ready を止めた状態', async () => {
    const { fake } = await bootMain({ holdReady: true });
    const reg = fake.calls.filter((c) => c.startsWith('registerSchemesAsPrivileged:'));
    expect(reg).toHaveLength(1);
    const schemes = JSON.parse(reg[0]!.slice('registerSchemesAsPrivileged:'.length)) as { scheme: string; privileges: Record<string, boolean> }[];
    expect(schemes[0]).toMatchObject({ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } });
    expect(fake.calls).toContain('appendSwitch:disable-background-networking');
  });
});

describe('UT-523 app:// は host が bundle-editor のときだけ dist/renderer/browser の下へ解決し、外へ出るパスと無いファイルは 404', () => {
  it('UT-523 a〜i', async () => {
    const a = await get('app://bundle-editor/index.html');
    const b = await get('app://bundle-editor/i18n/ja.json');
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(a.body.toString()).toBe('<html>index</html>');
    expect(b.body.toString()).toBe('{"a":1}');
    // f: パスの無い URL は index.html、g: 拡張子の表に無いファイルは application/octet-stream。
    const f = await createAppHandler(root)(new Request('app://bundle-editor/'));
    const g = await createAppHandler(root)(new Request('app://bundle-editor/data.bin'));
    expect([f.status, await f.text(), f.headers.get('Content-Type')]).toEqual([200, '<html>index</html>', 'text/html; charset=utf-8']);
    expect([g.status, await g.text(), g.headers.get('Content-Type')]).toEqual([200, 'BIN', 'application/octet-stream']);
    // h: フォルダ、i: NUL を含むパスも 404。
    for (const url of ['app://bundle-editor/missing.js', 'app://other/index.html', 'app://bundle-editor/../secret.txt', 'app://bundle-editor/i18n', 'app://bundle-editor/index.html%00.txt']) {
      const r = await get(url);
      expect(r.status).toBe(404);
      expect(r.body.toString()).not.toContain('TOP-SECRET');
    }
  });
});

describe('UT-524 app:// の全応答のヘッダと index.html の meta に同じ CSP を付ける', () => {
  it('UT-524 a・b', async () => {
    expect(directives((await get('app://bundle-editor/index.html')).csp!)).toEqual(EXPECTED);
    expect(directives((await get('app://bundle-editor/missing.js')).csp!)).toEqual(EXPECTED);
    const html = readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/index.html'), 'utf8');
    const meta = /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html);
    expect(meta).not.toBeNull();
    expect(directives(meta![1]!)).toEqual(EXPECTED);
  });
});

describe('UT-W140 app:// のパスの検査は、エンコードした .. と区切りでも外へ出さない', () => {
  it('UT-W140 a〜d', async () => {
    for (const p of ['/%2e%2e/secret.txt', '/..%2Fsecret.txt', '/i18n%2F..%2F..%2Fsecret.txt', '/..%5Csecret.txt']) {
      const r = await get(`app://bundle-editor${p}`);
      expect(r.status).toBe(404);
      expect(r.body.toString()).not.toContain('TOP-SECRET');
    }
  });
});
