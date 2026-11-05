// PoiService(詳細設計 §9.4.1・§9.4.4・§9.4.8)。偽の bridge と偽の PoiViewPort は実物の型から Pick して作る。
import { signal } from '@angular/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PoiIcon, PoiList, PoiView, SiteVantageBridge } from '../../../src/shared/bridge-api.ts';
import { err, ok, type Result } from '../../../src/shared/result.ts';
import { NoticeService } from '../../../src/renderer/services/notice.service.ts';
import { MAX_ICON_LOADS, NOTICE_POI_META, NOTICE_POIS, PoiService, type PoiImage, type PoiViewPort } from '../../../src/renderer/services/poi.service.ts';
import type { HtmlNode } from '../../../src/renderer/services/poi-text.ts';
import { releasePoiIcon } from '../../../src/renderer/view/poi-icon-image.ts';
import { flush } from './service-fakes.ts';

afterEach(() => void vi.restoreAllMocks());

const poi = (id: number, over: Partial<PoiView> = {}): PoiView => ({ id, typeId: null, location: [id, 0, 0], titles: { ja: `P${id}` }, descriptions: {}, iconId: null, importance: 0, updatedAt: null, attributes: {}, entityId: null, orientation: null, groupRead: null, groupWrite: null, canWrite: false, ...over });

/** POI 1・2 は種別 10(アイコン 2・グループ 20)、POI 1 は自分のアイコン 1。 */
const LIST: PoiList = {
  pois: [poi(1, { iconId: 1, typeId: 10, titles: { ja: '消火器', en: 'Extinguisher' }, descriptions: { ja: '<p>説明</p>' } }), poi(2, { typeId: 10, titles: { ja: '階段', en: 'Stairs' } })],
  types: [{ id: 10, groupId: 20, name: { ja: '消火', en: 'Fire' }, iconId: 2 }],
  groups: [{ id: 20, name: { ja: '設備', en: 'Facility' } }],
  typesError: null,
  groupsError: null,
};

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

const pngOf = (iconId: number): PoiIcon => ({ mime: 'image/png', bytes: new Uint8Array([iconId]) });

function harness(over: { poisList?: SiteVantageBridge['poisList']; poiIcon?: SiteVantageBridge['poiIcon']; decodeIcon?: (icon: PoiIcon) => Promise<PoiImage | null>; releaseIcon?: (image: PoiImage) => void } = {}) {
  const lang = signal<'ja' | 'en'>('ja');
  const poisList = vi.fn<SiteVantageBridge['poisList']>(over.poisList ?? (async () => ok(LIST)));
  const poiIcon = vi.fn<SiteVantageBridge['poiIcon']>(over.poiIcon ?? (async (_h, id) => ok(pngOf(id))));
  const decodeIcon = vi.fn(over.decodeIcon ?? (async (icon: PoiIcon): Promise<PoiImage | null> => ({ image: { width: icon.bytes[0]! } as unknown as CanvasImageSource, url: `blob:icon-${icon.bytes[0]}` })));
  const releaseIcon = vi.fn(over.releaseIcon ?? releasePoiIcon);
  const notices = new NoticeService();
  const view = {
    setPois: vi.fn<PoiViewPort['setPois']>(),
    setPoiIcon: vi.fn<PoiViewPort['setPoiIcon']>(),
    setPoiState: vi.fn<PoiViewPort['setPoiState']>(),
    focusPoi: vi.fn<PoiViewPort['focusPoi']>(() => true),
    clearPoiIcons: vi.fn<PoiViewPort['clearPoiIcons']>(),
  } satisfies PoiViewPort;
  const parseHtml = (html: string): HtmlNode => ({ nodeType: 1, nodeName: 'BODY', nodeValue: null, childNodes: [{ nodeType: 3, nodeName: '#text', nodeValue: html.replace(/<[^>]+>/g, ''), childNodes: [] }] });
  const s = new PoiService({ bridge: { poisList, poiIcon }, notices, language: () => lang(), untitled: () => (lang() === 'ja' ? '(タイトルなし)' : '(Untitled)'), decodeIcon, releaseIcon, parseHtml });
  s.attachView(view);
  // 表示の木の判定は既定で「出さない」。この表の他のケースは印の中身を見るので全部出す(UT-4021 が既定と絞り込みを見る)。
  s.setShown(() => true);
  /** 最後に渡した印の列。 */
  const markers = () => view.setPois.mock.calls.at(-1)?.[0] ?? [];
  return { s, lang, poisList, poiIcon, decodeIcon, releaseIcon, notices, view, markers };
}

describe('UT-660 handle がある時点で pois:list を呼ぶ(showPois の条件は除いた。詳細設計 §33.5)', () => {
  it('a. handle が null なら呼ばない', async () => {
    const h = harness();
    await flush();
    expect(h.poisList).not.toHaveBeenCalled();
    expect(h.s.state()).toBe('closed');
  });

  it('b. handle 1 にすると 1 回呼んで一覧と印が出る', async () => {
    const h = harness();
    h.s.setSite(1);
    await flush();
    expect(h.poisList.mock.calls).toEqual([[1]]);
    expect(h.s.state()).toBe('ready');
    expect(h.s.rows().map((r) => r.id).sort()).toEqual([1, 2]);
    expect(h.markers().map((m) => m.id)).toEqual([1, 2]);
  });

  it('d. handle 1 で始めると 1 回呼ぶ', async () => {
    const h = harness();
    h.s.setSite(1);
    await flush();
    expect(h.poisList.mock.calls).toEqual([[1]]);
    expect(h.markers()).toHaveLength(2);
  });
});

describe('UT-661 handle の変化で世代を進め、前の状態と遅れた応答を捨てる', () => {
  const loaded = async () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const h = harness({ poisList: async () => ok({ ...LIST, typesError: { kind: 'server' } }) });
    h.s.setSite(1);
    await flush();
    h.s.select(1);
    h.s.setHover(2);
    h.s.filter.set('消');
    expect(h.s.iconUrls().size).toBe(2);
    expect(h.notices.of(NOTICE_POI_META)).not.toBeNull();
    return { h, revoke };
  };
  const expectCleared = (h: ReturnType<typeof harness>, revoke: { readonly mock: { readonly calls: readonly unknown[][] } }) => {
    expect(h.s.rows()).toEqual([]);
    expect([h.s.selectedId(), h.s.hoverId(), h.s.filter()]).toEqual([null, null, '']);
    expect(h.notices.notices()).toEqual([]);
    expect(h.markers()).toEqual([]);
    expect(h.view.clearPoiIcons).toHaveBeenCalled();
    expect(h.s.iconUrls().size).toBe(0);
    expect(revoke.mock.calls.map((c) => String(c[0])).sort()).toEqual(['blob:icon-1', 'blob:icon-2']);
  };

  it('a. handle を 2 にする', async () => {
    const { h, revoke } = await loaded();
    h.s.setSite(2);
    expectCleared(h, revoke);
    expect(h.poisList.mock.calls.at(-1)).toEqual([2]);
  });

  it('b. handle を null にする', async () => {
    const { h, revoke } = await loaded();
    h.s.setSite(null);
    expectCleared(h, revoke);
    expect(h.s.state()).toBe('closed');
  });

  it.each([
    ['a', (s: PoiService) => s.setSite(2)],
    ['b', (s: PoiService) => s.setSite(null)],
  ])('%s の前に止めた pois:list と poi:icon の遅れた応答は状態にもビューにも入らない', async (_n, change) => {
    const list = deferred<Result<PoiList>>();
    const icon = deferred<Result<PoiIcon>>();
    let first = true;
    const h = harness({
      poisList: () => (first ? ((first = false), list.promise) : new Promise(() => undefined)),
      poiIcon: () => icon.promise,
    });
    h.s.setSite(1);
    await flush();
    change(h.s);
    list.resolve(ok(LIST));
    icon.resolve(ok(pngOf(1)));
    await flush();
    expect(h.s.rows()).toEqual([]);
    expect(h.markers()).toEqual([]);
    expect(h.view.setPoiIcon).not.toHaveBeenCalled();
    expect(h.poiIcon).not.toHaveBeenCalled();
  });
});

describe('UT-662 アイコンは使う iconId を重ねずに集め、4 本まで並べて読む', () => {
  it('同時は 4 本、6 種を 1 回ずつ、届く前は既定の印で届いたら差し替わる', async () => {
    const list: PoiList = {
      pois: [poi(1, { iconId: 1, typeId: 10 }), poi(2, { iconId: 2, typeId: 10 }), poi(3, { iconId: 3, typeId: 11 }), poi(4, { iconId: 1, typeId: 11 }), poi(5, { iconId: 4 }), poi(6, { iconId: 5 })],
      types: [
        { id: 10, groupId: null, name: {}, iconId: 6 },
        { id: 11, groupId: null, name: {}, iconId: 3 },
      ],
      groups: [],
      typesError: null,
      groupsError: null,
    };
    const held: { id: number; resolve: (r: Result<PoiIcon>) => void }[] = [];
    const h = harness({
      poisList: async () => ok(list),
      poiIcon: (_h, id) =>
        new Promise((resolve) => {
          held.push({ id, resolve });
        }),
    });
    h.s.setSite(1);
    await flush();
    expect(held).toHaveLength(MAX_ICON_LOADS);
    expect(h.markers().every((m) => m.iconId === null)).toBe(true);
    const first = held[0]!;
    first.resolve(ok(pngOf(first.id)));
    await flush();
    expect(held).toHaveLength(MAX_ICON_LOADS + 1);
    expect(h.view.setPoiIcon).toHaveBeenCalledWith(first.id, expect.anything());
    expect(h.markers().find((m) => m.id === 1)!.iconId).toBe(first.id);
    for (let i = 1; i < held.length; i++) held[i]!.resolve(ok(pngOf(held[i]!.id)));
    await flush();
    for (let i = MAX_ICON_LOADS + 1; i < held.length; i++) held[i]!.resolve(ok(pngOf(held[i]!.id)));
    await flush();
    expect(h.poiIcon.mock.calls.map((c) => c[1]).sort()).toEqual([1, 2, 3, 4, 5, 6]);
    expect(h.markers().map((m) => m.iconId)).toEqual([1, 2, 3, 1, 4, 5]);
  });
});

describe('UT-663 アイコンの失敗と復号の失敗は知らせずに次の候補で描く', () => {
  it('a. 1 の poi:icon が invalid なら 2 で描き、呼び直さない', async () => {
    const h = harness({ poiIcon: async (_h, id) => (id === 1 ? err('invalid', { reason: 'icon' }) : ok(pngOf(id))) });
    h.s.setSite(1);
    await flush();
    expect(h.markers().find((m) => m.id === 1)!.iconId).toBe(2);
    expect(h.notices.notices()).toEqual([]);
    await h.s.retry();
    await flush();
    expect(h.poiIcon.mock.calls.filter((c) => c[1] === 1)).toHaveLength(1);
  });

  it('b. 1 の画像の復号が失敗なら 2 で描く', async () => {
    const h = harness({ decodeIcon: async (icon) => (icon.bytes[0] === 1 ? null : { image: {} as CanvasImageSource, url: 'blob:2' }) });
    h.s.setSite(1);
    await flush();
    expect(h.markers().find((m) => m.id === 1)!.iconId).toBe(2);
    expect(h.notices.notices()).toEqual([]);
  });

  it('c. 1 と 2 の両方が失敗なら既定の印', async () => {
    const h = harness({ poiIcon: async () => err('network') });
    h.s.setSite(1);
    await flush();
    expect(h.markers().map((m) => m.iconId)).toEqual([null, null]);
    expect(h.notices.notices()).toEqual([]);
    expect(h.s.iconUrlOf(LIST.pois[0]!)).toBeNull();
  });
});

describe('UT-664 pois:list の失敗は種別の知らせと再試行を出し、再試行は同じ世代で読み直す', () => {
  it.each(['network', 'forbidden', 'server'] as const)('a. %s', async (kind) => {
    let fail = true;
    const h = harness({ poisList: async () => (fail ? err(kind) : ok(LIST)) });
    h.s.setSite(1);
    await flush();
    expect(h.s.state()).toBe('error');
    expect(h.s.rows()).toEqual([]);
    expect(h.markers()).toEqual([]);
    expect(h.notices.of(NOTICE_POIS)?.kind).toBe(kind);
    fail = false;
    const before = h.poisList.mock.calls.length;
    await h.s.retry();
    await flush();
    expect(h.poisList.mock.calls.length).toBe(before + 1);
    expect(h.s.rows()).toHaveLength(2);
    expect(h.markers()).toHaveLength(2);
    expect(h.notices.of(NOTICE_POIS)).toBeNull();
  });

  it('b. アイコンを読み込んだ後の再試行は読み込み済みの iconId の poi:icon を呼ばない', async () => {
    const h = harness({ poisList: async () => ok({ ...LIST, typesError: { kind: 'server' } }) });
    h.s.setSite(1);
    await flush();
    expect(h.poiIcon).toHaveBeenCalledTimes(2);
    await h.s.retry();
    await flush();
    expect(h.poiIcon).toHaveBeenCalledTimes(2);
    expect(h.s.iconUrls().size).toBe(2);
  });
});

describe('UT-665 種別かグループの失敗は印と一覧を出したうえで知らせる', () => {
  it('a. typesError が server で types が空', async () => {
    const h = harness({ poisList: async () => ok({ ...LIST, types: [], typesError: { kind: 'server' } }) });
    h.s.setSite(1);
    await flush();
    expect(h.s.rows()).toHaveLength(2);
    expect(h.s.rows().map((r) => r.typeName)).toEqual(['', '']);
    expect(h.notices.of(NOTICE_POI_META)?.kind).toBe('server');
    // POI 1 は自分のアイコン、POI 2 は既定。
    expect(h.markers().map((m) => m.iconId)).toEqual([1, null]);
  });

  it('b. groupsError が forbidden', async () => {
    const h = harness({ poisList: async () => ok({ ...LIST, groups: [], groupsError: { kind: 'forbidden' } }) });
    h.s.setSite(1);
    await flush();
    expect(h.markers()).toHaveLength(2);
    expect(h.notices.of(NOTICE_POI_META)?.kind).toBe('forbidden');
    expect(h.s.rows()[0]!.groupName).toBe('');
  });

  it('c. 一覧に無い typeId は種別とグループが無しで知らせを出さない', async () => {
    const h = harness({ poisList: async () => ok({ ...LIST, pois: [poi(9, { typeId: 99 })] }) });
    h.s.setSite(1);
    await flush();
    expect([h.s.rows()[0]!.typeName, h.s.rows()[0]!.groupName]).toEqual(['', '']);
    expect(h.notices.notices()).toEqual([]);
  });
});

describe('UT-666 言語を切り替えると読み直さずに行の文字と並びと絞り込みをやり直す', () => {
  it('タイトル・種別名・並び・絞り込み・無題・ホバー', async () => {
    const list: PoiList = {
      pois: [poi(1, { typeId: 10, titles: { ja: 'あ', en: 'Zulu' } }), poi(2, { typeId: 10, titles: { ja: 'い', en: 'Alpha' } }), poi(3, { titles: {} })],
      types: [{ id: 10, groupId: null, name: { ja: '種', en: 'Kind' }, iconId: null }],
      groups: [],
      typesError: null,
      groupsError: null,
    };
    const h = harness({ poisList: async () => ok(list) });
    h.s.setSite(1);
    await flush();
    expect(h.s.rows().map((r) => r.id)).toEqual([3, 1, 2]);
    h.s.filter.set('あ');
    expect(h.s.filteredRows().map((r) => r.id)).toEqual([1]);
    h.s.setHover(1);
    expect([h.s.hovered()!.title, h.s.hovered()!.typeName]).toEqual(['あ', '種']);
    const calls = h.poisList.mock.calls.length;
    h.lang.set('en');
    expect(h.s.rows().map((r) => [r.id, r.title, r.typeName])).toEqual([
      [3, '(Untitled)', ''],
      [2, 'Alpha', 'Kind'],
      [1, 'Zulu', 'Kind'],
    ]);
    expect(h.s.filteredRows()).toEqual([]);
    h.s.filter.set('zu');
    expect(h.s.filteredRows().map((r) => r.id)).toEqual([1]);
    expect([h.s.hovered()!.title, h.s.hovered()!.typeName]).toEqual(['Zulu', 'Kind']);
    expect(h.poisList.mock.calls.length).toBe(calls);
    h.lang.set('ja');
    expect(h.s.rows().find((r) => r.id === 3)!.title).toBe('(タイトルなし)');
  });
});

describe('UT-667 選択とホバーの ID を持ち、一覧からの選択だけが視点の移動を頼む', () => {
  it('a〜e', async () => {
    const h = harness();
    h.s.setSite(1);
    await flush();
    h.s.select(1);
    expect(h.s.selectedId()).toBe(1);
    expect(h.view.setPoiState).toHaveBeenLastCalledWith(1, null);
    expect(h.view.focusPoi).not.toHaveBeenCalled();
    expect(h.s.detail()).toMatchObject({ id: 1, title: '消火器', typeName: '消火', groupName: '設備', description: '説明', iconUrl: 'blob:icon-1' });
    h.s.open(2);
    expect(h.s.selectedId()).toBe(2);
    expect(h.view.focusPoi.mock.calls).toEqual([[2]]);
    // 詳細の「視点を移す」も open を使う。
    h.s.open(2);
    expect(h.view.focusPoi.mock.calls).toEqual([[2], [2]]);
    h.s.select(null);
    expect(h.s.selectedId()).toBeNull();
    expect(h.s.detail()).toBeNull();
    h.s.setHover(3);
    expect(h.view.setPoiState).toHaveBeenLastCalledWith(null, 3);
  });
});

describe('UT-W304 PoiService の世代の競合', () => {
  it('a. handle を 1 → 2 にした後に応答が逆の順で届くと 2 回目だけが入る', async () => {
    const answers = [deferred<Result<PoiList>>(), deferred<Result<PoiList>>()];
    let n = 0;
    const h = harness({ poisList: () => answers[n++]!.promise });
    h.s.setSite(1);
    h.s.setSite(2);
    expect(h.poisList).toHaveBeenCalledTimes(2);
    answers[1]!.resolve(ok({ ...LIST, pois: [poi(7)] }));
    await flush();
    answers[0]!.resolve(ok(LIST));
    await flush();
    expect(h.s.rows().map((r) => r.id)).toEqual([7]);
  });

  it('b. 世代を進めた後に届いた前の poi:icon と復号は区画もビューも変えず、URL を作らない', async () => {
    const icon = deferred<Result<PoiIcon>>();
    const decoded = deferred<PoiImage | null>();
    const release = vi.fn();
    const h = harness({ poiIcon: (_h, id) => (id === 1 ? icon.promise : new Promise(() => undefined)), decodeIcon: () => decoded.promise, releaseIcon: release });
    h.s.setSite(1);
    await flush();
    h.s.setSite(null);
    icon.resolve(ok(pngOf(1)));
    await flush();
    expect(h.decodeIcon).not.toHaveBeenCalled();
    expect(h.view.setPoiIcon).not.toHaveBeenCalled();
    expect(h.s.iconUrls().size).toBe(0);
  });

  it('b. 復号の途中で世代が進んだら、届いた絵を解いて捨てる', async () => {
    const decoded = deferred<PoiImage | null>();
    const release = vi.fn();
    const h = harness({ decodeIcon: () => decoded.promise, releaseIcon: release });
    h.s.setSite(1);
    await flush();
    h.s.setSite(null);
    decoded.resolve({ image: {} as CanvasImageSource, url: 'blob:late' });
    await flush();
    expect(h.view.setPoiIcon).not.toHaveBeenCalled();
    expect(h.s.iconUrls().size).toBe(0);
    expect(release).toHaveBeenCalledWith({ image: {}, url: 'blob:late' });
  });

  it('c. 同じ handle が続けて渡されても世代を進めず呼び直さない', async () => {
    const h = harness();
    h.s.setSite(1);
    await flush();
    h.s.select(1);
    h.s.setSite(1);
    await flush();
    expect(h.poisList).toHaveBeenCalledTimes(1);
    expect(h.s.selectedId()).toBe(1);
  });
});

describe('UT-4920 PoiService.jump は選んでから置いた処理を呼び、置いていなければ視点を寄せる', () => {
  it('置いている / 戻した', () => {
    const h = harness();
    const seen: { id: number; selected: number | null }[] = [];
    h.s.setJump((id) => void seen.push({ id, selected: h.s.selectedId() }));
    h.s.jump(2);
    expect(seen).toEqual([{ id: 2, selected: 2 }]);
    expect(h.view.focusPoi).not.toHaveBeenCalled();
    h.s.setJump(null);
    h.s.jump(1);
    expect(h.s.selectedId()).toBe(1);
    expect(h.view.focusPoi).toHaveBeenCalledWith(1);
    expect(seen).toHaveLength(1);
  });
});

describe('UT-4021 PoiService は handle だけで読み、setShown の判定で絞った印だけをビューへ渡す(詳細設計 §33.5)', () => {
  it('既定は出さず、判定を替えても読み直さず、絞った印を渡す', async () => {
    const lang = signal<'ja' | 'en'>('ja');
    const poisList = vi.fn<SiteVantageBridge['poisList']>(async () => ok(LIST));
    const view = { setPois: vi.fn<PoiViewPort['setPois']>(), setPoiIcon: vi.fn<PoiViewPort['setPoiIcon']>(), setPoiState: vi.fn<PoiViewPort['setPoiState']>(), focusPoi: vi.fn<PoiViewPort['focusPoi']>(() => true), clearPoiIcons: vi.fn<PoiViewPort['clearPoiIcons']>() } satisfies PoiViewPort;
    const s = new PoiService({ bridge: { poisList, poiIcon: async () => err('notFound') }, notices: new NoticeService(), language: () => lang(), untitled: () => '', decodeIcon: async () => null, releaseIcon: () => undefined, parseHtml: () => ({ nodeType: 1, nodeName: 'BODY', nodeValue: null, childNodes: [] }) });
    s.attachView(view);
    const ids = () => (view.setPois.mock.calls.at(-1)?.[0] ?? []).map((m) => m.id);
    s.setSite(1);
    await flush();
    expect(poisList).toHaveBeenCalledTimes(1);
    expect(s.state()).toBe('ready');
    expect(s.rows()).toHaveLength(2);
    expect(ids()).toEqual([]);
    s.setShown((p) => p.id === 1);
    expect(ids()).toEqual([1]);
    s.setShown(() => true);
    expect(ids()).toEqual([1, 2]);
    await flush();
    expect(poisList).toHaveBeenCalledTimes(1);
    expect('setEnabled' in s).toBe(false);
  });
});

describe('UT-5102 POI の無い種別のアイコンも読んで iconUrls に載せ、ビューのアトラスへは印に使う絵だけを渡す(詳細設計 §9.4.4・§33.5)', () => {
  /** 種別 10 は POI 1 が使い、種別 11(アイコン 7)は POI が無い。 */
  const typed = (pois: PoiView[]): PoiList => ({
    pois,
    types: [
      { id: 10, groupId: null, name: { ja: '消火' }, iconId: 2 },
      { id: 11, groupId: null, name: { ja: '空き' }, iconId: 7 },
    ],
    groups: [],
    typesError: null,
    groupsError: null,
  });

  it('a. 種別 11 のアイコン 7 も読み、iconUrls に入るが setPoiIcon には渡さない', async () => {
    const h = harness({ poisList: async () => ok(typed([poi(1, { typeId: 10 })])) });
    h.s.setSite(1);
    await flush();
    await flush();
    expect(h.poiIcon.mock.calls.map((c) => c[1])).toEqual([2, 7]);
    expect([...h.s.iconUrls().keys()].sort()).toEqual([2, 7]);
    expect(h.view.setPoiIcon.mock.calls.map((c) => c[0])).toEqual([2]);
  });

  it('b. 読み直しで種別 11 に POI が付くと、読み込み済みの 7 をそのときに渡し、取り直さない', async () => {
    let current = typed([poi(1, { typeId: 10 })]);
    const h = harness({ poisList: async () => ok(current) });
    h.s.setSite(1);
    await flush();
    await flush();
    current = typed([poi(1, { typeId: 10 }), poi(2, { typeId: 11 })]);
    await h.s.retry();
    await flush();
    expect(h.poiIcon.mock.calls.map((c) => c[1])).toEqual([2, 7]);
    expect(h.view.setPoiIcon.mock.calls.map((c) => c[0])).toEqual([2, 7]);
    expect(h.markers().find((m) => m.id === 2)!.iconId).toBe(7);
  });

  it('c. ビューを付け直すと、印に使う絵だけを渡し直す', async () => {
    const h = harness({ poisList: async () => ok(typed([poi(1, { typeId: 10 })])) });
    h.s.setSite(1);
    await flush();
    await flush();
    h.view.setPoiIcon.mockClear();
    h.s.detachView();
    h.s.attachView(h.view);
    expect(h.view.setPoiIcon.mock.calls.map((c) => c[0])).toEqual([2]);
  });
});
