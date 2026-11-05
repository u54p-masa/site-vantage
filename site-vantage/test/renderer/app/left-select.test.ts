// 左パネルの選択と開く・情報のサブパネル(詳細設計 §57.3〜§57.7)。サービスの選択の状態、行の純関数、部品の原文と辞書を見る。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { instanceInfoRows, siteInfoRows } from '../../../src/renderer/app/info-rows.ts';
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
    expect(read('app/site-info.ts')).toContain('<sv-info-subpanel testId="site-info" [heading]="i18n.t(\'siteInfo.title\')" [rows]="rows()" [note]="note()" [empty]="i18n.t(\'siteInfo.none\')" />');
    expect(read('app/instance-info.ts')).toContain('<sv-info-subpanel testId="instance-info" [heading]="i18n.t(\'instanceInfo.title\')" [rows]="rows()" [empty]="i18n.t(\'instanceInfo.none\')" />');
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
