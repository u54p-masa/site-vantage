// site.service.ts(詳細設計 §4.2・§5.4・§5.7)。
import { describe, expect, it, vi } from 'vitest';
import { BUNDLE_CAPABILITIES, IVION_CAPABILITIES, type ConnectivityChanged, type SiteVantageBridge } from '../../../src/shared/bridge-api.ts';
import { err, ok } from '../../../src/shared/result.ts';
import { BridgeService } from '../../../src/renderer/services/bridge.service.ts';
import { NodeDecoderService } from '../../../src/renderer/services/node-decoder.service.ts';
import { NoticeService } from '../../../src/renderer/services/notice.service.ts';
import { NOTICE_CLOUD, NOTICE_DATASETS, NOTICE_ONLINE, NOTICE_SITES, SiteService, filterSites, sortSites, unavailableReason, type SiteViewPort } from '../../../src/renderer/services/site.service.ts';
import { I1, I2, META, NODE, OPENED, SITE, fakeWorker, flush, siteHarness } from './service-fakes.ts';
import { extractingRows } from '../../../src/renderer/services/bundle-entry.ts';

describe('site.service', () => {
  it('並びと絞り込み', () => {
    expect(sortSites([SITE, { id: 1, name: 'A', description: '' }]).map((s) => s.name)).toEqual(['A', 'S']);
    expect(filterSites([{ id: 1, name: 'Abc', description: '' }], 'aB').length).toBe(1);
    expect(filterSites([{ id: 1, name: 'Abc', description: '' }], 'x').length).toBe(0);
    expect(unavailableReason('oldVersion')).toBe('oldVersion');
    expect(unavailableReason('range')).toBeNull();
    expect(unavailableReason(undefined)).toBeNull();
  });

  it('選択で一覧を読む。未ログインでも読み、メインが返すオフラインの一覧(PIN したサイト)とその理由を写す', async () => {
    const h = siteHarness();
    await flush();
    expect(h.s.sites().map((x) => x.name)).toEqual(['A', 'S']);
    expect(h.s.sitesState()).toBe('ready');
    expect(h.s.offline()).toBeNull();
    h.api.sitesList.mockResolvedValueOnce(ok({ sites: [SITE], offline: 'notLoggedIn' }) as never);
    h.s.selectionChanged(I2);
    expect(h.s.sites()).toEqual([]);
    await flush();
    expect(h.s.sites()).toEqual([SITE]);
    expect(h.s.offline()).toBe('notLoggedIn');
    h.s.selectionChanged(null);
    expect(h.s.sitesState()).toBe('idle');
    expect(h.api.sitesList).toHaveBeenCalledTimes(2);
  });

  it('一覧の失敗は読めている一覧を残し、再試行の成功で知らせを消す', async () => {
    const h = siteHarness();
    await flush();
    h.api.sitesList.mockResolvedValueOnce(err('server') as never);
    await h.s.loadSites();
    expect(h.s.sites().length).toBe(2);
    expect(h.notices.of(NOTICE_SITES)?.kind).toBe('server');
    await h.s.loadSites();
    expect(h.notices.of(NOTICE_SITES)).toBeNull();
  });

  it('古い一覧の応答は捨てる', async () => {
    const h = siteHarness();
    await flush();
    let resolve!: (r: never) => void;
    h.api.sitesList.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    const p = h.s.loadSites();
    h.s.selectionChanged(null);
    resolve(ok({ sites: [SITE] }) as never);
    await p;
    expect(h.s.sites()).toEqual([]);
  });

  it('サイトを開くと表示できるものを全部準備して、最初の結果からビューへ渡す', async () => {
    const h = siteHarness();
    await flush();
    await h.s.openSite(SITE);
    await flush();
    expect(h.view.setDatasets).toHaveBeenLastCalledWith([1], expect.any(Map));
    expect(h.api.datasetOpen).toHaveBeenCalledWith(1, 1);
    expect(h.view.addPrepared).toHaveBeenCalledTimes(1);
    expect(h.s.datasets()).toEqual([
      { id: 1, label: 'd1', state: 'ready', visible: true, error: null, reason: null },
      { id: 2, label: 'd2', state: 'unavailable', visible: false, error: null, reason: 'notPotree2' },
    ]);
    expect(h.s.shownCount()).toBe(1);
    expect(h.s.totalPoints()).toBe(100);
    expect(h.s.bounds()).toEqual({ min: [10, 0, 0], max: [18, 8, 8] });
  });

  it('dataset:open は 4 本まで', async () => {
    const pending: ((v: never) => void)[] = [];
    const h = siteHarness({
      siteOpen: (async () => ok({ handle: 1, datasets: Array.from({ length: 6 }, (_, i) => ({ id: i, label: String(i), streamable: true })) })) as never,
      datasetOpen: (() => new Promise((r) => pending.push(r))) as never,
    });
    await flush();
    await h.s.openSite(SITE);
    await flush();
    expect(pending.length).toBe(4);
    pending[0]!(ok(OPENED) as never);
    await flush();
    expect(pending.length).toBe(5);
  });

  it('適合しないデータセットは理由を出して外し、失敗は再試行できる', async () => {
    const h = siteHarness({
      siteOpen: (async () => ok({ handle: 1, datasets: [{ id: 1, label: 'a', streamable: true }, { id: 2, label: 'b', streamable: true }] })) as never,
      datasetOpen: vi.fn(async (_h: number, id: number) => (id === 1 ? err('unsupported', { reason: 'encoding' }) : err('network'))) as never,
    });
    await flush();
    await h.s.openSite(SITE);
    await flush();
    expect(h.s.datasets()[0]).toMatchObject({ state: 'unavailable', visible: false, reason: 'encoding' });
    expect(h.s.datasets()[1]).toMatchObject({ state: 'failed', error: 'network' });
    h.api.datasetOpen.mockResolvedValue(ok(OPENED));
    h.s.retryDataset(2);
    await flush();
    expect(h.s.datasets()[1]).toMatchObject({ state: 'ready' });
  });

  it('可視性の階層の根も読み、片方の失敗はデータセットの失敗', async () => {
    const opened = { ...OPENED, visibility: { encoding: 'BROTLI', attributes: [{ name: 'v', size: 1 }], firstChunkSize: 44 } };
    const h = siteHarness({ datasetOpen: (async () => ok(opened)) as never });
    await flush();
    h.readHierarchy.mockResolvedValueOnce(ok(new Uint8Array(22)));
    h.readHierarchy.mockResolvedValueOnce(err('server') as never);
    await h.s.openSite(SITE);
    await flush();
    expect(h.readHierarchy.mock.calls.length).toBe(2);
    expect(h.s.datasets()[0]).toMatchObject({ state: 'failed', error: 'server' });
  });

  it('サイトの切り替えの後に届いた古い dataset:open は捨てる', async () => {
    let resolve!: (r: never) => void;
    const h = siteHarness({ datasetOpen: (() => new Promise((r) => (resolve = r))) as never });
    await flush();
    await h.s.openSite(SITE);
    await flush();
    const old = resolve;
    h.s.closeSite();
    expect(h.clearDecoders).toHaveBeenCalled();
    expect(h.api.siteClose).toHaveBeenCalledTimes(1);
    old(ok(OPENED) as never);
    await flush();
    expect(h.view.addPrepared).not.toHaveBeenCalled();
    expect(h.s.selectedSite()).toBeNull();
  });

  it('サイトの一覧を開けないときは選択を保ち、再試行で開き直す', async () => {
    const h = siteHarness();
    await flush();
    h.api.siteOpen.mockResolvedValueOnce(err('forbidden') as never);
    await h.s.openSite(SITE);
    expect(h.s.selectedSite()).toEqual(SITE);
    expect(h.notices.of(NOTICE_DATASETS)?.kind).toBe('forbidden');
    await h.s.retryDatasets();
    expect(h.notices.of(NOTICE_DATASETS)).toBeNull();
    expect(h.s.datasets().length).toBe(2);
  });

  it('表示の切り替えはビューへ渡す', async () => {
    const h = siteHarness();
    await flush();
    await h.s.openSite(SITE);
    await flush();
    h.s.setVisible(1, false);
    expect(h.view.setHidden).toHaveBeenLastCalledWith(new Set([1, 2]));
    expect(h.s.shownCount()).toBe(0);
  });

  it('ノードは点群とマスクを読んで、世代を確かめて復号へ渡す', async () => {
    const h = siteHarness();
    await flush();
    await h.s.openSite(SITE);
    await flush();
    const signal = new AbortController().signal;
    const r = await h.s.nodeLoader.loadNode(1, 'r7', { kind: 'read', points: 2, cloud: { offset: 1, size: 2 }, mask: { offset: 3, size: 4 } }, signal);
    expect(r.ok).toBe(true);
    expect(h.readNode.mock.calls.map((c) => (c as unknown[])[0])).toEqual([
      { handle: 1, datasetId: 1, layer: 'cloud', offset: 1, size: 2, expectedBytes: 48 },
      { handle: 1, datasetId: 1, layer: 'visibility', offset: 3, size: 4, expectedBytes: 2 },
    ]);
    expect(h.decode.mock.calls[0]![0]).toMatchObject({ points: 2, origin: [4, 4, 4], colorDivisor: 1 });
  });

  it('応答の前にサイトを閉じたら worker へ渡さない。読めなければその種別を返す', async () => {
    const h = siteHarness();
    await flush();
    await h.s.openSite(SITE);
    await flush();
    const plan = { kind: 'read', points: 2, cloud: { offset: 1, size: 2 }, mask: null } as const;
    const signal = new AbortController().signal;
    const p = h.s.nodeLoader.loadNode(1, 'r', plan, signal);
    h.s.closeSite();
    expect(await p).toEqual(err('aborted'));
    expect(h.decode).not.toHaveBeenCalled();
    expect(await h.s.nodeLoader.loadNode(1, 'r', plan, signal)).toEqual(err('aborted'));
    await h.s.openSite(SITE);
    await flush();
    h.readNode.mockResolvedValueOnce(err('server') as never);
    expect(await h.s.nodeLoader.loadNode(1, 'r', plan, signal)).toEqual(err('server'));
  });

  it('proxy は塊を読んで解析し、名前を根にする', async () => {
    const h = siteHarness();
    await flush();
    await h.s.openSite(SITE);
    await flush();
    h.parseHierarchy.mockClear();
    const r = await h.s.nodeLoader.loadProxy(1, 'r0', { kind: 'read', cloud: { offset: 0, size: 22 }, visibility: { offset: 22, size: 22 } }, new AbortController().signal);
    expect(r.ok).toBe(true);
    expect(h.parseHierarchy.mock.calls.map((c) => [(c as unknown[])[1], (c as unknown[])[2]])).toEqual([['r0', false], ['r0', true]]);
  });

  it('ノードの失敗の件数を 1 つの知らせにまとめ、回復で消す。再試行はビューへ渡す', () => {
    const h = siteHarness();
    h.s.setStats({ drawn: 0, loading: 0, failed: 3, failedKind: 'server' });
    expect(h.notices.of(NOTICE_CLOUD)).toEqual({ target: NOTICE_CLOUD, kind: 'server', count: 3 });
    h.s.setStats({ drawn: 0, loading: 0, failed: 0, failedKind: null });
    expect(h.notices.of(NOTICE_CLOUD)).toBeNull();
    h.s.retryNodes();
    expect(h.view.retryFailed).toHaveBeenCalled();
  });

  it('ビューを付け直すと開いている分を渡し直す', async () => {
    const h = siteHarness();
    await flush();
    await h.s.openSite(SITE);
    await flush();
    h.s.detachView();
    const view = { setDatasets: vi.fn(), addPrepared: vi.fn(), setHidden: vi.fn(), retryFailed: vi.fn(), dropDataset: vi.fn() } satisfies SiteViewPort;
    h.s.attachView(view);
    expect(view.setDatasets).toHaveBeenCalledWith([1], expect.any(Map));
    expect(view.addPrepared).toHaveBeenCalledTimes(1);
  });
});

type Pending = (v: never) => void;
const stopped = (bag: Pending[]) => vi.fn(() => new Promise((r) => bag.push(r))) as never;
const streamables = (ids: readonly number[]) => ids.map((id) => ({ id, label: String(id), streamable: true }));
const siteOf = (id: number) => ({ id, name: `S${id}`, description: '' });

describe('UT-290 サイトの切り替えは古いセッションの応答を捨てる', () => {
  it('site:open の古い応答は一覧へ入らず、reset の後に B で始まる', async () => {
    const pending: Pending[] = [];
    const h = siteHarness({ siteOpen: stopped(pending) });
    await flush();
    const a = h.s.openSite(siteOf(1));
    const b = h.s.openSite(siteOf(2));
    await flush();
    const resets = h.view.setDatasets.mock.calls.flatMap((c, i) => (c[0].length === 0 ? [h.view.setDatasets.mock.invocationCallOrder[i]!] : []));
    expect(resets.at(-1)!).toBeLessThan(h.api.siteOpen.mock.invocationCallOrder[1]!);
    expect(h.api.siteOpen.mock.calls.map((c) => c[0])).toEqual([1, 2]);
    pending[1]!(ok({ handle: 2, datasets: streamables([20]) }) as never);
    pending[0]!(ok({ handle: 1, datasets: streamables([10]) }) as never);
    await Promise.all([a, b]);
    await flush();
    expect(h.s.datasets().map((d) => d.id)).toEqual([20]);
    expect(h.s.selectedSite()).toEqual(siteOf(2));
    expect(h.view.setDatasets).not.toHaveBeenCalledWith([10]);
    expect(h.api.datasetOpen).not.toHaveBeenCalledWith(1, 10);
  });

  it('dataset:open の古い応答は CloudView へ入らない', async () => {
    const pending: Pending[] = [];
    const h = siteHarness({ siteOpen: (async (id: number) => ok({ handle: id, datasets: streamables([id * 10]) })) as never, datasetOpen: stopped(pending) });
    await flush();
    await h.s.openSite(siteOf(1));
    await flush();
    await h.s.openSite(siteOf(2));
    await flush();
    pending[0]!(ok(OPENED) as never);
    await flush();
    expect(h.view.addPrepared).not.toHaveBeenCalled();
    pending[1]!(ok(OPENED) as never);
    await flush();
    expect(h.view.addPrepared.mock.calls.map((c) => c[0])).toEqual([20]);
  });
});

describe('UT-291 サイトを開くと表示できる全データセットを 4 本ずつ準備する', () => {
  it('同時 4 本ちょうどで 1 本の完了で次が出る。streamable でないものを開かず、全 streamable が表示になる', async () => {
    const pending: Pending[] = [];
    const h = siteHarness({
      siteOpen: (async () => ok({ handle: 1, datasets: [...streamables([1, 2, 3, 4, 5, 6]), { id: 7, label: '7', streamable: false, reason: 'notPotree2' }] })) as never,
      datasetOpen: stopped(pending),
    });
    await flush();
    await h.s.openSite(SITE);
    await flush();
    expect(pending.length).toBe(4);
    pending[0]!(ok(OPENED) as never);
    await flush();
    expect(pending.length).toBe(5);
    pending[1]!(ok(OPENED) as never);
    await flush();
    expect(pending.length).toBe(6);
    for (const p of pending.slice(2)) p(ok(OPENED) as never);
    await flush();
    expect(h.api.datasetOpen.mock.calls.map((c) => c[1])).toEqual([1, 2, 3, 4, 5, 6]);
    expect(h.s.datasets().filter((d) => d.visible).map((d) => d.id)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(h.s.datasets().filter((d) => d.state === 'ready').length).toBe(6);
  });
});

describe('UT-292 表示できないデータセットは切り替えの対象にならない', () => {
  it('状態が変わらず、準備も要求も出ない', async () => {
    const h = siteHarness();
    await flush();
    await h.s.openSite(SITE);
    await flush();
    const row = h.s.datasets().find((d) => d.id === 2)!;
    const opens = h.api.datasetOpen.mock.calls.length;
    const hides = h.view.setHidden.mock.calls.length;
    h.s.setVisible(2, true);
    await flush();
    expect(h.s.datasets().find((d) => d.id === 2)).toEqual(row);
    expect(h.api.datasetOpen.mock.calls.length).toBe(opens);
    expect(h.view.setHidden.mock.calls.length).toBe(hides);
    expect(h.readNode).not.toHaveBeenCalled();
  });
});

describe('UT-293 消しているデータセットも準備はする', () => {
  it('dataset:open と階層の根の読み込みが出て、ノードの読み込みは出ない', async () => {
    const pending: Pending[] = [];
    const h = siteHarness({ siteOpen: (async () => ok({ handle: 1, datasets: streamables([1, 2, 3, 4, 5]) })) as never, datasetOpen: stopped(pending) });
    await flush();
    await h.s.openSite(SITE);
    await flush();
    expect(h.s.datasets().find((d) => d.id === 5)?.state).toBe('waiting');
    h.s.setVisible(5, false);
    for (const p of pending.splice(0)) p(ok(OPENED) as never);
    await flush();
    expect(h.api.datasetOpen).toHaveBeenCalledWith(1, 5);
    pending[0]!(ok(OPENED) as never);
    await flush();
    expect(h.readHierarchy.mock.calls.map((c) => ((c as unknown[])[0] as { datasetId: number }).datasetId)).toContain(5);
    expect(h.s.datasets().find((d) => d.id === 5)).toMatchObject({ state: 'ready', visible: false });
    expect(h.readNode).not.toHaveBeenCalled();
  });
});

describe('UT-294 データセットの準備の失敗は一覧に示し、手動の再試行でやり直す', () => {
  const two = (async () => ok({ handle: 1, datasets: streamables([1, 2]) })) as never;

  it('a dataset:open の server は行に kind が入り他は表示される。再試行は dataset:open から出る', async () => {
    const h = siteHarness({ siteOpen: two, datasetOpen: vi.fn(async (_h: number, id: number) => (id === 1 ? err('server') : ok(OPENED))) as never });
    await flush();
    await h.s.openSite(SITE);
    await flush();
    expect(h.s.datasets()[0]).toMatchObject({ state: 'failed', error: 'server' });
    expect(h.s.datasets()[1]).toMatchObject({ state: 'ready', visible: true });
    expect(h.s.shownCount()).toBe(1);
    h.api.datasetOpen.mockResolvedValue(ok(OPENED));
    h.s.retryDataset(1);
    expect(h.s.datasets()[0]?.error).toBeNull();
    await flush();
    expect(h.api.datasetOpen.mock.calls.filter((c) => c[1] === 1).length).toBe(2);
    expect(h.s.datasets()[0]).toMatchObject({ state: 'ready', error: null });
    expect(h.s.shownCount()).toBe(2);
  });

  it('b 階層の根の失敗も行に出し、再試行は dataset:open から出る', async () => {
    const h = siteHarness();
    await flush();
    h.readHierarchy.mockResolvedValueOnce(err('network') as never);
    await h.s.openSite(SITE);
    await flush();
    expect(h.s.datasets()[0]).toMatchObject({ state: 'failed', error: 'network' });
    const opens = h.api.datasetOpen.mock.calls.length;
    h.s.retryDataset(1);
    await flush();
    expect(h.api.datasetOpen.mock.calls.length).toBe(opens + 1);
    expect(h.s.datasets()[0]).toMatchObject({ state: 'ready', error: null });
  });

  it('c unsupported は行に非対応を示し再試行を出さない', async () => {
    const h = siteHarness({ datasetOpen: (async () => err('unsupported', { reason: 'encoding' })) as never });
    await flush();
    await h.s.openSite(SITE);
    await flush();
    expect(h.s.datasets()[0]).toMatchObject({ state: 'unavailable', reason: 'encoding', error: null, visible: false });
    // 再試行の口は failed の行にだけある(dataset-list のテンプレート)。
    expect(h.s.datasets()[0]?.state).not.toBe('failed');
  });
});

describe('UT-295 一覧の失敗で前の選択と表示を消さない', () => {
  it('前の一覧と選択が残り、失敗の kind が signal に入る。再試行の成功で消える', async () => {
    const h = siteHarness();
    await flush();
    await h.s.openSite(SITE);
    await flush();
    const before = h.s.sites();
    h.api.sitesList.mockResolvedValueOnce(err('network') as never);
    await h.s.loadSites();
    expect(h.s.sites()).toEqual(before);
    expect(h.s.selectedSite()).toEqual(SITE);
    expect(h.s.datasets().length).toBe(2);
    expect(h.notices.of(NOTICE_SITES)?.kind).toBe('network');
    await h.s.loadSites();
    expect(h.notices.of(NOTICE_SITES)).toBeNull();
    expect(h.s.selectedSite()).toEqual(SITE);
  });
});

describe('UT-296 サイトの一覧は名前の昇順で、絞り込みは名前の一部で大文字と小文字を区別しない', () => {
  const list = ['Plant-A', 'Office', 'plant-b'].map((name, id) => ({ id, name, description: '' }));

  it('昇順で、plant・PLANT-B・空文字・zzz は順に 2・1・3・0 件', () => {
    expect(sortSites(list).map((s) => s.name)).toEqual(['Office', 'Plant-A', 'plant-b']);
    expect(['plant', 'PLANT-B', '', 'zzz'].map((q) => filterSites(list, q).length)).toEqual([2, 1, 3, 0]);
  });

  it('読み込み中・0 件・絞り込みで 0 件 を別の値で見分けられる', async () => {
    let resolve!: Pending;
    const h = siteHarness({ sitesList: vi.fn(() => new Promise((r) => (resolve = r))) as never });
    const shape = (): string => `${h.s.sitesState()}/${h.s.sites().length}/${h.s.filteredSites().length}`;
    const loading = shape();
    resolve(ok({ sites: [] }) as never);
    await flush();
    const empty = shape();
    h.api.sitesList.mockResolvedValueOnce(ok({ sites: list }) as never);
    await h.s.loadSites();
    h.s.filter.set('zzz');
    const noMatch = shape();
    expect([loading, empty, noMatch]).toEqual(['loading/0/0', 'ready/0/0', 'ready/3/0']);
  });
});

describe('UT-297 NodeLoader は bridge と復号をつなぎ、失敗を kind で返す', () => {
  const signal = new AbortController().signal;
  const plan = { kind: 'read', points: 2, cloud: { offset: 1, size: 2 }, mask: null } as const;

  async function opened(metadata: typeof META | Record<string, unknown> = META) {
    const h = siteHarness({ datasetOpen: (async () => ok({ ...OPENED, metadata })) as never });
    await flush();
    await h.s.openSite(SITE);
    await flush();
    return h;
  }

  it('a 成功は attributes・scale・offset・origin・colorDivisor を添えて復号へ渡して結果を返す', async () => {
    const h = await opened({ ...META, scale: [0.001, 0.001, 0.001], offset: [1, 2, 3], colorDivisor: 256 });
    expect(await h.s.nodeLoader.loadNode(1, 'r7', plan, signal)).toEqual(ok(NODE));
    expect(h.decode.mock.calls[0]![0]).toMatchObject({ points: 2, attributes: META.attributes, scale: [0.001, 0.001, 0.001], offset: [1, 2, 3], origin: [4, 4, 4], colorDivisor: 256 });
  });

  it('b ok: false(server)は復号へ渡さず kind を伝える', async () => {
    const h = await opened();
    h.readNode.mockResolvedValueOnce(err('server') as never);
    expect(await h.s.nodeLoader.loadNode(1, 'r', plan, signal)).toEqual(err('server'));
    expect(h.decode).not.toHaveBeenCalled();
  });

  it('c position・intensity(size 2)・rgb で点数 100 の expectedBytes が 2,600。実データの属性も同じ', async () => {
    const points100 = { ...plan, points: 100 };
    const expected = async (attributes: readonly { name: string; size: number }[]): Promise<number> => {
      const h = await opened({ ...META, attributes });
      await h.s.nodeLoader.loadNode(1, 'r', points100, signal);
      return ((h.readNode.mock.calls[0] as unknown[])[0] as { expectedBytes: number }).expectedBytes;
    };
    expect(await expected([{ name: 'position', size: 12 }, { name: 'intensity', size: 2 }, { name: 'rgb', size: 6 }])).toBe(2600);
    expect(await expected([{ name: 'position', size: 12 }, { name: 'rgb', size: 6 }, { name: 'normal_oct16', size: 2 }])).toBe(2600);
  });
});

describe('UT-W80 NodeLoader の取り消しが復号の待ちへ届く', () => {
  function real() {
    const cloudReadNode = vi.fn<SiteVantageBridge['cloudReadNode']>();
    const cloudCancel = vi.fn<SiteVantageBridge['cloudCancel']>(async () => ok(undefined));
    const api = {
      sitesList: async () => ok({ sites: [SITE] }),
      siteOpen: async () => ok({ handle: 1, datasets: streamables([1]) }),
      siteClose: async () => ok(undefined),
      datasetOpen: async () => ok(OPENED),
      cloudReadHierarchy: async () => ok(new Uint8Array(22)),
      cloudReadNode,
      cloudCancel,
    } as Pick<SiteVantageBridge, 'sitesList' | 'siteOpen' | 'siteClose' | 'datasetOpen' | 'cloudReadHierarchy' | 'cloudReadNode' | 'cloudCancel'> as SiteVantageBridge;
    const worker = fakeWorker();
    const decoder = new NodeDecoderService(() => worker.worker, 1);
    const s = new SiteService({
      bridge: new BridgeService(api),
      notices: new NoticeService(),
      decode: (i, sig) => decoder.decode(i, sig),
      parseHierarchy: async () => ok({ nodes: [{ name: 'r', points: 1, offset: 0, size: 1 }], proxies: [] }),
      clearDecoders: () => decoder.clearQueue(),
    });
    s.selectionChanged({ ...I1 });
    return { s, cloudReadNode, cloudCancel, worker };
  }
  const plan = { kind: 'read', points: 1, cloud: { offset: 0, size: 1 }, mask: null } as const;

  it('a cloud:read-node の途中で abort すると aborted で返す', async () => {
    const h = real();
    await flush();
    await h.s.openSite(SITE);
    await flush();
    let resolve!: (r: Awaited<ReturnType<SiteVantageBridge['cloudReadNode']>>) => void;
    h.cloudReadNode.mockReturnValue(new Promise((r) => (resolve = r)));
    const c = new AbortController();
    const p = h.s.nodeLoader.loadNode(1, 'r', plan, c.signal);
    await flush();
    c.abort();
    expect(h.cloudCancel).toHaveBeenCalledTimes(1);
    resolve(ok(new Uint8Array(24)));
    expect(await p).toEqual(err('aborted'));
    expect(h.worker.requests()).toEqual([]);
  });

  it('b 復号の待ちで abort すると aborted で返す', async () => {
    const h = real();
    await flush();
    await h.s.openSite(SITE);
    await flush();
    h.cloudReadNode.mockResolvedValue(ok(new Uint8Array(24)));
    const c = new AbortController();
    const p = h.s.nodeLoader.loadNode(1, 'r', plan, c.signal);
    await flush();
    const request = h.worker.requests()[0]!;
    c.abort();
    h.worker.reply({ id: request.id, ok: true, value: NODE });
    expect(await p).toEqual(err('aborted'));
  });

  it('UT-1064 c 表示のノードの復号は normals を求める(詳細設計 §12.12.1)', async () => {
    const h = real();
    await flush();
    await h.s.openSite(SITE);
    await flush();
    h.cloudReadNode.mockResolvedValue(ok(new Uint8Array(24)));
    void h.s.nodeLoader.loadNode(1, 'r', plan, new AbortController().signal);
    await flush();
    const request = h.worker.requests()[0]!;
    expect((request.task as { input: { normals?: boolean } }).input.normals).toBe(true);
  });
});

describe('UT-363 階層の塊と dataset:open の応答も世代を照合して木へ入れない', () => {
  it('切り替えの後に届いた cloud:read-hierarchy の応答は解析せず、新しいサイトの CloudView に古いデータセットが入らない', async () => {
    const h = siteHarness({ siteOpen: (async (id: number) => ok({ handle: id, datasets: streamables([id * 10]) })) as never });
    await flush();
    let resolve!: (r: never) => void;
    h.readHierarchy.mockReturnValueOnce(new Promise((r) => (resolve = r)) as never);
    await h.s.openSite(siteOf(1));
    await flush();
    await h.s.openSite(siteOf(2));
    await flush();
    const parsed = h.parseHierarchy.mock.calls.length;
    resolve(ok(new Uint8Array(22)) as never);
    await flush();
    expect(h.parseHierarchy.mock.calls.length).toBe(parsed);
    expect(h.view.addPrepared.mock.calls.map((c) => c[0])).toEqual([20]);
  });

  it('切り替えの後に届いた dataset:open の応答は階層を読まず木へ入れない', async () => {
    const pending: Pending[] = [];
    const h = siteHarness({ siteOpen: (async (id: number) => ok({ handle: id, datasets: streamables([id * 10]) })) as never, datasetOpen: stopped(pending) });
    await flush();
    await h.s.openSite(siteOf(1));
    await flush();
    await h.s.openSite(siteOf(2));
    await flush();
    pending[0]!(ok(OPENED) as never);
    await flush();
    expect(h.readHierarchy).not.toHaveBeenCalled();
    expect(h.view.addPrepared).not.toHaveBeenCalled();
  });
});

describe('NOTICE の対象', () => {
  it('知らせの対象は別々の値', () => {
    expect(new Set([NOTICE_CLOUD, NOTICE_DATASETS, NOTICE_SITES]).size).toBe(3);
    expect(I2.auth).toBe('loggedOut');
  });
});

describe('UT-366 サイトの一覧の再読み込みは開いているサイトを閉じずに sites:list を読み直す', () => {
  const NEW = { id: 9, name: 'B', description: '' };

  it('読み直しの間は loading で、成功で一覧を替え、失敗で一覧・選択・表示を残して知らせる', async () => {
    const h = siteHarness();
    await flush();
    await h.s.openSite(SITE);
    await flush();
    const before = { sites: h.s.sites(), datasets: h.s.datasets(), viewCalls: h.view.setDatasets.mock.calls.length };
    h.s.filter.set('a');

    let resolve!: (r: never) => void;
    h.api.sitesList.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    const reloading = h.s.loadSites();
    expect(h.s.sitesState()).toBe('loading');
    expect(h.s.sites()).toEqual(before.sites);
    resolve(ok({ sites: [SITE, NEW] }) as never);
    await reloading;
    expect(h.s.sitesState()).toBe('ready');
    expect(h.s.sites().map((x) => x.name)).toEqual(['B', 'S']);
    expect(h.s.filter()).toBe('a');
    expect(h.s.selectedSite()).toEqual(SITE);
    expect(h.s.datasets()).toEqual(before.datasets);
    expect(h.api.siteClose).not.toHaveBeenCalled();
    expect(h.view.setDatasets.mock.calls.length).toBe(before.viewCalls);

    const listed = h.s.sites();
    h.api.sitesList.mockResolvedValueOnce(err('server', { status: 503 }) as never);
    await h.s.loadSites();
    expect(h.s.sitesState()).toBe('error');
    expect(h.s.sites()).toEqual(listed);
    expect(h.s.selectedSite()).toEqual(SITE);
    expect(h.s.datasets()).toEqual(before.datasets);
    expect(h.api.siteClose).not.toHaveBeenCalled();
    expect(h.view.setDatasets.mock.calls.length).toBe(before.viewCalls);
    expect(h.notices.of(NOTICE_SITES)?.kind).toBe('server');
    expect(h.api.sitesList).toHaveBeenCalledTimes(3);
  });
});

const offlineEvent = (over: Partial<ConnectivityChanged> = {}): ConnectivityChanged => ({ instanceId: I1.id, connectivity: 'offline', reason: 'unreachable', lastOnlineAt: 1, ...over });
/** A(1)・B(3)・C(4)の 3 つを表示できるサイト。 */
const threeDatasets = () =>
  siteHarness({
    siteOpen: vi.fn(async () =>
      ok({
        handle: 1,
        datasets: [
          { id: 1, label: 'A', streamable: true },
          { id: 3, label: 'B', streamable: true },
          { id: 4, label: 'C', streamable: true },
        ],
      }),
    ) as never,
  });

describe('UT-586 site.service は offline を写し、closedSiteId で閉じて案内し、reopenDatasets と戻りで開き直す', () => {
  it('1. a sites:list の offline unreachable の値の一覧と理由を写す', async () => {
    const h = siteHarness({ sitesList: vi.fn(async () => ok({ sites: [SITE], offline: 'unreachable' })) as never });
    await flush();
    expect(h.s.sites()).toEqual([SITE]);
    expect(h.s.offline()).toBe('unreachable');
  });

  it('2. b 開いているサイトの closedSiteId は site:close を送らずに閉じて案内を出す。次に開けば案内を消す', async () => {
    const h = siteHarness();
    await flush();
    await h.s.openSite(SITE);
    await flush();
    h.api.sitesList.mockResolvedValueOnce(ok({ sites: [], offline: 'unreachable' }) as never);
    h.s.connectivityChanged(offlineEvent({ closedSiteId: SITE.id }));
    expect(h.s.selectedSite()).toBeNull();
    expect(h.s.closedByOffline()).toBe(true);
    expect(h.api.siteClose).not.toHaveBeenCalled();
    expect(h.view.setDatasets).toHaveBeenLastCalledWith([]);
    await flush();
    expect(h.s.offline()).toBe('unreachable');
    await h.s.openSite(SITE);
    expect(h.s.closedByOffline()).toBe(false);
  });

  it('3. c reopenDatasets [B] は B の表示を捨てて dataset:open し直す', async () => {
    const h = threeDatasets();
    await flush();
    await h.s.openSite(SITE);
    await flush();
    expect(h.api.datasetOpen).toHaveBeenCalledTimes(3);
    h.s.connectivityChanged(offlineEvent({ reopenDatasets: [3] }));
    expect(h.view.dropDataset.mock.calls).toEqual([[3]]);
    await flush();
    expect(h.api.datasetOpen).toHaveBeenCalledTimes(4);
    expect(h.api.datasetOpen).toHaveBeenLastCalledWith(1, 3);
    expect(h.s.datasets().find((d) => d.id === 3)?.state).toBe('ready');
  });

  it('4. d online へ戻ると sites:list を読み直し、各データセットを dataset:open し、A は続け、B は捨てて読み直し、C は失敗にする。「オンラインに戻った」を出す', async () => {
    const h = threeDatasets();
    await flush();
    h.s.connectivityChanged(offlineEvent());
    await flush();
    await h.s.openSite(SITE);
    await flush();
    const listed = h.api.sitesList.mock.calls.length;
    h.api.datasetOpen.mockImplementation(async (_h: number, id: number) => (id === 1 ? ok({ ...OPENED, versionChanged: false }) : id === 3 ? ok({ ...OPENED, versionChanged: true }) : err('forbidden')));
    h.view.dropDataset.mockClear();
    h.view.addPrepared.mockClear();
    h.s.connectivityChanged({ instanceId: I1.id, connectivity: 'online', reason: null, lastOnlineAt: 2 });
    expect(h.notices.appNotices()).toEqual([{ target: NOTICE_ONLINE, kind: 'backOnline', count: 1 }]);
    await flush();
    await flush();
    expect(h.api.sitesList).toHaveBeenCalledTimes(listed + 1);
    expect(h.api.datasetOpen.mock.calls.slice(3).map((c) => c[1]).sort()).toEqual([1, 3, 4]);
    expect(h.view.dropDataset.mock.calls.map((c) => c[0]).sort()).toEqual([3, 4]);
    expect(h.view.addPrepared.mock.calls.map((c) => c[0])).toEqual([3]);
    const rows = Object.fromEntries(h.s.datasets().map((d) => [d.id, `${d.state}/${String(d.error)}`]));
    expect(rows).toEqual({ 1: 'ready/null', 3: 'ready/null', 4: 'failed/forbidden' });
    // オフラインへ戻ると「オンラインに戻った」を消す。
    h.s.connectivityChanged(offlineEvent());
    expect(h.notices.of(NOTICE_ONLINE)).toBeNull();
  });

  it('5. e 未ログイン(notLoggedIn)からログインで online になったときは offline の印を外して sites:list を読み直すが「オンラインに戻った」を出さない', async () => {
    const h = siteHarness();
    await flush();
    h.api.sitesList.mockResolvedValueOnce(ok({ sites: [], offline: 'notLoggedIn' }) as never);
    h.s.selectionChanged({ ...I1, connectivity: 'offline', reason: 'notLoggedIn' });
    await flush();
    expect(h.s.offline()).toBe('notLoggedIn');
    const listed = h.api.sitesList.mock.calls.length;
    h.s.connectivityChanged({ instanceId: I1.id, connectivity: 'online', reason: null, lastOnlineAt: 2 });
    // 読み直しの間はオフラインの一覧の印を残さない(読み込み中の文言はオンラインのもの)。
    expect(h.s.offline()).toBeNull();
    expect(h.s.sitesState()).toBe('loading');
    await flush();
    expect(h.api.sitesList).toHaveBeenCalledTimes(listed + 1);
    expect(h.notices.of(NOTICE_ONLINE)).toBeNull();
    // 接続できない状態(unreachable)を経て戻ったときは出す。
    h.s.connectivityChanged(offlineEvent());
    h.s.connectivityChanged({ instanceId: I1.id, connectivity: 'online', reason: null, lastOnlineAt: 3 });
    expect(h.notices.appNotices()).toEqual([{ target: NOTICE_ONLINE, kind: 'backOnline', count: 1 }]);
  });
});

describe('UT-W215 site.service の接続の知らせの受けの分岐', () => {
  it('a 開いていないサイトの closedSiteId は何も閉じない', async () => {
    const h = siteHarness();
    await flush();
    await h.s.openSite(SITE);
    await flush();
    h.s.connectivityChanged(offlineEvent({ closedSiteId: 999 }));
    expect(h.s.selectedSite()).toEqual(SITE);
    expect(h.s.closedByOffline()).toBe(false);
  });

  it('b 表示していないデータセットを含む reopenDatasets は表示しているものだけ開き直す', async () => {
    const h = siteHarness();
    await flush();
    await h.s.openSite(SITE);
    await flush();
    // 1 は表示中、2 は表示できない、77 は一覧に無い。
    h.s.connectivityChanged(offlineEvent({ reopenDatasets: [1, 2, 77] }));
    expect(h.view.dropDataset.mock.calls).toEqual([[1]]);
    await flush();
    expect(h.api.datasetOpen.mock.calls.map((c) => c[1])).toEqual([1, 1]);
  });

  it('c 選択していないインスタンスの connectivity:changed は一覧を読み直さず、閉じず、開き直さない', async () => {
    const h = siteHarness();
    await flush();
    await h.s.openSite(SITE);
    await flush();
    h.s.connectivityChanged(offlineEvent({ instanceId: 'other', closedSiteId: SITE.id, reopenDatasets: [1] }));
    await flush();
    expect(h.s.selectedSite()).toEqual(SITE);
    expect(h.view.dropDataset).not.toHaveBeenCalled();
    expect(h.api.sitesList).toHaveBeenCalledTimes(1);
    expect(h.api.datasetOpen).toHaveBeenCalledTimes(1);
  });

  it('d online から online の connectivity:changed は一覧を読み直さず、開き直さず、「オンラインに戻った」も出さない', async () => {
    const h = siteHarness();
    await flush();
    await h.s.openSite(SITE);
    await flush();
    h.s.connectivityChanged({ instanceId: I1.id, connectivity: 'online', reason: null, lastOnlineAt: 2 });
    await flush();
    expect(h.api.sitesList).toHaveBeenCalledTimes(1);
    expect(h.api.datasetOpen).toHaveBeenCalledTimes(1);
    expect(h.notices.appNotices()).toEqual([]);
  });

  it('オフラインのまま理由が変わったら(接続できない → ログインが無い)一覧を読み直す', async () => {
    const h = siteHarness();
    await flush();
    h.s.connectivityChanged(offlineEvent());
    h.s.connectivityChanged(offlineEvent());
    h.s.connectivityChanged(offlineEvent({ reason: 'notLoggedIn' }));
    await flush();
    expect(h.api.sitesList).toHaveBeenCalledTimes(3);
  });
});

describe('UT-976 SiteService は計算の対象の写し・復号しない読み取り・サイトの世代の知らせを持つ', () => {
  const three = () =>
    siteHarness({
      siteOpen: vi.fn(async () =>
        ok({
          handle: 1,
          datasets: [
            { id: 1, label: 'shown', streamable: true },
            { id: 2, label: 'hidden', streamable: true },
            { id: 3, label: 'preparing', streamable: true },
          ],
        }),
      ) as never,
      datasetOpen: vi.fn((_h: number, id: number) => (id === 3 ? new Promise(() => undefined) : Promise.resolve(ok(OPENED)))) as never,
    });
  it('a. 表示中で準備済みの 1 件だけを写し、切り替えても変わらない', async () => {
    const h = three();
    await flush();
    await h.s.openSite(SITE);
    await flush();
    h.s.setVisible(2, false);
    const sources = h.s.volumeSources();
    expect(sources.map((x) => [x.id, x.name])).toEqual([[1, 'shown']]);
    const s = sources[0]!;
    expect(s.rootBox).toEqual(META.boundingBox);
    expect(s.matrix).toEqual(OPENED.matrix);
    expect(s.attributes).toEqual(META.attributes);
    expect([s.scale, s.offset, s.colorDivisor, s.pointBytes]).toEqual([META.scale, META.offset, META.colorDivisor, 24]);
    expect(s.tree.nodes.has('r')).toBe(true);
    expect(h.s.volumeReady()).toBe(false);
    h.s.setVisible(1, false);
    expect(sources.map((x) => x.id)).toEqual([1]);
  });
  it('b. readNodeBytes は表示と同じ cloud:read-node を呼び、復号へ渡さない。abort は aborted', async () => {
    const h = siteHarness();
    await flush();
    await h.s.openSite(SITE);
    await flush();
    const plan = { kind: 'read', points: 2, cloud: { offset: 10, size: 20 }, mask: { offset: 0, size: 5 } } as const;
    const r = await h.s.readNodeBytes(1, 'r', plan, new AbortController().signal);
    expect(r).toEqual(ok({ bytes: new Uint8Array(24), mask: new Uint8Array(24) }));
    expect(h.readNode).toHaveBeenCalledWith({ handle: 1, datasetId: 1, layer: 'cloud', offset: 10, size: 20, expectedBytes: 48 }, expect.any(AbortSignal));
    expect(h.readNode).toHaveBeenCalledWith({ handle: 1, datasetId: 1, layer: 'visibility', offset: 0, size: 5, expectedBytes: 2 }, expect.any(AbortSignal));
    expect(h.decode).not.toHaveBeenCalled();
    const ctl = new AbortController();
    const pending = h.s.readNodeBytes(1, 'r', plan, ctl.signal);
    ctl.abort();
    expect(await pending).toEqual(err('aborted'));
  });
  it('c. リスナは閉じると開き直しで 1 回ずつ呼ばれる', async () => {
    const h = siteHarness();
    await flush();
    const listener = vi.fn();
    h.s.setVolumeSiteListener(listener);
    await h.s.openSite(SITE);
    expect(listener).toHaveBeenCalledTimes(1);
    h.s.closeSite();
    expect(listener).toHaveBeenCalledTimes(2);
    await h.s.openSite(SITE);
    expect(listener).toHaveBeenCalledTimes(3);
  });
});

describe('UT-668 SiteService はサイトの開閉を聞き手へ handle で知らせる', () => {
  it('a. site:open の成功は戻りの handle で 1 回、c. 閉じると null で 1 回', async () => {
    const h = siteHarness({ siteOpen: vi.fn(async () => ok({ handle: 42, datasets: [] })) } as unknown as Partial<SiteVantageBridge>);
    const seen: (number | null)[] = [];
    h.s.setSiteListener((handle) => seen.push(handle));
    await h.s.openSite(SITE);
    // 開く前に前のサイトを捨てる(null)。
    expect(seen).toEqual([null, 42]);
    seen.length = 0;
    h.s.closeSite();
    expect(seen).toEqual([null]);
  });

  it('b. site:open の失敗では handle を渡さない', async () => {
    const h = siteHarness({ siteOpen: vi.fn(async () => err('server')) } as unknown as Partial<SiteVantageBridge>);
    const seen: (number | null)[] = [];
    h.s.setSiteListener((handle) => seen.push(handle));
    await h.s.openSite(SITE);
    expect(seen.filter((v) => v !== null)).toEqual([]);
  });
});

const BUNDLE_ENTRY = { id: 'bundle-row', kind: 'bundle' as const, url: '', name: 'office', auth: 'loggedIn' as const, connectivity: 'online' as const, reason: null, lastOnlineAt: null, path: '/data/office.zip', missing: false };
const BUNDLE_SITE = { id: 1, name: 'office', description: '' };

describe('UT-9316 bundle の入口でサイトの一覧が 1 件なら自動で開き、IVION の入口では 1 件でも開かない(詳細設計 §72.7)', () => {
  it('a kind が bundle の入口を選ぶと、一覧の 1 件を siteOpen して開いたサイトにする', async () => {
    const h = siteHarness({ sitesList: vi.fn(async () => ok({ sites: [BUNDLE_SITE] })), siteOpen: vi.fn(async () => ok({ handle: 3, datasets: [{ id: 1, label: 'd1', streamable: true }], recordKey: 'bundle-k', capabilities: {} })) } as unknown as Partial<SiteVantageBridge>);
    await flush();
    h.api.siteOpen.mockClear();
    h.s.selectionChanged(BUNDLE_ENTRY);
    await flush();
    expect(h.api.siteOpen).toHaveBeenCalledTimes(1);
    expect(h.api.siteOpen).toHaveBeenCalledWith(1);
    expect(h.s.selectedSite()).toEqual(BUNDLE_SITE);
    expect(h.s.pickedSite()).toEqual(BUNDLE_SITE);
    // 一覧を読み直しても、開いているサイトを開き直さない。
    await h.s.loadSites();
    await flush();
    expect(h.api.siteOpen).toHaveBeenCalledTimes(1);
  });

  it('b IVION の入口は一覧が 1 件でも開かない', async () => {
    const h = siteHarness({ sitesList: vi.fn(async () => ok({ sites: [SITE] })) } as unknown as Partial<SiteVantageBridge>);
    await flush();
    expect(h.s.sites()).toEqual([SITE]);
    expect(h.api.siteOpen).not.toHaveBeenCalled();
    expect(h.s.selectedSite()).toBeNull();
  });

  it('c bundle の入口でも一覧が 0 件・2 件なら開かない', async () => {
    const lists = [[], [BUNDLE_SITE, SITE]];
    for (const sites of lists) {
      const h = siteHarness({ sitesList: vi.fn(async () => ok({ sites })) } as unknown as Partial<SiteVantageBridge>);
      h.s.selectionChanged(BUNDLE_ENTRY);
      await flush();
      expect(h.api.siteOpen).not.toHaveBeenCalled();
    }
  });
});

describe('UT-9317 recordKey は siteOpen の戻りの値になり、閉じると null に戻る(詳細設計 §72.7)', () => {
  it('開く前と開いている途中は null、開き終えると戻りの recordKey、閉じると null', async () => {
    let finish!: () => void;
    const siteOpen = vi.fn(() => new Promise((resolve) => (finish = () => resolve(ok({ handle: 9, datasets: [], recordKey: 'bundle-0123', capabilities: {} })))));
    const h = siteHarness({ siteOpen } as unknown as Partial<SiteVantageBridge>);
    await flush();
    expect(h.s.recordKey()).toBeNull();
    const opening = h.s.openSite(SITE);
    await flush();
    expect(h.s.recordKey()).toBeNull();
    finish();
    await opening;
    expect(h.s.recordKey()).toBe('bundle-0123');
    h.s.closeSite();
    expect(h.s.recordKey()).toBeNull();
  });

  it('失敗した siteOpen では null のまま。別のサイトを開き始めると前の鍵を消す', async () => {
    let next: unknown = ok({ handle: 1, datasets: [], recordKey: 'a', capabilities: {} });
    const h = siteHarness({ siteOpen: vi.fn(async () => next) } as unknown as Partial<SiteVantageBridge>);
    await h.s.openSite(SITE);
    expect(h.s.recordKey()).toBe('a');
    next = err('notFound');
    await h.s.openSite({ id: 6, name: 'A', description: '' });
    expect(h.s.recordKey()).toBeNull();
  });
});

describe('UT-9318 解凍の進み具合は handle が合う通知だけが行の extract に入り、done・failed で null に戻る(詳細設計 §72.7)', () => {
  it('合わない handle・無いデータセットは無視し、running で入り、done と failed で null', async () => {
    const h = siteHarness({
      siteOpen: vi.fn(async () => ok({ handle: 7, datasets: [{ id: 1, label: 'd1', streamable: true }, { id: 2, label: 'd2', streamable: true }], recordKey: 'bundle-k', capabilities: {} })),
      // 解凍の間は dataset:open が返らない。
      datasetOpen: vi.fn(() => new Promise(() => undefined)),
      sitesList: vi.fn(async () => ok({ sites: [BUNDLE_SITE] })),
    } as unknown as Partial<SiteVantageBridge>);
    h.s.selectionChanged(BUNDLE_ENTRY);
    await flush();
    const extractOf = (id: number) => h.s.datasets().find((d) => d.id === id)?.extract ?? null;
    h.s.bundleProgress({ handle: 8, datasetId: 1, done: 10, total: 100, state: 'running' });
    expect(extractOf(1)).toBeNull();
    h.s.bundleProgress({ handle: 7, datasetId: 99, done: 10, total: 100, state: 'running' });
    expect(h.s.datasets().map((d) => d.id)).toEqual([1, 2]);
    h.s.bundleProgress({ handle: 7, datasetId: 1, done: 42, total: 100, state: 'running' });
    expect(extractOf(1)).toEqual({ done: 42, total: 100 });
    expect(extractOf(2)).toBeNull();
    h.s.bundleProgress({ handle: 7, datasetId: 2, done: 5, total: 50, state: 'running' });
    h.s.bundleProgress({ handle: 7, datasetId: 1, done: 100, total: 100, state: 'done' });
    expect(h.s.datasets().find((d) => d.id === 1)?.extract).toBeNull();
    expect(extractOf(2)).toEqual({ done: 5, total: 50 });
    h.s.bundleProgress({ handle: 7, datasetId: 2, done: 5, total: 50, state: 'failed' });
    expect(h.s.datasets().find((d) => d.id === 2)?.extract).toBeNull();
  });

  it('閉じた後の通知は入らない', async () => {
    const h = siteHarness({ siteOpen: vi.fn(async () => ok({ handle: 7, datasets: [{ id: 1, label: 'd1', streamable: true }], recordKey: 'k', capabilities: {} })), datasetOpen: vi.fn(() => new Promise(() => undefined)) } as unknown as Partial<SiteVantageBridge>);
    await h.s.openSite(SITE);
    h.s.closeSite();
    h.s.bundleProgress({ handle: 7, datasetId: 1, done: 1, total: 2, state: 'running' });
    expect(h.s.datasets()).toEqual([]);
  });
});

describe('UT-9341 解凍中の行が ready・failed になると、done・failed の知らせが無くても extract を null に戻す(詳細設計 §72.7.3)', () => {
  it('dataset:open の成功で ready、失敗で failed になった行は extract が null。IVION の行には extract を足さない', async () => {
    const opens = new Map<number, { resolve: (v: unknown) => void }>();
    const h = siteHarness({
      siteOpen: vi.fn(async () => ok({ handle: 7, datasets: [{ id: 1, label: 'd1', streamable: true }, { id: 2, label: 'd2', streamable: true }], recordKey: 'bundle-k', capabilities: {} })),
      sitesList: vi.fn(async () => ok({ sites: [BUNDLE_SITE] })),
      datasetOpen: vi.fn((_h: number, id: number) => new Promise((resolve) => opens.set(id, { resolve }))),
    } as unknown as Partial<SiteVantageBridge>);
    h.s.selectionChanged(BUNDLE_ENTRY);
    await flush();
    h.s.bundleProgress({ handle: 7, datasetId: 1, done: 4, total: 10, state: 'running' });
    h.s.bundleProgress({ handle: 7, datasetId: 2, done: 6, total: 10, state: 'running' });
    // 読み取りプロセスが落ちると main は failed の知らせを送らず、dataset:open が invalid で返る。
    opens.get(2)!.resolve(err('invalid'));
    opens.get(1)!.resolve(ok(OPENED));
    await flush();
    const row = (id: number) => h.s.datasets().find((d) => d.id === id)!;
    expect(row(1)).toMatchObject({ state: 'ready', extract: null });
    expect(row(2)).toMatchObject({ state: 'failed', extract: null });
    expect(extractingRows(h.s.datasets())).toEqual([]);
  });

  it('extractingRows は準備中で extract のある行だけを、割合を付けて返す', () => {
    const base = { label: 'x', visible: true, error: null, reason: null };
    expect(
      extractingRows([
        { ...base, id: 1, state: 'preparing', extract: { done: 42, total: 100 } },
        { ...base, id: 2, state: 'failed', extract: { done: 5, total: 10 } },
        { ...base, id: 3, state: 'ready', extract: { done: 10, total: 10 } },
        { ...base, id: 4, state: 'preparing', extract: null },
        { ...base, id: 5, state: 'preparing' },
      ]),
    ).toEqual([{ id: 1, label: 'x', percent: 42 }]);
  });
});

describe('UT-9344 SiteService.capabilities は開いているサイトのもので、開いていなければ IVION_CAPABILITIES(詳細設計 §72.7.6)', () => {
  it('IVION: 開く前・開いた後・閉じた後', async () => {
    const h = siteHarness({ siteOpen: vi.fn(async () => ok({ handle: 7, datasets: [], recordKey: 'a', capabilities: IVION_CAPABILITIES })) } as unknown as Partial<SiteVantageBridge>);
    await flush();
    expect(h.s.capabilities()).toEqual(IVION_CAPABILITIES);
    await h.s.openSite(SITE);
    expect(h.s.capabilities()).toEqual(IVION_CAPABILITIES);
    h.s.closeSite();
    expect(h.s.capabilities()).toEqual(IVION_CAPABILITIES);
  });

  it('bundle: 開いている途中から BUNDLE_CAPABILITIES、閉じると IVION_CAPABILITIES', async () => {
    let finish!: () => void;
    const siteOpen = vi.fn(() => new Promise((resolve) => (finish = () => resolve(ok({ handle: 9, datasets: [], recordKey: 'bundle-k', capabilities: BUNDLE_CAPABILITIES })))));
    const h = siteHarness({ sitesList: vi.fn(async () => ok({ sites: [BUNDLE_SITE] })), siteOpen } as unknown as Partial<SiteVantageBridge>);
    await flush();
    h.s.selectionChanged(BUNDLE_ENTRY);
    expect(h.s.capabilities()).toEqual(IVION_CAPABILITIES);
    await flush();
    expect(siteOpen).toHaveBeenCalledTimes(1);
    expect(h.s.capabilities()).toEqual(BUNDLE_CAPABILITIES);
    finish();
    await flush();
    expect(h.s.recordKey()).toBe('bundle-k');
    expect(h.s.capabilities()).toEqual(BUNDLE_CAPABILITIES);
    h.s.closeSite();
    expect(h.s.capabilities()).toEqual(IVION_CAPABILITIES);
  });
});
