// 左パネルの選択と開く・情報のサブパネル(詳細設計 §57.3〜§57.7)。サービスの選択の状態、行の純関数、部品の原文と辞書を見る。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { formatDateTime, instanceInfoRows, siteCacheRows, siteCacheValue, siteInfoRows, skippedFirstText, skippedItemText, skippedListText } from '../../../src/renderer/app/info-rows.ts';
import type { PinSkippedItem } from '../../../src/shared/cache-api.ts';
import { LeftInfoService } from '../../../src/renderer/services/left-info.service.ts';
import { I1, I2, SITE, flush, instanceHarness, siteHarness } from '../services/service-fakes.ts';

const ROOT = join(process.cwd(), 'src/renderer');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');
const dict = (lang: string): Record<string, Record<string, unknown>> => JSON.parse(read(`i18n/${lang}.json`)) as Record<string, Record<string, unknown>>;
const lookup = (d: Record<string, unknown>, key: string): unknown => key.split('.').reduce<unknown>((o, k) => (typeof o === 'object' && o !== null ? (o as Record<string, unknown>)[k] : undefined), d);
/** 辞書の代わり: キーと引数をそのまま返す。 */
const t = (key: string, params?: Readonly<Record<string, unknown>>): string => (params === undefined ? key : `${key}${JSON.stringify(params)}`);
const tpl = (src: string): string => src.slice(src.indexOf('template:'), src.indexOf('styles:'));

describe('UT-6400 SiteService の選択と開く', () => {
  it('a pickSite は選んだサイトを変えるだけで site:open を呼ばず、開いているサイトを変えない', async () => {
    const h = siteHarness();
    await flush();
    h.s.pickSite(SITE);
    expect(h.s.pickedSite()).toEqual(SITE);
    expect(h.s.selectedSite()).toBeNull();
    expect(h.s.pickedIsOpen()).toBe(false);
    expect(h.api.siteOpen).not.toHaveBeenCalled();
  });

  it('b openSite は選んだサイトも開いたサイトにし、pickedIsOpen が真。別のサイトを選ぶと開いたサイトは残り pickedIsOpen が偽', async () => {
    const h = siteHarness();
    await flush();
    await h.s.openSite(SITE);
    expect(h.s.pickedSite()).toEqual(SITE);
    expect(h.s.pickedIsOpen()).toBe(true);
    const other = { id: 6, name: 'A', description: '' };
    h.s.pickSite(other);
    expect(h.s.selectedSite()).toEqual(SITE);
    expect(h.s.pickedIsOpen()).toBe(false);
    expect(h.api.siteOpen).toHaveBeenCalledTimes(1);
  });

  it('c インスタンスの切り替え(selectionChanged)で選んだサイトを消す', async () => {
    const h = siteHarness();
    await flush();
    h.s.pickSite(SITE);
    h.s.selectionChanged(I2);
    expect(h.s.pickedSite()).toBeNull();
  });
});

describe('UT-6401 InstanceService の選択と接続', () => {
  it('a pick は選んだインスタンスを変えるだけで instances:select を呼ばず、選択の聞き手を呼ばない', async () => {
    const h = instanceHarness();
    await h.s.load();
    h.s.pick('b');
    expect(h.s.pickedId()).toBe('b');
    expect(h.s.picked()?.name).toBe('B');
    expect(h.s.selectedId()).toBeNull();
    expect(h.calls).toEqual([]);
    expect(h.seen).toEqual([]);
  });

  it('b select(接続)は選んだインスタンスも同じにし、起動時はメインの選択を選んだインスタンスにする', async () => {
    const h = instanceHarness({ instancesList: async () => ({ ok: true, value: { instances: [I1, I2], selectedId: 'a' } }) as never });
    await h.s.load();
    expect(h.s.pickedId()).toBe('a');
    h.s.pick('a');
    await h.s.select('b');
    expect([h.s.selectedId(), h.s.pickedId()]).toEqual(['b', 'b']);
    expect(h.calls).toEqual(['b']);
  });

  it('c 選んだインスタンスを削除すると、選んだインスタンスは接続しているインスタンス(無ければ null)へ戻る', async () => {
    const h = instanceHarness();
    await h.s.load();
    await h.s.select('a');
    h.s.pick('b');
    await h.s.remove('b');
    expect(h.s.pickedId()).toBe('a');
    h.s.pick('a');
    await h.s.remove('a');
    expect(h.s.pickedId()).toBeNull();
  });

});

describe('UT-6402 選んだインスタンスのログインの状態', () => {
  it('pickedAuth は選んだインスタンスのログインの状態(auth:changed の値、無ければ一覧の値)', async () => {
    const h = instanceHarness();
    await h.s.load();
    expect(h.s.pickedAuth()).toBeNull();
    h.s.pick('b');
    expect(h.s.pickedAuth()).toEqual({ state: 'loggedOut' });
    h.fire({ instanceId: 'b', state: 'loggedIn', username: 'v' } as never);
    expect(h.s.pickedAuth()).toMatchObject({ state: 'loggedIn', username: 'v' });
  });
});

describe('UT-6403 サイトの情報の行', () => {
  it('siteInfoRows は未選択で null、開いていなければ名前・説明・ID だけ、開いていればデータセット・総点数・範囲を足す', () => {
    expect(siteInfoRows(null, null, t)).toBeNull();
    const site = { id: 101, name: 'Alpha', description: 'd' };
    expect(siteInfoRows(site, null, t)?.map((r) => [r.key, r.value])).toEqual([
      ['name', 'Alpha'],
      ['description', 'd'],
      ['id', '101'],
    ]);
    const open = siteInfoRows(site, { shown: 2, total: 5, points: 18000, size: [56, 16, 16] }, t)!;
    expect(open.map((r) => r.key)).toEqual(['name', 'description', 'id', 'datasets', 'points', 'extent']);
    expect(open[3]!.value).toBe('siteInfo.datasetsValue{"shown":2,"total":5}');
    expect(open[4]!.value).toBe((18000).toLocaleString());
    expect(open[5]!.value).toBe('siteInfo.extentValue{"x":"56.0","y":"16.0","z":"16.0"}');
    expect(siteInfoRows(site, { shown: 0, total: 0, points: 0, size: null }, t)![5]!.value).toBe('');
    expect(open[0]!.label).toBe('siteInfo.name');
  });

});

describe('UT-6404 インスタンスの情報の行', () => {
  it('instanceInfoRows は未選択で null、名前・URL・接続・ログイン・通信・キャッシュを出し、ユーザー名は分かるときだけ足す', () => {
    expect(instanceInfoRows(null, null, false, null, t)).toBeNull();
    const a = instanceInfoRows(I1, { state: 'loggedIn', username: 'u' }, true, '12 MB', t)!;
    expect(a.map((r) => [r.key, r.value])).toEqual([
      ['name', 'A'],
      ['url', 'https://a'],
      ['connection', 'instanceInfo.connected'],
      ['auth', 'instanceInfo.authState.loggedIn'],
      ['user', 'u'],
      ['network', 'instanceInfo.online'],
      ['cache', '12 MB'],
    ]);
    const b = instanceInfoRows(I2, null, false, null, t)!;
    expect(b.map((r) => [r.key, r.value])).toEqual([
      ['name', 'B'],
      ['url', 'https://b'],
      ['connection', 'instanceInfo.notConnected'],
      ['auth', 'instanceInfo.authState.loggedOut'],
      ['network', 'instanceInfo.offline{"reason":"offline.reason.notLoggedIn"}'],
      ['cache', 'instanceInfo.cacheNone'],
    ]);
  });
});

describe('UT-6405 サイトとインスタンスの行の原文', () => {
  it('a サイトの行のクリックは pickSite、ダブルクリックと開くボタン(site-open)は open、開いている行は .open と data-state="open"', () => {
    const src = read('app/site-list.ts');
    const t0 = tpl(src);
    expect(t0).toContain('(click)="site.pickSite(s)" (dblclick)="open(s)"');
    expect(t0).toContain('data-testid="site-open" [title]="i18n.t(\'sites.open\')" [attr.aria-label]="i18n.t(\'sites.open\')" (click)="open(s)"');
    expect(t0).toContain('[class.selected]="s.id === site.pickedSite()?.id" [class.open]="s.id === site.selectedSite()?.id" [attr.data-state]="s.id === site.selectedSite()?.id ? \'open\' : null"');
    expect(t0).not.toContain('(click)="site.openSite(s)"');
    // 開くボタンは「⋮」より前。メニューはこれまでどおり。
    expect(t0.indexOf('data-testid="site-open"')).toBeLessThan(t0.indexOf('data-testid="site-menu"'));
    expect(t0).toContain('<path d="M1.5 13V3.5h4.5L7.5 5h6v2.5M1.5 13l2-5.5h11.5l-2 5.5z"');
    for (const id of ['site-cache-delete', "'site-download-' + a"]) expect(t0).toContain(id);
    expect(src).toContain('.item.open, .item.open:hover { background: var(--accent-emphasis); }');
    expect(src).toContain('.item.open .row { font-weight: 700; }');
    expect(src).toContain("if (this.site.selectedSite()?.id === s.id && this.site.datasetsState() !== 'error') return;");
  });

  it('b インスタンスの行のクリックは pick、ダブルクリックと開くボタン(instance-open)は connect(pick と select)、接続している行は .open と data-state="open"', () => {
    const src = read('app/instance-panel.ts');
    const t0 = tpl(src);
    expect(t0).toContain('(click)="instances.pick(i.id)" (dblclick)="connect(i.id)"');
    expect(t0).toContain('data-testid="instance-open" [title]="i18n.t(\'instance.open\')" [attr.aria-label]="i18n.t(\'instance.open\')" (click)="connect(i.id)"');
    expect(t0).toContain('[class.selected]="i.id === instances.pickedId()" [class.open]="i.id === instances.selectedId()" [attr.data-state]="i.id === instances.selectedId() ? \'open\' : null"');
    expect(t0).not.toContain('(click)="instances.select(i.id)"');
    expect(t0.indexOf('data-testid="instance-open"')).toBeLessThan(t0.indexOf('data-testid="instance-menu"'));
    expect(t0).toContain('<path d="M5.5 1.5v3M10.5 1.5v3M3.5 4.5h9v2.5a4.5 4.5 0 0 1-9 0zM8 11.5v3"');
    for (const id of ['instance-cache-delete', 'instance-remove']) expect(t0).toContain(id);
    expect(src).toContain('.row.open, .row.open:hover { background: var(--accent-emphasis); }');
    expect(src).toContain('.row.open .name { font-weight: 700; }');
    expect(src).toMatch(/connect\(id: string\): void \{\s+this\.instances\.pick\(id\);\s+void this\.instances\.select\(id\);/);
  });
});

describe('UT-6406 サブパネルの置き場と部品', () => {
  it('a 左パネルの接続先とサイトの節に、インスタンスの一覧の下にインスタンスの情報、サイトの一覧の下にサイトの情報を置き、右パネルにサイトの情報の区画が無い', () => {
    const t0 = tpl(read('app/left-panel.ts'));
    const site = t0.slice(t0.indexOf('left-section-site'), t0.indexOf('left-section-dataset'));
    expect(site.indexOf('<sv-instance-panel />')).toBeLessThan(site.indexOf('<sv-instance-info />'));
    expect(site.indexOf('<sv-instance-info />')).toBeLessThan(site.indexOf('<sv-site-list'));
    expect(site.indexOf('<sv-site-list class="grow" />')).toBeLessThan(site.indexOf('<sv-site-info />'));
    expect(site).toContain('@if (hasInstances())');
    const sites = site.slice(site.indexOf('@if (parts().sites)'));
    expect(sites).toContain('<sv-site-info />');
    const right = tpl(read('app/right-panel.ts'));
    for (const gone of ['right-section-site', 'sv-site-info']) expect(right).not.toContain(gone);
  });

  it('b サイトの情報とインスタンスの情報は同じ <sv-info-subpanel> を testId site-info・instance-info で使い、サブパネルは値に <testId>-<key> を付ける', () => {
    expect(read('app/site-info.ts')).toContain('<sv-info-subpanel testId="site-info" [collapsible]="true" [(open)]="info.siteOpen" [heading]="i18n.t(\'siteInfo.title\')" [rows]="rows()" [note]="note()" [empty]="i18n.t(\'siteInfo.none\')" />');
    expect(read('app/instance-info.ts')).toContain('<sv-info-subpanel testId="instance-info" [collapsible]="true" [(open)]="info.instanceOpen" [heading]="i18n.t(\'instanceInfo.title\')" [rows]="rows()" [empty]="i18n.t(\'instanceInfo.none\')" />');
    const sub = tpl(read('app/info-subpanel.ts'));
    for (const s of ['<dl [attr.data-testid]="testId()">', '[attr.data-testid]="testId() + \'-\' + r.key"', "testId() + '-note'", "testId() + '-none'"]) expect(sub).toContain(s);
    for (const p of ['app/site-info.ts', 'app/instance-info.ts']) expect(read(p)).toContain('max-height: 30%');
  });
});

describe('UT-6407 辞書', () => {
  it('開くボタンの題・サブパネルの文言は ja と en で対になり、右ツールバーにサイトの情報の題が無い', () => {
    const ja = dict('ja');
    const en = dict('en');
    expect(lookup(ja, 'sites.open')).toBe('サイトを開く');
    expect(lookup(en, 'sites.open')).toBe('Open site');
    expect(lookup(ja, 'instance.open')).toBe('インスタンスへ接続');
    expect(lookup(en, 'instance.open')).toBe('Connect to instance');
    for (const k of ['siteInfo.openToSee', 'siteInfo.title', 'siteInfo.none']) for (const d of [ja, en]) expect(typeof lookup(d, k)).toBe('string');
    const flat = (o: unknown, p = ''): string[] => (typeof o === 'object' && o !== null ? Object.entries(o).flatMap(([k, v]) => flat(v, `${p}${k}.`)) : [p.slice(0, -1)]);
    expect(flat(ja['instanceInfo'])).toEqual(flat(en['instanceInfo']));
    for (const s of ['loggedOut', 'awaitingApproval', 'exchanging', 'restoring', 'loggedIn']) for (const d of [ja, en]) expect(typeof lookup(d, `instanceInfo.authState.${s}`)).toBe('string');
    for (const d of [ja, en]) expect(lookup(d, 'rightToolbar.section.site')).toBeUndefined();
  });
});

describe('UT-6408 サブパネルの開閉', () => {
  it('a collapsible のとき見出しを開閉のボタンにし、本文は開いているときだけ描く。インスタンスとサイトの情報は LeftInfoService の状態で開閉する', () => {
    const src = read('app/info-subpanel.ts');
    const t0 = tpl(src);
    expect(src).toContain('readonly collapsible = input(false);');
    expect(src).toContain('readonly open = model(true);');
    expect(t0).toContain('<button type="button" class="panel-head toggle" [attr.data-testid]="testId() + \'-toggle\'" [attr.aria-expanded]="open()" (click)="toggle()">');
    expect(t0).toContain("{{ open() ? '▾' : '▸' }}");
    const body = t0.slice(t0.indexOf('@if (!collapsible() || open())'));
    expect(body).toContain('<div class="body">');
    expect(t0.indexOf('@if (!collapsible() || open())')).toBeLessThan(t0.indexOf('<div class="body">'));
    expect(src).toMatch(/toggle\(\): void \{\s+this\.open\.set\(!this\.open\(\)\);/);
    expect(read('app/instance-info.ts')).toContain('[collapsible]="true" [(open)]="info.instanceOpen"');
    expect(read('app/site-info.ts')).toContain('[collapsible]="true" [(open)]="info.siteOpen"');
  });

  it('b LeftInfoService は既定で両方開いていて、別々に畳める', () => {
    const s = new LeftInfoService();
    expect(s.instanceOpen()).toBe(true);
    expect(s.siteOpen()).toBe(true);
    s.siteOpen.set(false);
    expect(s.siteOpen()).toBe(false);
    expect(s.instanceOpen()).toBe(true);
  });
});

/** 大きさの代わり: バイトをそのまま文字にする(0 以下は null)。 */
const size = (b: number): string | null => (b > 0 ? String(b) : null);
const pinOf = (o: { state: 'queued' | 'estimating' | 'fetching' | 'checking' | 'done' | 'diff' | 'stopped' | 'shortage'; cloud: number; pano: number; done: number; skipped: number; checkedAt: number | null; skippedItems?: readonly PinSkippedItem[] }) => ({
  state: o.state,
  estimateBytes: { cloud: o.cloud, pano: o.pano },
  progress: { doneBytes: o.done, doneCount: 0, totalCount: 0, cloud: { doneBytes: 0, estimateBytes: 0, doneCount: 0, totalCount: 0 }, pano: { doneBytes: 0, estimateBytes: 0, doneCount: 0, totalCount: 0 } },
  skipped: o.skipped,
  skippedItems: o.skippedItems ?? [],
  checkedAt: o.checkedAt,
});

describe('UT-6409 サイトの情報のキャッシュの行', () => {
  it('siteCacheRows は PIN の有無と状態でダウンロードの行を作り、大きさ・取得できず・最後の取得・確認は値があるときだけ足し、キャッシュの行はいつも出す', () => {
    const kv = (rows: readonly { key: string; value: string }[]) => rows.map((r) => [r.key, r.value]);
    expect(kv(siteCacheRows({ pin: null, percent: 0, usedBytes: 0, pinnedBytes: 0 }, t, size))).toEqual([
      ['download', 'siteInfo.downloadNone'],
      ['cache', 'siteInfo.cacheNone'],
    ]);
    const at = new Date(2026, 10, 6, 9, 5).getTime();
    const done = siteCacheRows({ pin: pinOf({ state: 'done', cloud: 400, pano: 199, done: 599, skipped: 2, checkedAt: at }), percent: 100, usedBytes: 682, pinnedBytes: 599 }, t, size);
    expect(kv(done)).toEqual([
      ['download', 'siteInfo.downloadDone'],
      ['downloadSize', '599'],
      ['skipped', 'siteInfo.skippedValue{"count":2}'],
      ['checkedAt', formatDateTime(at)],
      ['cache', 'siteInfo.cacheSplit{"total":"682","pinned":"599","other":"83"}'],
    ]);
    expect(done.map((r) => r.label)).toEqual(['siteInfo.download', 'siteInfo.downloadSize', 'siteInfo.skipped', 'siteInfo.checkedAt', 'siteInfo.cache']);
    const fetching = siteCacheRows({ pin: pinOf({ state: 'fetching', cloud: 400, pano: 200, done: 240, skipped: 0, checkedAt: null }), percent: 40, usedBytes: 300, pinnedBytes: 240 }, t, size);
    expect(kv(fetching)).toEqual([
      ['download', 'cache.download.state.fetching{"percent":40}'],
      ['downloadSize', 'siteInfo.downloadProgress{"done":"240","total":"600"}'],
      ['cache', 'siteInfo.cacheSplit{"total":"300","pinned":"240","other":"60"}'],
    ]);
    const queued = siteCacheRows({ pin: pinOf({ state: 'queued', cloud: 0, pano: 0, done: 0, skipped: 0, checkedAt: null }), percent: 0, usedBytes: 0, pinnedBytes: 0 }, t, size);
    expect(kv(queued)).toEqual([
      ['download', 'cache.download.state.queued{"percent":0}'],
      ['cache', 'siteInfo.cacheNone'],
    ]);
    // 中断で済んだ大きさが 0 なら 0 MB と書く。
    const stopped = siteCacheRows({ pin: pinOf({ state: 'stopped', cloud: 10, pano: 0, done: 0, skipped: 0, checkedAt: null }), percent: 0, usedBytes: 0, pinnedBytes: 0 }, t, size);
    expect(stopped[1]!.value).toBe('siteInfo.downloadProgress{"done":"0 MB","total":"10"}');
  });
});

describe('UT-6410 キャッシュ全体の値・日時・サイトの情報の並び', () => {
  it('siteCacheValue・formatDateTime・siteInfoRows の cache の並び', () => {
    expect(siteCacheValue(0, 0, t, size)).toBeNull();
    expect(siteCacheValue(500, 0, t, size)).toBe('500');
    expect(siteCacheValue(599, 599, t, size)).toBe('siteInfo.cacheAllPinned{"total":"599"}');
    expect(siteCacheValue(682, 599, t, size)).toBe('siteInfo.cacheSplit{"total":"682","pinned":"599","other":"83"}');
    expect(siteCacheValue(10, 20, t, size)).toBe('siteInfo.cacheAllPinned{"total":"10"}');
    expect(formatDateTime(new Date(2026, 10, 6, 9, 5).getTime())).toBe('2026-11-06 09:05');
    const site = { id: 101, name: 'Alpha', description: 'd' };
    const cache = [{ key: 'cache', label: 'L', value: 'V' }];
    expect(siteInfoRows(site, null, t, cache)?.map((r) => r.key)).toEqual(['name', 'description', 'id', 'cache']);
    expect(siteInfoRows(site, { shown: 1, total: 1, points: 1, size: null }, t, cache)?.map((r) => r.key)).toEqual(['name', 'description', 'id', 'datasets', 'points', 'extent', 'cache']);
  });
});

describe('UT-6411 サイトの情報のキャッシュの配線と辞書', () => {
  it('a site-info.ts は接続しているインスタンスの PIN と usageOf からキャッシュの行を作る。usageOf は scopeUsage', () => {
    const src = read('app/site-info.ts');
    for (const s of ['siteCacheRows(', 'this.#cache.pinOf(instanceId, site.id)', 'this.#cache.usageOf({ instanceId, siteId: site.id })', 'donePercent(pin)', 'formatCacheSize', 'this.#instances.selectedId()']) expect(src).toContain(s);
    expect(src).toContain('siteInfoRows(this.#site.pickedSite(), open, this.#t, this.#cacheRows())');
    const cache = read('services/cache.service.ts');
    expect(cache).toMatch(/usageOf\(scope: CacheScope\): \{ readonly usedBytes: number; readonly pinnedBytes: number \} \{\s+return scopeUsage\(this\.usage\(\), scope\);/);
    expect(cache).toMatch(/sizeOf\(scope: CacheScope\): number \{\s+return this\.usageOf\(scope\)\.usedBytes;/);
  });

  it('b siteInfo のキャッシュの文言は ja と en の両方にある', () => {
    const ja = dict('ja');
    const en = dict('en');
    for (const k of ['download', 'downloadNone', 'downloadDone', 'downloadSize', 'downloadProgress', 'skipped', 'skippedValue', 'checkedAt', 'cache', 'cacheNone', 'cacheSplit', 'cacheAllPinned']) for (const d of [ja, en]) expect(typeof lookup(d, `siteInfo.${k}`), k).toBe('string');
    expect(lookup(ja, 'siteInfo.cacheSplit')).toBe('{total}(うちダウンロード {pinned}・普段使い {other})');
    expect(lookup(ja, 'siteInfo.downloadNone')).toBe('ダウンロードしていません');
  });
});

describe('UT-6412 取得できず の一覧は 1 件 1 行で種類・参照・理由を出し、サイトの行のツールチップは件数と最初の理由を出す', () => {
  const items: PinSkippedItem[] = [
    { kind: 'icon', ref: 'https://icons.example/a.png', reason: 'outside' },
    { kind: 'icon', ref: 'img/poi_custom/missing.png', reason: 'notFound' },
  ];
  it('a. skippedItemText・skippedListText・skippedFirstText', () => {
    expect(skippedItemText(t, items[0]!)).toBe('cache.skip.item{"kind":"cache.skip.kind.icon","ref":"https://icons.example/a.png","reason":"cache.skip.reason.outside"}');
    expect(skippedListText(t, { skipped: 2, skippedItems: items }).split('\n')).toEqual(items.map((i) => skippedItemText(t, i)));
    expect(skippedListText(t, { skipped: 60, skippedItems: items }).split('\n').at(-1)).toBe('cache.skip.more{"count":58}');
    expect(skippedListText(t, { skipped: 3, skippedItems: [] })).toBe('');
    expect(skippedFirstText(t, { skipped: 2, skippedItems: items })).toBe(`cache.skip.first{"count":2,"item":${JSON.stringify(skippedItemText(t, items[0]!))}}`);
    expect(skippedFirstText(t, { skipped: 0, skippedItems: [] })).toBeNull();
    expect(skippedFirstText(t, { skipped: 4, skippedItems: [] })).toBeNull();
  });
  it('b. siteCacheRows の取得できずの行は一覧を title に持ち、残した資源が無ければ title を持たない', () => {
    const rows = siteCacheRows({ pin: pinOf({ state: 'done', cloud: 1, pano: 0, done: 1, skipped: 2, checkedAt: null, skippedItems: items }), percent: 100, usedBytes: 1, pinnedBytes: 1 }, t, size);
    expect(rows.find((r) => r.key === 'skipped')?.title).toBe(skippedListText(t, { skipped: 2, skippedItems: items }));
    const old = siteCacheRows({ pin: pinOf({ state: 'done', cloud: 1, pano: 0, done: 1, skipped: 2, checkedAt: null }), percent: 100, usedBytes: 1, pinnedBytes: 1 }, t, size);
    expect(old.find((r) => r.key === 'skipped')?.title).toBeUndefined();
  });
  it('c. 部品の原文と辞書', () => {
    expect(read('app/info-subpanel.ts')).toContain('[attr.title]="r.title ?? null"');
    const list = read('app/site-list.ts');
    expect(list).toContain('skippedFirstText(this.#t, pin)');
    for (const lang of ['ja', 'en']) {
      const skip = (JSON.parse(read(`i18n/${lang}.json`)) as { cache: { skip: Record<string, unknown> } }).cache.skip;
      expect(Object.keys(skip['kind'] as object).sort(), lang).toEqual(['dataset', 'icon', 'map', 'pano']);
      expect(Object.keys(skip['reason'] as object).sort(), lang).toEqual(['forbidden', 'invalid', 'notFound', 'outside', 'unsafe', 'unsupported']);
      for (const k of ['item', 'more', 'first']) expect(typeof skip[k], `${lang} ${k}`).toBe('string');
    }
    const ja = (JSON.parse(read('i18n/ja.json')) as { cache: { skip: { reason: Record<string, string>; first: string } } }).cache.skip;
    expect(ja.reason['outside']).toBe('インスタンスの外の参照');
    expect(ja.first).toBe('取得できず {count} 件。最初: {item}');
  });
});
