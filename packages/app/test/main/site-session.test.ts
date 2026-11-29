// site-session.ts(詳細設計 §5.3〜§5.5・§5.7・§8.6・§8.10)。
import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { type CacheKey, apiKey, cloudKey, iconKey, objectPath } from '../../src/main/cache/cache-key.ts';
import { CacheService } from '../../src/main/cache/cache-service.ts';
import { DiskCache } from '../../src/main/cache/disk-cache.ts';
import { newPin, serializeLedger } from '../../src/main/cache/pin-ledger.ts';
import { IvionError, IvionClient } from '../../src/main/ivion-client.ts';
import { ReadGate } from '../../src/main/node-fetcher.ts';
import { CacheWriteQueue, type IconTarget, MAX_WRITE_QUEUE_BYTES, SiteSession, type SiteSessionDeps, iconTarget, parseContentBox, parseSiteTransform, readJsonArray } from '../../src/main/site-session.ts';
import { isIvionCdnUrl } from '../../src/main/address-policy.ts';
import { OriginAllowlist } from '../../src/main/network-guard.ts';
import { resolveIconUrl } from '../../src/main/poi-source.ts';
import { type CloudReadRequest, DEFAULT_SETTINGS } from '../../src/shared/bridge-api.ts';
import type { CacheView } from '../../src/shared/cache-api.ts';
import { useTmp } from './helpers.ts';
import { type Call, fakeFetch, fileRoute, json, zeroRange, type Route } from './ivion-fake.ts';
import { REAL_META, SIGNED as FIXTURE_SIGNED, SIGNED_LIFETIME_MS, type SiteFixtureOptions, TRANSFORM as REAL_TRANSFORM, VISIBILITY_META, backendFixture, bearer, callsTo, memoryCache, rootOr, deferred, hang, holdRoute, isAllowed, openedFixture, partial as partialResponse, prefixOf, readRequest, siteFixture, status, tick } from './site-fixture.ts';
import { GIF_BYTES, PNG_BYTES, POI_BASE, POI_GROUP_ROWS, POI_MARK, POI_ROWS, POI_TYPE_ROWS, poiRoutes, poiSessionFixture, withUrl } from './site-fixture.ts';
import { CHANNELS, MAX_POI_ICON_BYTES, type PoiList } from '../../src/shared/bridge-api.ts';

const META = {
  points: 1,
  encoding: 'BROTLI',
  attributes: [
    { name: 'position', size: 12, numElements: 3, type: 'int32' },
    { name: 'rgb', size: 6, numElements: 3, type: 'uint16' },
  ],
  scale: [1, 1, 1],
  offset: [0, 0, 0],
  spacing: 1,
  boundingBox: { min: [0, 0, 0], max: [1, 1, 1] },
  hierarchy: { firstChunkSize: 22 },
};
const TRANSFORM = { site_transform: { r11: 1, r12: 0, r13: 0, tx: 5, r21: 0, r22: 1, r23: 0, ty: 6, r31: 0, r32: 0, r33: 1, tz: 7 } };
const DATASETS = [
  { id: 1, name: 'n1', title: 'T1', storage_prefix: 'pre/fix', point_cloud_type: 'POTREE2', reference_system_id: 9 },
  { id: 2, name: 'n2', point_cloud_type: 'POTREE2', reference_system_id: 'ref' },
  { id: 3, name: 'n3', point_cloud_type: 'E57', reference_system_id: 9 },
  { id: 4, name: 'n4', point_cloud_type: 'POTREE2' },
  { name: 'no-id' },
];
const SIGNED = 'https://cdn.example/base?sig=1';
const partial = (bytes: Uint8Array, offset: number) => new Response(bytes as BodyInit, { status: 206, headers: { 'Content-Range': `bytes ${offset}-${offset + bytes.length - 1}/*` } });

function make(routes: Readonly<Record<string, Route>> = {}) {
  const base: Record<string, Route> = {
    '/datasets': () => json(DATASETS),
    'signed/url': () => json({ url: SIGNED, expires_at_millis: now + 3_600_000 }),
    'affine_ref_sys': () => json(TRANSFORM),
    'cloud/metadata.json': () => json(META),
    'visibility/metadata.json': () => new Response('', { status: 404 }),
    'hierarchy.bin': zeroRange,
    ...routes,
  };
  const f = fakeFetch(base);
  let now = 1_000_000;
  const client = new IvionClient({ instanceId: 'i', baseUrl: 'https://x.example/iv', fetch: f.fetch, tokens: { load: () => undefined, save: () => undefined, remove: () => undefined }, onChanged: () => undefined, onSessionLost: () => undefined, now: () => now });
  client.completeLogin({ accessToken: 'opaque', refreshToken: 'r' });
  const allowlist = { addSigned: vi.fn(), clearSigned: vi.fn() };
  const delays: number[] = [];
  const session = new SiteSession({
    client,
    allowlist,
    gate: new ReadGate(),
    openGate: new ReadGate(4, Number.POSITIVE_INFINITY),
    resolveHost: async () => ['8.8.8.8'],
    siteId: 7,
    handle: 1,
    now: () => now,
    sleep: async (ms) => void delays.push(ms),
  });
  return { session, f, allowlist, delays, advance: (ms: number) => (now += ms) };
}
const req = (over: Partial<CloudReadRequest> = {}): CloudReadRequest => ({ handle: 1, datasetId: 1, layer: 'cloud', offset: 0, size: 22, requestId: 1, ...over });
const signedCalls = (m: ReturnType<typeof make>) => m.f.calls.filter((c) => c.url.includes('signed/url'));

describe('listDatasets', () => {
  it('表示できるかと理由を返す', async () => {
    expect(await make().session.listDatasets()).toEqual([
      { id: 1, label: 'T1', streamable: true },
      { id: 2, label: 'n2', streamable: true },
      { id: 3, label: 'n3', streamable: false, reason: 'notPotree2' },
      { id: 4, label: 'n4', streamable: false, reason: 'noReferenceSystem' },
    ]);
  });
  it('古い版なら全部 oldVersion', async () => {
    const views = await make().session.listDatasets(true);
    expect(views.every((v) => !v.streamable && v.reason === 'oldVersion')).toBe(true);
  });
  it('形の違いと状態', async () => {
    await expect(make({ '/datasets': () => json({}) }).session.listDatasets()).rejects.toMatchObject({ kind: 'invalid' });
    await expect(make({ '/datasets': () => new Response('', { status: 403 }) }).session.listDatasets()).rejects.toMatchObject({ kind: 'forbidden' });
  });
});

describe('openDataset', () => {
  it('順に読み、行列・metadata を返す。可視性 404 は null', async () => {
    const m = make();
    await m.session.listDatasets();
    const opened = await m.session.openDataset(1);
    expect(opened.matrix).toEqual([1, 0, 0, 5, 0, 1, 0, 6, 0, 0, 1, 7]);
    expect(opened.visibility).toBeNull();
    expect(opened.metadata.firstChunkSize).toBe(22);
    expect(m.allowlist.addSigned).toHaveBeenCalledWith(1, 'https://cdn.example');
    const file = m.f.calls.find((c) => c.url.includes('cloud/metadata.json'))!;
    expect(file.url).toBe('https://cdn.example/base/7/pre/fix/cloud/metadata.json?sig=1');
    expect(new Headers(file.init.headers).has('X-Authorization')).toBe(false);
    expect(JSON.parse(signedCalls(m)[0]!.init.body as string)).toEqual({ prefix_in_site: 'pre/fix' });
    expect(m.f.calls.find((c) => c.url.includes('affine_ref_sys'))!.url).toContain('/api/site/7/affine_ref_sys/9?include_site_transform=true');
  });
  it('storage_prefix が空なら datasets_web/{name}', async () => {
    const m = make();
    await m.session.listDatasets();
    await m.session.openDataset(2);
    expect(JSON.parse(signedCalls(m)[0]!.init.body as string)).toEqual({ prefix_in_site: 'datasets_web/n2' });
  });
  it('可視性があれば返し、層を読めるようになる', async () => {
    const m = make({ 'visibility/metadata.json': () => json({ encoding: 'BROTLI', hierarchy: { firstChunkSize: 44 } }), 'visibility/hierarchy.bin': () => partial(new Uint8Array(44), 0) });
    await m.session.listDatasets();
    expect((await m.session.openDataset(1)).visibility).toEqual({ firstChunkSize: 44 });
    // 可視性の根の塊は dataset:open の中で読み、最初の要求へ通信せずに返す(詳細設計 §8.2.3)。
    expect(m.f.calls.some((c) => c.url.includes('cloud_attributes/visibility/hierarchy.bin') && new Headers(c.init.headers).get('Range') === 'bytes=0-43')).toBe(true);
    const calls = m.f.calls.length;
    expect(await m.session.readHierarchy(req({ layer: 'visibility', size: 44 }))).toHaveLength(44);
    expect(m.f.calls).toHaveLength(calls);
  });
  it('可視性の 404 以外の失敗はデータセットの失敗', async () => {
    const m = make({ 'visibility/metadata.json': () => new Response('', { status: 400 }) });
    await m.session.listDatasets();
    await expect(m.session.openDataset(1)).rejects.toMatchObject({ kind: 'invalid' });
  });
  it('表示できないデータセット・知らない ID は invalidArgument', async () => {
    const m = make();
    await m.session.listDatasets();
    await expect(m.session.openDataset(3)).rejects.toMatchObject({ kind: 'invalidArgument' });
    await expect(m.session.openDataset(99)).rejects.toMatchObject({ kind: 'invalidArgument' });
  });
  it('変換が取れなければ失敗で、JSON が読めなければ invalid、不適合は unsupported', async () => {
    const a = make({ 'affine_ref_sys': () => json({ site_transform: { r11: 1 } }) });
    await a.session.listDatasets();
    await expect(a.session.openDataset(1)).rejects.toMatchObject({ kind: 'invalid', reason: 'transform' });
    const b = make({ 'cloud/metadata.json': () => new Response('{bad') });
    await b.session.listDatasets();
    await expect(b.session.openDataset(1)).rejects.toMatchObject({ kind: 'invalid', reason: 'metadata' });
    const c = make({ 'cloud/metadata.json': () => json({ ...META, encoding: 'DEFAULT' }) });
    await c.session.listDatasets();
    await expect(c.session.openDataset(1)).rejects.toMatchObject({ kind: 'unsupported', reason: 'encoding' });
  });
  it('データの 503 はやり直し、API はやり直さない', async () => {
    let n = 0;
    const a = make({ 'cloud/metadata.json': () => (n++ < 2 ? new Response('', { status: 503 }) : json(META)) });
    await a.session.listDatasets();
    await a.session.openDataset(1);
    expect(a.delays).toEqual([1000, 3000]);
    let t = 0;
    const b = make({ 'affine_ref_sys': () => (t++, new Response('', { status: 503 })) });
    await b.session.listDatasets();
    await expect(b.session.openDataset(1)).rejects.toMatchObject({ kind: 'server' });
    expect(t).toBe(1);
  });
});

describe('署名付き URL', () => {
  it('期限の 60 秒前まで使い回し、過ぎたら取り直す', async () => {
    const m = make();
    await m.session.listDatasets();
    await m.session.openDataset(1);
    await m.session.openDataset(1);
    expect(signedCalls(m)).toHaveLength(1);
    m.advance(3_600_000 - 59_000);
    await m.session.openDataset(1);
    expect(signedCalls(m)).toHaveLength(2);
  });
  it('同じ prefix の同時の発行は 1 本', async () => {
    const m = make();
    await m.session.listDatasets();
    await Promise.all([m.session.openDataset(1), m.session.openDataset(1)]);
    expect(signedCalls(m)).toHaveLength(1);
  });
  it('拒む先は invalid で許可へ足さない', async () => {
    const m = make({ 'signed/url': () => json({ url: 'https://10.0.0.1/a', expires_at_millis: 9e15 }) });
    await m.session.listDatasets();
    await expect(m.session.openDataset(1)).rejects.toMatchObject({ kind: 'invalid', reason: 'signedUrl' });
    expect(m.allowlist.addSigned).not.toHaveBeenCalled();
  });
  it('形の違いは invalid', async () => {
    const m = make({ 'signed/url': () => json({ url: 1 }) });
    await m.session.listDatasets();
    await expect(m.session.openDataset(1)).rejects.toMatchObject({ kind: 'invalid' });
  });
  it('403 は取り直して 1 回だけやり直し、再試行に数えない。やり直しも 403 なら forbidden', async () => {
    let n = 0;
    const a = make({ 'cloud/metadata.json': () => (n++ === 0 ? new Response('', { status: 403 }) : json(META)) });
    await a.session.listDatasets();
    await a.session.openDataset(1);
    expect(signedCalls(a)).toHaveLength(2);
    expect(a.delays).toEqual([]);
    const b = make({ 'cloud/metadata.json': () => new Response('', { status: 403 }) });
    await b.session.listDatasets();
    await expect(b.session.openDataset(1)).rejects.toMatchObject({ kind: 'forbidden' });
    expect(signedCalls(b)).toHaveLength(2);
  });
});

describe('読み込み', () => {
  const opened = async (routes: Readonly<Record<string, Route>>) => {
    const m = make(routes);
    await m.session.listDatasets();
    await m.session.openDataset(1);
    return m;
  };
  const raw = new Uint8Array(18).fill(3);

  it('階層の塊を Range で読む', async () => {
    const m = await opened({ 'cloud/hierarchy.bin': rootOr(() => partial(new Uint8Array(22), 100)) });
    expect(await m.session.readHierarchy(req({ offset: 100 }))).toHaveLength(22);
    const call = m.f.calls.at(-1)!;
    expect(new Headers(call.init.headers).get('Range')).toBe('bytes=100-121');
    expect(call.url).toBe('https://cdn.example/base/7/pre/fix/cloud/hierarchy.bin?sig=1');
  });
  it('ノードを読んで解凍する', async () => {
    const compressed = brotliCompressSync(raw);
    const m = await opened({ 'cloud/octree.bin': () => partial(compressed, 100) });
    const out = await m.session.readNode({ ...req({ offset: 100, size: compressed.length }), expectedBytes: 18 });
    expect(Buffer.from(out).equals(Buffer.from(raw))).toBe(true);
    expect(new Headers(m.f.calls.at(-1)!.init.headers).get('Range')).toBe(`bytes=100-${100 + compressed.length - 1}`);
  });
  it('解凍後の長さが違えば invalid', async () => {
    const compressed = brotliCompressSync(raw);
    const m = await opened({ 'cloud/octree.bin': () => partial(compressed, 0) });
    await expect(m.session.readNode({ ...req({ size: compressed.length }), expectedBytes: 19 })).rejects.toMatchObject({ kind: 'invalid' });
  });
  it('200 はやり直さずに invalid', async () => {
    let n = 0;
    const m = await opened({ 'cloud/hierarchy.bin': rootOr(() => (n++, new Response(new Uint8Array(22)))) });
    await expect(m.session.readHierarchy(req({ offset: 100 }))).rejects.toMatchObject({ kind: 'invalid', reason: 'range' });
    expect(n).toBe(1);
    expect(m.delays).toEqual([]);
  });
  it('開いていない・在らない層は invalidArgument', async () => {
    const m = make();
    await m.session.listDatasets();
    await expect(m.session.readHierarchy(req())).rejects.toMatchObject({ kind: 'invalidArgument' });
    await m.session.openDataset(1);
    await expect(m.session.readHierarchy(req({ layer: 'visibility' }))).rejects.toMatchObject({ kind: 'invalidArgument' });
  });
  it('取り消しで aborted。未完了の ID と重なれば拒み、完了後は使える', async () => {
    const hanging: Route = (c) =>
      new Promise<Response>((_r, reject) => {
        if (c.init.signal?.aborted) reject(new Error('aborted'));
        c.init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    const m = await opened({ 'cloud/hierarchy.bin': rootOr(hanging) });
    const a = m.session.readHierarchy(req({ requestId: 5, offset: 100 }));
    await expect(m.session.readHierarchy(req({ requestId: 5, offset: 100 }))).rejects.toMatchObject({ kind: 'invalidArgument' });
    m.session.cancel([5, 999]);
    await expect(a).rejects.toMatchObject({ kind: 'aborted' });
    const b = m.session.readHierarchy(req({ requestId: 5, offset: 100 }));
    m.session.cancel([5]);
    await expect(b).rejects.toMatchObject({ kind: 'aborted' });
  });
  it('閉じると進行中は aborted で、許可を消し、以後の要求も aborted', async () => {
    const hanging: Route = (c) =>
      new Promise<Response>((_r, reject) => {
        if (c.init.signal?.aborted) reject(new Error('aborted'));
        c.init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    const m = await opened({ 'cloud/hierarchy.bin': rootOr(hanging) });
    const a = m.session.readHierarchy(req({ offset: 100 }));
    m.session.close();
    await expect(a).rejects.toMatchObject({ kind: 'aborted' });
    expect(m.allowlist.clearSigned).toHaveBeenCalled();
    await expect(m.session.readHierarchy(req({ requestId: 2 }))).rejects.toMatchObject({ kind: 'aborted' });
    await expect(m.session.openDataset(1)).rejects.toMatchObject({ kind: 'aborted' });
  });
});

describe('小さな読み', () => {
  it('parseSiteTransform は 12 項目を行優先で返す', () => {
    expect(parseSiteTransform(TRANSFORM)).toEqual([1, 0, 0, 5, 0, 1, 0, 6, 0, 0, 1, 7]);
    for (const v of [null, {}, { site_transform: { ...TRANSFORM.site_transform, tz: Number.NaN } }]) expect(() => parseSiteTransform(v)).toThrow(IvionError);
  });
  it('readJsonArray', async () => {
    expect(await readJsonArray(json([1]))).toEqual([1]);
    await expect(readJsonArray(new Response('{'))).rejects.toMatchObject({ kind: 'invalid' });
  });
});

const LEAKED_LOCATION = /https?:\/\/|datasets_web|storage_prefix/;
const body403 = (): Response => status(403);

it('UT-16 site:open のデータセットの一覧は表示の可否と理由とラベルを持つ', async () => {
  const m = await backendFixture({
    '/datasets': () =>
      json([
        { id: 1, name: 'a', title: 'タイトル', storage_prefix: 'datasets_web/secret', point_cloud_type: 'POTREE2', reference_system_id: 9 },
        { id: 2, name: 'b', storage_prefix: 'p', point_cloud_type: 'POTREE2', reference_system_id: 9 },
        { id: 3, name: 'c', point_cloud_type: 'E57', reference_system_id: 9 },
        { id: 4, name: 'd', reference_system_id: 9 },
        { id: 5, name: 'e', point_cloud_type: 'POTREE2' },
      ]),
  });
  const r = await m.call(CHANNELS.siteOpen, 7);
  expect(r).toMatchObject({ ok: true });
  const { datasets } = (r as { value: { datasets: unknown } }).value;
  expect(datasets).toEqual([
    { id: 1, label: 'タイトル', streamable: true },
    { id: 2, label: 'b', streamable: true },
    { id: 3, label: 'c', streamable: false, reason: 'notPotree2' },
    { id: 4, label: 'd', streamable: false, reason: 'notPotree2' },
    { id: 5, label: 'e', streamable: false, reason: 'noReferenceSystem' },
  ]);
  expect(JSON.stringify(datasets)).not.toMatch(LEAKED_LOCATION);
});

describe('UT-50 署名付き URL は期限まで 60 秒以上あれば再利用し、未満なら発行し直す', () => {
  it.each([
    ['a. 61 秒', 61_000, 1],
    ['b. 60 秒ちょうど', 60_000, 1],
    ['c. 59 秒', 59_000, 2],
  ])('%s', async (_n, remaining, issued) => {
    const f = await openedFixture({ 'cloud/hierarchy.bin': () => partialResponse(new Uint8Array(22), 0) });
    expect(callsTo(f.f, 'signed/url')).toHaveLength(1);
    f.advance(SIGNED_LIFETIME_MS - remaining);
    await f.session.readHierarchy(readRequest());
    expect(callsTo(f.f, 'signed/url')).toHaveLength(issued);
  });
});

describe('UT-78 有効な長さが 2 分に満たない署名付き URL は、受け取ってから有効な長さの半分の間は使い回し、過ぎたら 1 本だけ発行し直す', () => {
  const shortLived = (lifetime: number) => {
    let clock = (): number => 0;
    const routes: Record<string, Route> = {
      'cloud/hierarchy.bin': () => partialResponse(new Uint8Array(22), 0),
      'signed/url': () => json({ url: FIXTURE_SIGNED, expires_at_millis: clock() + lifetime }),
    };
    return { routes, bind: (now: () => number) => (clock = now) };
  };
  const open = async (lifetime: number) => {
    const s = shortLived(lifetime);
    const m = siteFixture(s.routes);
    s.bind(m.now);
    await m.session.listDatasets();
    const opened = await m.session.openDataset(1);
    // 開いたときに読んだ根の塊を先に受け取り、以後の読みを通信にする(openedFixture と同じ)。
    await m.session.readHierarchy(readRequest({ size: opened.metadata.firstChunkSize, requestId: 999_999 }));
    return m;
  };
  it.each([
    ['a. 34 秒', 34_000, 1],
    ['b. 35 秒ちょうど', 35_000, 1],
    ['c. 36 秒', 36_000, 2],
  ])('有効な長さ 70 秒で %s 進めて読む', async (_n, elapsed, issued) => {
    const m = await open(70_000);
    expect(callsTo(m.f, 'signed/url')).toHaveLength(1);
    m.advance(elapsed);
    await m.session.readHierarchy(readRequest());
    expect(callsTo(m.f, 'signed/url')).toHaveLength(issued);
  });
  it('取り直した URL も受け取ってから 35 秒は使い回し、36 秒で次を 1 本だけ発行する', async () => {
    const m = await open(70_000);
    m.advance(36_000);
    await m.session.readHierarchy(readRequest({ requestId: 1 }));
    expect(callsTo(m.f, 'signed/url')).toHaveLength(2);
    m.advance(35_000);
    await m.session.readHierarchy(readRequest({ requestId: 2 }));
    await m.session.readHierarchy(readRequest({ requestId: 3 }));
    expect(callsTo(m.f, 'signed/url')).toHaveLength(2);
    m.advance(1_000);
    await m.session.readHierarchy(readRequest({ requestId: 4 }));
    expect(callsTo(m.f, 'signed/url')).toHaveLength(3);
  });
  it('期限が受け取った時刻ちょうどの URL は使い回さず、読むたびに発行し直す', async () => {
    const m = await open(0);
    const n0 = callsTo(m.f, 'signed/url').length;
    await m.session.readHierarchy(readRequest({ requestId: 1 }));
    expect(callsTo(m.f, 'signed/url')).toHaveLength(n0 + 1);
    await m.session.readHierarchy(readRequest({ requestId: 2 }));
    expect(callsTo(m.f, 'signed/url')).toHaveLength(n0 + 2);
  });
});

it('UT-51 同じ storage_prefix の発行は 1 本にまとまり、違う prefix は別に発行する', async () => {
  const gateResponse = deferred();
  const m = siteFixture({
    '/datasets': () =>
      json([
        { id: 1, name: 'a', storage_prefix: 'A', point_cloud_type: 'POTREE2', reference_system_id: 9 },
        { id: 2, name: 'b', storage_prefix: 'B', point_cloud_type: 'POTREE2', reference_system_id: 9 },
      ]),
    'signed/url': async (c) => {
      await gateResponse.promise;
      return json({ url: `https://cdn.example/${prefixOf(c)}?sig=1`, expires_at_millis: m.now() + SIGNED_LIFETIME_MS });
    },
  });
  await m.session.listDatasets();
  const opens = [m.session.openDataset(1), m.session.openDataset(1), m.session.openDataset(1), m.session.openDataset(2)];
  await tick();
  gateResponse.resolve();
  await Promise.all(opens);
  const issued = callsTo(m.f, 'signed/url').map(prefixOf).sort();
  expect(issued).toEqual(['A', 'B']);
  const aFiles = callsTo(m.f, 'cloud/metadata.json').filter((c) => c.url.includes('/7/A/'));
  expect(aFiles).toHaveLength(3);
  expect(new Set(aFiles.map((c) => c.url))).toEqual(new Set(['https://cdn.example/A/7/A/cloud/metadata.json?sig=1']));
});

it('UT-52 発行の要求の形と、storage_prefix が空のときの既定', async () => {
  const m = siteFixture({
    '/datasets': () =>
      json([
        { id: 1, name: 'x', storage_prefix: 'datasets_web/x', point_cloud_type: 'POTREE2', reference_system_id: 9 },
        { id: 2, name: 'y', storage_prefix: '', point_cloud_type: 'POTREE2', reference_system_id: 9 },
      ]),
  });
  await m.session.listDatasets();
  await m.session.openDataset(1);
  await m.session.openDataset(2);
  const [a, b] = callsTo(m.f, 'signed/url');
  for (const c of [a!, b!]) {
    expect(c.url).toBe('https://x.example/iv/api/site/7/storage/download/prefix/signed/url');
    expect(c.init.method).toBe('POST');
    expect(bearer(c)).toBe('Bearer opaque');
  }
  expect(prefixOf(a!)).toBe('datasets_web/x');
  expect(prefixOf(b!)).toBe('datasets_web/y');
});

describe('UT-53 発行された URL は検証を通してから置き、通信先の許可へ足す', () => {
  const withUrl = (url: string) => siteFixture({ 'signed/url': () => json({ url, expires_at_millis: 9e15 }) });
  it('a. 別オリジンの https はそのオリジンを許可へ足す', async () => {
    const m = withUrl('https://cdn.example/base?sig=1');
    expect(isAllowed(m.allowlist, 'https://cdn.example/x')).toBe(false);
    await m.session.listDatasets();
    await m.session.openDataset(1);
    expect(isAllowed(m.allowlist, 'https://cdn.example/x')).toBe(true);
  });
  it('b. 相対 URL はインスタンスの origin で解決して受ける', async () => {
    const m = withUrl('/storage?sig=1');
    await m.session.listDatasets();
    await m.session.openDataset(1);
    expect(callsTo(m.f, 'cloud/metadata.json')[0]!.url).toBe('https://x.example/storage/7/pre/fix/cloud/metadata.json?sig=1');
  });
  it.each([
    ['c. 別オリジンの http', 'http://cdn.example/base'],
    ['d. URL に読めない値', 'http://['],
    ['e. 私設 IP のホスト', 'https://10.0.0.1/base'],
  ])('%s は invalid で許可へ足さず取得を出さない', async (_n, url) => {
    const m = withUrl(url);
    await m.session.listDatasets();
    await expect(m.session.openDataset(1)).rejects.toMatchObject({ kind: 'invalid', reason: 'signedUrl' });
    expect(isAllowed(m.allowlist, new URL(url.startsWith('http://[') ? 'https://cdn.example' : url).href)).toBe(false);
    expect(callsTo(m.f, 'metadata.json')).toHaveLength(0);
  });
});

describe('UT-54 ファイルの URL は pathname の末尾に足し、クエリを保つ', () => {
  it.each(['https://s.example/base?sig=a%2Fb&exp=1', 'https://s.example/base/?sig=a%2Fb&exp=1'])('%s', async (base) => {
    const m = siteFixture({ 'signed/url': () => json({ url: base, expires_at_millis: 9e15 }), 'visibility/metadata.json': () => json(VISIBILITY_META) });
    await m.session.listDatasets();
    await m.session.openDataset(1);
    const cloud = new URL(callsTo(m.f, 'cloud/metadata.json')[0]!.url);
    const vis = new URL(callsTo(m.f, 'visibility/metadata.json')[0]!.url);
    expect(cloud.pathname).toBe('/base/7/pre/fix/cloud/metadata.json');
    expect(vis.pathname).toBe('/base/7/pre/fix/cloud_attributes/visibility/metadata.json');
    for (const u of [cloud, vis]) {
      expect(u.search).toBe('?sig=a%2Fb&exp=1');
      expect(u.pathname).not.toContain('//');
    }
  });
});

it('UT-55 署名付き URL の取得は X-Authorization を付けない', async () => {
  const compressed = brotliCompressSync(new Uint8Array(18));
  const m = await openedFixture({ 'cloud/hierarchy.bin': () => partialResponse(new Uint8Array(22), 0), 'cloud/octree.bin': () => partialResponse(compressed, 0) });
  await m.session.readHierarchy(readRequest());
  await m.session.readNode({ ...readRequest({ requestId: 2, size: compressed.length }), expectedBytes: 18 });
  const data = m.f.calls.filter((c) => c.url.startsWith('https://cdn.example/'));
  expect(data.map((c) => new URL(c.url).pathname.split('/').pop())).toEqual(expect.arrayContaining(['metadata.json', 'hierarchy.bin', 'octree.bin']));
  for (const c of data) {
    expect(bearer(c)).toBeNull();
    expect(c.init.credentials).toBe('omit');
    expect(c.init.cache).toBe('no-store');
  }
});

describe('UT-56 署名付き URL の取得の 403 はキャッシュを消して再発行し、1 回だけやり直す', () => {
  it('a. 古いベースで 403、新しいベースで 200', async () => {
    let issued = 0;
    const m = siteFixture({
      'signed/url': () => json({ url: `https://cdn.example/g${++issued}?sig=1`, expires_at_millis: m.now() + SIGNED_LIFETIME_MS }),
      'cloud/metadata.json': (c) => (c.url.includes('/g1/') ? body403() : json(REAL_META)),
      'cloud/hierarchy.bin': () => partialResponse(new Uint8Array(22), 100),
    });
    await m.session.listDatasets();
    await m.session.openDataset(1);
    expect(issued).toBe(2);
    expect(callsTo(m.f, 'cloud/metadata.json').map((c) => new URL(c.url).pathname.split('/')[1])).toEqual(['g1', 'g2']);
    await m.session.readHierarchy(readRequest({ offset: 100 }));
    expect(callsTo(m.f, 'cloud/hierarchy.bin')[0]!.url).toContain('/g2/');
    expect(issued).toBe(2);
  });
  it('b. どちらのベースでも 403 は取得が 2 回で forbidden', async () => {
    const m = siteFixture({ 'cloud/metadata.json': body403 });
    await m.session.listDatasets();
    await expect(m.session.openDataset(1)).rejects.toMatchObject({ kind: 'forbidden' });
    expect(callsTo(m.f, 'cloud/metadata.json')).toHaveLength(2);
    expect(m.delays).toEqual([]);
  });
});

it('UT-57 発行の 401 は IvionClient の更新を通って発行を続ける(統合)', async () => {
  const m = siteFixture({
    'signed/url': (c) => (bearer(c) === 'Bearer opaque' ? status(401) : json({ url: SIGNED, expires_at_millis: m.now() + SIGNED_LIFETIME_MS })),
    affine_ref_sys: () => json(REAL_TRANSFORM),
    '/api/auth/refresh_access_token': () => json({ access_token: 'renewed' }),
    '/api/auth/update_refresh_token': () => json({ refresh_token: 'r2' }),
    'cloud/hierarchy.bin': () => partialResponse(new Uint8Array(22), 0),
  });
  await m.session.listDatasets();
  await m.session.openDataset(1);
  expect(callsTo(m.f, 'refresh_access_token')).toHaveLength(1);
  expect(callsTo(m.f, 'signed/url').map(bearer)).toEqual(['Bearer opaque', 'Bearer renewed']);
  expect(await m.session.readHierarchy(readRequest())).toHaveLength(22);
});

it('UT-58 発行中に更新が拒否されるとサイトが閉じ、続きが止まる(統合)', async () => {
  const m = await backendFixture({
    'signed/url': (c) => (prefixOf(c) === 'datasets_web/n2' ? status(401) : json({ url: SIGNED, expires_at_millis: 9e15 })),
    '/api/auth/refresh_access_token': () => status(401),
    'cloud/hierarchy.bin': rootOr(hang),
  });
  const handle = await m.openSite();
  await m.call(CHANNELS.datasetOpen, handle, 1);
  const before = callsTo(m.f, 'cloud/hierarchy.bin').length;
  // 32 本が走り、1 本が待ち行列に入る。
  const reads = Array.from({ length: 33 }, (_, i) => m.call(CHANNELS.cloudReadHierarchy, readRequest({ handle, requestId: i + 1, offset: 100 })));
  await tick();
  expect(callsTo(m.f, 'cloud/hierarchy.bin').length - before).toBe(32);
  expect(await m.call(CHANNELS.datasetOpen, handle, 2)).toMatchObject({ ok: false, error: { kind: 'aborted' } });
  expect(m.events.at(-1)).toMatchObject({ state: 'loggedOut', reason: 'refreshRejected' });
  for (const r of await Promise.all(reads)) expect(r).toMatchObject({ ok: false, error: { kind: 'aborted' } });
  expect(await m.call(CHANNELS.cloudReadHierarchy, readRequest({ handle, requestId: 99 }))).toMatchObject({ ok: false, error: { kind: 'aborted' } });
});

it('UT-59 ログアウトの世代が変わった更新の後に、発行を続けない(統合)', async () => {
  const refresh = deferred<Response>();
  const m = await backendFixture({
    'signed/url': () => status(401),
    '/api/auth/refresh_access_token': () => refresh.promise,
  });
  const handle = await m.openSite();
  const opening = m.call(CHANNELS.datasetOpen, handle, 1);
  await tick();
  expect(callsTo(m.f, 'signed/url')).toHaveLength(1);
  expect(callsTo(m.f, 'refresh_access_token')).toHaveLength(1);
  await m.call(CHANNELS.authLogout);
  refresh.resolve(json({ access_token: 'renewed' }));
  expect(await opening).toMatchObject({ ok: false });
  await tick();
  expect(callsTo(m.f, 'signed/url')).toHaveLength(1);
});

it('UT-60 dataset:open の主経路は metadata・可視性・行列を返し、版のために根の塊と probe だけを読む', async () => {
  const mc = memoryCache();
  const m = siteFixture({ 'visibility/metadata.json': () => json(VISIBILITY_META), 'cloud/hierarchy.bin': fileRoute(200, '"h1"'), 'cloud/octree.bin': fileRoute(300, '"o1"'), 'visibility/hierarchy.bin': fileRoute(200, '"vh"'), 'visibility/octree.bin': fileRoute(300, '"vo"') }, { cacheRoutes: true, instanceId: 'i1', cache: mc.cache });
  await m.session.listDatasets();
  const before = m.f.calls.length;
  const opened = await m.session.openDataset(1);
  const steps = m.f.calls.slice(before).map((c) => ({ path: new URL(c.url).pathname, method: c.init.method ?? 'GET', range: new Headers(c.init.headers).get('Range') }));
  expect(steps.slice(0, 4).map((x) => x.path)).toEqual(['/iv/api/site/7/storage/download/prefix/signed/url', '/iv/api/site/7/affine_ref_sys/9', '/base/7/pre/fix/cloud/metadata.json', '/base/7/pre/fix/cloud_attributes/visibility/metadata.json']);
  const rest = steps.slice(4);
  expect(rest.filter((x) => x.method === 'GET').map((x) => [x.path, x.range])).toEqual([
    ['/base/7/pre/fix/cloud/hierarchy.bin', 'bytes=0-21'],
    ['/base/7/pre/fix/cloud_attributes/visibility/hierarchy.bin', 'bytes=0-43'],
  ]);
  expect(rest.filter((x) => x.method === 'HEAD').map((x) => x.path).sort()).toEqual(['/base/7/pre/fix/cloud/hierarchy.bin', '/base/7/pre/fix/cloud/octree.bin', '/base/7/pre/fix/cloud_attributes/visibility/hierarchy.bin', '/base/7/pre/fix/cloud_attributes/visibility/octree.bin']);
  expect(rest).toHaveLength(6);
  expect(Object.keys(opened).sort()).toEqual(['contentBox', 'matrix', 'metadata', 'visibility']);
  expect(opened.visibility).toEqual({ firstChunkSize: 44 });
  await tick();
  const version = mc.writes.find((w) => w.key.includes('|hierarchy|0|'))!.key.split('|')[4]!;
  const text = JSON.stringify(opened);
  expect(text).not.toMatch(/https?:\/\//);
  expect(text).not.toContain(version);
});

describe('UT-62 site_transform は 12 項目を行優先で返し、取れなければ失敗にする', () => {
  const ALL = { r11: 1, r12: 2, r13: 3, tx: 4, r21: 5, r22: 6, r23: 7, ty: 8, r31: 9, r32: 10, r33: 11, tz: 12 };
  it('a. 12 項目がすべて別の値', async () => {
    const m = siteFixture({ affine_ref_sys: () => json({ site_transform: ALL }) });
    await m.session.listDatasets();
    const opened = await m.session.openDataset(1);
    const call = callsTo(m.f, 'affine_ref_sys')[0]!;
    expect(call.init.method ?? 'GET').toBe('GET');
    expect(call.url).toBe('https://x.example/iv/api/site/7/affine_ref_sys/9?include_site_transform=true');
    expect(opened.matrix).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });
  it.each<[string, Route, string]>([
    ['b. 1 項目が欠ける', () => json({ site_transform: { ...ALL, tz: undefined } }), 'invalid'],
    ['c. 1 項目が文字列', () => json({ site_transform: { ...ALL, r22: '6' } }), 'invalid'],
    ['d. 1 項目が null', () => json({ site_transform: { ...ALL, tx: null } }), 'invalid'],
    ['e. API が 404', () => status(404), 'notFound'],
  ])('%s は失敗で metadata を読まない', async (_n, route, kind) => {
    const m = siteFixture({ affine_ref_sys: route });
    await m.session.listDatasets();
    await expect(m.session.openDataset(1)).rejects.toMatchObject({ kind });
    expect(callsTo(m.f, 'metadata.json')).toHaveLength(0);
  });
});

describe('UT-65 可視性の metadata は 404 でだけ無しと判定し、他の失敗はデータセットの失敗にする', () => {
  const open = async (route: Route) => {
    const m = siteFixture({ 'visibility/metadata.json': route });
    await m.session.listDatasets();
    return { m, result: await m.session.openDataset(1).then((v) => ({ ok: true as const, v }), (e: unknown) => ({ ok: false as const, e })) };
  };
  const noDirect = (m: ReturnType<typeof siteFixture>): void => expect(m.f.calls.some((c) => c.url.includes('/data/'))).toBe(false);
  it('a. 200 は visibility に値がある', async () => {
    const { m, result } = await open(() => json(VISIBILITY_META));
    expect(result).toMatchObject({ ok: true, v: { visibility: { firstChunkSize: 44 } } });
    noDirect(m);
  });
  it('b. 404 は visibility が null で成功する', async () => {
    const { m, result } = await open(() => status(404));
    expect(result).toMatchObject({ ok: true, v: { visibility: null } });
    noDirect(m);
  });
  it.each<[string, Route, string]>([
    ['c. 再発行の後も 403', () => status(403), 'forbidden'],
    ['d. 500', () => status(500), 'server'],
    ['e. fetch の拒否', () => Promise.reject(new Error('fetch failed')), 'network'],
  ])('%s は失敗', async (_n, route, kind) => {
    const { m, result } = await open(route);
    expect(result).toMatchObject({ ok: false, e: { kind } });
    noDirect(m);
  });
});

it('UT-67 cloud:cancel は渡した requestId の取得だけを切る', async () => {
  const { route, held } = holdRoute();
  const m = await backendFixture({ 'cloud/hierarchy.bin': rootOr(route) });
  const handle = await m.openSite();
  await m.call(CHANNELS.datasetOpen, handle, 1);
  const reads = [1, 2, 3].map((id) => m.call(CHANNELS.cloudReadHierarchy, readRequest({ handle, requestId: id, offset: 100 })));
  await tick();
  expect(held).toHaveLength(3);
  expect(await m.call(CHANNELS.cloudCancel, [1, 2])).toEqual({ ok: true, value: undefined });
  expect(held.map((h) => h.call.init.signal?.aborted)).toEqual([true, true, false]);
  expect(await reads[0]).toMatchObject({ ok: false, error: { kind: 'aborted' } });
  expect(await reads[1]).toMatchObject({ ok: false, error: { kind: 'aborted' } });
  held[2]!.resolve(partialResponse(new Uint8Array(22), 100));
  expect(await reads[2]).toMatchObject({ ok: true });
  expect(await m.call(CHANNELS.cloudCancel, [999, 3])).toEqual({ ok: true, value: undefined });
});

it('UT-68 site:close で親が切れて全部止まり、保持と許可を捨てる', async () => {
  const m = await backendFixture({ 'cloud/octree.bin': hang });
  const handle = await m.openSite();
  await m.call(CHANNELS.datasetOpen, handle, 1);
  expect(isAllowed(m.allowlist, SIGNED)).toBe(true);
  const reads = Array.from({ length: 33 }, (_, i) => m.call(CHANNELS.cloudReadNode, { ...readRequest({ handle, requestId: i + 1 }), expectedBytes: 18 }));
  await tick();
  const started = callsTo(m.f, 'cloud/octree.bin').length;
  expect(started).toBe(32);
  expect(await m.call(CHANNELS.siteClose)).toMatchObject({ ok: true });
  for (const r of await Promise.all(reads)) expect(r).toMatchObject({ ok: false, error: { kind: 'aborted' } });
  const count = m.f.calls.length;
  expect(await m.call(CHANNELS.cloudReadNode, { ...readRequest({ handle, requestId: 50 }), expectedBytes: 18 })).toMatchObject({ ok: false, error: { kind: 'aborted' } });
  expect(await m.call(CHANNELS.datasetOpen, handle, 1)).toMatchObject({ ok: false, error: { kind: 'aborted' } });
  expect(m.f.calls.length).toBe(count);
  expect(isAllowed(m.allowlist, SIGNED)).toBe(false);
  const next = await m.openSite(8);
  expect(await m.call(CHANNELS.datasetOpen, next, 1)).toMatchObject({ ok: true });
  expect(callsTo(m.f, 'signed/url')).toHaveLength(2);
  expect(callsTo(m.f, 'cloud/metadata.json')).toHaveLength(2);
});

it('UT-69 site:open は前のサイトを閉じ、handle を使い回さない', async () => {
  const m = await backendFixture({ 'cloud/hierarchy.bin': rootOr(hang) });
  const a1 = await m.openSite(7);
  await m.call(CHANNELS.datasetOpen, a1, 1);
  const running = m.call(CHANNELS.cloudReadHierarchy, readRequest({ handle: a1, offset: 100 }));
  await tick();
  const b = await m.openSite(8);
  expect(await running).toMatchObject({ ok: false, error: { kind: 'aborted' } });
  expect(await m.call(CHANNELS.cloudReadHierarchy, readRequest({ handle: a1, requestId: 2 }))).toMatchObject({ ok: false, error: { kind: 'aborted' } });
  const a2 = await m.openSite(7);
  expect(new Set([a1, b, a2]).size).toBe(3);
  expect(await m.call(CHANNELS.cloudReadHierarchy, readRequest({ handle: a1, requestId: 3 }))).toMatchObject({ ok: false, error: { kind: 'aborted' } });
});

describe('UT-70 開いていないデータセットと重なる requestId を受けない', () => {
  const rejected = { ok: false, error: { kind: 'invalidArgument' } };
  it('a. dataset:open していない datasetId', async () => {
    const m = await backendFixture();
    const handle = await m.openSite();
    const count = m.f.calls.length;
    expect(await m.call(CHANNELS.cloudReadNode, { ...readRequest({ handle, datasetId: 2 }), expectedBytes: 18 })).toMatchObject(rejected);
    expect(m.f.calls.length).toBe(count);
  });
  it('b. 未完了の requestId は拒み、c. 完了済みの requestId は受ける', async () => {
    const { route, held } = holdRoute();
    const m = await backendFixture({ 'cloud/hierarchy.bin': rootOr(route) });
    const handle = await m.openSite();
    await m.call(CHANNELS.datasetOpen, handle, 1);
    const first = m.call(CHANNELS.cloudReadHierarchy, readRequest({ handle, requestId: 5, offset: 100 }));
    await tick();
    const count = m.f.calls.length;
    expect(await m.call(CHANNELS.cloudReadHierarchy, readRequest({ handle, requestId: 5, offset: 100 }))).toMatchObject(rejected);
    expect(m.f.calls.length).toBe(count);
    held[0]!.resolve(partialResponse(new Uint8Array(22), 100));
    expect(await first).toMatchObject({ ok: true });
    const again = m.call(CHANNELS.cloudReadHierarchy, readRequest({ handle, requestId: 5, offset: 100 }));
    await tick();
    expect(held).toHaveLength(2);
    held[1]!.resolve(partialResponse(new Uint8Array(22), 100));
    expect(await again).toMatchObject({ ok: true });
  });
  it('d. streamable が偽のデータセットで dataset:open', async () => {
    const m = await backendFixture();
    const handle = await m.openSite();
    const count = m.f.calls.length;
    expect(await m.call(CHANNELS.datasetOpen, handle, 3)).toMatchObject(rejected);
    expect(m.f.calls.length).toBe(count);
  });
  it('e. 一覧に無い siteId で site:open', async () => {
    const m = await backendFixture();
    const count = m.f.calls.length;
    expect(await m.call(CHANNELS.siteOpen, 999)).toMatchObject(rejected);
    expect(m.f.calls.length).toBe(count);
  });
});

it('UT-71 SiteSession の結果にトークンと署名付き URL が現れない', async () => {
  const MARK = 'SECRETMARK';
  const compressed = brotliCompressSync(new Uint8Array(18));
  let mode: 'ok' | 'fail403' | 'fail404' | 'failTls' | 'fail200' = 'ok';
  const data = (good: () => Response): Route => () => {
    if (mode === 'fail403') return status(403);
    if (mode === 'fail404') return status(404);
    if (mode === 'failTls') return Promise.reject(new Error(`net::ERR_CERT_INVALID https://cdn.example/?sig=${MARK}`));
    if (mode === 'fail200') return new Response(MARK);
    return good();
  };
  let datasetsFail = false;
  let issueFail = false;
  const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => undefined));
  try {
    const m = await backendFixture({
      '/datasets': () => (datasetsFail ? new Response(MARK, { status: 500 }) : json(DATASETS)),
      'signed/url': () => (issueFail ? new Response(MARK, { status: 500 }) : json({ url: `https://cdn.example/${MARK}?sig=${MARK}`, expires_at_millis: 9e15 })),
      '/api/auth/refresh_access_token': () => json({ access_token: MARK }),
      'cloud/hierarchy.bin': data(() => partialResponse(new Uint8Array(22), 0)),
      'cloud/octree.bin': data(() => partialResponse(compressed, 0)),
    });
    const results: unknown[] = [];
    const opened = await m.call(CHANNELS.siteOpen, 7);
    results.push(opened);
    const handle = (opened as { value: { handle: number } }).value.handle;
    results.push(await m.call(CHANNELS.datasetOpen, handle, 1));
    let id = 1;
    const reads = async (): Promise<void> => {
      results.push(await m.call(CHANNELS.cloudReadHierarchy, readRequest({ handle, requestId: id++ })));
      results.push(await m.call(CHANNELS.cloudReadNode, { ...readRequest({ handle, requestId: id++, size: compressed.length }), expectedBytes: 18 }));
    };
    await reads();
    expect(results.slice(-2)).toMatchObject([{ ok: true }, { ok: true }]);
    for (const failure of ['fail403', 'fail404', 'failTls', 'fail200'] as const) {
      mode = failure;
      await reads();
      expect(results.slice(-2)).toMatchObject([{ ok: false }, { ok: false }]);
    }
    issueFail = true;
    const second = await m.openSite(8);
    results.push(await m.call(CHANNELS.datasetOpen, second, 1));
    datasetsFail = true;
    results.push(await m.call(CHANNELS.siteOpen, 7));
    expect(results.slice(-2)).toMatchObject([{ ok: false }, { ok: false }]);
    const text = JSON.stringify(results, (_k, v: unknown) => (v instanceof Uint8Array ? 'binary' : v));
    expect(text).not.toContain(MARK);
    expect(text).not.toMatch(/https?:\/\//);
    expect(text).not.toContain('opaque');
    expect(JSON.stringify(spies.flatMap((s) => s.mock.calls))).not.toContain(MARK);
  } finally {
    vi.restoreAllMocks();
  }
});

describe('UT-72 version.json の版を数値で比べ、11.9.5 より古ければ全データセットを表示できないにする', () => {
  it.each([
    ['12.1.6', false],
    ['11.9.5', false],
    ['11.9.4', true],
    ['11.10.0', false],
    ['9.99.99', true],
    ['12.1.6-rc1', false],
    ['12.1.6.7', false],
  ])('%s', async (version, old) => {
    const m = await backendFixture({ 'version.json': () => json({ version }) });
    const r = (await m.call(CHANNELS.siteOpen, 7)) as { value: { datasets: { id: number; streamable: boolean; reason?: string }[] } };
    if (old) {
      expect(r.value.datasets).toHaveLength(3);
      for (const d of r.value.datasets) expect(d).toMatchObject({ streamable: false, reason: 'oldVersion' });
    } else {
      expect(r.value.datasets.filter((d) => d.streamable).map((d) => d.id)).toEqual([1, 2]);
      expect(r.value.datasets.some((d) => d.reason === 'oldVersion')).toBe(false);
    }
  });
});

describe('UT-73 version.json を読めなければ判定を飛ばして次の site:open で読み直す', () => {
  it.each<[string, Route]>([
    ['a. fetch の拒否', () => Promise.reject(new Error('fetch failed'))],
    ['b. 404', () => status(404)],
    ['c. JSON でない', () => new Response('<html>')],
    ['d. version が無い', () => json({})],
    ['e. version が数値', () => json({ version: 12 })],
    ['f. version が v12', () => json({ version: 'v12' })],
  ])('%s', async (_n, route) => {
    const m = await backendFixture({ 'version.json': route });
    for (const site of [7, 8]) {
      const r = (await m.call(CHANNELS.siteOpen, site)) as { ok: boolean; value: { handle: number; datasets: { reason?: string }[] } };
      expect(r.ok).toBe(true);
      expect(Object.keys(r.value).sort()).toEqual(['capabilities', 'datasets', 'handle', 'recordKey']);
      expect(r.value.datasets.some((d) => d.reason === 'oldVersion')).toBe(false);
    }
    expect(callsTo(m.f, 'version.json')).toHaveLength(2);
  });
});

it('UT-74 読めた版はインスタンスごとにメモリへ持つ', async () => {
  const A = 'https://a.example/iv';
  const B = 'https://b.example/iv';
  const m = await backendFixture({}, [A, B]);
  await m.openSite(7);
  await m.openSite(7);
  const of = (url: string) => callsTo(m.f, 'version.json').filter((c) => c.url.startsWith(url));
  expect(of(A)).toHaveLength(1);
  expect(of(B)).toHaveLength(0);
  await m.select(B);
  await m.openSite(7);
  expect(of(A)).toHaveLength(1);
  expect(of(B)).toHaveLength(1);
  for (const c of callsTo(m.f, 'version.json')) expect(bearer(c)).toBeNull();
});

it('UT-75 dataset:open はメインで実行 4 本・待ち行列 256 本で、超えたら busy', async () => {
  const m = await backendFixture({
    '/datasets': () => json(Array.from({ length: 261 }, (_, i) => ({ id: i + 1, name: `n${i}`, storage_prefix: `p${i}`, point_cloud_type: 'POTREE2', reference_system_id: 9 }))),
    'signed/url': hang,
  });
  const handle = await m.openSite();
  const opens = Array.from({ length: 261 }, (_, i) => m.call(CHANNELS.datasetOpen, handle, i + 1));
  expect(await opens[260]).toMatchObject({ ok: false, error: { kind: 'busy' } });
  await tick();
  expect(callsTo(m.f, 'signed/url')).toHaveLength(4);
  await m.call(CHANNELS.siteClose);
  const rest = await Promise.all(opens.slice(0, 260));
  for (const r of rest) expect(r).toMatchObject({ ok: false, error: { kind: 'aborted' } });
  expect(callsTo(m.f, 'signed/url')).toHaveLength(4);
});

describe('UT-76 metadata は 16 MiB を超えたら読まない', () => {
  const LIMIT = 16 * 1024 * 1024;
  const sized = (bytes: number): string => {
    const head = JSON.stringify({ ...REAL_META, pad: '' });
    return `${head.slice(0, -2)}${'x'.repeat(bytes - head.length)}"}`;
  };
  const open = async (bytes: number, declare: boolean) => {
    const text = sized(bytes);
    const m = siteFixture({ 'cloud/metadata.json': () => new Response(text, declare ? { headers: { 'Content-Length': String(bytes) } } : {}) });
    await m.session.listDatasets();
    return m.session.openDataset(1);
  };
  it('16 MiB ちょうどは読める(Content-Length の有無によらない)', async () => {
    expect(sized(LIMIT)).toHaveLength(LIMIT);
    await expect(open(LIMIT, true)).resolves.toMatchObject({ metadata: { firstChunkSize: 22 } });
    await expect(open(LIMIT, false)).resolves.toMatchObject({ metadata: { firstChunkSize: 22 } });
  });
  it('16 MiB + 1 は Content-Length があれば invalid', async () => {
    await expect(open(LIMIT + 1, true)).rejects.toMatchObject({ kind: 'invalid' });
  });
  it('16 MiB + 1 は Content-Length が無くても invalid', async () => {
    await expect(open(LIMIT + 1, false)).rejects.toMatchObject({ kind: 'invalid' });
  });
});

describe('UT-W20 発行の失敗はキャッシュも実行中の控えも残さない', () => {
  it.each<[string, () => Response | Promise<Response>, string]>([
    ['a. 500', () => status(500), 'server'],
    ['b. fetch の拒否', () => Promise.reject(new Error('fetch failed')), 'network'],
    ['c. expires_at_millis の無い 200', () => json({ url: SIGNED }), 'invalid'],
  ])('%s', async (_n, fail, kind) => {
    let n = 0;
    const m = siteFixture({ 'signed/url': () => (n++ === 0 ? fail() : json({ url: SIGNED, expires_at_millis: m.now() + SIGNED_LIFETIME_MS })) });
    await m.session.listDatasets();
    await expect(m.session.openDataset(1)).rejects.toMatchObject({ kind });
    expect(n).toBe(1);
    await expect(m.session.openDataset(1)).resolves.toBeTruthy();
    expect(n).toBe(2);
  });
});

it('UT-W21 閉じた後に届いた発行の結果を置かない', async () => {
  const issue = deferred<Response>();
  const m = siteFixture({ 'signed/url': () => issue.promise });
  await m.session.listDatasets();
  const opening = m.session.openDataset(1);
  await tick();
  m.session.close();
  issue.resolve(json({ url: SIGNED, expires_at_millis: 9e15 }));
  await expect(opening).rejects.toMatchObject({ kind: 'aborted' });
  await tick();
  expect(callsTo(m.f, 'metadata.json')).toHaveLength(0);
  expect(isAllowed(m.allowlist, SIGNED)).toBe(false);
});

describe('UT-W22 発行の期限の値の全分岐', () => {
  it.each<[string, Record<string, unknown>]>([
    ['expires_at_millis が数値でない', { url: SIGNED, expires_at_millis: '9' }],
    ['url が文字列でない', { url: 1, expires_at_millis: 9e15 }],
    ['url が空', { url: '', expires_at_millis: 9e15 }],
  ])('%s は invalid でキャッシュしない', async (_n, body) => {
    const m = siteFixture({ 'signed/url': () => json(body) });
    await m.session.listDatasets();
    await expect(m.session.openDataset(1)).rejects.toMatchObject({ kind: 'invalid' });
    await expect(m.session.openDataset(1)).rejects.toMatchObject({ kind: 'invalid' });
    expect(callsTo(m.f, 'signed/url')).toHaveLength(2);
  });
});

describe('UT-77 データセットの実データの箱を読み、読めなければ metadata の箱へ退避する', () => {
  it('parseContentBox は正常な箱を返し、形違いと裏返りは null', () => {
    expect(parseContentBox([0, 1, 2], [3, 4, 5])).toEqual({ min: [0, 1, 2], max: [3, 4, 5] });
    expect(parseContentBox([1, 1, 1], [1, 1, 1])).toEqual({ min: [1, 1, 1], max: [1, 1, 1] });
    for (const [min, max] of [[undefined, [1, 1, 1]], [[0, 0, 0], undefined], [[0, 0], [1, 1, 1]], [[0, 0, 0, 0], [1, 1, 1]], [[0, 0, '0'], [1, 1, 1]], [[0, 0, Number.NaN], [1, 1, 1]], [[0, 2, 0], [1, 1, 1]]] as const) {
      expect(parseContentBox(min, max)).toBeNull();
    }
  });

  it.each([
    ['箱がある', { bounding_box_min: [1, 2, 3], bounding_box_max: [4, 5, 6] }, { min: [1, 2, 3], max: [4, 5, 6] }],
    ['箱が無い', {}, REAL_META.boundingBox],
    ['箱が裏返り', { bounding_box_min: [4, 5, 6], bounding_box_max: [1, 2, 3] }, REAL_META.boundingBox],
  ])('dataset:open の contentBox(%s)', async (_n, box, expected) => {
    const m = siteFixture({ '/datasets': () => json([{ id: 1, name: 'n1', storage_prefix: 'pre/fix', point_cloud_type: 'POTREE2', reference_system_id: 9, ...box }]) });
    await m.session.listDatasets();
    const opened = await m.session.openDataset(1);
    expect(opened.contentBox).toEqual(expected);
    expect(opened.metadata.boundingBox).toEqual(REAL_META.boundingBox);
  });
});

// ---- キャッシュの経路・PinSource・キャッシュの読み(詳細設計 §8.2.3・§8.6・§8.10) ----

const tmpDir = useTmp();
const NODE_RAW = new Uint8Array(72).fill(5);
const NODE_Z = brotliCompressSync(NODE_RAW);
const NODE_SIZE = NODE_Z.length;
const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
const enc = (v: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(v));
const isHead = (c: Call): boolean => c.init.method === 'HEAD';
const rangeOfCall = (c: Call): string | null => new Headers(c.init.headers).get('Range');
/** octree.bin(位置 100・300・500・700 にノード)。HEAD は大きさと ETag、Range は中身。 */
function octree(etag: string | null = '"o1"'): Route {
  const body = new Uint8Array(1000);
  for (const at of [100, 300, 500, 700]) body.set(NODE_Z, at);
  return fileBody(body, etag);
}
function fileBody(body: Uint8Array, etag: string | null): Route {
  const tag: Record<string, string> = etag === null ? {} : { ETag: etag };
  return (c) => {
    if (isHead(c)) return new Response(null, { status: 200, headers: { 'Content-Length': String(body.length), ...tag } });
    const m = /^bytes=(\d+)-(\d+)$/.exec(rangeOfCall(c) ?? '');
    if (m === null) return new Response(body as BodyInit, { status: 200, headers: tag });
    return new Response(body.slice(Number(m[1]), Number(m[2]) + 1) as BodyInit, { status: 206, headers: { 'Content-Range': `bytes ${m[1]}-${m[2]}/${body.length}`, ...tag } });
  };
}
const CACHE_ROUTES = (): Record<string, Route> => ({ 'cloud/hierarchy.bin': fileRoute(200, '"h1"'), 'cloud/octree.bin': octree() });
const VIS_ROUTES = (): Record<string, Route> => ({ 'visibility/metadata.json': () => json(VISIBILITY_META), 'visibility/hierarchy.bin': fileRoute(200, '"vh"'), 'visibility/octree.bin': fileRoute(200, '"vo"') });
const nodeReq = (over: Partial<CloudReadRequest> = {}) => ({ ...readRequest({ offset: 100, size: NODE_SIZE, ...over }), expectedBytes: 72 });
/** 版を求める経路(cacheRoutes)と偽の DiskCache で一覧を読んだ状態。 */
async function cached(routes: Readonly<Record<string, Route>> = {}, options: SiteFixtureOptions = {}) {
  const mc = memoryCache();
  const m = siteFixture({ ...CACHE_ROUTES(), ...routes }, { cacheRoutes: true, instanceId: 'i1', cache: mc.cache, ...options });
  await m.session.listDatasets();
  return { m, mc };
}
/** 書き込みの列が根の塊を書いた鍵から版を読む。 */
const versionIn = (keys: Iterable<string>): string | undefined => [...keys].find((k) => k.includes('|hierarchy|0|'))?.split('|')[4];
const nodeKey = (version: string, offset = 100, datasetId = 1, siteId = 7, instanceId = 'i1') => cloudKey({ instanceId, siteId, datasetId, version, layer: 'cloud', file: 'octree', offset, size: NODE_SIZE });
const octreeGets = (f: { readonly calls: readonly Call[] }): Call[] => callsTo(f, 'octree.bin').filter((c) => !isHead(c) && rangeOfCall(c) !== 'bytes=0-0');
/** m の client と許可を使い回した別の SiteSession。 */
function sessionLike(m: ReturnType<typeof siteFixture>, deps: Partial<SiteSessionDeps> & { handle: number }): SiteSession {
  return new SiteSession({ client: m.client, allowlist: m.allowlist, gate: m.gate, openGate: new ReadGate(4, Number.POSITIVE_INFINITY), resolveHost: async () => ['8.8.8.8'], siteId: 7, now: m.now, sleep: async () => undefined, ...deps });
}

describe('UT-490 probe は HEAD を使い、拒まれたら Range 0-0 の GET の全長へ切り替える', () => {
  const ranged: Route = (c) => new Response(new Uint8Array(1) as BodyInit, { status: 206, headers: { 'Content-Range': 'bytes 0-0/1234', ETag: '"e"' } });
  const head = (answer: () => Response): Route => (c) => (isHead(c) ? answer() : ranged(c));
  it.each<[string, () => Response]>([
    ['a. 200 で Content-Length 1234', () => new Response(null, { status: 200, headers: { 'Content-Length': '1234', ETag: '"e"' } })],
    ['b. 403', () => status(403)],
    ['c. 405', () => status(405)],
    ['d. 501', () => status(501)],
    ['e. 200 で Content-Length 無し', () => new Response(null, { status: 200, headers: { ETag: '"e"' } })],
  ])('%s', async (name, answer) => {
    const { m } = await cached({ 'cloud/octree.bin': head(answer), 'cloud/hierarchy.bin': head(answer) });
    expect(await m.session.probe(1, { layer: 'cloud', file: 'octree' })).toEqual({ size: 1234, etag: '"e"' });
    const gets = callsTo(m.f, 'octree.bin').filter((c) => !isHead(c));
    if (name.startsWith('a')) expect(gets).toHaveLength(0);
    else {
      expect(gets.map(rangeOfCall)).toEqual(['bytes=0-0']);
      expect(gets[0]!.init.signal?.aborted).toBe(true);
      // 一度拒まれたらこのセッションでは HEAD を試さない。
      const heads = m.f.calls.filter(isHead).length;
      expect(await m.session.probe(1, { layer: 'cloud', file: 'hierarchy' })).toEqual({ size: 1234, etag: '"e"' });
      expect(m.f.calls.filter(isHead)).toHaveLength(heads);
    }
    for (const c of [...callsTo(m.f, 'octree.bin'), ...callsTo(m.f, 'hierarchy.bin')]) expect(bearer(c)).toBeNull();
  });
});

describe('UT-W203 probe と版の分岐', () => {
  it('a. HEAD が 200 で ETag 無しでも版を求める', async () => {
    const { m, mc } = await cached({ 'cloud/hierarchy.bin': fileRoute(200, null), 'cloud/octree.bin': octree(null) });
    await m.session.openDataset(1);
    await tick();
    expect(versionIn(mc.writes.map((w) => w.key))).toMatch(/^[0-9a-f]{64}$/);
  });
  it.each<[string, Route]>([
    ['b. 代わりの GET が 200', (c) => (isHead(c) ? status(403) : rangeOfCall(c) === 'bytes=0-0' ? new Response(new Uint8Array(1000) as BodyInit, { status: 200 }) : fileRoute(200)(c))],
    ['c. 代わりの GET の Content-Range が bytes 0-0/*', (c) => (isHead(c) ? status(405) : rangeOfCall(c) === 'bytes=0-0' ? new Response(new Uint8Array(1) as BodyInit, { status: 206, headers: { 'Content-Range': 'bytes 0-0/*' } }) : fileRoute(200)(c))],
  ])('%s は版が null で dataset:open は成功する', async (name, route) => {
    const { m, mc } = await cached({ 'cloud/hierarchy.bin': route });
    await expect(m.session.openDataset(1)).resolves.toMatchObject({ visibility: null });
    await tick();
    expect(mc.writes).toEqual([]);
    if (name.startsWith('b')) expect(callsTo(m.f, 'hierarchy.bin').find((c) => rangeOfCall(c) === 'bytes=0-0')!.init.signal?.aborted).toBe(true);
  });
  it('d. 可視性の無いデータセットは可視性の分を無しにして版を求める', async () => {
    const { m, mc } = await cached();
    await m.session.openDataset(1);
    await tick();
    expect(versionIn(mc.writes.map((w) => w.key))).toMatch(/^[0-9a-f]{64}$/);
    expect(m.f.calls.filter((c) => c.url.includes('visibility/') && c.url.includes('.bin'))).toEqual([]);
  });
});

describe('UT-491 PinSource の取得は一時ファイルへ流して長さと SHA-256 を求め、.nvr は 206 だけを受ける', () => {
  const nvr = Uint8Array.from({ length: 100 }, (_, i) => (i * 7) & 0xff);
  const disk = async () => {
    const d = await DiskCache.open({ dir: join(tmpDir(), 'cloud'), kind: 'cloud' });
    await d.setLimit(1e9);
    return d;
  };
  it('a. ノードの範囲と b. 大きさ 100 の .nvr を 206 で', async () => {
    const { m } = await cached({ 'pano/1.nvr': fileBody(nvr, '"n1"') });
    const d = await disk();
    const key = nodeKey('v');
    const writer = await d.beginWrite(key, null);
    const got = await m.session.fetchTo(1, { layer: 'cloud', file: 'octree' }, 100, NODE_SIZE, writer, new AbortController().signal);
    expect(got).toMatchObject({ length: NODE_SIZE, sha256: sha(NODE_Z) });
    await writer.commit(got);
    expect(Buffer.from((await d.get(key))!).equals(NODE_Z)).toBe(true);
    const panoKey = cloudKey({ instanceId: 'i1', siteId: 7, datasetId: 1, version: 'nvr', layer: 'cloud', file: 'octree', offset: 0, size: 100 });
    const w2 = await d.beginWrite(panoKey, null);
    const nv = await m.session.fetchTo(1, { storagePath: '7/pre/fix/pano/1.nvr' }, 0, 100, w2, new AbortController().signal);
    expect(nv).toEqual({ length: 100, sha256: sha(nvr), etag: '"n1"', total: 100 });
    expect(rangeOfCall(callsTo(m.f, 'pano/1.nvr').at(-1)!)).toBe('bytes=0-99');
    expect(callsTo(m.f, 'pano/1.nvr').at(-1)!.url).toContain('/base/7/pre/fix/pano/1.nvr');
    await w2.commit(nv);
    expect(Buffer.from((await d.get(panoKey))!).equals(nvr)).toBe(true);
  });
  it('c. 同じ .nvr を 200 で取ると invalid で書かない', async () => {
    const { m } = await cached({ 'pano/1.nvr': () => new Response(nvr as BodyInit, { status: 200 }) });
    const d = await disk();
    const key = nodeKey('c');
    const writer = await d.beginWrite(key, null);
    await expect(m.session.fetchTo(1, { storagePath: '7/pre/fix/pano/1.nvr' }, 0, 100, writer, new AbortController().signal)).rejects.toMatchObject({ kind: 'invalid' });
    await writer.abort();
    expect(d.has(key.text)).toBe(false);
  });
});

describe('UT-492 listImages は id・データセット・storage_file_path だけを返す', () => {
  it('余分な項目と目印を落とす', async () => {
    const { m } = await cached({ '/images': () => json([{ id: 1, dataset_id: 1, storage_file_path: '7/pre/fix/pano/1.nvr', file_path: '1.nvr', hidden: false, secret: 'MARK' }, { id: 2, dataset_id: 2, storage_file_path: '7/p/pano/2.nvr', extra: { MARK: 1 } }]) });
    expect(await m.session.listImages()).toEqual([
      { id: 1, datasetId: 1, storagePath: '7/pre/fix/pano/1.nvr' },
      { id: 2, datasetId: 2, storagePath: '7/p/pano/2.nvr' },
    ]);
    const call = callsTo(m.f, '/images')[0]!;
    expect(call.url).toBe('https://x.example/iv/api/site/7/images');
    expect(call.init.method ?? 'GET').toBe('GET');
    expect(bearer(call)).toBe('Bearer opaque');
  });
});

describe('UT-493 dataset:open は版が求まると、そのデータセットの別の版の PIN していない記録を消す', () => {
  it('版 1 の PIN していない記録だけを消し、版 2 のキーで書く', async () => {
    const d = await DiskCache.open({ dir: join(tmpDir(), 'cloud'), kind: 'cloud', hasPin: () => true });
    await d.setLimit(1e9);
    const write = async (key: ReturnType<typeof nodeKey>, pin: string | null) => {
      const w = await d.beginWrite(key, pin);
      await w.write(NODE_Z);
      await w.commit({ length: NODE_SIZE, sha256: sha(NODE_Z) });
    };
    const oldA = nodeKey('v1', 100);
    const pinnedA = nodeKey('v1', 300);
    const otherB = nodeKey('v1', 100, 2);
    await write(oldA, null);
    await write(pinnedA, 'P');
    await write(otherB, null);
    const m = siteFixture(CACHE_ROUTES(), { cacheRoutes: true, instanceId: 'i1', cache: d });
    await m.session.listDatasets();
    await m.session.openDataset(1);
    await vi.waitFor(() => expect(d.has(oldA.text)).toBe(false));
    expect(d.has(pinnedA.text)).toBe(true);
    expect(d.has(otherB.text)).toBe(true);
    await m.session.readNode(nodeReq({ offset: 500, requestId: 2 }));
    // 同じ応答から求めた版(版 2)のキーで根の塊とノードを書く。
    const probe = await cached();
    await probe.m.session.openDataset(1);
    await tick();
    const v2 = versionIn(probe.mc.writes.map((w) => w.key))!;
    expect(v2).not.toBe('v1');
    const root = cloudKey({ instanceId: 'i1', siteId: 7, datasetId: 1, version: v2, layer: 'cloud', file: 'hierarchy', offset: 0, size: 22 });
    await vi.waitFor(() => expect([d.has(root.text), d.has(nodeKey(v2, 500).text)]).toEqual([true, true]));
  });
});

describe('UT-494 根の塊はメインが先に読み、レンダラの最初の要求へ 1 回だけ通信せずに返す', () => {
  it('両層の根の塊の HTTP は dataset:open の中の 1 本ずつ', async () => {
    const { m, mc } = await cached(VIS_ROUTES());
    await m.session.openDataset(1);
    const roots = () => [callsTo(m.f, 'cloud/hierarchy.bin'), callsTo(m.f, 'visibility/hierarchy.bin')].map((cs) => cs.filter((c) => /^bytes=0-(21|43)$/.test(rangeOfCall(c) ?? '')).length);
    expect(roots()).toEqual([1, 1]);
    const first = await m.session.readHierarchy(readRequest({ requestId: 1 }));
    const vis = await m.session.readHierarchy(readRequest({ layer: 'visibility', size: 44, requestId: 2 }));
    expect(Buffer.from(first).equals(Buffer.from(Uint8Array.from({ length: 22 }, (_, i) => i)))).toBe(true);
    expect(vis).toHaveLength(44);
    expect(mc.reads).toEqual([]);
    await tick();
    expect(mc.writes.filter((w) => w.key.includes('|hierarchy|0|'))).toHaveLength(2);
    const again = await m.session.readHierarchy(readRequest({ requestId: 3 }));
    const visAgain = await m.session.readHierarchy(readRequest({ layer: 'visibility', size: 44, requestId: 4 }));
    expect(Buffer.from(again).equals(Buffer.from(first))).toBe(true);
    expect(visAgain).toHaveLength(44);
    expect(mc.reads.filter((k) => k.includes('|hierarchy|0|'))).toHaveLength(2);
    expect(roots()).toEqual([1, 1]);
  });
});

describe('UT-495 記録があれば通信せずに返し、同じ門の予約で数える', () => {
  it('ノードと proxy の塊は 2 回目を記録から返し、読みの間も門の予約に数える', async () => {
    const { m, mc } = await cached();
    await m.session.openDataset(1);
    const first = await m.session.readNode(nodeReq({ requestId: 1 }));
    await tick();
    let release!: () => void;
    mc.state.holdGet = new Promise<void>((r) => (release = r));
    const second = m.session.readNode(nodeReq({ requestId: 2 }));
    await tick();
    expect(m.gate.inflightBytes).toBe(NODE_SIZE + 72);
    release();
    expect(Buffer.from(await second).equals(Buffer.from(first))).toBe(true);
    expect(Buffer.from(first).equals(Buffer.from(NODE_RAW))).toBe(true);
    expect(m.gate.inflightBytes).toBe(0);
    mc.state.holdGet = null;
    await m.session.readHierarchy(readRequest({ offset: 100, requestId: 3 }));
    await tick();
    await m.session.readHierarchy(readRequest({ offset: 100, requestId: 4 }));
    expect(octreeGets(m.f)).toHaveLength(1);
    expect(callsTo(m.f, 'cloud/hierarchy.bin').filter((c) => rangeOfCall(c) === 'bytes=100-121')).toHaveLength(1);
  });
  it('記録の lastUsed を更新する(実物の DiskCache)', async () => {
    let now = 1_000;
    const d = await DiskCache.open({ dir: join(tmpDir(), 'cloud'), kind: 'cloud', now: () => now });
    await d.setLimit(1e9);
    const m = siteFixture(CACHE_ROUTES(), { cacheRoutes: true, instanceId: 'i1', cache: d });
    await m.session.listDatasets();
    await m.session.openDataset(1);
    await m.session.readNode(nodeReq({ requestId: 1 }));
    const version = (await (async () => {
      const probe = await cached();
      await probe.m.session.openDataset(1);
      await tick();
      return versionIn(probe.mc.writes.map((w) => w.key))!;
    })());
    const key = nodeKey(version);
    await vi.waitFor(() => expect(d.has(key.text)).toBe(true));
    expect(d.entry(key.text)!.lastUsed).toBe(1_000);
    now = 9_000;
    await m.session.readNode(nodeReq({ requestId: 2 }));
    expect(d.entry(key.text)!.lastUsed).toBe(9_000);
    expect(octreeGets(m.f)).toHaveLength(1);
  });
});

describe('UT-496 記録が無ければ取得して返し、書き込みを待たない', () => {
  it('書き込みの完了を止めても解凍後の値が返り、圧縮のままを書く', async () => {
    const { m, mc } = await cached();
    await m.session.openDataset(1);
    await tick();
    const version = versionIn(mc.writes.map((w) => w.key))!;
    let release!: () => void;
    mc.state.holdPut = new Promise<void>((r) => (release = r));
    const out = await m.session.readNode(nodeReq());
    expect(Buffer.from(out).equals(Buffer.from(NODE_RAW))).toBe(true);
    expect(mc.writes.some((w) => w.key.includes('|octree|'))).toBe(false);
    release();
    await tick();
    const write = mc.writes.find((w) => w.key.includes('|octree|'))!;
    expect(write.key).toBe(`cloud|i1|7|1|${version}|cloud|octree|100|${NODE_SIZE}`);
    expect(Buffer.from(write.bytes).equals(NODE_Z)).toBe(true);
  });
});

describe('UT-497 壊れた記録・開けない記録・解凍に失敗する記録は消して取得し、PIN の記録なら PIN を中断にする', () => {
  const setup = async () => {
    const dir = join(tmpDir(), 'cloud');
    const missing: string[][] = [];
    const d = await DiskCache.open({ dir, kind: 'cloud', hasPin: () => true, onMissing: (ids) => void missing.push([...ids]) });
    await d.setLimit(1e9);
    const m = siteFixture(CACHE_ROUTES(), { cacheRoutes: true, instanceId: 'i1', cache: d });
    await m.session.listDatasets();
    await m.session.openDataset(1);
    const probe = await cached();
    await probe.m.session.openDataset(1);
    await tick();
    const key = nodeKey(versionIn(probe.mc.writes.map((w) => w.key))!);
    return { d, m, key, dir, missing };
  };
  const write = async (d: DiskCache, key: ReturnType<typeof nodeKey>, bytes: Uint8Array, pin: string | null = null) => {
    const w = await d.beginWrite(key, pin);
    await w.write(bytes);
    await w.commit({ length: bytes.length, sha256: sha(bytes) });
  };
  it.each<[string, (path: string) => void, Uint8Array]>([
    ['a. 長さの不一致', (p) => writeFileSync(p, NODE_Z.subarray(0, NODE_SIZE - 1)), NODE_Z],
    ['b. SHA-256 の不一致', (p) => writeFileSync(p, Buffer.from(NODE_Z).map((v, i) => (i === 0 ? v ^ 0xff : v))), NODE_Z],
    ['c. 開けない', (p) => rmSync(p), NODE_Z],
    ['d. 壊れた Brotli', () => undefined, new Uint8Array(NODE_SIZE).fill(0xff)],
  ])('%s', async (_n, damage, stored) => {
    const { d, m, key, dir } = await setup();
    await write(d, key, stored);
    damage(objectPath(dir, key.hash));
    const corrupt = d.stats.corrupt;
    const out = await m.session.readNode(nodeReq());
    expect(Buffer.from(out).equals(Buffer.from(NODE_RAW))).toBe(true);
    expect(octreeGets(m.f)).toHaveLength(1);
    expect(d.stats.corrupt).toBe(corrupt + 1);
  });
  it('e. a の記録が PIN に属すれば、その PIN の欠けとして知らせる', async () => {
    const { d, m, key, dir, missing } = await setup();
    await write(d, key, NODE_Z, 'P');
    writeFileSync(objectPath(dir, key.hash), NODE_Z.subarray(0, NODE_SIZE - 1));
    expect(Buffer.from(await m.session.readNode(nodeReq())).equals(Buffer.from(NODE_RAW))).toBe(true);
    expect(missing).toEqual([['P']]);
  });
});

describe('UT-498 版が null か、キャッシュが無効か、書き込みの停止中は該当する段を飛ばす', () => {
  const fail = (): Promise<Response> => Promise.reject(new TypeError('fetch failed'));
  it('a. probe が network で失敗すると版が null で、記録を読まず書かない', async () => {
    const probeFails = (inner: Route): Route => (c) => (isHead(c) || rangeOfCall(c) === 'bytes=0-0' ? fail() : inner(c));
    const { m, mc } = await cached({ 'cloud/hierarchy.bin': probeFails(fileRoute(200)), 'cloud/octree.bin': probeFails(octree()) });
    await expect(m.session.openDataset(1)).resolves.toMatchObject({ visibility: null });
    await m.session.readNode(nodeReq({ requestId: 1 }));
    await m.session.readNode(nodeReq({ requestId: 2 }));
    await tick();
    expect(octreeGets(m.f)).toHaveLength(2);
    expect([mc.reads, mc.writes]).toEqual([[], []]);
  });
  it('b. DiskCache が null なら 2 回とも取得する', async () => {
    const m = siteFixture(CACHE_ROUTES(), { cacheRoutes: true, instanceId: 'i1', cache: null });
    await m.session.listDatasets();
    await m.session.openDataset(1);
    await m.session.readNode(nodeReq({ requestId: 1 }));
    await m.session.readNode(nodeReq({ requestId: 2 }));
    expect(octreeGets(m.f)).toHaveLength(2);
  });
  it('c. 書き込みの停止中は記録を読み、無い範囲を書かない', async () => {
    const { m, mc } = await cached();
    await m.session.openDataset(1);
    await tick();
    const version = versionIn(mc.writes.map((w) => w.key))!;
    mc.state.writable = false;
    mc.records.set(nodeKey(version).text, NODE_Z);
    const writes = mc.writes.length;
    expect(Buffer.from(await m.session.readNode(nodeReq({ requestId: 1 }))).equals(Buffer.from(NODE_RAW))).toBe(true);
    expect(octreeGets(m.f)).toHaveLength(0);
    await m.session.readNode(nodeReq({ offset: 300, requestId: 2 }));
    await tick();
    expect(octreeGets(m.f)).toHaveLength(1);
    expect(mc.writes).toHaveLength(writes);
  });
});

describe('UT-499 ログインしてオンラインのとき、記録はそのセッションで開けたデータセットにしか使わない', () => {
  it.each<[string, Record<string, Route>]>([
    ['a. 署名付き URL の発行が 403', { 'signed/url': () => status(403) }],
    ['b. metadata.json が 403', { 'cloud/metadata.json': () => status(403) }],
  ])('%s は dataset:open が forbidden で cloud:read-node は invalidArgument', async (_n, routes) => {
    const { m, mc } = await cached(routes);
    mc.records.set(nodeKey('any').text, NODE_Z);
    await expect(m.session.openDataset(1)).rejects.toMatchObject({ kind: 'forbidden' });
    await expect(m.session.readNode(nodeReq())).rejects.toMatchObject({ kind: 'invalidArgument' });
    expect(mc.reads).toEqual([]);
  });
  it('c. 開いた後に閉じた handle の要求は aborted で記録を読まない', async () => {
    const { m, mc } = await cached();
    await m.session.openDataset(1);
    m.session.close();
    await expect(m.session.readNode(nodeReq())).rejects.toMatchObject({ kind: 'aborted' });
    expect(mc.reads).toEqual([]);
  });
  it('d. PIN していないサイトを開いたままログアウトしてサイトが閉じた後の要求は aborted', async () => {
    const m = await backendFixture();
    const handle = await m.openSite();
    expect(await m.call(CHANNELS.datasetOpen, handle, 1)).toMatchObject({ ok: true });
    expect(await m.call(CHANNELS.authLogout)).toMatchObject({ ok: true });
    expect(await m.call(CHANNELS.cloudReadNode, { ...nodeReq(), handle })).toMatchObject({ ok: false, error: { kind: 'aborted' } });
  });
});

describe('UT-501 別のインスタンス・サイトの同じデータセット ID の記録を使わない', () => {
  it('インスタンス B・サイト s2 は A の記録を読まずに取得する', async () => {
    const { m, mc } = await cached();
    await m.session.openDataset(1);
    await m.session.readNode(nodeReq());
    await tick();
    const before = octreeGets(m.f).length;
    for (const deps of [{ instanceId: 'i2', siteId: 7, handle: 2 }, { instanceId: 'i1', siteId: 8, handle: 3 }]) {
      const other = sessionLike(m, { ...deps, cache: mc.cache });
      await other.listDatasets();
      await other.openDataset(1);
      const hits = mc.reads.length;
      await other.readNode(nodeReq({ handle: deps.handle }));
      expect(mc.reads.slice(hits).every((k) => !k.startsWith('cloud|i1|7|'))).toBe(true);
    }
    expect(octreeGets(m.f).length - before).toBe(2);
  });
});

describe('UT-502 記録から返す途中でサイトが閉じたら返さず枠を戻す', () => {
  it('aborted で門の予約が 0 に戻る', async () => {
    const { m, mc } = await cached();
    await m.session.openDataset(1);
    await tick();
    mc.records.set(nodeKey(versionIn(mc.writes.map((w) => w.key))!).text, NODE_Z);
    let release!: () => void;
    mc.state.holdGet = new Promise<void>((r) => (release = r));
    const reading = m.session.readNode(nodeReq());
    await tick();
    expect(m.gate.inflightBytes).toBe(NODE_SIZE + 72);
    m.session.close();
    release();
    await expect(reading).rejects.toMatchObject({ kind: 'aborted' });
    expect(m.gate.inflightBytes).toBe(0);
  });
});

describe('UT-503 書き込みの列は合計 256 MiB までで、溢れた分と同じキーの重複は書かない', () => {
  it('ちょうど 256 MiB の 2 本は入り、溢れと重複は入らない', () => {
    const half = MAX_WRITE_QUEUE_BYTES / 2;
    const puts: string[] = [];
    const queue = new CacheWriteQueue({ put: (key) => (puts.push(key.text), new Promise<boolean>(() => undefined)), has: () => false });
    const k = (o: number) => nodeKey('v', o);
    expect(queue.push(k(1), new Uint8Array(half))).toBe(true);
    expect(queue.push(k(2), new Uint8Array(half))).toBe(true);
    expect(queue.queuedBytes).toBe(MAX_WRITE_QUEUE_BYTES);
    expect(queue.push(k(3), new Uint8Array(1))).toBe(false);
    expect(queue.push(k(1), new Uint8Array(1))).toBe(false);
    expect(puts).toEqual([k(1).text]);
  });
  it('列が溢れても読みは値を返す', async () => {
    const { m, mc } = await cached();
    await m.session.openDataset(1);
    mc.state.holdPut = new Promise<void>(() => undefined);
    for (const [i, offset] of [100, 300, 500, 700].entries()) expect(await m.session.readNode(nodeReq({ offset, requestId: i + 1 }))).toHaveLength(72);
  });
});

describe('UT-504 close は自分の持ち主の署名付き URL のオリジンだけを外す', () => {
  it('表示を閉じても仕事のセッションの許可は残る', async () => {
    const m = siteFixture();
    const work = sessionLike(m, { handle: 2 });
    for (const s of [m.session, work]) {
      await s.listDatasets();
      await s.openDataset(1);
    }
    expect(isAllowed(m.allowlist, FIXTURE_SIGNED)).toBe(true);
    m.session.close();
    expect(isAllowed(m.allowlist, FIXTURE_SIGNED)).toBe(true);
    work.close();
    expect(isAllowed(m.allowlist, FIXTURE_SIGNED)).toBe(false);
  });
});

// ---- キャッシュから開く(詳細設計 §8.10.3・§8.10.4) ----

interface OfflineDatasetDef {
  readonly id: number;
  readonly version: string;
  readonly metadata?: unknown;
  readonly visibility?: unknown;
  readonly transform?: boolean;
}

/** 完了の PIN P(インスタンス i1・サイト 7)の控えと記録を実物の CacheService に置く。 */
async function offlineFixture(defs: readonly OfflineDatasetDef[]) {
  const cacheDir = join(tmpDir(), 'cache');
  mkdirSync(cacheDir, { recursive: true });
  const datasetsBody = enc(defs.map((d) => ({ id: d.id, label: `D${d.id}`, streamable: true, contentBox: null })));
  const pin = newPin('P', 'i1', 7, 'S', false);
  pin.state = 'done';
  pin.site = { name: 'S', siteSha: null, datasetsSha: sha(datasetsBody), siteModelSha: null };
  const bodies = defs.map((d) => ({ def: d, transform: enc(REAL_TRANSFORM), metadata: enc(d.metadata ?? REAL_META), visibility: d.visibility === undefined ? null : enc(d.visibility) }));
  pin.datasets = bodies.map((b) => ({ datasetId: b.def.id, version: b.def.version, hierarchyDigest: 'x', transformSha: sha(b.transform), metadataSha: sha(b.metadata), visibilityMetadataSha: b.visibility === null ? null : sha(b.visibility), gridmap: null, bytes: 0, complete: true }));
  writeFileSync(join(cacheDir, 'pins.json'), serializeLedger([pin]));
  const sent: CacheView[] = [];
  const cache = new CacheService({ dir: cacheDir, settings: { settings: DEFAULT_SETTINGS, patch: () => DEFAULT_SETTINGS }, send: (v) => void sent.push(v) });
  await cache.ready;
  const disk = cache.cloudCache()!;
  const write = async (key: CacheKey, bytes: Uint8Array, pinId: string | null = 'P'): Promise<void> => {
    const w = await disk.beginWrite(key, pinId);
    await w.write(bytes);
    await w.commit({ length: bytes.length, sha256: sha(bytes) });
  };
  const id = { instanceId: 'i1', siteId: 7 };
  const root = (layer: 'cloud' | 'visibility', size: number) => Uint8Array.from({ length: size }, (_, i) => (i * 3 + (layer === 'cloud' ? 1 : 2)) & 0xff);
  await write(apiKey({ ...id, datasetId: null, kind: 'datasets', sha256: sha(datasetsBody) }), datasetsBody);
  for (const b of bodies) {
    if (b.def.transform !== false) await write(apiKey({ ...id, datasetId: b.def.id, kind: 'affine_ref_sys', sha256: sha(b.transform) }), b.transform);
    await write(apiKey({ ...id, datasetId: b.def.id, kind: 'metadata', sha256: sha(b.metadata) }), b.metadata);
    if (b.visibility !== null) {
      await write(apiKey({ ...id, datasetId: b.def.id, kind: 'visibility-metadata', sha256: sha(b.visibility) }), b.visibility);
      await write(cloudKey({ ...id, datasetId: b.def.id, version: b.def.version, layer: 'visibility', file: 'hierarchy', offset: 0, size: 44 }), root('visibility', 44));
    }
    await write(cloudKey({ ...id, datasetId: b.def.id, version: b.def.version, layer: 'cloud', file: 'hierarchy', offset: 0, size: 22 }), root('cloud', 22));
    await write(nodeKey(b.def.version, 100, b.def.id), NODE_Z);
  }
  // 起動時の突き合わせは記録を置く前に走って欠けと見なすので、記録をそろえた完了の状態へ戻す。
  const p = cache.pin('P')!;
  p.state = 'done';
  p.reason = null;
  return { cache, disk, pin: p, store: cache.offlineStore(p), write, sent, root, cacheDir };
}

describe('UT-595 キャッシュの読みの dataset:open は控えの版と PIN の記録で返し、通信しない', () => {
  it('a〜c', async () => {
    const o = await offlineFixture([
      { id: 1, version: 'v1', visibility: VISIBILITY_META },
      { id: 2, version: 'v1', metadata: { ...REAL_META, encoding: 'DEFAULT' } },
      { id: 3, version: 'v1', transform: false },
    ]);
    const m = siteFixture();
    const s = sessionLike(m, { handle: 2, instanceId: 'i1', cache: o.disk, offline: o.store });
    expect((await s.listDatasets()).map((d) => d.id)).toEqual([1, 2, 3]);
    const a = await s.openDataset(1);
    expect(a.matrix).toEqual([1, 0, 0, 5, 0, 1, 0, 6, 0, 0, 1, 7]);
    expect(a.visibility).toEqual({ firstChunkSize: 44 });
    expect(a.metadata.firstChunkSize).toBe(22);
    expect(Buffer.from(await s.readHierarchy(readRequest({ handle: 2 }))).equals(Buffer.from(o.root('cloud', 22)))).toBe(true);
    expect(Buffer.from(await s.readHierarchy(readRequest({ handle: 2, layer: 'visibility', size: 44, requestId: 2 }))).equals(Buffer.from(o.root('visibility', 44)))).toBe(true);
    await expect(s.openDataset(2)).rejects.toMatchObject({ kind: 'unsupported', reason: 'encoding' });
    expect(o.pin.state).toBe('done');
    await expect(s.openDataset(3)).rejects.toMatchObject({ kind: 'invalid' });
    expect([o.pin.state, o.pin.reason]).toEqual(['stopped', 'fileMissing']);
    expect(m.f.calls.filter((c) => !c.url.includes('/datasets'))).toEqual([]);
    expect(m.f.calls).toEqual([]);
  });
});

describe('UT-596 キャッシュの読みは PIN の所属を持つ記録だけを引き、欠けた・壊れた記録は invalid にして PIN を中断にする', () => {
  it('a〜e', async () => {
    const o = await offlineFixture([{ id: 1, version: 'v1' }]);
    const { m } = await cached();
    await m.session.openDataset(1);
    expect(m.session.goOffline(o.store)).toEqual([1]);
    const calls = m.f.calls.length;
    // a. PIN の所属を持つ記録。
    expect(Buffer.from(await m.session.readNode(nodeReq({ requestId: 1 }))).equals(Buffer.from(NODE_RAW))).toBe(true);
    expect(o.pin.state).toBe('done');
    // d. SHA-256 の合わない記録(PIN の所属あり)。
    const bad = nodeKey('v1', 700);
    await o.write(bad, NODE_Z);
    writeFileSync(objectPath(join(o.cacheDir, 'cloud'), bad.hash), Buffer.from(NODE_Z).map((v, i) => (i === 0 ? v ^ 0xff : v)));
    const sent = o.sent.length;
    await expect(m.session.readNode(nodeReq({ offset: 700, requestId: 2 }))).rejects.toMatchObject({ kind: 'invalid' });
    expect(o.disk.has(bad.text)).toBe(false);
    expect([o.pin.state, o.pin.reason]).toEqual(['stopped', 'fileMissing']);
    await vi.waitFor(() => expect(o.sent.length).toBeGreaterThan(sent));
    // b. 同じ形のキーで PIN の所属を持たない記録、c. 記録の無いノード。
    await o.write(nodeKey('v1', 300), NODE_Z, null);
    await expect(m.session.readNode(nodeReq({ offset: 300, requestId: 3 }))).rejects.toMatchObject({ kind: 'invalid' });
    await expect(m.session.readNode(nodeReq({ offset: 500, requestId: 4 }))).rejects.toMatchObject({ kind: 'invalid' });
    // 取得・再試行・書き込みをしない。
    expect(m.f.calls).toHaveLength(calls);
    expect(m.delays).toEqual([]);
    // e. 表示は閉じず、残りの記録は読める。
    expect(await m.session.readNode(nodeReq({ requestId: 5 }))).toHaveLength(72);
  });
});

it('UT-596 d・UT-497 e. 欠けた記録を含む控えの項目の complete を偽にする', async () => {
  const o = await offlineFixture([{ id: 1, version: 'v1' }]);
  const { m } = await cached();
  await m.session.openDataset(1);
  m.session.goOffline(o.store);
  await expect(m.session.readNode(nodeReq({ offset: 500 }))).rejects.toMatchObject({ kind: 'invalid' });
  expect(o.pin.datasets[0]!.complete).toBe(false);
});

describe('UT-597 goOnline の後の dataset:open はオンラインで開き直し、versionChanged を返す', () => {
  it('同じ版は偽、違う版は真、発行の 403 は forbidden。以後は取得する', async () => {
    const three = [
      { id: 1, name: 'a', storage_prefix: 'a', point_cloud_type: 'POTREE2', reference_system_id: 9 },
      { id: 2, name: 'b', storage_prefix: 'b', point_cloud_type: 'POTREE2', reference_system_id: 9 },
      { id: 3, name: 'c', storage_prefix: 'c', point_cloud_type: 'POTREE2', reference_system_id: 9 },
    ];
    const routes: Record<string, Route> = { '/datasets': () => json(three), 'signed/url': (c) => (prefixOf(c) === 'c' ? status(403) : json({ url: FIXTURE_SIGNED, expires_at_millis: Date.now() + 3_600_000 })) };
    const probe = await cached(routes);
    await probe.m.session.openDataset(1);
    await tick();
    const v = versionIn(probe.mc.writes.map((w) => w.key))!;
    const o = await offlineFixture([
      { id: 1, version: v },
      { id: 2, version: 'old' },
      { id: 3, version: 'v1' },
    ]);
    const m = siteFixture({ ...CACHE_ROUTES(), ...routes }, { cacheRoutes: true });
    const s = sessionLike(m, { handle: 2, instanceId: 'i1', cache: o.disk, offline: o.store });
    await s.listDatasets();
    for (const id of [1, 2, 3]) await s.openDataset(id);
    expect(m.f.calls).toEqual([]);
    await s.goOnline();
    expect(m.f.calls.map((c) => new URL(c.url).pathname)).toEqual(['/iv/api/site/7/datasets']);
    expect((await s.openDataset(1)).versionChanged).toBe(false);
    expect((await s.openDataset(2)).versionChanged).toBe(true);
    await expect(s.openDataset(3)).rejects.toMatchObject({ kind: 'forbidden' });
    const before = octreeGets(m.f).length;
    expect(await s.readNode(nodeReq({ handle: 2, offset: 300 }))).toHaveLength(72);
    expect(octreeGets(m.f).length).toBe(before + 1);
  });
});

// ---- キャッシュの読みの site:model・pois:list・poi:icon(詳細設計 §8.10.4)----

const SITE_MODEL = [{ name: 'B1', children: [{ name: '1F', scs_z_min: 0, scs_z_max: 3 }, { name: '2F', scs_z_min: 3, scs_z_max: 6 }] }];

/** offlineFixture の PIN に site_model の記録を足す(body が null なら控えだけを置いて記録を書かない)。 */
async function pinSiteModel(o: Awaited<ReturnType<typeof offlineFixture>>, body: Uint8Array, write = true): Promise<void> {
  o.pin.site = { ...o.pin.site, siteModelSha: sha(body) };
  if (write) await o.write(apiKey({ instanceId: 'i1', siteId: 7, datasetId: null, kind: 'site_model', sha256: sha(body) }), body);
}

interface PinPoiOptions {
  readonly types?: Uint8Array;
  /** 記録を書かない応答。 */
  readonly skip?: readonly ('pois' | 'poi_types' | 'poi_type_groups')[];
  /** 控えに置くアイコンの参照と、記録を書くか。 */
  readonly icons?: readonly { readonly ref: string; readonly bytes: Uint8Array; readonly write?: boolean }[];
}

/** offlineFixture の PIN を POI を含めた PIN にする(PIN の仕事と同じく、参照は応答の icon の文字列のまま)。 */
async function pinPois(o: Awaited<ReturnType<typeof offlineFixture>>, options: PinPoiOptions = {}): Promise<void> {
  const id = { instanceId: 'i1', siteId: 7 };
  const bodies = { pois: enc(POI_ROWS), poi_types: options.types ?? enc(POI_TYPE_ROWS), poi_type_groups: enc(POI_GROUP_ROWS) };
  for (const [kind, body] of Object.entries(bodies)) {
    if (options.skip?.includes(kind as keyof typeof bodies) !== true) await o.write(apiKey({ ...id, datasetId: null, kind, sha256: sha(body) }), body);
  }
  const icons = options.icons ?? [{ ref: 'img/a.png', bytes: PNG_BYTES }];
  for (const i of icons) if (i.write !== false) await o.write(iconKey({ ...id, ref: i.ref, etag: `"${i.ref}"`, size: i.bytes.length }), i.bytes);
  o.pin.pois = { poisSha: sha(bodies.pois), typesSha: sha(bodies.poi_types), groupsSha: sha(bodies.poi_type_groups), icons: icons.map((i) => ({ ref: i.ref, etag: `"${i.ref}"`, size: i.bytes.length, complete: true })) };
}

/** キャッシュから開いたセッション(サイト 7、取り回し番号 2)。 */
async function offlineSession(prepare: (o: Awaited<ReturnType<typeof offlineFixture>>) => Promise<void> = async () => undefined) {
  const o = await offlineFixture([{ id: 1, version: 'v1' }]);
  await prepare(o);
  const m = siteFixture();
  const s = sessionLike(m, { handle: 2, instanceId: 'i1', cache: o.disk, offline: o.store });
  return { o, m, s };
}

describe('UT-567 キャッシュの読みの readSiteModel は PIN の site_model の記録から階を返し、通信しない', () => {
  it('a. 記録の本文を階にする', async () => {
    const { o, m, s } = await offlineSession((x) => pinSiteModel(x, enc(SITE_MODEL)));
    expect((await s.readSiteModel()).floors.map((f) => [f.building, f.name, f.floor])).toEqual([
      ['B1', '1F', 0],
      ['B1', '2F', 3],
    ]);
    expect(m.f.calls).toEqual([]);
    expect(o.pin.state).toBe('done');
  });
  it('b. 控えに site_model が無い(PIN の時に 404)なら階の無いサイト', async () => {
    const { o, m, s } = await offlineSession();
    expect(o.pin.site.siteModelSha).toBeNull();
    expect(await s.readSiteModel()).toEqual({ floors: [] });
    expect(m.f.calls).toEqual([]);
  });
  it('c. 控えが指す記録が無ければ invalid で PIN を中断にする', async () => {
    const { o, m, s } = await offlineSession((x) => pinSiteModel(x, enc(SITE_MODEL), false));
    await expect(s.readSiteModel()).rejects.toMatchObject({ kind: 'invalid', reason: 'response' });
    expect([o.pin.state, o.pin.reason]).toEqual(['stopped', 'fileMissing']);
    expect(m.f.calls).toEqual([]);
  });
  it('d. JSON でない・配列でない本文は invalid', async () => {
    for (const body of [new TextEncoder().encode('not json'), enc({ floors: [] })]) {
      const { s } = await offlineSession((x) => pinSiteModel(x, body));
      await expect(s.readSiteModel()).rejects.toMatchObject({ kind: 'invalid', reason: 'response' });
    }
  });
});

describe('UT-569 キャッシュの読みの listPois は PIN の POI の記録をオンラインと同じ形で返し、POI を含めない PIN は空の成功', () => {
  it('a. POI を含めた PIN', async () => {
    const { o, m, s } = await offlineSession((x) => pinPois(x));
    const list = await s.listPois();
    const online = await poiSessionFixture().session.listPois();
    expect(list.pois.map((p) => p.id)).toEqual(online.pois.map((p) => p.id));
    expect(list.types.map((t) => t.id)).toEqual([10, 11]);
    expect(list.groups).toEqual([{ id: 20, name: { ja: '設備', en: 'Facility' } }]);
    expect([list.typesError, list.groupsError]).toEqual([null, null]);
    // 同じ URL は同じ番号(POI 1 と種別 10 が img/a.png)、他のオリジンは null。
    expect(iconIdOf(list, 1)).toBe(list.types.find((t) => t.id === 10)!.iconId);
    expect(list.pois.find((p) => p.id === 4)!.iconId).toBeNull();
    expect(JSON.stringify(list)).not.toContain('img/');
    expect(m.f.calls).toEqual([]);
    expect(o.pin.state).toBe('done');
  });
  it('b. POI を含めない PIN は 3 つとも空で失敗を添えない', async () => {
    const { o, m, s } = await offlineSession();
    expect(o.pin.pois).toBeNull();
    expect(await s.listPois()).toEqual({ pois: [], types: [], groups: [], typesError: null, groupsError: null });
    expect(m.f.calls).toEqual([]);
  });
  it('c. pois の記録が無ければ invalid で PIN を中断にする', async () => {
    const { o, s } = await offlineSession((x) => pinPois(x, { skip: ['pois'] }));
    await expect(s.listPois()).rejects.toMatchObject({ kind: 'invalid', reason: 'response' });
    expect([o.pin.state, o.pin.reason]).toEqual(['stopped', 'fileMissing']);
  });
  it('d. 種別の記録が配列でない・グループの記録が無いときは POI を返して種別を添える', async () => {
    const { s } = await offlineSession((x) => pinPois(x, { types: enc({}), skip: ['poi_type_groups'] }));
    const list = await s.listPois();
    expect(list.pois.map((p) => p.id)).toEqual([1, 2, 3, 4]);
    expect([list.types, list.groups]).toEqual([[], []]);
    expect(list.typesError).toMatchObject({ kind: 'invalid', reason: 'response' });
    expect(list.groupsError).toMatchObject({ kind: 'invalid', reason: 'response' });
  });
});

describe('UT-570 キャッシュの読みの readPoiIcon は PIN のアイコンの記録を返し、PIN に無いアイコンは notFound', () => {
  it('a. PIN の記録 b. PIN に無い参照 c. 控えにあって記録が無い', async () => {
    const { o, m, s } = await offlineSession((x) => pinPois(x, { icons: [{ ref: 'img/a.png', bytes: PNG_BYTES }, { ref: 'img/b.png', bytes: GIF_BYTES, write: false }] }));
    const list = await s.listPois();
    // a. POI 1 の img/a.png。
    const icon = await s.readPoiIcon(iconIdOf(list, 1));
    expect(icon.mime).toBe('image/png');
    expect(Buffer.from(icon.bytes).equals(Buffer.from(PNG_BYTES))).toBe(true);
    // b. POI 2 は /img/a.png(インスタンスの直下)で、PIN の img/a.png(/iv/ の下)と解決後の URL が違う。
    expect(iconIdOf(list, 2)).not.toBe(iconIdOf(list, 1));
    await expect(s.readPoiIcon(iconIdOf(list, 2))).rejects.toMatchObject({ kind: 'notFound' });
    expect(o.pin.state).toBe('done');
    // c. POI 3 の img/b.png は控えにあるが記録が無い。
    await expect(s.readPoiIcon(iconIdOf(list, 3))).rejects.toMatchObject({ kind: 'notFound' });
    expect([o.pin.state, o.pin.reason]).toEqual(['stopped', 'fileMissing']);
    // 表に無い番号はオンラインと同じく invalidArgument。
    await expect(s.readPoiIcon(999)).rejects.toMatchObject({ kind: 'invalidArgument' });
    expect(m.f.calls).toEqual([]);
  });
  it('d. 形式の判定に外れる・1 MiB を超える記録は invalid の icon', async () => {
    for (const bytes of [new TextEncoder().encode('plain text'), new Uint8Array(MAX_POI_ICON_BYTES + 1).fill(0x89)]) {
      const { s } = await offlineSession((x) => pinPois(x, { icons: [{ ref: 'img/a.png', bytes }] }));
      await expect(s.readPoiIcon(iconIdOf(await s.listPois(), 1))).rejects.toMatchObject({ kind: 'invalid', reason: 'icon' });
    }
  });
});

describe('UT-571 オンラインで振ったアイコンの番号は、キャッシュの読みへ切り替えた後に PIN の記録から読む', () => {
  it('goOffline の後の readPoiIcon と listPois は通信せず、同じ URL に同じ番号を返す', async () => {
    const o = await offlineFixture([{ id: 1, version: 'v1' }]);
    await pinPois(o);
    const m = siteFixture(poiRoutes());
    const s = sessionLike(m, { handle: 2, instanceId: 'i1', cache: o.disk });
    const online = await s.listPois();
    const id = iconIdOf(online, 1);
    s.goOffline(o.store);
    const calls = m.f.calls.length;
    expect((await s.readPoiIcon(id)).mime).toBe('image/png');
    expect(iconIdOf(await s.listPois(), 1)).toBe(id);
    expect(m.f.calls).toHaveLength(calls);
  });
});

// ---- POI(詳細設計 §9.3・§9.3.1・§9.2.4)----

const poiCalls = (f: { readonly calls: readonly { url: string }[] }, name: string) => f.calls.filter((c) => c.url === `${POI_BASE}/api/site/7/${name}`);
const settledOf = <T>(p: Promise<T>) => {
  const box: { done: boolean; value?: T; error?: unknown } = { done: false };
  p.then(
    (value) => Object.assign(box, { done: true, value }),
    (error: unknown) => Object.assign(box, { done: true, error }),
  );
  return box;
};
/** 本文を塊で流す応答。取り消しと読んだ塊の数を記録する。 */
function streamed(chunks: readonly Uint8Array[], headers: Record<string, string> = {}) {
  const seen = { pulled: 0, cancelled: false };
  const queue = [...chunks];
  const body = new ReadableStream<Uint8Array>({
    pull(c) {
      const next = queue.shift();
      if (next === undefined) c.close();
      else {
        seen.pulled++;
        c.enqueue(next);
      }
    },
    cancel() {
      seen.cancelled = true;
    },
  }, { highWaterMark: 0 });
  return { response: new Response(body, { headers }), seen };
}
const iconIdOf = (list: PoiList, poiId: number): number => list.pois.find((p) => p.id === poiId)!.iconId!;

describe('UT-607 pois:list は 3 つの口を並べて認証付きで取り、PoiList を返す', () => {
  it('応答の前に 3 本が X-Authorization 付きで出て、値が 5 つの項目を持つ', async () => {
    const holds = { pois: holdRoute(), types: holdRoute(), groups: holdRoute() };
    const m = poiSessionFixture({ '/api/site/7/pois': holds.pois.route, '/api/site/7/poi_types': holds.types.route, '/api/site/7/poi_type_groups': holds.groups.route });
    const listing = m.session.listPois();
    await tick();
    const calls = [holds.pois, holds.types, holds.groups].map((h) => h.held[0]!.call);
    expect(calls.map((c) => c.url)).toEqual([`${POI_BASE}/api/site/7/pois`, `${POI_BASE}/api/site/7/poi_types`, `${POI_BASE}/api/site/7/poi_type_groups`]);
    expect(calls.every((c) => (c.init.method ?? 'GET') === 'GET')).toBe(true);
    for (const c of calls) expect(bearer(c)).toBe('Bearer opaque');
    holds.pois.held[0]!.resolve(json(POI_ROWS));
    holds.types.held[0]!.resolve(json(POI_TYPE_ROWS));
    holds.groups.held[0]!.resolve(json(POI_GROUP_ROWS));
    const list = await listing;
    expect(Object.keys(list).sort()).toEqual(['groups', 'groupsError', 'pois', 'types', 'typesError']);
    expect(list.pois.map((p) => p.id)).toEqual([1, 2, 3, 4]);
    expect(list.types.map((t) => t.id)).toEqual([10, 11]);
    expect(list.groups).toEqual([{ id: 20, name: { ja: '設備', en: 'Facility' } }]);
    expect([list.typesError, list.groupsError]).toEqual([null, null]);
  });
});

describe('UT-600 PoiView はアイコンの番号だけを持ち、読まない項目と icon の文字列を返さない', () => {
  it('pois:list の値の直列化に visibility_check・icon の文字列が無い(属性は POIツールのために返す)', async () => {
    const m = poiSessionFixture();
    const list = await m.session.listPois();
    expect(Object.keys(list.pois[0]!).sort()).toEqual(['attributes', 'canWrite', 'descriptions', 'entityId', 'groupRead', 'groupWrite', 'iconId', 'id', 'importance', 'location', 'orientation', 'titles', 'typeId', 'updatedAt', 'visibilityCheck']);
    expect(Object.keys(list.types[0]!).sort()).toEqual(['groupId', 'iconId', 'id', 'name']);
    const text = JSON.stringify(list);
    for (const word of ['visibility_check', 'img/', 'png', POI_MARK, 'cdn.example', 'https:']) expect(text, word).not.toContain(word);
    expect(list.pois.find((p) => p.id === 4)!.iconId).toBeNull();
    // icon が null の種別は既定の POI のアイコンを指す(UT-5100)。
    expect(list.types.find((t) => t.id === 11)!.iconId).not.toBeNull();
  });
});

describe('UT-608 pois が失敗したら他を待たずにその種別を返す', () => {
  const cases: [string, () => Response, string, string | undefined][] = [
    ['a. 403', () => new Response('', { status: 403 }), 'forbidden', undefined],
    ['b. 500', () => new Response('', { status: 500 }), 'server', undefined],
    [
      'c. fetch の拒否',
      () => {
        throw new TypeError('fetch failed');
      },
      'network',
      undefined,
    ],
    ['d. 200 でオブジェクト', () => json({ pois: [] }), 'invalid', 'response'],
    ['e. 200 で壊れた JSON', () => new Response('[{"id":', { status: 200 }), 'invalid', 'response'],
  ];
  it.each(cases)('%s', async (_name, respond, kind, reason) => {
    const types = holdRoute();
    const groups = holdRoute();
    const m = poiSessionFixture({ '/api/site/7/pois': respond, '/api/site/7/poi_types': types.route, '/api/site/7/poi_type_groups': groups.route });
    const error = await m.session.listPois().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(IvionError);
    expect((error as IvionError).kind).toBe(kind);
    expect((error as IvionError).reason).toBe(reason);
    // 止めた 2 本は返していない。
    expect(types.held).toHaveLength(1);
    expect(groups.held).toHaveLength(1);
  });
});

describe('UT-609 種別かグループだけの失敗は POI を返して失敗の種別を添える', () => {
  it('a. poi_types が 500', async () => {
    const list = await poiSessionFixture({ '/api/site/7/poi_types': () => new Response('', { status: 500 }) }).session.listPois();
    expect(list.pois).toHaveLength(4);
    expect(list.types).toEqual([]);
    expect(list.typesError).toMatchObject({ kind: 'server' });
    expect(list.groupsError).toBeNull();
  });

  it('b. poi_type_groups が 403', async () => {
    const list = await poiSessionFixture({ '/api/site/7/poi_type_groups': () => new Response('', { status: 403 }) }).session.listPois();
    expect(list.pois).toHaveLength(4);
    expect(list.groups).toEqual([]);
    expect(list.groupsError).toMatchObject({ kind: 'forbidden' });
    expect(list.typesError).toBeNull();
  });

  it('c. 両方が配列でない', async () => {
    const list = await poiSessionFixture({ '/api/site/7/poi_types': () => json({}), '/api/site/7/poi_type_groups': () => json('x') }).session.listPois();
    expect(list.pois).toHaveLength(4);
    expect([list.types, list.groups]).toEqual([[], []]);
    expect(list.typesError).toMatchObject({ kind: 'invalid', reason: 'response' });
    expect(list.groupsError).toMatchObject({ kind: 'invalid', reason: 'response' });
  });
});

describe('UT-610 同じ URL には同じ iconId を振り、読み直しても番号が変わらない', () => {
  it('1 回目は同じアイコンの 3 か所が同じ番号、2 回目は番号がそのままで新しい URL に新しい番号', async () => {
    let rows: unknown[] = POI_ROWS;
    const m = poiSessionFixture({ '/api/site/7/pois': () => json(rows) });
    const first = await m.session.listPois();
    const a = iconIdOf(first, 1);
    expect(iconIdOf(first, 2)).toBe(a);
    expect(first.types.find((t) => t.id === 10)!.iconId).toBe(a);
    const b = iconIdOf(first, 3);
    expect(b).not.toBe(a);
    rows = [...POI_ROWS, { id: 5, scs_location: [0, 0, 1], titles: {}, descriptions: {}, poi_type_id: null, icon: 'img/c.png', importance: 0, updated_date: 0, attributes: {} }];
    const second = await m.session.listPois();
    expect([iconIdOf(second, 1), iconIdOf(second, 3)]).toEqual([a, b]);
    const c = iconIdOf(second, 5);
    expect([a, b]).not.toContain(c);
  });
});

describe('UT-611 poi:icon は表の URL を X-Authorization で取り、形式とバイト列を返す', () => {
  const row = { id: 1, scs_location: [0, 0, 0], titles: {}, descriptions: {}, poi_type_id: null, icon: `img/a.png?x_authorization=${POI_MARK}&v=1`, importance: 0, updated_date: 0, attributes: {} };

  it('a. Content-Type が image/png で GIF のバイト列は image/gif', async () => {
    const m = poiSessionFixture({ '/api/site/7/pois': () => json([row]), '/img/a.png': () => new Response(GIF_BYTES as BodyInit, { headers: { 'Content-Type': 'image/png' } }) });
    const list = await m.session.listPois();
    const icon = await m.session.readPoiIcon(iconIdOf(list, 1));
    const call = m.f.calls.find((c) => c.url.includes('/img/a.png'))!;
    expect(call.url).toBe(`${POI_BASE}/img/a.png?v=1`);
    expect(call.url).not.toContain('x_authorization');
    expect(bearer(call)).toBe('Bearer opaque');
    expect(icon.mime).toBe('image/gif');
    expect([...icon.bytes]).toEqual([...GIF_BYTES]);
  });

  it('b. Content-Type が text/html で PNG のバイト列は image/png', async () => {
    const m = poiSessionFixture({ '/api/site/7/pois': () => json([row]), '/img/a.png': () => new Response(PNG_BYTES as BodyInit, { headers: { 'Content-Type': 'text/html' } }) });
    const icon = await m.session.readPoiIcon(iconIdOf(await m.session.listPois(), 1));
    expect(icon.mime).toBe('image/png');
    expect([...icon.bytes]).toEqual([...PNG_BYTES]);
  });
});

describe('UT-612 poi:icon の検査に外れたら invalid の icon を返す', () => {
  const png = (size: number): Uint8Array => {
    const b = new Uint8Array(size);
    b.set(PNG_BYTES.subarray(0, 8));
    return b;
  };
  const read = async (route: Route) => {
    const m = poiSessionFixture({ '/img/a.png': route });
    return m.session.readPoiIcon(iconIdOf(await m.session.listPois(), 1));
  };

  it('a. 本文が 1 MiB ちょうどの PNG は成功', async () => {
    expect((await read(() => new Response(png(MAX_POI_ICON_BYTES) as BodyInit))).bytes.length).toBe(MAX_POI_ICON_BYTES);
  });

  it('b. 1 MiB + 1 バイトを分けて流すと、超えた時点で読み取りを取り消して invalid(icon)', async () => {
    const half = MAX_POI_ICON_BYTES / 2;
    const s = streamed([png(half), new Uint8Array(half), new Uint8Array(1), new Uint8Array(10)]);
    const error = await read(() => s.response).catch((e: unknown) => e);
    expect(error).toMatchObject({ kind: 'invalid', reason: 'icon' });
    expect(s.seen.cancelled).toBe(true);
    expect(s.seen.pulled).toBe(3);
  });

  it('c. 最終の URL が別のオリジンなら本文を読まずに invalid(icon)', async () => {
    const s = streamed([PNG_BYTES]);
    const error = await read(() => withUrl(s.response, 'https://cdn.example/a.png')).catch((e: unknown) => e);
    expect(error).toMatchObject({ kind: 'invalid', reason: 'icon' });
    expect(s.seen.pulled).toBe(0);
  });

  it('d. 同じオリジンへのリダイレクトは成功', async () => {
    const icon = await read(() => withUrl(new Response(PNG_BYTES as BodyInit), `${POI_BASE}/other/a.png`));
    expect(icon.mime).toBe('image/png');
  });

  it('e. 形式の判定に外れる本文は invalid(icon)', async () => {
    await expect(read(() => new Response('<html></html>'))).rejects.toMatchObject({ kind: 'invalid', reason: 'icon' });
  });
});

describe('UT-613 表に無い iconId は取りに行かず、通信の失敗は種別で返して再試行しない', () => {
  it('a. pois:list で振っていない iconId は invalidArgument で fetch を呼ばない', async () => {
    const m = poiSessionFixture();
    await m.session.listPois();
    const before = m.f.calls.length;
    await expect(m.session.readPoiIcon(999)).rejects.toMatchObject({ kind: 'invalidArgument' });
    expect(m.f.calls).toHaveLength(before);
  });

  const cases: [string, Route, string][] = [
    ['b. 404', () => new Response('', { status: 404 }), 'notFound'],
    ['c. 500', () => new Response('', { status: 500 }), 'server'],
    [
      'd. fetch の拒否',
      () => {
        throw new TypeError('fetch failed');
      },
      'network',
    ],
  ];
  it.each(cases)('%s', async (_n, route, kind) => {
    const m = poiSessionFixture({ '/img/a.png': route });
    const id = iconIdOf(await m.session.listPois(), 1);
    await expect(m.session.readPoiIcon(id)).rejects.toMatchObject({ kind });
    expect(m.f.calls.filter((c) => c.url.includes('/img/a.png'))).toHaveLength(1);
  });

  it('e. 30 秒応答しないと network', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      // AbortSignal.timeout は偽のタイマーで進まないので、同じ長さで切れる signal に差し替える。
      vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
        const c = new AbortController();
        setTimeout(() => c.abort(new DOMException('timed out', 'TimeoutError')), ms);
        return c.signal;
      });
      const m = poiSessionFixture({ '/img/a.png': hang });
      const id = iconIdOf(await m.session.listPois(), 1);
      const box = settledOf(m.session.readPoiIcon(id));
      await vi.advanceTimersByTimeAsync(29_999);
      expect(box.done).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await tick();
      expect(box.error).toMatchObject({ kind: 'network' });
      expect(m.f.calls.filter((c) => c.url.includes('/img/a.png'))).toHaveLength(1);
    } finally {
      vi.restoreAllMocks();
      vi.useRealTimers();
    }
  });
});

describe('UT-614 同じ iconId の実行中の取得は 1 本にまとめる', () => {
  it('3 回の呼び出しで要求は 1 本、終わった後は新しく 1 本', async () => {
    const h = holdRoute();
    const m = poiSessionFixture({ '/img/a.png': h.route });
    const id = iconIdOf(await m.session.listPois(), 1);
    const calls = [m.session.readPoiIcon(id), m.session.readPoiIcon(id), m.session.readPoiIcon(id)];
    await tick();
    expect(h.held).toHaveLength(1);
    h.held[0]!.resolve(new Response(PNG_BYTES as BodyInit));
    const values = await Promise.all(calls);
    expect(values[1]).toBe(values[0]);
    expect(values[2]).toBe(values[0]);
    const again = m.session.readPoiIcon(id);
    await tick();
    expect(h.held).toHaveLength(2);
    h.held[1]!.resolve(new Response(PNG_BYTES as BodyInit));
    expect((await again).mime).toBe('image/png');
  });
});

describe('UT-615 サイトを閉じると POI の取得が切れ、アイコンの表を捨てる', () => {
  const run = async (change: (m: Awaited<ReturnType<typeof backendFixture>>) => Promise<unknown>) => {
    const pois = holdRoute();
    const icon = holdRoute();
    let holdPois = false;
    const m = await backendFixture(poiRoutes({ '/api/site/7/pois': (c) => (holdPois ? pois.route(c) : json(POI_ROWS)), '/img/a.png': icon.route }));
    const handle = await m.openSite(7);
    const first = await m.call(CHANNELS.poisList, handle);
    expect(first.ok).toBe(true);
    const iconId = iconIdOf((first as { value: PoiList }).value, 1);
    holdPois = true;
    const listing = m.call(CHANNELS.poisList, handle);
    const reading = m.call(CHANNELS.poiIcon, handle, iconId);
    await tick();
    expect(pois.held).toHaveLength(1);
    expect(icon.held).toHaveLength(1);
    await change(m);
    await tick();
    // 1. 止めていた要求の signal が中断され、戻りが aborted。
    expect(pois.held[0]!.call.init.signal?.aborted).toBe(true);
    expect(icon.held[0]!.call.init.signal?.aborted).toBe(true);
    expect(await listing).toMatchObject({ ok: false, error: { kind: 'aborted' } });
    expect(await reading).toMatchObject({ ok: false, error: { kind: 'aborted' } });
    // 2. 前の handle は aborted。
    expect(await m.call(CHANNELS.poisList, handle)).toMatchObject({ ok: false, error: { kind: 'aborted' } });
    expect(await m.call(CHANNELS.poiIcon, handle, iconId)).toMatchObject({ ok: false, error: { kind: 'aborted' } });
    return { m, iconId };
  };

  it('a. site:close', async () => {
    await run((m) => m.call(CHANNELS.siteClose));
  });

  it('b. 別のサイトの site:open。新しい handle で前の iconId は invalidArgument で fetch を呼ばない', async () => {
    let next = 0;
    const { m, iconId } = await run(async (m) => void (next = await m.openSite(8)));
    const before = m.f.calls.length;
    expect(await m.call(CHANNELS.poiIcon, next, iconId)).toMatchObject({ ok: false, error: { kind: 'invalidArgument' } });
    expect(m.f.calls).toHaveLength(before);
  });
});

describe('UT-6142 probeIcon は HEAD が拒まれたら GET の Content-Length(無ければ本文の長さ)と ETag を使い、そのセッションでは HEAD を試さない', () => {
  const ICON = new Uint8Array(37).fill(3);
  const iconRoute = (headAnswer: () => Response, getAnswer: () => Response): Route => (c) => (isHead(c) ? headAnswer() : getAnswer());
  const got = (length: boolean) => () => new Response(ICON as BodyInit, { status: 200, headers: { ETag: '"i"', ...(length ? { 'Content-Length': String(ICON.length) } : {}) } });
  it.each<[string, () => Response, () => Response, number]>([
    ['a. HEAD が 403、GET が 200 で Content-Length あり', () => status(403), got(true), 1],
    ['b. HEAD が 405、GET が 200 で Content-Length 無し', () => status(405), got(false), 1],
    ['c. HEAD が 200 で Content-Length 無し', () => new Response(null, { status: 200, headers: { ETag: '"i"' } }), got(true), 1],
    ['d. HEAD が 200 で Content-Length あり', () => new Response(null, { status: 200, headers: { 'Content-Length': String(ICON.length), ETag: '"i"' } }), got(true), 0],
  ])('%s', async (name, head, get, gets) => {
    const m = siteFixture({ 'poi/image/': iconRoute(head, get) });
    expect(await m.session.probeIcon('poi/image/1/a.png')).toEqual({ size: ICON.length, etag: '"i"' });
    expect(callsTo(m.f, 'poi/image/').filter((c) => !isHead(c))).toHaveLength(gets);
    if (!name.startsWith('d')) {
      const heads = m.f.calls.filter(isHead).length;
      expect(await m.session.probeIcon('poi/image/1/b.png')).toEqual({ size: ICON.length, etag: '"i"' });
      expect(m.f.calls.filter(isHead)).toHaveLength(heads);
    }
    for (const c of callsTo(m.f, 'poi/image/')) expect(bearer(c)).not.toBeNull();
  });
  it.each<[string, number, string]>([
    ['e. HEAD が 403 で GET も 403', 403, 'forbidden'],
    ['f. HEAD が 403 で GET が 404', 404, 'notFound'],
  ])('%s は種別の失敗を投げる', async (_n, code, kind) => {
    const m = siteFixture({ 'poi/image/': iconRoute(() => status(403), () => status(code)) });
    await expect(m.session.probeIcon('poi/image/1/a.png')).rejects.toMatchObject({ kind });
  });
  it('g. HEAD が 404 なら GET を出さずに notFound', async () => {
    const m = siteFixture({ 'poi/image/': iconRoute(() => status(404), got(true)) });
    await expect(m.session.probeIcon('poi/image/1/a.png')).rejects.toMatchObject({ kind: 'notFound' });
    expect(callsTo(m.f, 'poi/image/').filter((c) => !isHead(c))).toHaveLength(0);
  });
});

describe('UT-6148 アイコンの参照の行き先は、インスタンスの下・IVION の CDN・data:・外・読めない形に分かれ、CDN だけは別のオリジンでも通す', () => {
  const CDN = 'https://frontend.iv-cdn.navvis.com/12.1.6/img/poi_navvis/generic_poi.png';
  it.each<[string, string, IconTarget]>([
    ['a. 相対パス', 'img/poi_navvis/a.png', { kind: 'instance', path: 'img/poi_navvis/a.png' }],
    ['b. 先頭の / は外す', '/poi/image/1/a.png', { kind: 'instance', path: 'poi/image/1/a.png' }],
    ['c. クエリは残し x_authorization は外す', 'poi/image/1?v=2&X_Authorization=t#f', { kind: 'instance', path: 'poi/image/1?v=2' }],
    ['d. インスタンスの URL の下の絶対 URL', 'https://x.example/iv/img/a.png', { kind: 'instance', path: 'img/a.png' }],
    ['e. CDN', CDN, { kind: 'cdn', url: CDN }],
    ['f. data:', ' data:image/png;base64,AAAA', { kind: 'data' }],
    ['g. 別のオリジン', 'https://icons.example/a.png', { kind: 'outside' }],
    ['h. 同じオリジンでもインスタンスの URL の外', 'https://x.example/other/a.png', { kind: 'outside' }],
    ['i. // で始まる別のホスト', '//icons.example/a.png', { kind: 'outside' }],
    ['j. CDN の http', 'http://frontend.iv-cdn.navvis.com/a.png', { kind: 'outside' }],
    ['k. CDN に似たホスト', 'https://frontend.iv-cdn.navvis.com.evil.example/a.png', { kind: 'outside' }],
    ['l. 区間に使えない文字', 'img/a%20b.png', { kind: 'unsafe' }],
    ['m. インスタンスの URL そのもの', 'https://x.example/iv/', { kind: 'unsafe' }],
  ])('%s', (_n, ref, want) => {
    expect(iconTarget(ref, 'https://x.example/iv')).toEqual(want);
  });
  it('n. resolveIconUrl は CDN の URL を通し、他のオリジンは null。isIvionCdnUrl は利用者情報付きを拒む', () => {
    expect(resolveIconUrl(CDN, POI_BASE)).toBe(CDN);
    expect(resolveIconUrl('https://cdn.example/x.png', POI_BASE)).toBeNull();
    expect(isIvionCdnUrl(new URL(CDN))).toBe(true);
    expect(isIvionCdnUrl(new URL('https://u:p@frontend.iv-cdn.navvis.com/a.png'))).toBe(false);
    expect(isIvionCdnUrl(new URL('https://frontend.iv-cdn.navvis.com:8443/a.png'))).toBe(false);
  });
  it('o. 通信専用セッションの通信先は CDN を通し、CDN への要求から X-Authorization を外す', () => {
    const allowlist = new OriginAllowlist();
    allowlist.setInstances([POI_BASE]);
    expect(allowlist.isAllowed(CDN)).toBe(true);
    expect(allowlist.isAllowed('https://cdn.example/x.png')).toBe(false);
    expect(allowlist.origins).toEqual([POI_BASE]);
    let headers: Record<string, string> = {};
    allowlist.handleHeaders({ url: CDN, requestHeaders: { 'X-Authorization': 'Bearer t', Accept: '*/*' } }, (r) => (headers = r.requestHeaders));
    expect(headers).toEqual({ Accept: '*/*' });
  });
});

describe('UT-6149 CDN のアイコンは認証なしで HEAD・GET し、data:・外・読めない形の参照は要求を出さずに理由を返す', () => {
  const CDN = 'https://frontend.iv-cdn.navvis.com/12.1.6/img/poi_navvis/generic_poi.png';
  const ICON = new Uint8Array(21).fill(4);
  const cdnRoute: Route = (c) => withUrl(isHead(c) ? new Response(null, { status: 200, headers: { 'Content-Length': String(ICON.length), ETag: '"c"' } }) : new Response(ICON as BodyInit, { status: 200, headers: { ETag: '"c"' } }), c.url);
  it('a. probeIcon と readIcon は CDN の URL へ X-Authorization なしで出る', async () => {
    const m = siteFixture({ 'iv-cdn.navvis.com': cdnRoute });
    expect(await m.session.probeIcon(CDN)).toEqual({ size: ICON.length, etag: '"c"' });
    expect(await m.session.readIcon(CDN, 1024)).toEqual(ICON);
    const calls = callsTo(m.f, 'iv-cdn.navvis.com');
    expect(calls.map((c) => [c.url, c.init.method ?? 'GET'])).toEqual([[CDN, 'HEAD'], [CDN, 'GET']]);
    for (const c of calls) expect(bearer(c)).toBeNull();
  });
  it.each<[string, string, string]>([
    ['b. data:', 'data:image/png;base64,AAAA', 'data'],
    ['c. 別のオリジン', 'https://icons.example/a.png', 'outside'],
    ['d. 読めない形', 'img/a%20b.png', 'unsafe'],
  ])('%s は要求を出さない', async (_n, ref, want) => {
    const m = siteFixture();
    const before = m.f.calls.length;
    expect(await m.session.probeIcon(ref)).toBe(want);
    await expect(m.session.readIcon(ref, 10)).rejects.toMatchObject({ kind: 'invalidArgument' });
    expect(m.f.calls.length).toBe(before);
  });
  it('e. CDN のリダイレクトの最後が CDN の外なら invalid(icon)', async () => {
    const m = siteFixture({ 'iv-cdn.navvis.com': (c) => withUrl(new Response(ICON as BodyInit, { status: 200 }), 'https://evil.example/a.png') });
    await expect(m.session.probeIcon(CDN)).rejects.toMatchObject({ kind: 'invalid', reason: 'icon' });
  });
  it('f. 表示の poi:icon も CDN の参照を認証なしで取る', async () => {
    const rows = [{ ...POI_ROWS[0]!, icon: CDN }];
    const m = poiSessionFixture({ '/api/site/7/pois': () => json(rows), 'iv-cdn.navvis.com': (c) => withUrl(new Response(PNG_BYTES as BodyInit, { status: 200 }), c.url) });
    const list = await m.session.listPois();
    const icon = await m.session.readPoiIcon(iconIdOf(list, 1));
    expect(icon.mime).toBe('image/png');
    const calls = callsTo(m.f, 'iv-cdn.navvis.com');
    expect(calls).toHaveLength(1);
    expect(bearer(calls[0]!)).toBeNull();
  });
});

describe('UT-6154 iconTrace はアイコンの解いた URL と、最後に失敗した応答の状態と見出しを返す', () => {
  it('a. 404 の応答の状態と Content-Type・Content-Length・Location、b. 外の参照は解いた URL だけ、c. data:・読めない形は null', async () => {
    const m = siteFixture({ 'img/poi_custom/': () => new Response('not found', { status: 404, headers: { 'Content-Type': 'text/plain', 'Content-Length': '9', Location: '/login' } }) });
    await expect(m.session.probeIcon('img/poi_custom/missing.png')).rejects.toMatchObject({ kind: 'notFound' });
    expect(m.session.iconTrace('img/poi_custom/missing.png')).toEqual({ url: 'https://x.example/iv/img/poi_custom/missing.png', status: 404, headers: { contentType: 'text/plain', contentLength: '9', location: '/login' } });
    expect(m.session.iconTrace('https://icons.example/a.png')).toEqual({ url: 'https://icons.example/a.png' });
    expect(m.session.iconTrace('data:image/png;base64,AA')).toEqual({ url: null });
    expect(m.session.iconTrace('img/a%20b.png')).toEqual({ url: null });
    expect(m.session.instanceUrl).toBe('https://x.example/iv');
  });
});
