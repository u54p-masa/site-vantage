// main/network-guard.ts(詳細設計 §4.25。test-unit/app-main.yml の UT-522)。
import { describe, expect, it } from 'vitest';
import { NetworkGuard } from '../../src/main/network-guard.ts';

const run = (guard: NetworkGuard, url: string): boolean => {
  let cancel = true;
  guard.handle({ url }, (r) => (cancel = r.cancel));
  return !cancel;
};

describe('UT-522 外への要求は app://bundle-editor/・blob:・data: 以外を取り消し、取り消した数と最後の 20 件の URL を持つ', () => {
  it('UT-522 a〜c', () => {
    const urls = [
      'app://bundle-editor/index.html',
      'app://bundle-editor/i18n/ja.json',
      'blob:app://bundle-editor/0a1b',
      'data:image/png;base64,AA',
      'http://example.com/',
      'https://example.com/',
      'ws://localhost:1/',
      'file:///etc/passwd',
      'app://other/x',
      'app://bundle-editor.evil/x',
      'devtools://devtools/bundled/x',
    ];
    const guard = new NetworkGuard();
    expect(urls.filter((u) => run(guard, u))).toEqual(urls.slice(0, 4));
    expect(guard.blockedCount).toBe(7);
    expect(run(new NetworkGuard({ allowDevtools: true }), 'devtools://devtools/bundled/x')).toBe(true);
    const c = new NetworkGuard();
    run(c, 'app://bundle-editor/index.html');
    for (let i = 1; i <= 25; i++) run(c, `https://u${i}.example/`);
    expect(c.blockedCount).toBe(25);
    expect(c.recentBlocked).toEqual(Array.from({ length: 20 }, (_, i) => `https://u${i + 6}.example/`));
  });
});
