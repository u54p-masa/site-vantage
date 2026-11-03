// OriginAllowlist(詳細設計 §5.9)。
import { describe, expect, it } from 'vitest';
import { OriginAllowlist } from '../../src/main/network-guard.ts';

describe('OriginAllowlist', () => {
  const cancelled = (a: OriginAllowlist, url: string): boolean => {
    let c = false;
    a.handle({ url }, (r) => (c = r.cancel));
    return c;
  };
  it('インスタンスと署名付き URL のオリジンだけを通し、閉じたら署名の分を消す', () => {
    const a = new OriginAllowlist();
    a.setInstances(['https://x.example/iv']);
    expect(cancelled(a, 'https://x.example/other')).toBe(false);
    expect(cancelled(a, 'https://cdn.example/a')).toBe(true);
    expect(cancelled(a, 'not a url')).toBe(true);
    a.addSigned(1, 'https://cdn.example');
    expect(cancelled(a, 'https://cdn.example/a')).toBe(false);
    a.clearSigned(1);
    expect(cancelled(a, 'https://cdn.example/a')).toBe(true);
    a.setInstances([]);
    expect(cancelled(a, 'https://x.example/')).toBe(true);
  });
  it('インスタンス以外への X-Authorization を外す', () => {
    const a = new OriginAllowlist();
    a.setInstances(['https://x.example']);
    const run = (url: string): Record<string, string> => {
      let out: Record<string, string> = {};
      a.handleHeaders({ url, requestHeaders: { 'x-authorization': 'Bearer s', Range: 'bytes=0-1' } }, (r) => (out = r.requestHeaders));
      return out;
    };
    expect(run('https://x.example/a')).toEqual({ 'x-authorization': 'Bearer s', Range: 'bytes=0-1' });
    expect(run('https://cdn.example/a')).toEqual({ Range: 'bytes=0-1' });
    expect(run('bad')).toEqual({ Range: 'bytes=0-1' });
  });
});
