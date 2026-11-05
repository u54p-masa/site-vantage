// POIツールの main の書き込み(詳細設計 §26.8)と受け口(§26.2)。偽の fetch で要求を数える。行の形は 2026-11-05 の kke の実測の形。
import { describe, expect, it, vi } from 'vitest';
import type { IpcMainInvokeEvent, WebContents } from 'electron';
import { type IpcHandlers, registerIpc } from '../../src/main/ipc.ts';
import { IvionClient } from '../../src/main/ivion-client.ts';
import { ReadGate } from '../../src/main/node-fetcher.ts';
import { OriginAllowlist } from '../../src/main/network-guard.ts';
import type { OfflineStore } from '../../src/main/offline.ts';
import { canMakePublic, mergePoiRow, newPoiRow, parseGroupTree, parsePois } from '../../src/main/poi-source.ts';
import { SiteSession } from '../../src/main/site-session.ts';
import { POI_CHANNELS, type PoiCreate } from '../../src/shared/poi-api.ts';
import { type Call, type Route, fakeFetch, json } from './ivion-fake.ts';
import { POI_BASE, poiRoutes } from './site-fixture.ts';

/** kke の pois の行の形(値は伏せてある)。 */
const KKE_ROW = {
  security: { group_read: 291, group_write: 290, can_write: true },
  id: 57881066582986,
  scs_location: [-0.95, 1.79, -0.666],
  scs_orientation: [1.0, 0.0, 0.0, 0.0],
  dataset_location: null,
  dataset_orientation: null,
  dataset_id: null,
  poi_type_id: 3020,
  site_model_entity_id: 3005,
  titles: { ja: 'box' },
  descriptions: {},
  icon: null,
  custom_data: null,
  importance: 0.5,
  visibility_check: true,
  point_of_view: null,
  updated_date: 1793326174911,
  attributes: { RvcPoiModel: 'mmview', n: 1 as unknown as string },
};

const CREATE: PoiCreate = { location: [0, 0, -3776], orientation: [1, 0, 0, 0], typeId: 10, titles: { ja: 'T' }, descriptions: { ja: '<table></table>' }, attributes: { ID: 'A-1' } };

function session(routes: Readonly<Record<string, Route>> = {}, offline = false) {
  const f = fakeFetch(poiRoutes(routes));
  const client = new IvionClient({ instanceId: 'i', baseUrl: POI_BASE, fetch: f.fetch, tokens: { load: () => undefined, save: () => undefined, remove: () => undefined }, onChanged: () => undefined, onSessionLost: () => undefined });
  client.completeLogin({ accessToken: 'opaque', refreshToken: 'r' });
  const allowlist = new OriginAllowlist();
  allowlist.setInstances([POI_BASE]);
  const s = new SiteSession({ client, allowlist, gate: new ReadGate(), openGate: new ReadGate(4, Number.POSITIVE_INFINITY), resolveHost: async () => ['8.8.8.8'], siteId: 7, handle: 1, ...(offline ? { offline: {} as OfflineStore } : {}) });
  return { session: s, f };
}

const writes = (calls: readonly Call[], method: string): Call[] => calls.filter((c) => (c.init.method ?? 'GET') === method);
const bodyOf = (c: Call): Record<string, unknown>[] => JSON.parse(String(c.init.body)) as Record<string, unknown>[];

describe('UT-3410 parsePois は属性・エンティティ ID・姿勢・グループ・書けるかを読む', () => {
  it('kke の形の行と、項目の無い行', () => {
    const [a, b] = parsePois([KKE_ROW, { id: 2, scs_location: [1, 2, 3] }], POI_BASE);
    expect(a!.attributes).toEqual({ RvcPoiModel: 'mmview' });
    expect(a!.entityId).toBe(3005);
    expect(a!.orientation).toEqual([1, 0, 0, 0]);
    expect([a!.groupRead, a!.groupWrite, a!.canWrite]).toEqual([291, 290, true]);
    expect([b!.attributes, b!.entityId, b!.orientation, b!.groupRead, b!.groupWrite, b!.canWrite]).toEqual([{}, null, null, null, null, false]);
  });
});

describe('UT-3411 mergePoiRow は変える項目だけを差し替え、他の項目をそのまま残す', () => {
  it('位置・種別・グループ', () => {
    const out = mergePoiRow(KKE_ROW, { id: KKE_ROW.id, location: [1, 2, 3], typeId: 9, groupRead: 0 });
    expect(out['scs_location']).toEqual([1, 2, 3]);
    expect(out['poi_type_id']).toBe(9);
    expect(out['security']).toEqual({ group_read: 0, group_write: 290, can_write: true });
    for (const k of ['point_of_view', 'custom_data', 'titles', 'attributes', 'site_model_entity_id', 'updated_date']) expect(out[k], k).toEqual(KKE_ROW[k as keyof typeof KKE_ROW]);
    expect(KKE_ROW.security.group_read).toBe(291);
  });
  it('security の無い行には作らない', () => {
    expect('security' in mergePoiRow({ id: 1 }, { id: 1, groupRead: 0 })).toBe(false);
  });
});

describe('UT-3412 newPoiRow は mkr2poi と同じ項目で id を null にした行を作る', () => {
  it('作成の行', () => {
    const row = newPoiRow(CREATE);
    expect(row).toMatchObject({ id: null, scs_location: [0, 0, -3776], scs_orientation: [1, 0, 0, 0], poi_type_id: 10, titles: { ja: 'T' }, descriptions: { ja: '<table></table>' }, attributes: { ID: 'A-1' }, importance: 0.5, visibility_check: true, icon: null, custom_data: null });
  });
});

describe('UT-3413 parseGroupTree はサイトのグループの木を、canMakePublic はサイトの CAN_MAKE_PUBLIC を読む', () => {
  it('kke の形', () => {
    const g = (id: number, name: string, site: number, children: unknown[] = []): unknown => ({ security: {}, id, name, site_id: site, child_groups: children });
    const tree = parseGroupTree([g(289, 'Admin', 7, [g(290, 'Editor', 7, [g(291, 'Viewer', 7)]), g(5, 'Other', 8)]), g(6, 'X', 8)], 7);
    expect(tree).toEqual([{ id: 289, name: 'Admin', children: [{ id: 290, name: 'Editor', children: [{ id: 291, name: 'Viewer', children: [] }] }] }]);
    expect(canMakePublic({ site_permissions: { '7': ['CAN_CREATE_POIS', 'CAN_MAKE_PUBLIC'] } }, 7)).toBe(true);
    expect(canMakePublic({ site_permissions: { '8': ['CAN_MAKE_PUBLIC'] } }, 7)).toBe(false);
    expect(canMakePublic(null, 7)).toBe(false);
  });
});

describe('UT-3414 updatePois は控えの行に重ねて 50 件ずつ PUT し、控えに無い ID は送らずに失敗', () => {
  it('120 件は 50・50・20 件の 3 回', async () => {
    const rows = Array.from({ length: 120 }, (_, i) => ({ ...KKE_ROW, id: i + 1 }));
    const { session: s, f } = session({ '/api/site/7/pois': (c) => (c.init.method === 'PUT' ? json(bodyOf(c)) : json(rows)) });
    await s.listPois();
    const r = await s.updatePois(rows.map((row) => ({ id: row.id, location: [1, 1, 1] })));
    const puts = writes(f.calls, 'PUT');
    expect(puts.map((c) => bodyOf(c).length)).toEqual([50, 50, 20]);
    expect(bodyOf(puts[0]!)[0]).toEqual({ ...KKE_ROW, id: 1, scs_location: [1, 1, 1] });
    expect(r.count).toBe(120);
  });
  it('控えに無い ID は invalidArgument で要求なし', async () => {
    const { session: s, f } = session();
    await s.listPois();
    await expect(s.updatePois([{ id: 1, typeId: 2 }, { id: 999, typeId: 2 }])).rejects.toMatchObject({ kind: 'invalidArgument' });
    expect(writes(f.calls, 'PUT')).toHaveLength(0);
  });
});

describe('UT-3415 createPois は POST し、deletePois は 404 を消せたとして失敗の種別を添える', () => {
  it('作成と削除', async () => {
    const { session: s, f } = session({
      '/api/site/7/pois/1': () => json({}),
      '/api/site/7/pois/2': () => new Response('', { status: 404 }),
      '/api/site/7/pois/3': () => new Response('', { status: 500 }),
      '/api/site/7/pois': (c) => (c.init.method === 'POST' ? json(bodyOf(c).map((p, i) => ({ ...p, id: 100 + i }))) : json([])),
    });
    const created = await s.createPois([CREATE, CREATE]);
    expect(created.count).toBe(2);
    expect(bodyOf(writes(f.calls, 'POST')[0]!)).toEqual([newPoiRow(CREATE), newPoiRow(CREATE)]);
    const r = await s.deletePois([1, 2, 3]);
    expect(r).toEqual({ deleted: [1, 2], failed: [{ id: 3, error: 'server' }] });
    expect(writes(f.calls, 'DELETE').map((c) => new URL(c.url).pathname).sort()).toEqual(['/api/site/7/pois/1', '/api/site/7/pois/2', '/api/site/7/pois/3']);
  });
  it('応答が配列でなければ件数は null', async () => {
    const { session: s } = session({ '/api/site/7/pois': (c) => (c.init.method === 'POST' ? new Response('', { status: 200 }) : json([])) });
    expect((await s.createPois([CREATE])).count).toBeNull();
  });
});

describe('UT-3416 オフラインの間は書き込みとグループの読みを offline で返し、IVION へ問い合わせない', () => {
  it('4 つとも offline', async () => {
    const { session: s, f } = session({}, true);
    expect(() => s.createPois([CREATE])).toThrow(expect.objectContaining({ kind: 'offline' }));
    expect(() => s.updatePois([{ id: 1, typeId: 1 }])).toThrow(expect.objectContaining({ kind: 'offline' }));
    await expect(s.deletePois([1])).rejects.toMatchObject({ kind: 'offline' });
    await expect(s.listPoiGroups()).rejects.toMatchObject({ kind: 'offline' });
    expect(f.calls).toHaveLength(0);
  });
  it('オンラインならグループと利用者を読む', async () => {
    const { session: s } = session({
      '/api/site/7/groups': () => json([{ id: 289, name: 'Admin', site_id: 7, child_groups: [] }]),
      '/api/user': () => json({ site_permissions: { '7': ['CAN_MAKE_PUBLIC'] } }),
    });
    expect(await s.listPoiGroups()).toEqual({ groups: [{ id: 289, name: 'Admin', children: [] }], canMakePublic: true });
  });
});

describe('UT-3417 POIツールの受け口は形の違いを invalidArgument にする', () => {
  const app = { mainFrame: { url: 'app://site-vantage/index.html' } } as unknown as WebContents;
  (app as unknown as { mainFrame: unknown }).mainFrame = { url: 'app://site-vantage/index.html' };
  const ev = { sender: app, senderFrame: (app as unknown as { mainFrame: unknown }).mainFrame } as unknown as IpcMainInvokeEvent;
  const setup = () => {
    const routes = new Map<string, (e: IpcMainInvokeEvent, ...a: unknown[]) => Promise<unknown>>();
    const handlers = { poisCreate: vi.fn(async () => ({ count: 1 })), poisUpdate: vi.fn(async () => ({ count: 1 })), poisDelete: vi.fn(async () => ({ deleted: [], failed: [] })), poisGroups: vi.fn(async () => ({ groups: [], canMakePublic: false })) };
    registerIpc({ handle: (c: string, fn: (e: IpcMainInvokeEvent, ...a: unknown[]) => Promise<unknown>) => void routes.set(c, fn) } as never, () => app, handlers as unknown as IpcHandlers);
    return { routes, handlers };
  };
  it.each([
    [POI_CHANNELS.create, ['1', [{}]]],
    [POI_CHANNELS.create, [1, []]],
    [POI_CHANNELS.update, [1, [{ id: 1 }]]],
    [POI_CHANNELS.remove, [1, [1, 1]]],
    [POI_CHANNELS.groups, ['x']],
  ])('%s %j', async (channel, args) => {
    const { routes, handlers } = setup();
    expect(await routes.get(channel)!(ev, ...args)).toMatchObject({ ok: false, error: { kind: 'invalidArgument' } });
    for (const fn of Object.values(handlers)) expect(fn).not.toHaveBeenCalled();
  });
  it('正しい引数は渡る', async () => {
    const { routes, handlers } = setup();
    expect(await routes.get(POI_CHANNELS.remove)!(ev, 1, [5])).toEqual({ ok: true, value: { deleted: [], failed: [] } });
    expect(handlers.poisDelete).toHaveBeenCalledWith(1, [5]);
  });
});
