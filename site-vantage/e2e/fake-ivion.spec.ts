// 偽 IVION 自身の確かめ(Electron なし)。データの形は製品の純関数の復号と突き合わせる(偽 IVION は製品のコードを読み込まない。読むのはこの確かめだけ)。
import { Agent, request as httpsRequest } from 'node:https';
import { brotliDecompressSync } from 'node:zlib';
import { expect, test } from '@playwright/test';
import { decodeNode } from '../src/renderer/view/node-decode.ts';
import { readHierarchyChunk } from '../src/shared/potree-hierarchy.ts';
import { CROP_AXIS_COLORS, CROP_CORNER_BORDER, CROP_CORNER_FILL, CROP_EDGE_COLOR, CROP_HOVER_COLOR } from '../src/renderer/view/crop-box.ts';
import { DATASET_COLORS, SK_MARKER_SIZE, skMarkers } from './fake-ivion/catalog.ts';
import { CORNER_MARKER_COLOR } from './fake-ivion/cloud.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { storedBrotli, storedBrotliSize, wrongLengthBrotli } from './fake-ivion/potree-encode.ts';

const ATTRS = [
  { name: 'position', size: 12 },
  { name: 'rgb', size: 6 },
];

let fake: FakeIvion;

test.afterEach(async () => {
  await (fake as FakeIvion | undefined)?.stop();
  fake = undefined as unknown as FakeIvion;
});

async function login(): Promise<string> {
  return fake.issueTokens('iv').accessToken;
}

async function signedUrl(token: string, site: number, prefix: string): Promise<string> {
  const res = await fetch(`${fake.F1}/api/site/${site}/storage/download/prefix/signed/url`, { method: 'POST', headers: { 'X-Authorization': `Bearer ${token}` }, body: JSON.stringify({ prefix_in_site: prefix }) });
  expect(res.status).toBe(200);
  return ((await res.json()) as { url: string }).url;
}

function fileUrl(base: string, site: number, prefix: string, file: string): string {
  const url = new URL(base);
  url.pathname = `${url.pathname.replace(/\/$/, '')}/${site}/${prefix}/${file}`;
  return url.toString();
}

const rangeOf = (offset: number, size: number): Record<string, string> => ({ Range: `bytes=${offset}-${offset + size - 1}` });

async function metadataOf(url: string): Promise<{ hierarchy: { firstChunkSize: number }; points: number; offset: number[]; scale: number[] }> {
  return (await (await fetch(url)).json()) as never;
}

test('無圧縮の Brotli と解凍の長さの不一致の Brotli が標準の解凍で読める', () => {
  for (const length of [1, 100, 65536, 65537, 1 << 20, (1 << 20) + 1, (1 << 24) + 5]) {
    const data = Buffer.alloc(length, 7);
    const stored = storedBrotli(data);
    expect(stored.byteLength).toBe(storedBrotliSize(length));
    expect(brotliDecompressSync(stored).equals(data)).toBe(true);
  }
  for (const size of [64, 5000, 70000, 2_000_000]) {
    const wrong = wrongLengthBrotli(size);
    expect(wrong.byteLength).toBe(size);
    expect(brotliDecompressSync(wrong).byteLength).toBeLessThan(size);
  }
  expect(() => brotliDecompressSync(Buffer.alloc(64, 0xff))).toThrow();
});

test('D1 の階層とノードが製品の復号で読め、箱の中の赤になる。Range は 206', async () => {
  fake = await FakeIvion.start();
  const token = await login();
  const base = await signedUrl(token, 101, 'datasets_web/red');
  const meta = await metadataOf(fileUrl(base, 101, 'datasets_web/red', 'cloud/metadata.json'));
  expect(meta.points).toBe(9000);
  const hierarchy = await fetch(fileUrl(base, 101, 'datasets_web/red', 'cloud/hierarchy.bin'), { headers: rangeOf(0, meta.hierarchy.firstChunkSize) });
  expect(hierarchy.status).toBe(206);
  const chunk = readHierarchyChunk(new Uint8Array(await hierarchy.arrayBuffer()), 'r', false);
  expect(chunk.nodes.map((n) => n.name)).toEqual(['r', 'r0', 'r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7']);
  const r7 = chunk.nodes.at(-1)!;
  const res = await fetch(fileUrl(base, 101, 'datasets_web/red', 'cloud/octree.bin'), { headers: rangeOf(r7.offset!, r7.size!) });
  expect(res.status).toBe(206);
  expect(res.headers.get('content-range')).toMatch(new RegExp(`^bytes ${r7.offset}-${r7.offset! + r7.size! - 1}/\\d+$`));
  const bytes = brotliDecompressSync(Buffer.from(await res.arrayBuffer()));
  const decoded = decodeNode({ points: r7.points, bytes, mask: null, attributes: ATTRS, scale: [0.001, 0.001, 0.001], offset: [0, 0, 0], origin: [8, 8, 8], colorDivisor: 256 });
  expect(decoded.points).toBe(1000);
  for (let i = 0; i < 3000; i++) {
    expect(decoded.positions[i]).toBeGreaterThanOrEqual(0);
    expect(decoded.positions[i]).toBeLessThan(8.001);
  }
  expect([decoded.colors[0], decoded.colors[1], decoded.colors[2]]).toEqual([255, 0, 0]);
});

test('D13 の 16 ビットを超える位置、D10 の proxy、D8 の可視性の階層が読める', async () => {
  fake = await FakeIvion.start();
  const token = await login();
  const large = await signedUrl(token, 107, 'datasets_web/large');
  const lm = await metadataOf(fileUrl(large, 107, 'datasets_web/large', 'cloud/metadata.json'));
  const lc = readHierarchyChunk(new Uint8Array(await (await fetch(fileUrl(large, 107, 'datasets_web/large', 'cloud/hierarchy.bin'), { headers: rangeOf(0, lm.hierarchy.firstChunkSize) })).arrayBuffer()), 'r', false);
  const lr = lc.nodes.at(-1)!;
  const lb = brotliDecompressSync(Buffer.from(await (await fetch(fileUrl(large, 107, 'datasets_web/large', 'cloud/octree.bin'), { headers: rangeOf(lr.offset!, lr.size!) })).arrayBuffer()));
  const ld = decodeNode({ points: lr.points, bytes: lb, mask: null, attributes: ATTRS, scale: [0.001, 0.001, 0.001], offset: [0, 0, 0], origin: [500, 500, 500], colorDivisor: 256 });
  expect(Math.max(...ld.positions)).toBeGreaterThan(400);
  expect(Math.max(...ld.positions)).toBeLessThan(500.01);
  expect(Math.min(...ld.positions)).toBeGreaterThanOrEqual(0);

  const proxy = await signedUrl(token, 104, 'datasets_web/proxy');
  const pm = await metadataOf(fileUrl(proxy, 104, 'datasets_web/proxy', 'cloud/metadata.json'));
  const root = readHierarchyChunk(new Uint8Array(await (await fetch(fileUrl(proxy, 104, 'datasets_web/proxy', 'cloud/hierarchy.bin'), { headers: rangeOf(0, pm.hierarchy.firstChunkSize) })).arrayBuffer()), 'r', false);
  expect(root.proxies.map((p) => p.name)).toEqual(['r0']);
  expect(root.nodes).toHaveLength(8);
  const pr = root.proxies[0]!;
  expect(pr.offset).toBeGreaterThanOrEqual(pm.hierarchy.firstChunkSize);
  const sub = readHierarchyChunk(new Uint8Array(await (await fetch(fileUrl(proxy, 104, 'datasets_web/proxy', 'cloud/hierarchy.bin'), { headers: rangeOf(pr.offset!, pr.size!) })).arrayBuffer()), 'r0', false);
  expect(sub.nodes.map((n) => n.name)).toEqual(['r0']);

  const vis = await signedUrl(token, 103, 'datasets_web/vis');
  const vm = await metadataOf(fileUrl(vis, 103, 'datasets_web/vis', 'cloud_attributes/visibility/metadata.json'));
  const vc = readHierarchyChunk(new Uint8Array(await (await fetch(fileUrl(vis, 103, 'datasets_web/vis', 'cloud_attributes/visibility/hierarchy.bin'), { headers: rangeOf(0, vm.hierarchy.firstChunkSize) })).arrayBuffer()), 'r', true);
  expect(vc.nodes.map((n) => [n.name, n.visibility])).toEqual([['r', 1], ['r0', 2], ['r1', 0]]);
  const mask = vc.nodes[2]!;
  const mb = brotliDecompressSync(Buffer.from(await (await fetch(fileUrl(vis, 103, 'datasets_web/vis', 'cloud_attributes/visibility/octree.bin'), { headers: rangeOf(mask.offset!, mask.size!) })).arrayBuffer()));
  expect(mb.byteLength).toBe(1000);
  expect(mb.reduce((s, v) => s + (v === 0 ? 1 : 0), 0)).toBe(500);
  const novis = await signedUrl(token, 103, 'datasets_web/novis');
  expect((await fetch(fileUrl(novis, 103, 'datasets_web/novis', 'cloud_attributes/visibility/metadata.json'))).status).toBe(404);
});

test('総合試験の大きなデータセットは要求の時点で作り、proxy を辿れて読める', async () => {
  fake = await FakeIvion.start({ catalog: 'system' });
  expect(fake.marker).toMatch(/^STSECRET[0-9a-f]+$/);
  const token = fake.issueTokens('iv').accessToken;
  expect(token).toContain(fake.marker);
  const base = await signedUrl(token, 206, 'datasets_web/l1');
  expect(base).toContain(fake.marker);
  const meta = await metadataOf(fileUrl(base, 206, 'datasets_web/l1', 'cloud/metadata.json'));
  expect(meta.points).toBe(200_000_000);
  const read = async (o: number, s: number, f: string): Promise<Uint8Array> => {
    const res = await fetch(fileUrl(base, 206, 'datasets_web/l1', f), { headers: rangeOf(o, s) });
    expect(res.status).toBe(206);
    return new Uint8Array(await res.arrayBuffer());
  };
  let chunk = readHierarchyChunk(await read(0, meta.hierarchy.firstChunkSize, 'cloud/hierarchy.bin'), 'r', false);
  let total = chunk.nodes.reduce((s, n) => s + n.points, 0);
  expect(chunk.proxies).toHaveLength(512);
  const proxy = chunk.proxies.find((p) => p.name === 'r777')!;
  chunk = readHierarchyChunk(await read(proxy.offset!, proxy.size!, 'cloud/hierarchy.bin'), 'r777', false);
  total += chunk.nodes.reduce((s, n) => s + n.points, 0);
  expect(total).toBeGreaterThan(0);
  const deepProxy = chunk.proxies.at(-1)!;
  expect(deepProxy.name).toBe('r777777');
  const leaf = readHierarchyChunk(await read(deepProxy.offset!, deepProxy.size!, 'cloud/hierarchy.bin'), 'r777777', false);
  expect(leaf.nodes).toHaveLength(1);
  const n = leaf.nodes[0]!;
  const bytes = brotliDecompressSync(Buffer.from(await read(n.offset!, n.size!, 'cloud/octree.bin')));
  const decoded = decodeNode({ points: n.points, bytes, mask: null, attributes: ATTRS, scale: [0.001, 0.001, 0.001], offset: [0, 0, 0], origin: [3937.5, 3937.5, 3937.5], colorDivisor: 256 });
  expect(decoded.points).toBe(n.points);
  expect(Math.max(...decoded.positions)).toBeLessThanOrEqual(62.51);
  expect(Math.min(...decoded.positions)).toBeGreaterThanOrEqual(-0.01);
  const sa = await signedUrl(token, 201, 'datasets_web/sa-red');
  const whole = await fetch(fileUrl(sa, 201, 'datasets_web/sa-red', 'cloud/octree.bin'), { method: 'GET', signal: AbortSignal.timeout(30_000), headers: rangeOf(0, 16) });
  expect(Number(whole.headers.get('content-range')!.split('/')[1])).toBeGreaterThanOrEqual(2 ** 30);
  await whole.arrayBuffer();
});

test('認証・署名・手順 S の差し替えが効き、記録に残る', async () => {
  fake = await FakeIvion.start();
  expect((await fetch(`${fake.F1}/api/sites`)).status).toBe(401);
  expect((await fetch(`${fake.FE}/version.json`)).status).toBe(200);
  const token = await login();
  const auth = { 'X-Authorization': `Bearer ${token}` };
  expect(((await (await fetch(`${fake.F1}/api/sites`, { headers: auth })).json()) as { id: number }[]).map((s) => s.id)).toEqual([105, 103, 101, 107, 102, 106, 104, 108]);
  // /iv のトークンは /other で通らず、/empty は 0 件。
  expect((await fetch(`${fake.F2}/api/sites`, { headers: auth })).status).toBe(401);
  const fe = fake.issueTokens('empty').accessToken;
  expect(await (await fetch(`${fake.FE}/api/sites`, { headers: { 'X-Authorization': `Bearer ${fe}` } })).json()).toEqual([]);
  // mandate の一連。
  const mandate = (await (await fetch(`${fake.F1}/api/auth/mandate/request`, { method: 'POST' })).json()) as { authorization_token: string; exchange_token: string };
  const validate = async (): Promise<Record<string, unknown>> => (await (await fetch(`${fake.F1}/api/auth/mandate/validate?authorization_token=${encodeURIComponent(mandate.authorization_token)}`)).json()) as never;
  expect(await validate()).toEqual({ authorized: false, exchanged: false, expired: false });
  expect((await fetch(`${fake.F1}/api/auth/mandate/exchange`, { method: 'POST', body: JSON.stringify({ exchange_token: mandate.exchange_token }) })).status).toBe(400);
  fake.authorize(`${fake.F1}?mandate=${encodeURIComponent(mandate.authorization_token)}&supplicant=SiteVantage`);
  expect((await validate())['authorized']).toBe(true);
  const exchanged = (await (await fetch(`${fake.F1}/api/auth/mandate/exchange`, { method: 'POST', body: JSON.stringify({ exchange_token: mandate.exchange_token }) })).json()) as { access_token: string; refresh_token: string; principal: { username: string } };
  expect(exchanged.principal.username).toBe('user01');
  expect(JSON.parse(Buffer.from(exchanged.access_token.split('.')[1]!, 'base64url').toString())).toMatchObject({ SVSECRET: expect.stringContaining('SVSECRET') });
  const refreshed = (await (await fetch(`${fake.F1}/api/auth/refresh_access_token`, { method: 'POST', body: JSON.stringify({ refresh_token: exchanged.refresh_token }) })).json()) as { access_token: string };
  expect(refreshed.access_token).not.toBe(exchanged.access_token);
  fake.revokeAccessTokens();
  expect((await fetch(`${fake.F1}/api/sites`, { headers: auth })).status).toBe(401);
  const fresh = { 'X-Authorization': `Bearer ${fake.issueTokens('iv').accessToken}` };

  // 状態コード・回数・JSON 破損・redirect・drop。
  const once = fake.inject({ path: '/api/sites', count: 1, action: { type: 'status', status: 503 } });
  expect((await fetch(`${fake.F1}/api/sites`, { headers: fresh })).status).toBe(503);
  expect((await fetch(`${fake.F1}/api/sites`, { headers: fresh })).status).toBe(200);
  once.remove();
  const broken = fake.inject({ path: '/api/sites', action: { type: 'corruptJson' } });
  await expect((await fetch(`${fake.F1}/api/sites`, { headers: fresh })).json()).rejects.toThrow();
  broken.remove();
  const dropped = fake.inject({ path: '/api/sites', action: { type: 'drop' } });
  // 壊れた JSON の後に閉じられた keep-alive のソケットへ次の要求を送ると、サーバへ届く前にクライアント側で失敗して記録が残らないことがある(負荷で揺れる)。届くまで送り直す。
  await expect.poll(async () => {
    await expect(fetch(`${fake.F1}/api/sites`, { headers: fresh })).rejects.toThrow();
    return fake.records.at(-1)!.dropped;
  }).toBe(true);
  dropped.remove();
  const moved = fake.inject({ path: '/api/sites', action: { type: 'redirect', location: 'http://127.0.0.1:1/x' } });
  expect((await fetch(`${fake.F1}/api/sites`, { headers: fresh, redirect: 'manual' })).headers.get('location')).toBe('http://127.0.0.1:1/x');
  moved.remove();

  // hold: 解放で既定の応答。切られた接続は aborted。
  const hold = fake.inject({ path: '/api/sites', action: { type: 'hold' } });
  const pending = fetch(`${fake.F1}/api/sites`, { headers: fresh });
  await hold.waitHeld();
  expect(hold.held()[0]!.holding).toBe(true);
  hold.release();
  expect((await pending).status).toBe(200);
  const hold2 = fake.inject({ path: '/api/sites', action: { type: 'hold' } });
  const controller = new AbortController();
  const abandoned = fetch(`${fake.F1}/api/sites`, { headers: fresh, signal: controller.signal }).catch(() => null);
  await hold2.waitHeld();
  const heldRecord = hold2.held()[0]!;
  controller.abort();
  await abandoned;
  await expect.poll(() => heldRecord.aborted).toBe(true);
  hold2.release();

  // データセットの指定は signed/url の本文で判定する。
  const signedFail = fake.inject({ dataset: 'D2', path: '/api/site/101/storage', action: { type: 'status', status: 500 } });
  const prefixPost = (prefix: string): Promise<Response> => fetch(`${fake.F1}/api/site/101/storage/download/prefix/signed/url`, { method: 'POST', headers: fresh, body: JSON.stringify({ prefix_in_site: prefix }) });
  expect((await prefixPost('datasets_web/green')).status).toBe(500);
  expect((await prefixPost('datasets_web/red')).status).toBe(200);
  signedFail.remove();

  // ノードの範囲への差し替えと、署名の失効。
  const accessToken = fresh['X-Authorization'].replace('Bearer ', '');
  const base = await signedUrl(accessToken, 101, 'datasets_web/red');
  const octree = fileUrl(base, 101, 'datasets_web/red', 'cloud/octree.bin');
  const range = fake.dataset('D1').cloud().nodeRange('cloud', 'r0')!;
  const nodeRule = fake.inject({ dataset: 'D1', node: 'r0', action: { type: 'shiftContentRange' } });
  const shifted = await fetch(octree, { headers: rangeOf(range.offset, range.size) });
  expect(shifted.headers.get('content-range')).toContain(`bytes ${range.offset + 1}-`);
  await shifted.arrayBuffer();
  expect(fake.records.at(-1)!.node).toBe('r0');
  nodeRule.remove();
  for (const [type, check] of [
    ['shortBody', (b: Uint8Array): boolean => b.byteLength < range.size],
    ['longBody', (b: Uint8Array): boolean => b.byteLength > range.size],
    ['corruptBrotli', (b: Uint8Array): boolean => b.every((v) => v === 0xff)],
    ['wrongDecompressedLength', (b: Uint8Array): boolean => b.byteLength === range.size && brotliDecompressSync(b).byteLength !== 24000],
  ] as const) {
    const rule = fake.inject({ dataset: 'D1', node: 'r0', action: { type } });
    expect(check(new Uint8Array(await (await fetch(octree, { headers: rangeOf(range.offset, range.size) })).arrayBuffer())), type).toBe(true);
    rule.remove();
  }
  const whole = fake.inject({ dataset: 'D1', node: 'r0', action: { type: 'full200', apparentBytes: 2 ** 30 } });
  const stream = await fetch(octree, { headers: rangeOf(range.offset, range.size) });
  expect(stream.status).toBe(200);
  expect(stream.headers.get('content-range')).toBeNull();
  const wholeRecord = fake.records.at(-1)!;
  await stream.body!.cancel();
  await expect.poll(() => wholeRecord.aborted).toBe(true);
  expect(wholeRecord.bytesSent).toBeLessThan(2 ** 30);
  whole.remove();
  const plain = await fetch(octree);
  expect(plain.status).toBe(200);
  await plain.arrayBuffer();
  expect((await fetch(octree.replace(/sig=[^&]+/, 'sig=nope'), { headers: rangeOf(0, 1) })).status).toBe(403);
  fake.revokeSignedUrls();
  expect((await fetch(octree, { headers: rangeOf(0, 1) })).status).toBe(403);

  // 記録の項目と、機密の控え。
  const sites = fake.records.filter((r) => r.subPath === '/api/sites' && r.tokenVersion !== null);
  expect(sites.length).toBeGreaterThan(0);
  expect(fake.secrets()).toContain(token);
  fake.setVersion('iv', '11.9.4');
  expect(await (await fetch(`${fake.F1}/version.json`)).json()).toEqual({ version: '11.9.4' });
  expect((await fetch(`${fake.F1}/api/site/101/affine_ref_sys/1002?include_site_transform=true`, { headers: fresh })).status).toBe(200);
  const transform = (await (await fetch(`${fake.F1}/api/site/101/affine_ref_sys/1002?include_site_transform=true`, { headers: fresh })).json()) as { site_transform: { tx: number; r11: number } };
  expect(transform.site_transform).toMatchObject({ tx: 40, r11: 1 });
});

test('HEAD・ETag・Range 0-0・HEAD の拒否の差し替え・ETag を切る・版の変更(キャッシュの版と差分の足場)', async () => {
  fake = await FakeIvion.start();
  const token = await login();
  const base = await signedUrl(token, 101, 'datasets_web/red');
  const octree = fileUrl(base, 101, 'datasets_web/red', 'cloud/octree.bin');
  const size = fake.dataset('D1').cloud().file('cloud', 'octree.bin')!.size;
  const head = await fetch(octree, { method: 'HEAD' });
  expect(head.status).toBe(200);
  expect(Number(head.headers.get('content-length'))).toBe(size);
  const etag = head.headers.get('etag');
  expect(etag).toMatch(/^"[0-9a-f]{40}"$/);
  expect((await head.arrayBuffer()).byteLength).toBe(0);
  expect(fake.records.at(-1)).toMatchObject({ method: 'HEAD', dataset: 'D1', layer: 'cloud', file: 'octree.bin', status: 200 });
  // GET の 206 にも同じ ETag。Range 0-0 は 1 バイトと全長。
  const first = await fetch(octree, { headers: { Range: 'bytes=0-0' } });
  expect(first.status).toBe(206);
  expect(first.headers.get('content-range')).toBe(`bytes 0-0/${size}`);
  expect(first.headers.get('etag')).toBe(etag);
  expect((await first.arrayBuffer()).byteLength).toBe(1);
  // metadata.json の HEAD も長さと ETag を返す。
  const metaHead = await fetch(fileUrl(base, 101, 'datasets_web/red', 'cloud/metadata.json'), { method: 'HEAD' });
  const metaGet = await fetch(fileUrl(base, 101, 'datasets_web/red', 'cloud/metadata.json'));
  expect(Number(metaHead.headers.get('content-length'))).toBe((await metaGet.arrayBuffer()).byteLength);
  expect(metaHead.headers.get('etag')).toBe(metaGet.headers.get('etag'));
  // 署名の無い HEAD は 403。
  expect((await fetch(fileUrl(`${fake.F1}/_cdn/?sig=nope`, 101, 'datasets_web/red', 'cloud/octree.bin'), { method: 'HEAD' })).status).toBe(403);
  // HEAD だけを 405・403・501 にできる。GET は通る。
  for (const status of [405, 403, 501]) {
    const rule = fake.inject({ method: 'HEAD', action: { type: 'status', status } });
    expect((await fetch(octree, { method: 'HEAD' })).status).toBe(status);
    expect((await fetch(octree, { headers: { Range: 'bytes=0-0' } })).status).toBe(206);
    rule.remove();
  }
  // ETag を切る。
  fake.setEtagEnabled('iv', false);
  expect((await fetch(octree, { method: 'HEAD' })).headers.get('etag')).toBeNull();
  expect((await fetch(octree, { headers: { Range: 'bytes=0-0' } })).headers.get('etag')).toBeNull();
  fake.setEtagEnabled('iv', true);
  // 版の変更: そのデータセットの ETag だけが変わる。
  const otherBase = await signedUrl(token, 101, 'datasets_web/green');
  const otherUrl = fileUrl(otherBase, 101, 'datasets_web/green', 'cloud/octree.bin');
  const otherEtag = (await fetch(otherUrl, { method: 'HEAD' })).headers.get('etag');
  fake.bumpDataset('D1');
  expect((await fetch(octree, { method: 'HEAD' })).headers.get('etag')).not.toBe(etag);
  expect((await fetch(otherUrl, { method: 'HEAD' })).headers.get('etag')).toBe(otherEtag);
});

test('images の一覧と .nvr の配信(HEAD・Range・全体)と、差し替え・追加・削除', async () => {
  fake = await FakeIvion.start();
  const token = await login();
  const auth = { 'X-Authorization': `Bearer ${token}` };
  expect((await fetch(`${fake.F1}/api/site/101/images`)).status).toBe(401);
  expect((await fetch(`${fake.F1}/api/site/999/images`, { headers: auth })).status).toBe(404);
  const rows = (await (await fetch(`${fake.F1}/api/site/101/images`, { headers: auth })).json()) as { id: number; dataset_id: number; storage_file_path: string; file_path: string; hidden: boolean }[];
  const images = fake.images(101);
  expect(rows).toHaveLength(10);
  expect(rows.map((r) => r.id)).toEqual(images.map((i) => i.id));
  const red = images.find((i) => i.datasetKey === 'D1')!;
  expect(rows.find((r) => r.id === red.id)).toEqual({ id: red.id, dataset_id: 1, storage_file_path: '101/datasets_web/red/pano/1.nvr', file_path: '1.nvr', hidden: false });
  expect(red.size).toBeGreaterThanOrEqual(20_000);
  expect(red.size).toBeLessThan(60_000);

  const base = await signedUrl(token, 101, 'datasets_web/red');
  const url = fileUrl(base, 101, 'datasets_web/red', red.file);
  const head = await fetch(url, { method: 'HEAD' });
  expect(head.status).toBe(200);
  expect(Number(head.headers.get('content-length'))).toBe(red.size);
  expect(head.headers.get('etag')).toBe(red.etag);
  const whole = await fetch(url);
  expect(whole.status).toBe(200);
  expect(Buffer.from(await whole.arrayBuffer()).equals(red.bytes)).toBe(true);
  const ranged = await fetch(url, { headers: { Range: `bytes=0-${red.size - 1}` } });
  expect(ranged.status).toBe(206);
  expect(ranged.headers.get('content-range')).toBe(`bytes 0-${red.size - 1}/${red.size}`);
  expect(ranged.headers.get('etag')).toBe(red.etag);
  expect(Buffer.from(await ranged.arrayBuffer()).equals(red.bytes)).toBe(true);
  const one = await fetch(url, { headers: { Range: 'bytes=0-0' } });
  expect(one.headers.get('content-range')).toBe(`bytes 0-0/${red.size}`);
  expect(fake.records.filter((r) => r.file === red.file && r.dataset === 'D1').map((r) => r.method)).toEqual(['HEAD', 'GET', 'GET', 'GET']);
  // 別のデータセットの署名では読めない。無い番号は 404。
  const green = await signedUrl(token, 101, 'datasets_web/green');
  expect((await fetch(fileUrl(green, 101, 'datasets_web/red', red.file))).status).toBe(403);
  expect((await fetch(fileUrl(base, 101, 'datasets_web/red', 'pano/99.nvr'))).status).toBe(404);

  // 差し替え: 大きさか ETag が変わる。追加と削除は一覧に出る。
  const replaced = fake.replaceImage(101, red.id);
  expect(replaced.etag).not.toBe(red.etag);
  expect(replaced.bytes.equals(red.bytes)).toBe(false);
  expect((await fetch(url, { method: 'HEAD' })).headers.get('etag')).toBe(replaced.etag);
  const added = fake.addImage(101, 'D1');
  expect(added.storagePath).toBe('101/datasets_web/red/pano/3.nvr');
  fake.removeImage(101, images[1]!.id);
  const after = (await (await fetch(`${fake.F1}/api/site/101/images`, { headers: auth })).json()) as { id: number }[];
  expect(after.map((r) => r.id)).toEqual([...images.map((i) => i.id).filter((id) => id !== images[1]!.id), added.id]);
  expect((await fetch(fileUrl(base, 101, 'datasets_web/red', added.file))).status).toBe(200);
});

test('gridmap_filename と 2D マップの画像、site_model・POI の一覧とアイコン、その差し替え', async () => {
  fake = await FakeIvion.start();
  const token = await login();
  const auth = { 'X-Authorization': `Bearer ${token}` };
  const rows = (await (await fetch(`${fake.F1}/api/site/101/datasets`, { headers: auth })).json()) as { id: number; gridmap_filename?: string }[];
  expect(rows.find((r) => r.id === 1)!.gridmap_filename).toBe('101/datasets_web/red/maps/map.2cm.png');
  expect(rows.find((r) => r.id === 2)).not.toHaveProperty('gridmap_filename');
  const map = fake.gridmap('D1')!;
  expect(fake.gridmap('D2')).toBeNull();
  expect(map.file).toBe('maps/map.2cm.png');
  expect(map.bytes.subarray(0, 4).toString('latin1')).toBe('\x89PNG');

  const base = await signedUrl(token, 101, 'datasets_web/red');
  const url = fileUrl(base, 101, 'datasets_web/red', map.file);
  const head = await fetch(url, { method: 'HEAD' });
  expect(head.status).toBe(200);
  expect(Number(head.headers.get('content-length'))).toBe(map.size);
  expect(head.headers.get('etag')).toBe(map.etag);
  const ranged = await fetch(url, { headers: { Range: `bytes=0-${map.size - 1}` } });
  expect(ranged.status).toBe(206);
  expect(Buffer.from(await ranged.arrayBuffer()).equals(map.bytes)).toBe(true);
  expect(fake.records.at(-1)).toMatchObject({ dataset: 'D1', file: 'maps/map.2cm.png', status: 206 });
  expect((await fetch(fileUrl(base, 101, 'datasets_web/red', 'maps/other.png'))).status).toBe(404);
  // 差し替え: 画像を作り直す・名前を変える・外す。
  const replaced = fake.replaceGridmap('D1');
  expect(replaced.etag).not.toBe(map.etag);
  expect((await fetch(url, { method: 'HEAD' })).headers.get('etag')).toBe(replaced.etag);
  fake.setGridmapFilename('D1', 'maps/map.5cm.png');
  expect(((await (await fetch(`${fake.F1}/api/site/101/datasets`, { headers: auth })).json()) as { id: number; gridmap_filename?: string }[]).find((r) => r.id === 1)!.gridmap_filename).toBe('maps/map.5cm.png');
  expect((await fetch(fileUrl(base, 101, 'datasets_web/red', 'maps/map.5cm.png'))).status).toBe(200);
  expect((await fetch(url)).status).toBe(404);
  fake.setGridmapFilename('D1', null);
  expect(fake.gridmap('D1')).toBeNull();
  fake.setGridmapFilename('D1', undefined);
  expect(fake.gridmap('D1')!.filename).toBe('101/datasets_web/red/maps/map.2cm.png');

  // site_model と POI は認証つきの JSON。
  expect((await fetch(`${fake.F1}/api/site/101/site_model`)).status).toBe(401);
  expect((await fetch(`${fake.F1}/api/site/999/site_model`, { headers: auth })).status).toBe(404);
  const model = await (await fetch(`${fake.F1}/api/site/101/site_model`, { headers: auth })).json();
  expect(model).toEqual(fake.siteModel(101));
  fake.setSiteModel(101, { site_id: 101, buildings: [] });
  expect(await (await fetch(`${fake.F1}/api/site/101/site_model`, { headers: auth })).json()).toEqual({ site_id: 101, buildings: [] });
  fake.setSiteModel(101, null);
  expect(await (await fetch(`${fake.F1}/api/site/101/site_model`, { headers: auth })).json()).toEqual(model);
  const types = (await (await fetch(`${fake.F1}/api/site/101/poi_types`, { headers: auth })).json()) as { icon: string }[];
  // 101(Alpha 現場)は POI の表示の見本の本文を配る。icon の目印は偽 IVION の目印に替わる。
  expect(types.map((t) => t.icon)).toEqual(['img/poi_navvis/extinguisher.png', 'img/poi_navvis/exit.png', 'img/poi_navvis/access_steps.png']);
  const pois = (await (await fetch(`${fake.F1}/api/site/101/pois`, { headers: auth })).json()) as { icon: string | null }[];
  expect(pois.map((p) => p.icon)).toEqual([null, `img/poi_navvis/exit_custom.png?x_authorization=${fake.marker}&v=2`, null, 'https://cdn.example/elsewhere.png']);
  expect(((await (await fetch(`${fake.F1}/api/site/101/poi_type_groups`, { headers: auth })).json()) as unknown[]).length).toBe(2);
  // 見本の無いサイト(102)は既定の本文。
  const defaults = (await (await fetch(`${fake.F1}/api/site/102/pois`, { headers: auth })).json()) as { icon: string | null }[];
  expect(defaults.map((p) => p.icon)).toEqual([null, 'img/poi_custom/marker_red.png', 'https://icons.example.invalid/img/external.png']);
  fake.setPois(101, { pois: [] });
  expect(await (await fetch(`${fake.F1}/api/site/101/pois`, { headers: auth })).json()).toEqual([]);
  expect(await (await fetch(`${fake.F1}/api/site/101/poi_types`, { headers: auth })).json()).toEqual(types);

  // アイコンはインスタンスの下の img/(HEAD の長さと ETag、GET の本文)。
  const icon = fake.icon('img/poi_navvis/access_steps.png')!;
  const iconHead = await fetch(`${fake.F1}/img/poi_navvis/access_steps.png`, { method: 'HEAD', headers: auth });
  expect(iconHead.status).toBe(200);
  expect(Number(iconHead.headers.get('content-length'))).toBe(icon.size);
  expect(iconHead.headers.get('etag')).toBe(icon.etag);
  expect(Buffer.from(await (await fetch(`${fake.F1}/img/poi_navvis/access_steps.png`, { headers: auth })).arrayBuffer()).equals(icon.bytes)).toBe(true);
  expect(fake.records.at(-1)).toMatchObject({ method: 'GET', file: 'img/poi_navvis/access_steps.png', hasAuthorization: true, status: 200 });
  const newIcon = fake.replaceIcon('img/poi_navvis/access_steps.png');
  expect(newIcon.etag).not.toBe(icon.etag);
  fake.removeIcon('img/poi_navvis/access_steps.png');
  // アイコンは認証を要る(認証なしは 401)。消したものは認証つきで 404。
  expect((await fetch(`${fake.F1}/img/poi_navvis/access_steps.png`, { method: 'HEAD' })).status).toBe(401);
  expect((await fetch(`${fake.F1}/img/poi_navvis/access_steps.png`, { method: 'HEAD', headers: auth })).status).toBe(404);
});

test('届かない: インスタンスの API・認証・version.json と CDN の接続を切れ、記録に残り、戻せる', async () => {
  fake = await FakeIvion.start();
  const token = await login();
  const auth = { 'X-Authorization': `Bearer ${token}` };
  const base = await signedUrl(token, 101, 'datasets_web/red');
  const octree = fileUrl(base, 101, 'datasets_web/red', 'cloud/octree.bin');
  fake.setUnreachable('iv', true);
  await expect(fetch(`${fake.F1}/api/sites`, { headers: auth })).rejects.toThrow();
  await expect(fetch(`${fake.F1}/version.json`)).rejects.toThrow();
  await expect(fetch(`${fake.F1}/api/auth/refresh_access_token`, { method: 'POST', body: '{}' })).rejects.toThrow();
  await expect(fetch(`${fake.F1}/img/poi_navvis/access_steps.png`)).rejects.toThrow();
  expect(fake.records.at(-1)).toMatchObject({ subPath: '/img/poi_navvis/access_steps.png', dropped: true, status: null });
  // 他のインスタンスと CDN は届く。
  expect((await fetch(`${fake.F2}/version.json`)).status).toBe(200);
  expect((await fetch(octree, { headers: { Range: 'bytes=0-0' } })).status).toBe(206);
  fake.setCdnUnreachable(true);
  await expect(fetch(octree, { headers: { Range: 'bytes=0-0' } })).rejects.toThrow();
  expect(fake.records.at(-1)).toMatchObject({ dataset: null, dropped: true });
  fake.setCdnUnreachable(false);
  fake.setUnreachable('iv', false);
  expect((await fetch(`${fake.F1}/api/sites`, { headers: auth })).status).toBe(200);
  expect((await fetch(octree, { headers: { Range: 'bytes=0-0' } })).status).toBe(206);
});

test('自己署名の https でも立てられる', async () => {
  fake = await FakeIvion.start({ catalog: 'none', tls: true });
  expect(fake.F1.startsWith('https://127.0.0.1:')).toBe(true);
  const status = await new Promise<number>((resolve, reject) => {
    const req = httpsRequest(`${fake.F1}/version.json`, { agent: new Agent({ rejectUnauthorized: false }) }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on('error', reject);
    req.end();
  });
  expect(status).toBe(200);
  await expect(fetch(`${fake.F1}/version.json`)).rejects.toThrow();
});

test('S-K の目印 243 個が格子点の 0.2 m の立方体に 1,000 点ずつあり、色が互いに違い、データセットの色が取っ手の色と ±16 で重ならない', async () => {
  // 取っ手と辺の色(機能設計 §9.5)。製品の定数から引く。
  const hex = (c: string): number[] => [1, 3, 5].map((i) => Number.parseInt(c.slice(i, i + 2), 16));
  const handles = [CROP_EDGE_COLOR, CROP_HOVER_COLOR, ...CROP_AXIS_COLORS, CROP_CORNER_FILL, CROP_CORNER_BORDER].map((c) => ({ c, rgb: hex(c) }));
  const within = (a: readonly number[], b: readonly number[], m: number): boolean => a.every((v, i) => Math.abs(v - b[i]!) <= m);
  const to8 = (rgb: readonly number[]): number[] => rgb.map((v) => Math.floor(v / 256));
  const overlaps: string[] = [];
  for (const [name, rgb] of [...Object.entries(DATASET_COLORS).map(([k, v]) => [k, k.endsWith('_8') ? [...v] : to8(v)] as const), ['CORNER_MARKER_COLOR', to8(CORNER_MARKER_COLOR)] as const]) {
    for (const h of handles) if (within(rgb, h.rgb, 16)) overlaps.push(`${name} ${h.c}`);
  }
  const markers = skMarkers();
  for (const m of markers) for (const h of handles) if (within(m.rgb, h.rgb, 16)) overlaps.push(`S-K ${m.center.join(',')} ${h.c}`);
  // 重なるのは S-A の箱の 8 隅の目印(ST-34。白)と角の四角の白だけ(総合試験で S-A の角の四角を色で探さない前提。報告済み)。
  expect(overlaps).toEqual([`CORNER_MARKER_COLOR ${CROP_CORNER_FILL}`]);

  expect(markers).toHaveLength(243);
  const keys = new Set(markers.map((m) => m.center.join(',')));
  expect(keys.size).toBe(243);
  const missing: string[] = [];
  for (const x of [0, 2, 4, 6, 8, 10, 12, 14, 16]) for (const y of [0, 2, 4, 6, 8, 10, 12, 14, 16]) for (const z of [0, 2, 4]) if (!keys.has(`${x},${y},${z}`)) missing.push(`${x},${y},${z}`);
  expect(missing).toEqual([]);
  // 各チャネル 32 の倍数で、背景(ライト #fff・ダーク #0d1117)と ±32 で重ならず、どの 2 色もどれかのチャネルが 32 以上違う。
  expect(markers.filter((m) => !m.rgb.every((v) => v % 32 === 0 && v >= 0 && v <= 224) || within(m.rgb, [255, 255, 255], 32) || within(m.rgb, [13, 17, 23], 32))).toEqual([]);
  let close = 0;
  for (let i = 0; i < markers.length; i++) for (let j = i + 1; j < markers.length; j++) if (within(markers[i]!.rgb, markers[j]!.rgb, 31)) close++;
  expect(close).toBe(0);

  fake = await FakeIvion.start({ catalog: 'system' });
  const token = fake.issueTokens('iv').accessToken;
  const base = await signedUrl(token, 207, 'datasets_web/sk-markers');
  const meta = await metadataOf(fileUrl(base, 207, 'datasets_web/sk-markers', 'cloud/metadata.json'));
  expect(meta.points).toBe(243_000);
  const chunk = readHierarchyChunk(new Uint8Array(await (await fetch(fileUrl(base, 207, 'datasets_web/sk-markers', 'cloud/hierarchy.bin'), { headers: rangeOf(0, meta.hierarchy.firstChunkSize) })).arrayBuffer()), 'r', false);
  expect(chunk.nodes.map((n) => n.name)).toEqual(['r']);
  const r = chunk.nodes[0]!;
  const bytes = brotliDecompressSync(Buffer.from(await (await fetch(fileUrl(base, 207, 'datasets_web/sk-markers', 'cloud/octree.bin'), { headers: rangeOf(r.offset!, r.size!) })).arrayBuffer()));
  const decoded = decodeNode({ points: r.points, bytes, mask: null, attributes: ATTRS, scale: meta.scale as [number, number, number], offset: meta.offset as [number, number, number], origin: [0, 0, 0], colorDivisor: 256 });
  expect(decoded.points).toBe(243_000);
  // 各点は、色の一致する目印の中心から各軸 0.1 m(+ 丸め)の内。目印ごとに 1,000 点。
  const byColor = new Map(markers.map((m) => [m.rgb.join(','), { m, n: 0 }]));
  const half = SK_MARKER_SIZE / 2 + 0.0015;
  let unknown = 0;
  let outside = 0;
  for (let i = 0; i < decoded.points; i++) {
    const e = byColor.get(`${decoded.colors[i * 3]},${decoded.colors[i * 3 + 1]},${decoded.colors[i * 3 + 2]}`);
    if (e === undefined) {
      unknown++;
      continue;
    }
    for (let a = 0; a < 3; a++) if (Math.abs(decoded.positions[i * 3 + a]! - e.m.center[a]!) > half) outside++;
    e.n++;
  }
  expect({ unknown, outside }).toEqual({ unknown: 0, outside: 0 });
  expect([...byColor.values()].filter((e) => e.n !== 1000)).toEqual([]);
});
