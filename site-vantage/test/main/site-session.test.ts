// site-session.ts(詳細設計 §5.3〜§5.5・§5.7)。
import { brotliCompressSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { IvionError, IvionClient } from '../../src/main/ivion-client.ts';
import { ReadGate } from '../../src/main/node-fetcher.ts';
import { SiteSession, parseContentBox, parseSiteTransform, readJsonArray } from '../../src/main/site-session.ts';
import type { CloudReadRequest } from '../../src/shared/bridge-api.ts';
import { fakeFetch, json, type Route } from './ivion-fake.ts';
import { REAL_META, SIGNED_LIFETIME_MS, TRANSFORM as REAL_TRANSFORM, VISIBILITY_META, backendFixture, bearer, callsTo, deferred, hang, holdRoute, isAllowed, openedFixture, partial as partialResponse, prefixOf, readRequest, siteFixture, status, tick } from './site-fixture.ts';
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
    expect(m.allowlist.addSigned).toHaveBeenCalledWith('https://cdn.example');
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
    expect(await m.session.readHierarchy(req({ layer: 'visibility', size: 44 }))).toHaveLength(44);
    expect(m.f.calls.at(-1)!.url).toContain('cloud_attributes/visibility/hierarchy.bin');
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
    const m = await opened({ 'cloud/hierarchy.bin': () => partial(new Uint8Array(22), 0) });
    expect(await m.session.readHierarchy(req())).toHaveLength(22);
    const call = m.f.calls.at(-1)!;
    expect(new Headers(call.init.headers).get('Range')).toBe('bytes=0-21');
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
    const m = await opened({ 'cloud/hierarchy.bin': () => (n++, new Response(new Uint8Array(22))) });
    await expect(m.session.readHierarchy(req())).rejects.toMatchObject({ kind: 'invalid', reason: 'range' });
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
    const m = await opened({ 'cloud/hierarchy.bin': hanging });
    const a = m.session.readHierarchy(req({ requestId: 5 }));
    await expect(m.session.readHierarchy(req({ requestId: 5 }))).rejects.toMatchObject({ kind: 'invalidArgument' });
    m.session.cancel([5, 999]);
    await expect(a).rejects.toMatchObject({ kind: 'aborted' });
    const b = m.session.readHierarchy(req({ requestId: 5 }));
    m.session.cancel([5]);
    await expect(b).rejects.toMatchObject({ kind: 'aborted' });
  });
  it('閉じると進行中は aborted で、許可を消し、以後の要求も aborted', async () => {
    const hanging: Route = (c) =>
      new Promise<Response>((_r, reject) => {
        if (c.init.signal?.aborted) reject(new Error('aborted'));
        c.init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    const m = await opened({ 'cloud/hierarchy.bin': hanging });
    const a = m.session.readHierarchy(req());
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
      'cloud/hierarchy.bin': () => partialResponse(new Uint8Array(22), 0),
    });
    await m.session.listDatasets();
    await m.session.openDataset(1);
    expect(issued).toBe(2);
    expect(callsTo(m.f, 'cloud/metadata.json').map((c) => new URL(c.url).pathname.split('/')[1])).toEqual(['g1', 'g2']);
    await m.session.readHierarchy(readRequest());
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
    'cloud/hierarchy.bin': hang,
  });
  const handle = await m.openSite();
  await m.call(CHANNELS.datasetOpen, handle, 1);
  // 32 本が走り、1 本が待ち行列に入る。
  const reads = Array.from({ length: 33 }, (_, i) => m.call(CHANNELS.cloudReadHierarchy, readRequest({ handle, requestId: i + 1 })));
  await tick();
  expect(callsTo(m.f, 'cloud/hierarchy.bin')).toHaveLength(32);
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

it('UT-60 dataset:open の主経路は metadata・可視性・行列を返し、階層を読まない', async () => {
  const m = siteFixture({ 'visibility/metadata.json': () => json(VISIBILITY_META) });
  await m.session.listDatasets();
  const before = m.f.calls.length;
  const opened = await m.session.openDataset(1);
  const steps = m.f.calls.slice(before).map((c) => c.url);
  expect(steps).toHaveLength(4);
  expect(steps[0]).toContain('signed/url');
  expect(steps[1]).toContain('affine_ref_sys');
  expect(steps[2]).toContain('/cloud/metadata.json');
  expect(steps[3]).toContain('cloud_attributes/visibility/metadata.json');
  expect(Object.keys(opened).sort()).toEqual(['contentBox', 'matrix', 'metadata', 'visibility']);
  expect(opened.visibility).toEqual({ firstChunkSize: 44 });
  expect(m.f.calls.some((c) => c.url.includes('hierarchy.bin') || c.url.includes('octree.bin'))).toBe(false);
  expect(JSON.stringify(opened)).not.toMatch(/https?:\/\//);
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
  const m = await backendFixture({ 'cloud/hierarchy.bin': route });
  const handle = await m.openSite();
  await m.call(CHANNELS.datasetOpen, handle, 1);
  const reads = [1, 2, 3].map((id) => m.call(CHANNELS.cloudReadHierarchy, readRequest({ handle, requestId: id })));
  await tick();
  expect(held).toHaveLength(3);
  expect(await m.call(CHANNELS.cloudCancel, [1, 2])).toEqual({ ok: true, value: undefined });
  expect(held.map((h) => h.call.init.signal?.aborted)).toEqual([true, true, false]);
  expect(await reads[0]).toMatchObject({ ok: false, error: { kind: 'aborted' } });
  expect(await reads[1]).toMatchObject({ ok: false, error: { kind: 'aborted' } });
  held[2]!.resolve(partialResponse(new Uint8Array(22), 0));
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
  const m = await backendFixture({ 'cloud/hierarchy.bin': hang });
  const a1 = await m.openSite(7);
  await m.call(CHANNELS.datasetOpen, a1, 1);
  const running = m.call(CHANNELS.cloudReadHierarchy, readRequest({ handle: a1 }));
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
    const m = await backendFixture({ 'cloud/hierarchy.bin': route });
    const handle = await m.openSite();
    await m.call(CHANNELS.datasetOpen, handle, 1);
    const first = m.call(CHANNELS.cloudReadHierarchy, readRequest({ handle, requestId: 5 }));
    await tick();
    const count = m.f.calls.length;
    expect(await m.call(CHANNELS.cloudReadHierarchy, readRequest({ handle, requestId: 5 }))).toMatchObject(rejected);
    expect(m.f.calls.length).toBe(count);
    held[0]!.resolve(partialResponse(new Uint8Array(22), 0));
    expect(await first).toMatchObject({ ok: true });
    const again = m.call(CHANNELS.cloudReadHierarchy, readRequest({ handle, requestId: 5 }));
    await tick();
    expect(held).toHaveLength(2);
    held[1]!.resolve(partialResponse(new Uint8Array(22), 0));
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
      expect(Object.keys(r.value).sort()).toEqual(['datasets', 'handle']);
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
  it('pois:list の値の直列化に visibility_check・attributes・icon の文字列が無い', async () => {
    const m = poiSessionFixture();
    const list = await m.session.listPois();
    expect(Object.keys(list.pois[0]!).sort()).toEqual(['descriptions', 'iconId', 'id', 'importance', 'location', 'titles', 'typeId', 'updatedAt']);
    expect(Object.keys(list.types[0]!).sort()).toEqual(['groupId', 'iconId', 'id', 'name']);
    const text = JSON.stringify(list);
    for (const word of ['visibility_check', 'attributes', 'img/', 'png', POI_MARK, 'cdn.example', 'https:']) expect(text, word).not.toContain(word);
    expect(list.pois.find((p) => p.id === 4)!.iconId).toBeNull();
    expect(list.types.find((t) => t.id === 11)!.iconId).toBeNull();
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
    const icon = await m.session.readIcon(iconIdOf(list, 1));
    const call = m.f.calls.find((c) => c.url.includes('/img/a.png'))!;
    expect(call.url).toBe(`${POI_BASE}/img/a.png?v=1`);
    expect(call.url).not.toContain('x_authorization');
    expect(bearer(call)).toBe('Bearer opaque');
    expect(icon.mime).toBe('image/gif');
    expect([...icon.bytes]).toEqual([...GIF_BYTES]);
  });

  it('b. Content-Type が text/html で PNG のバイト列は image/png', async () => {
    const m = poiSessionFixture({ '/api/site/7/pois': () => json([row]), '/img/a.png': () => new Response(PNG_BYTES as BodyInit, { headers: { 'Content-Type': 'text/html' } }) });
    const icon = await m.session.readIcon(iconIdOf(await m.session.listPois(), 1));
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
    return m.session.readIcon(iconIdOf(await m.session.listPois(), 1));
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
    await expect(m.session.readIcon(999)).rejects.toMatchObject({ kind: 'invalidArgument' });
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
    await expect(m.session.readIcon(id)).rejects.toMatchObject({ kind });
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
      const box = settledOf(m.session.readIcon(id));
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
    const calls = [m.session.readIcon(id), m.session.readIcon(id), m.session.readIcon(id)];
    await tick();
    expect(h.held).toHaveLength(1);
    h.held[0]!.resolve(new Response(PNG_BYTES as BodyInit));
    const values = await Promise.all(calls);
    expect(values[1]).toBe(values[0]);
    expect(values[2]).toBe(values[0]);
    const again = m.session.readIcon(id);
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
