// site-session.ts の readSiteModel(詳細設計 §12.3.1)。site_model の読み込み・404・受信の上限・閉じたサイトの取り消し。
import { describe, expect, it } from 'vitest';
import { MAX_API_RESPONSE_BYTES } from '../../src/main/ivion-client.ts';
import { CHANNELS } from '../../src/shared/bridge-api.ts';
import { json } from './ivion-fake.ts';
import { backendFixture, bearer, callsTo, hang, siteFixture, status, tick } from './site-fixture.ts';

const MODEL = [
  {
    name: 'B1',
    children: [
      { name: '1F', scs_z_min: 0, scs_z_max: 3 },
      { name: '2F', scs_z_min: 3, scs_z_max: 6 },
    ],
  },
  { name: 'B2', children: [{ name: 'GF', scs_z_min: -1, scs_z_max: null }] },
];

describe('UT-1049 readSiteModel は認証つきで site_model を読み、404 は階の無い成功にする', () => {
  it('a. 本文', async () => {
    const m = siteFixture({ site_model: () => json(MODEL) });
    const r = await m.session.readSiteModel();
    expect(r.floors).toHaveLength(3);
    const [call] = callsTo(m.f, 'site_model');
    expect(call!.url).toBe('https://x.example/iv/api/site/7/site_model');
    expect(call!.init.method ?? 'GET').toBe('GET');
    expect(bearer(call!)).toBe('Bearer opaque');
  });
  it('b. 404', async () => {
    expect(await siteFixture({ site_model: () => status(404) }).session.readSiteModel()).toEqual({ floors: [] });
  });
  it('c. 500 d. fetch の拒否 e. JSON でない本文 f. オブジェクトの本文', async () => {
    await expect(siteFixture({ site_model: () => status(500) }).session.readSiteModel()).rejects.toMatchObject({ kind: 'server' });
    await expect(siteFixture({ site_model: () => Promise.reject(new Error('down')) }).session.readSiteModel()).rejects.toMatchObject({ kind: 'network' });
    await expect(siteFixture({ site_model: () => new Response('not json', { status: 200 }) }).session.readSiteModel()).rejects.toMatchObject({ kind: 'invalid' });
    await expect(siteFixture({ site_model: () => json({ floors: [] }) }).session.readSiteModel()).rejects.toMatchObject({ kind: 'invalid' });
  });
});

describe('UT-1050 site_model の受信は MAX_API_RESPONSE_BYTES で打ち切る', () => {
  /** 長さ n の JSON の配列(空白で埋める)を、Content-Length を付けずに流す。読んだ量を数える。 */
  const body = (n: number) => {
    let sent = 0;
    const chunk = 1024 * 1024;
    const stream = new ReadableStream<Uint8Array>({
      pull(c) {
        if (sent >= n) {
          c.close();
          return;
        }
        const size = Math.min(chunk, n - sent);
        const bytes = new Uint8Array(size).fill(0x20);
        if (sent === 0) bytes[0] = 0x5b;
        if (sent + size === n) bytes[size - 1] = 0x5d;
        sent += size;
        c.enqueue(bytes);
      },
    });
    return { response: () => new Response(stream, { status: 200 }), sent: () => sent };
  };
  it('ちょうどは読めて、+1 は invalid で上限の先を読まない', async () => {
    const exact = body(MAX_API_RESPONSE_BYTES);
    expect(await siteFixture({ site_model: exact.response }).session.readSiteModel()).toEqual({ floors: [] });
    const over = body(MAX_API_RESPONSE_BYTES + 1);
    await expect(siteFixture({ site_model: over.response }).session.readSiteModel()).rejects.toMatchObject({ kind: 'invalid' });
    expect(over.sent()).toBeLessThanOrEqual(MAX_API_RESPONSE_BYTES + 2 * 1024 * 1024);
  });
});

describe('UT-1051 サイトを閉じると読み途中の site_model を取り消す', () => {
  it('a. site:close b. 別のサイトの site:open', async () => {
    for (const close of [(m: Awaited<ReturnType<typeof backendFixture>>) => m.call(CHANNELS.siteClose), (m: Awaited<ReturnType<typeof backendFixture>>) => m.openSite(8)]) {
      const m = await backendFixture({ site_model: hang });
      const handle = await m.openSite();
      const pending = m.call(CHANNELS.siteModel, handle);
      await tick();
      const [call] = callsTo(m.f, 'site_model');
      expect(call!.init.signal?.aborted).toBe(false);
      await close(m);
      expect(await pending).toMatchObject({ ok: false, error: { kind: 'aborted' } });
      expect(call!.init.signal?.aborted).toBe(true);
    }
  });
});
