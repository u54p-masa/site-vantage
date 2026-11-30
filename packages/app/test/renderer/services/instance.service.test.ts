// instance.service.ts(詳細設計 §1.4・§4.2)。
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type InstanceView } from '../../../src/shared/bridge-api.ts';
import { err, ok } from '../../../src/shared/result.ts';
import { InstanceService } from '../../../src/renderer/services/instance.service.ts';
import { NoticeService } from '../../../src/renderer/services/notice.service.ts';
import { SiteService, type SiteViewPort } from '../../../src/renderer/services/site.service.ts';
import { I1, I2, NODE, OPENED, SITE, flush, instanceHarness } from './service-fakes.ts';

describe('instance.service', () => {
  it('選択は先に閉じ、メインの選択の後に読む', async () => {
    const h = instanceHarness();
    await h.s.load();
    await h.s.select('a');
    expect(h.seen).toEqual([null, 'a']);
    expect(h.calls).toEqual(['a']);
    expect(h.s.username()).toBe('u');
    await h.s.select('a');
    expect(h.seen.length).toBe(2);
  });

  it('auth:changed で追従する。ログインの出入りでは選択を動かさない(閉じ・読み直しは connectivity:changed が決める)', async () => {
    const h = instanceHarness();
    await h.s.load();
    await h.s.select('b');
    h.seen.length = 0;
    h.fire({ instanceId: 'a', state: 'loggedOut', reason: 'expired' });
    expect(h.s.reason()).toBeNull();
    h.fire({ instanceId: 'b', state: 'awaitingApproval', remainingSeconds: 100 });
    expect(h.s.auth()?.remainingSeconds).toBe(100);
    h.fire({ instanceId: 'b', state: 'loggedIn', refresh: 'stalled' });
    expect(h.s.selected()?.auth).toBe('loggedIn');
    h.fire({ instanceId: 'b', state: 'loggedOut', reason: 'refreshRejected' });
    expect(h.s.reason()).toBe('refreshRejected');
    h.fire({ instanceId: 'none', state: 'loggedIn' });
    expect(h.seen).toEqual([]);
  });

  it('connectivity:changed を選択中のインスタンスの分だけ渡し、オンラインへ戻れば offlineReason が null', async () => {
    const h = instanceHarness();
    const got: string[] = [];
    h.s.setConnectivityListener((e) => got.push(`${e.instanceId}:${e.connectivity}`));
    await h.s.load();
    await h.s.select('a');
    expect(h.s.offlineReason()).toBeNull();
    h.fireConnectivity({ instanceId: 'a', connectivity: 'offline', reason: 'unreachable', lastOnlineAt: 1000 });
    expect(h.s.selected()).toMatchObject({ connectivity: 'offline', reason: 'unreachable', lastOnlineAt: 1000 });
    expect(h.s.offlineReason()).toBe('unreachable');
    h.fireConnectivity({ instanceId: 'b', connectivity: 'offline', reason: 'notLoggedIn', lastOnlineAt: null });
    h.fireConnectivity({ instanceId: 'none', connectivity: 'online', reason: null, lastOnlineAt: 1 });
    expect(h.s.instances().find((i) => i.id === 'b')?.reason).toBe('notLoggedIn');
    h.fireConnectivity({ instanceId: 'a', connectivity: 'online', reason: null, lastOnlineAt: 2000 });
    expect(h.s.offlineReason()).toBeNull();
    expect(got).toEqual(['a:offline', 'a:online']);
  });

  it('理由は次のログインの開始と別の選択で消す', async () => {
    const h = instanceHarness();
    await h.s.load();
    await h.s.select('b');
    h.s.reason.set('denied');
    await h.s.login();
    expect(h.s.reason()).toBeNull();
    h.s.reason.set('denied');
    await h.s.select('a');
    expect(h.s.reason()).toBeNull();
  });

  it('追加の拒否は結果で返し、選択中の削除は未選択へ戻す', async () => {
    const h = instanceHarness();
    await h.s.load();
    expect((await h.s.add('bad', '')).ok).toBe(false);
    expect(h.s.instances().length).toBe(2);
    expect((await h.s.add('https://c', 'C')).ok).toBe(true);
    expect(h.s.instances().length).toBe(3);
    await h.s.select('a');
    h.seen.length = 0;
    await h.s.remove('a');
    expect(h.s.selectedId()).toBeNull();
    expect(h.seen).toEqual([null]);
    expect(h.s.instances().some((i) => i.id === 'a')).toBe(false);
  });

  it('操作の失敗を覚え、選択の失敗でも読みに行かない', async () => {
    const h = instanceHarness();
    await h.s.retryRefresh();
    expect(h.s.actionError()).toBe('network');
    const f = instanceHarness({ instancesSelect: async () => err('server') });
    await f.s.load();
    await f.s.select('a');
    expect(f.seen).toEqual([null]);
    expect(f.s.actionError()).toBe('server');
  });

  it('起動時に選択があれば読む', async () => {
    const h = instanceHarness({ instancesList: async () => ok({ instances: [I1], selectedId: 'a' }) });
    await h.s.load();
    expect(h.seen).toEqual(['a']);
  });
});

describe('UT-287 ログイン状態は auth:changed だけで変わる', () => {
  it('auth:start の成功では変わらず、auth:changed の値が signal に入る', async () => {
    const h = instanceHarness();
    await h.s.load();
    await h.s.select('b');
    await h.s.login();
    expect(h.s.auth()?.state).toBe('loggedOut');
    h.fire({ instanceId: 'b', state: 'awaitingApproval', remainingSeconds: 90, confirmFailing: true });
    expect(h.s.auth()).toMatchObject({ state: 'awaitingApproval', remainingSeconds: 90, confirmFailing: true });
    h.fire({ instanceId: 'b', state: 'exchanging' });
    expect(h.s.auth()?.state).toBe('exchanging');
    h.fire({ instanceId: 'b', state: 'restoring' });
    expect(h.s.auth()?.state).toBe('restoring');
    h.fire({ instanceId: 'b', state: 'loggedIn', refresh: 'stalled', username: 'u2' });
    expect(h.s.auth()?.refresh).toBe('stalled');
    expect(h.s.username()).toBe('u2');
    h.fire({ instanceId: 'b', state: 'loggedOut', reason: 'expired' });
    expect(h.s.auth()?.state).toBe('loggedOut');
    expect(h.s.reason()).toBe('expired');
  });

  it('sites:list の forbidden の戻りだけでは状態を変えない', async () => {
    const h = instanceHarness();
    await h.s.load();
    await h.s.select('a');
    const site = new SiteService({ bridge: { api: { sitesList: async () => err('forbidden') } as never, readHierarchy: vi.fn(), readNode: vi.fn() }, notices: new NoticeService(), decode: vi.fn(), parseHierarchy: vi.fn(), clearDecoders: vi.fn() });
    site.selectionChanged(I1);
    await flush();
    expect(h.s.auth()?.state).toBe('loggedIn');
    expect(h.s.selected()?.auth).toBe('loggedIn');
  });
});

/** InstanceService と SiteService を app.config と同じ口でつなぐ。 */
function wired() {
  const order: string[] = [];
  const instancesSelect = vi.fn(async (id: string | null) => {
    order.push(`select:${String(id)}`);
    return ok({ state: id === 'a' ? ('loggedIn' as const) : ('loggedOut' as const) });
  });
  const h = instanceHarness({ instancesSelect });
  const settingsUpdate = vi.fn();
  const api = {
    sitesList: async () => ok({ sites: [SITE] }),
    siteOpen: async () => ok({ handle: 1, datasets: [{ id: 1, label: 'd', streamable: true }] }),
    siteClose: async () => ok(undefined),
    datasetOpen: async () => ok(OPENED),
    settingsUpdate,
  };
  const site = new SiteService({
    bridge: { api: api as never, readHierarchy: async () => ok(new Uint8Array(22)), readNode: async () => ok(new Uint8Array(0)) },
    notices: new NoticeService(),
    decode: async () => ok(NODE),
    parseHierarchy: async () => ok({ nodes: [{ name: 'r', points: 1, offset: 0, size: 1 }], proxies: [] }),
    clearDecoders: () => undefined,
  });
  const view = {
    setDatasets: vi.fn((ids: readonly number[]) => void (ids.length === 0 && order.push('reset'))),
    addPrepared: vi.fn(),
    setHidden: vi.fn(),
    retryFailed: vi.fn(),
    dropDataset: vi.fn(),
  } satisfies SiteViewPort;
  site.attachView(view);
  h.s.setSelectionListener((v) => site.selectionChanged(v));
  h.s.setConnectivityListener((e) => site.connectivityChanged(e));
  const start = async (): Promise<void> => {
    await h.s.load();
    await h.s.select('a');
    await flush();
    await site.openSite(SITE);
    await flush();
    order.length = 0;
  };
  return { ...h, site, view, order, settingsUpdate, start };
}

describe('UT-288 インスタンスの切り替えと削除で表示を閉じ、選択を保存しない', () => {
  it('a B を選ぶと reset の後に instances:select が B で呼ばれ、戻りの AuthView で続く', async () => {
    const h = wired();
    await h.start();
    await h.s.select('b');
    expect(h.order.slice(0, 2)).toEqual(['reset', 'select:b']);
    expect(h.s.selectedId()).toBe('b');
    expect(h.s.auth()?.state).toBe('loggedOut');
    expect(h.site.selectedSite()).toBeNull();
    expect(h.settingsUpdate).not.toHaveBeenCalled();
  });

  it('b A を削除すると選択が null で表示を閉じる', async () => {
    const h = wired();
    await h.start();
    await h.s.remove('a');
    expect(h.s.selectedId()).toBeNull();
    expect(h.site.selectedSite()).toBeNull();
    expect(h.order).toContain('reset');
    expect(h.settingsUpdate).not.toHaveBeenCalled();
  });

  it('c 選択中でない B の削除では A の選択と表示が残る。設定の型に選択の欄が無い', async () => {
    const h = wired();
    await h.start();
    await h.s.remove('b');
    expect(h.s.selectedId()).toBe('a');
    expect(h.site.selectedSite()).toEqual(SITE);
    expect(h.order).toEqual([]);
    expect(h.settingsUpdate).not.toHaveBeenCalled();
    expect(Object.keys(DEFAULT_SETTINGS).sort()).toEqual(['aiLabel', 'attenuatedPointSize', 'background', 'bim', 'cacheLimits', 'center', 'cloudOverlap', 'cloudQuality', 'cropDepth', 'cropFloor', 'cropGizmo', 'cropMode', 'crops', 'dollhouses', 'edl', 'hideVolumes', 'language', 'markerOcclusion', 'measureCoords', 'measureDigits', 'measureDisplay', 'measureUnits', 'mesh', 'meshTiled', 'model3d', 'modelPhysics', 'paneCrops', 'panels', 'panoAdjust', 'physicsVoxels', 'plates', 'poiFilters', 'pointBudget', 'pointColorMode', 'pointSize', 'pointSizeMode', 'pointTransparency', 'projection', 'theme']);
  });
});

describe('UT-289 選択中のインスタンスの loggedOut で表示を閉じる', () => {
  it('a 選択中のインスタンスで、メインが閉じたサイト(closedSiteId)ならサイトの選択が消えて reset が呼ばれる', async () => {
    const h = wired();
    await h.start();
    h.fire({ instanceId: 'a', state: 'loggedOut', reason: 'refreshRejected' });
    h.fireConnectivity({ instanceId: 'a', connectivity: 'offline', reason: 'notLoggedIn', lastOnlineAt: 1, closedSiteId: SITE.id });
    expect(h.site.selectedSite()).toBeNull();
    expect(h.order).toContain('reset');
    expect(h.s.reason()).toBe('refreshRejected');
    expect(h.site.closedByOffline()).toBe(true);
  });

  it('b 選択中でないインスタンスなら表示が変わらない', async () => {
    const h = wired();
    await h.start();
    h.fire({ instanceId: 'b', state: 'loggedOut', reason: 'refreshRejected' });
    h.fireConnectivity({ instanceId: 'b', connectivity: 'offline', reason: 'notLoggedIn', lastOnlineAt: null, closedSiteId: SITE.id });
    expect(h.site.selectedSite()).toEqual(SITE);
    expect(h.order).toEqual([]);
    expect(I2.id).toBe('b');
  });

  it('c PIN したサイト(closedSiteId が無い)はログアウトの後も開いたまま続ける', async () => {
    const h = wired();
    await h.start();
    h.fire({ instanceId: 'a', state: 'loggedOut' });
    h.fireConnectivity({ instanceId: 'a', connectivity: 'offline', reason: 'notLoggedIn', lastOnlineAt: 1 });
    expect(h.site.selectedSite()).toEqual(SITE);
    expect(h.order).toEqual([]);
  });
});

describe('UT-588 instance.service は InstanceView の接続の状態と connectivity:changed を写す', () => {
  it('起動時に A・B の接続の状態が写り、A の知らせの後は A だけが変わる', async () => {
    const A = { ...I1, connectivity: 'online' as const, reason: null, lastOnlineAt: 1000 };
    const B = { ...I2, connectivity: 'offline' as const, reason: 'notLoggedIn' as const, lastOnlineAt: 500 };
    const h = instanceHarness({ instancesList: async () => ok({ instances: [A, B], selectedId: null }) });
    await h.s.load();
    const pick = (id: string) => {
      const i = h.s.instances().find((x) => x.id === id)!;
      return { connectivity: i.connectivity, reason: i.reason, lastOnlineAt: i.lastOnlineAt };
    };
    expect(pick('a')).toEqual({ connectivity: 'online', reason: null, lastOnlineAt: 1000 });
    expect(pick('b')).toEqual({ connectivity: 'offline', reason: 'notLoggedIn', lastOnlineAt: 500 });
    h.fireConnectivity({ instanceId: 'a', connectivity: 'offline', reason: 'unreachable', lastOnlineAt: 2000 });
    expect(pick('a')).toEqual({ connectivity: 'offline', reason: 'unreachable', lastOnlineAt: 2000 });
    expect(pick('b')).toEqual({ connectivity: 'offline', reason: 'notLoggedIn', lastOnlineAt: 500 });
  });
});

describe('UT-9315 addBundle は bundlesAdd の行を一覧に足して選ぶ。null(取り消し)は一覧も選択も変えない(詳細設計 §72.7)', () => {
  const B: InstanceView = { id: 'bundle-row', kind: 'bundle', url: '', name: 'office', auth: 'loggedIn', connectivity: 'online', reason: null, lastOnlineAt: null, path: '/data/office.zip', missing: false };

  it('a 足した行が一覧の末尾に入り、メインの選択(instancesSelect)まで進む。同じ行が返れば重ねない', async () => {
    const h = instanceHarness({ bundlesAdd: async () => ok(B) });
    await h.s.load();
    await h.s.addBundle();
    expect(h.s.instances().map((i) => i.id)).toEqual(['a', 'b', 'bundle-row']);
    expect(h.s.selectedId()).toBe('bundle-row');
    expect(h.s.pickedId()).toBe('bundle-row');
    expect(h.calls).toEqual(['bundle-row']);
    expect(h.seen).toEqual([null, 'bundle-row']);
    await h.s.addBundle();
    expect(h.s.instances().filter((i) => i.id === 'bundle-row').length).toBe(1);
    expect(h.s.bundleError()).toBeNull();
  });

  it('b null(取り消し)は一覧も選択も変えず、選択の口を呼ばない', async () => {
    const h = instanceHarness({ bundlesAdd: async () => ok(null) });
    await h.s.load();
    await h.s.select('a');
    h.calls.length = 0;
    h.seen.length = 0;
    await h.s.addBundle();
    expect(h.s.instances().map((i) => i.id)).toEqual(['a', 'b']);
    expect(h.s.selectedId()).toBe('a');
    expect(h.calls).toEqual([]);
    expect(h.seen).toEqual([]);
    expect(h.s.bundleError()).toBeNull();
  });

  it('c 失敗は種別を bundleError に置き、一覧と選択を変えない。次の addBundle で消す', async () => {
    let fail = true;
    const h = instanceHarness({ bundlesAdd: async () => (fail ? err('storage') : ok(null)) });
    await h.s.load();
    await h.s.addBundle();
    expect(h.s.bundleError()).toBe('storage');
    expect(h.s.instances().length).toBe(2);
    expect(h.s.selectedId()).toBeNull();
    fail = false;
    await h.s.addBundle();
    expect(h.s.bundleError()).toBeNull();
  });
});
