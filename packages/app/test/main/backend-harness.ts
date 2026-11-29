// Backend を偽の IVION の上で動かす試験の共通(実物の InstanceStore・SettingsStore・TokenStore・OriginAllowlist を使う)。
import { brotliCompressSync } from 'node:zlib';
import { vi } from 'vitest';
import { InstanceStore } from '../../src/main/instance-store.ts';
import { MeasureStore } from '../../src/main/measure-store.ts';
import { Backend, type BackendDeps } from '../../src/main/ipc.ts';
import type { SecretSink } from '../../src/main/ivion-client.ts';
import { OriginAllowlist } from '../../src/main/network-guard.ts';
import { SettingsStore } from '../../src/main/settings-store.ts';
import { TokenStore, type SafeStorageLike } from '../../src/main/token-store.ts';
import { VolumeStore } from '../../src/main/volume-store.ts';
import type { AuthChanged, DatasetOpened } from '../../src/shared/bridge-api.ts';
import { fakeSafeStorage } from './fake-electron.ts';
import type { CacheServiceDeps } from '../../src/main/cache/cache-service.ts';
import { testCache } from './helpers.ts';
import { fakeFetch, json, type Route } from './ivion-fake.ts';
import { legacyFetch } from './site-fixture.ts';

/** 実データ(kke, 2026-11-03)と同じ属性の形。 */
export const META = {
  encoding: 'BROTLI',
  attributes: [
    { name: 'position', size: 12, numElements: 3, type: 'int32' },
    { name: 'rgb', size: 6, numElements: 3, type: 'uint16' },
    { name: 'normal_oct16', size: 2, numElements: 2, type: 'uint8' },
  ],
  scale: [1, 1, 1],
  offset: [0, 0, 0],
  boundingBox: { min: [0, 0, 0], max: [1, 1, 1] },
  hierarchy: { firstChunkSize: 22 },
};

/** 署名付き URL の有効期間は 5 分(実データ)。 */
export const SIGNED_LIFETIME_MS = 5 * 60 * 1000;

export function makeBackend(dir: string, routes: Readonly<Record<string, Route>> = {}, options: { readonly storage?: SafeStorageLike; readonly onSecret?: SecretSink; readonly cache?: Partial<CacheServiceDeps>; readonly ai?: BackendDeps['ai']; readonly projects?: BackendDeps['projects']; readonly physicsIndex?: BackendDeps['physicsIndex']; readonly deps?: (settings: SettingsStore) => Partial<BackendDeps> } = {}) {
  const settings = new SettingsStore(dir);
  const instances = new InstanceStore(settings);
  const tokens = new TokenStore(dir, options.storage ?? fakeSafeStorage());
  const allowlist = new OriginAllowlist();
  const events: AuthChanged[] = [];
  const opened: string[] = [];
  const f = fakeFetch({
    'version.json': () => json({ version: '12.1.6' }),
    '/api/sites': () => json([{ id: 7, name: 'S', description: null }, { id: 8, name: 'T', description: 'd' }, { name: 'bad' }, null]),
    'site/7/datasets': () => json([{ id: 1, name: 'n', point_cloud_type: 'POTREE2', reference_system_id: 9 }]),
    'site/8/datasets': () => json([]),
    'signed/url': () => json({ url: 'https://cdn.example/b?s=1', expires_at_millis: Date.now() + SIGNED_LIFETIME_MS }),
    affine_ref_sys: () => json({ site_transform: { r11: 1, r12: 0, r13: 0, tx: 0, r21: 0, r22: 1, r23: 0, ty: 0, r31: 0, r32: 0, r33: 1, tz: 0 } }),
    'cloud/metadata.json': () => json(META),
    'cloud/hierarchy.bin': () => new Response(new Uint8Array(22), { status: 206, headers: { 'Content-Range': 'bytes 0-21/22' } }),
    ...routes,
  });
  const phase = { opening: 0 };
  const cache = testCache(dir, settings, options.cache);
  const measures = new MeasureStore(dir);
  const deps: BackendDeps = { cache, settings, instances, measures, tokens, allowlist, fetch: legacyFetch(f.fetch, phase), resolveHost: async () => ['8.8.8.8'], openExternal: (u) => void opened.push(u), osLanguage: 'ja', send: (e) => void events.push(e), volumes: new VolumeStore(dir), ...(options.onSecret === undefined ? {} : { onSecret: options.onSecret }), ...(options.ai === undefined ? {} : { ai: options.ai }), ...(options.projects === undefined ? {} : { projects: options.projects }), ...(options.physicsIndex === undefined ? {} : { physicsIndex: options.physicsIndex }), ...options.deps?.(settings) };
  const b = new Backend(deps);
  // dataset:open の中の根の塊の読みと probe は試験の経路に通さない(従来の経路の試験のため。詳細設計 §8.2.3)。
  const open = b.datasetOpen.bind(b);
  b.datasetOpen = (handle: number, datasetId: number) => {
    phase.opening++;
    let work: Promise<DatasetOpened>;
    try {
      // 閉じた handle は従来どおり同期に投げる。
      work = open(handle, datasetId);
    } catch (error) {
      phase.opening--;
      throw error;
    }
    return work.finally(() => void phase.opening--);
  };
  return { b, f, events, opened, allowlist, dir, tokens, settings, cache, measures };
}
export type BackendHarness = ReturnType<typeof makeBackend>;

export const loggedIn = (m: BackendHarness) => {
  const v = m.b.instancesAdd('https://x.example/iv', 'X');
  m.b.setTokensForTest('https://x.example/iv', { accessToken: 'opaque', refreshToken: 'r' });
  m.b.instancesSelect(v.id);
  return v;
};

/** 秘密の目印(漏れの試験)。 */
export const MARK = {
  access: 'MARK_ACCESS_TOKEN',
  access2: 'MARK_ACCESS_TOKEN_2',
  refresh: 'MARK_REFRESH_TOKEN',
  mandateAuth: 'MARK_MANDATE_AUTH',
  mandateExchange: 'MARK_MANDATE_EXCHANGE',
  signed: 'MARK_SIGNED_URL',
} as const;

export const NODE_PLAIN = Buffer.alloc(26);
export const NODE_COMPRESSED = brotliCompressSync(NODE_PLAIN);

/** 目印を返す偽の IVION の応答。ログイン・更新・署名付き URL の発行が通る。 */
export function secretRoutes(): Record<string, Route> {
  return {
    'mandate/request': () => json({ authorization_token: MARK.mandateAuth, exchange_token: MARK.mandateExchange, expiration: Math.floor(Date.now() / 1000) + 600 }),
    'mandate/validate': () => json({ authorized: true }),
    'mandate/exchange': () => json({ access_token: MARK.access, refresh_token: MARK.refresh, principal: { username: 'u' } }),
    refresh_access_token: () => json({ access_token: MARK.access2 }),
    update_refresh_token: () => new Response('', { status: 400 }),
    'signed/url': () => json({ url: `https://cdn.example/b?sig=${MARK.signed}`, expires_at_millis: Date.now() + SIGNED_LIFETIME_MS }),
    'cloud/octree.bin': () => new Response(NODE_COMPRESSED, { status: 206, headers: { 'Content-Range': `bytes 0-${NODE_COMPRESSED.length - 1}/${NODE_COMPRESSED.length}` } }),
  };
}

/** 偽の時計の下で、待ちと再試行を進めて結果を待つ。 */
export async function settle<T>(work: Promise<T>): Promise<T> {
  let done = false;
  const tracked = work.finally(() => void (done = true));
  tracked.catch(() => undefined);
  for (let i = 0; i < 200 && !done; i++) await vi.advanceTimersByTimeAsync(1000);
  return tracked;
}

/** 秘密の目印のどれかが text に含まれていれば、その名前を返す。 */
export const leakedMarks = (text: string): string[] => Object.entries(MARK).filter(([, v]) => text.includes(v)).map(([k]) => k);
