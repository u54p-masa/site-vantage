// address-policy.ts(詳細設計 §5.3)。
import { describe, expect, it, vi } from 'vitest';
import { checkSignedUrl, isBlockedIp } from '../../src/main/address-policy.ts';

describe('isBlockedIp', () => {
  it.each(['0.1.2.3', '10.0.0.1', '100.64.0.1', '100.127.0.1', '127.0.0.1', '169.254.1.1', '172.16.0.1', '172.31.0.1', '192.168.1.1', '::', '::1', '[::1]', 'fc00::1', 'fd12::1', 'fe80::1', 'febf::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:a00:1', 'not:valid:v6'])('%s は拒む', (a) => {
    expect(isBlockedIp(a)).toBe(true);
  });
  it.each(['8.8.8.8', '100.63.0.1', '172.15.0.1', '172.32.0.1', '2001:db8::1', '::ffff:8.8.8.8'])('%s は通す', (a) => {
    expect(isBlockedIp(a)).toBe(false);
  });
  it('名前は null', () => expect(isBlockedIp('cdn.example.com')).toBeNull());
});

describe('UT-110 署名付き URL の先の IP のリテラルの拒否の範囲', () => {
  it.each(['0.0.0.0', '0.255.255.255', '10.0.0.0', '10.255.255.255', '100.64.0.0', '100.127.255.255', '127.0.0.1', '169.254.0.1', '172.16.0.0', '172.31.255.255', '192.168.0.1', '::', '::1', 'fc00::1', 'fdff::1', 'fe80::1', 'febf::1'])('範囲の中 %s は真', (a) => {
    expect(isBlockedIp(a)).toBe(true);
  });
  it.each(['1.0.0.0', '11.0.0.0', '100.63.255.255', '100.128.0.0', '172.15.255.255', '172.32.0.0', '192.169.0.1', '8.8.8.8', 'fe00::1', 'fec0::1', '2001:db8::1'])('範囲の外 %s は偽', (a) => {
    expect(isBlockedIp(a)).toBe(false);
  });
});

it('UT-111 IPv4 へ写る IPv6 の形も同じ範囲で拒む', () => {
  for (const a of ['::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.1', '::FFFF:192.168.0.1']) expect(isBlockedIp(a), a).toBe(true);
  expect(isBlockedIp('::ffff:8.8.8.8')).toBe(false);
});

describe('checkSignedUrl', () => {
  const INSTANCE = 'https://x.example/iv';
  const dns = (...a: string[]) => vi.fn(async () => a);

  it('インスタンスと同じオリジン(相対を含む)は引かずに通す', async () => {
    const r = dns();
    expect((await checkSignedUrl('/iv/s?t=1', INSTANCE, r)).href).toBe('https://x.example/iv/s?t=1');
    expect(r).not.toHaveBeenCalled();
    expect((await checkSignedUrl('/s', 'https://10.0.0.5/iv', r)).origin).toBe('https://10.0.0.5');
  });
  it('https で公開のアドレスへ引ければ通す', async () => {
    expect((await checkSignedUrl('https://cdn.example.com/a?s=1', INSTANCE, dns('8.8.8.8'))).host).toBe('cdn.example.com');
    expect((await checkSignedUrl('https://8.8.8.8/a', INSTANCE, dns())).host).toBe('8.8.8.8');
  });
  it.each(['http://cdn.example.com/a', 'https://127.0.0.1/a', 'https://[::1]/a', 'https://10.1.1.1/a', 'https://localhost/a', 'https://a.localhost/a', 'https://printer.local/a', 'ftp://cdn.example.com/a', 'http://['])('%s は invalid', async (u) => {
    await expect(checkSignedUrl(u, INSTANCE, dns('8.8.8.8'))).rejects.toMatchObject({ kind: 'invalid', reason: 'signedUrl' });
  });
  it('引いたアドレスが 1 つでも範囲内なら拒む', async () => {
    await expect(checkSignedUrl('https://cdn.example.com/a', INSTANCE, dns('8.8.8.8', '10.0.0.1'))).rejects.toMatchObject({ kind: 'invalid' });
  });
  it('引けなければ network', async () => {
    await expect(checkSignedUrl('https://cdn.example.com/a', INSTANCE, () => Promise.reject(new Error('x')))).rejects.toMatchObject({ kind: 'network' });
    await expect(checkSignedUrl('https://cdn.example.com/a', INSTANCE, dns())).rejects.toMatchObject({ kind: 'network' });
  });
  it('UT-380 インスタンスと別オリジンのループバックの http は拒み、同じオリジンだけ通す', async () => {
    await expect(checkSignedUrl('http://127.0.0.1:9/a', INSTANCE, dns())).rejects.toMatchObject({ kind: 'invalid', reason: 'signedUrl' });
    await expect(checkSignedUrl('http://127.0.0.1:9/a', 'http://127.0.0.1:8/iv', dns())).rejects.toMatchObject({ kind: 'invalid', reason: 'signedUrl' });
    expect((await checkSignedUrl('http://127.0.0.1:8/iv/_cdn/?sig=1', 'http://127.0.0.1:8/iv', dns())).port).toBe('8');
    expect(checkSignedUrl.length).toBe(3);
  });

  describe('UT-112 インスタンスと同じオリジンは通し、他は https と名前の条件を見る', () => {
    it('a. 同じオリジンは私設 IP でも名前解決を呼ばずに通す', async () => {
      const r = dns('10.0.0.1');
      expect((await checkSignedUrl('https://192.168.1.5/s?x=1', 'https://192.168.1.5', r)).origin).toBe('https://192.168.1.5');
      expect(r).not.toHaveBeenCalled();
    });
    it.each(['http://cdn.example/a', 'https://localhost/a', 'https://a.localhost/a', 'https://x.local/a', 'https://127.0.0.1/a', 'https://[::1]/a'])('b〜g. %s は invalid で名前解決を呼ばない', async (u) => {
      const r = dns('8.8.8.8');
      await expect(checkSignedUrl(u, 'https://ivion.example', r)).rejects.toMatchObject({ kind: 'invalid' });
      expect(r).not.toHaveBeenCalled();
    });
    it('h. 解決が公開のアドレスなら通す', async () => {
      const r = dns('8.8.8.8');
      expect((await checkSignedUrl('https://cdn.example/a', 'https://ivion.example', r)).hostname).toBe('cdn.example');
      expect(r).toHaveBeenCalledWith('cdn.example');
    });
  });

  describe('UT-113 名前の解決の結果が 1 つでも範囲に入れば拒み、引けなければ network', () => {
    it.each([[['8.8.8.8', '10.0.0.1']], [['8.8.8.8', '::1']]])('%j は invalid', async (a) => {
      await expect(checkSignedUrl('https://cdn.example/a', INSTANCE, async () => a)).rejects.toMatchObject({ kind: 'invalid' });
    });
    it('すべて公開なら通す', async () => {
      expect((await checkSignedUrl('https://cdn.example/a', INSTANCE, async () => ['8.8.8.8', '8.8.4.4'])).hostname).toBe('cdn.example');
    });
    it('拒否は network', async () => {
      await expect(checkSignedUrl('https://cdn.example/a', INSTANCE, () => Promise.reject(new Error('x')))).rejects.toMatchObject({ kind: 'network' });
    });
  });
});
