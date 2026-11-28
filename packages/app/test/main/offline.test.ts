// offline.ts(詳細設計 §8.10.1)。
import { describe, expect, it } from 'vitest';
import { IvionClient, IvionError } from '../../src/main/ivion-client.ts';
import { isUnreachable, opensFromCache } from '../../src/main/offline.ts';
import { AUTH_STATES } from '../../src/shared/bridge-api.ts';
import { status } from './site-fixture.ts';

const client = (fetch: (url: string) => Promise<Response>) => {
  const c = new IvionClient({ instanceId: 'i', baseUrl: 'https://x.example/iv', fetch: (url) => fetch(url), tokens: { load: () => undefined, save: () => undefined, remove: () => undefined }, onChanged: () => undefined, onSessionLost: () => undefined });
  c.completeLogin({ accessToken: 'opaque', refreshToken: 'r', persist: false });
  return c;
};
const failWith = (message: string) => () => Promise.reject(new TypeError('fetch failed', { cause: new Error(message) }));
const caught = (p: Promise<unknown>): Promise<unknown> => p.then(() => null, (e: unknown) => e);

describe('UT-587 isUnreachable はインスタンスへの要求の network だけを真にし、opensFromCache はログインと接続で決まる', () => {
  it('a. インスタンスのオリジンへの要求: network だけ真、tls・4xx・5xx は偽', async () => {
    expect(isUnreachable(await caught(client(failWith('net::ERR_CONNECTION_REFUSED')).authorizedFetch('/api/sites')))).toBe(true);
    expect(isUnreachable(await caught(client(failWith('net::ERR_NAME_NOT_RESOLVED')).plainFetch('/version.json')))).toBe(true);
    const refresh = client(failWith('net::ERR_TIMED_OUT'));
    expect(isUnreachable(await caught(refresh.ensureFresh()))).toBe(true);
    expect(isUnreachable(await caught(client(failWith('net::ERR_CERT_DATE_INVALID')).authorizedFetch('/api/sites')))).toBe(false);
    for (const code of [403, 404, 500]) {
      const res = await client(async () => status(code)).authorizedFetch('/api/sites');
      expect(res.status).toBe(code);
      expect(isUnreachable(new IvionError(code >= 500 ? 'server' : 'forbidden', { status: code }))).toBe(false);
    }
  });
  it('b. 署名付き URL の先(CDN)の network は偽', async () => {
    const c = client(failWith('net::ERR_CONNECTION_RESET'));
    expect(isUnreachable(await caught(c.rawFetch('https://cdn.example/a?sig=1')))).toBe(false);
    expect(isUnreachable(new IvionError('network'))).toBe(false);
    expect(c.connectivity).toBe('online');
  });
  it('c. ログインの状態 × 接続の状態の全 10 通り', () => {
    for (const state of AUTH_STATES) {
      for (const connectivity of ['online', 'offline'] as const) {
        const expected = state !== 'loggedIn' ? 'notLoggedIn' : connectivity === 'offline' ? 'unreachable' : null;
        expect(opensFromCache(state, connectivity), `${state}/${connectivity}`).toBe(expected);
      }
    }
  });
});
