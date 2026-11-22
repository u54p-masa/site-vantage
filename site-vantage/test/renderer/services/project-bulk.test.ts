// プロジェクトエクスプローラーのまとめての表示の切り替えと POI のピン(詳細設計 §63.5.4・§63.6・§63.7)。純関数は値を直接渡し、
// ProjectRowPort・ProjectBulkPort は偽の各機能の口で、ProjectService.runBulk は偽の bulk で、PoiService は偽の bridge とビューで試す。部品・辞書・配線は原文の照合で見る。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { HIDE_VOLUME_LIMITS } from '../../../src/shared/hide-volume.ts';
import { EMPTY_PROJECT_DOC, type ProjectDoc, type ProjectItem } from '../../../src/shared/project-api.ts';
import { subtreeItems } from '../../../src/shared/project-tree.ts';
import { ok } from '../../../src/shared/result.ts';
import type { PoiList, PoiView } from '../../../src/shared/bridge-api.ts';
import { NoticeService } from '../../../src/renderer/services/notice.service.ts';
import { PoiService, type PoiViewPort } from '../../../src/renderer/services/poi.service.ts';
import { BULK_FAILED_KEY, BULK_LIMIT_KEY, BULK_PROGRESS_KEY, bulkEndNotice, collectBulkTargets, judgeBulkItem, nextHiddenPois, pruneHiddenPois } from '../../../src/renderer/services/project-bulk.ts';
import { type BulkItemState, type ProjectBulkDeps, type ProjectBulkPort, type ProjectRowDeps, projectBulkPort, projectRowPort } from '../../../src/renderer/services/project-ports.ts';
import { PROJECT_MENU_ITEMS, nodeMenuEntries, projectMenuHead, projectRowOps } from '../../../src/renderer/services/project-row-ops.ts';
import { ProjectService } from '../../../src/renderer/services/project.service.ts';
import { flush } from './service-fakes.ts';

const ROOT = join(process.cwd(), 'src/renderer');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');

const node = (id: string, parentId: string | null) => ({ id, parentId, name: id, createdAt: 0 });
const ref = (id: string, nodeId: string, kind: Exclude<ProjectItem['kind'], 'viewpoint' | 'related'>, r: string): ProjectItem => ({ id, nodeId, kind, ref: r, name: r, createdAt: 0 });

/** p の下に f1(その下に f2)と f3。アイテムは p・f1・f2・f3 に散らす。 */
const DOC: ProjectDoc = {
  ...EMPTY_PROJECT_DOC,
  nodes: [node('p', null), node('f1', 'p'), node('f2', 'f1'), node('f3', 'p'), node('q', null)],
  selectedProjectId: 'p',
  items: [
    ref('ip', 'p', 'poi', '7'),
    ref('im1', 'f2', 'model3d', 'm1'),
    ref('ih1', 'f1', 'hideVolume', 'h1'),
    ref('ix', 'f3', 'measure', 'x'),
    ref('iv', 'p', 'viewPreset', 'vp'),
    ref('ivol', 'f1', 'volume', 'vol'),
    { id: 'ivp', nodeId: 'p', kind: 'viewpoint', name: '視点', createdAt: 0, view: { position: [0, 0, 0], yaw: 0, pitch: 0, fov: 60, projection: 'perspective', nav: 'firstPerson' } },
    { id: 'irel', nodeId: 'f3', kind: 'related', name: 'R', createdAt: 0, link: { instanceId: 'i', siteId: 2, projectId: 'pp' } },
    ref('iq', 'q', 'poi', '9'),
    ref('ip2', 'f3', 'poi', '8'),
    ref('igone', 'p', 'model3d', 'gone'),
  ],
};

describe('まとめての切り替えの純関数', () => {
  it('UT-9001 subtreeItems はノードの下のアイテムを深さを問わず、各ノードの直下のフォルダの下を先・アイテムを後の表示の順で返し、ほかのプロジェクトと無いノードは含めない', () => {
    expect(subtreeItems(DOC, 'p').map((i) => i.id)).toEqual(['im1', 'ih1', 'ivol', 'ix', 'irel', 'ip2', 'ip', 'iv', 'ivp', 'igone']);
    expect(subtreeItems(DOC, 'f1').map((i) => i.id)).toEqual(['im1', 'ih1', 'ivol']);
    expect(subtreeItems(DOC, 'q').map((i) => i.id)).toEqual(['iq']);
    expect(subtreeItems(DOC, 'none')).toEqual([]);
  });

  it('UT-9002 collectBulkTargets は POI を ID の並びに、3D モデル・領域削除・計測を表示の順の並びに採り、ビュープリセット・視点・体積の記録・関連プロジェクトと参照切れは採らない', () => {
    const t = collectBulkTargets(DOC, 'p', (i) => i.kind !== 'viewpoint' && i.kind !== 'related' && i.ref === 'gone');
    expect(t.poiIds).toEqual([8, 7]);
    expect(t.items).toEqual([
      { kind: 'model3d', ref: 'm1' },
      { kind: 'hideVolume', ref: 'h1' },
      { kind: 'measure', ref: 'x' },
    ]);
    expect(collectBulkTargets(DOC, 'f3', () => false)).toEqual({ poiIds: [8], items: [{ kind: 'measure', ref: 'x' }] });
    expect(collectBulkTargets(DOC, 'none', () => false)).toEqual({ poiIds: [], items: [] });
  });

  it('UT-9003 judgeBulkItem は目的と同じなら keep、押せなければ blocked、領域削除を有効にする向きで上限なら limited、ほかは switch(上の行が先に効く)', () => {
    const j = (direction: 'show' | 'hide', on: boolean, blocked = false, limitReached = false, kind: 'model3d' | 'hideVolume' | 'measure' = 'model3d') => judgeBulkItem({ direction, on, blocked, limitReached, kind });
    expect(j('show', true, true, true, 'hideVolume')).toBe('keep');
    expect(j('hide', false, true)).toBe('keep');
    expect(j('show', false, true, true, 'hideVolume')).toBe('blocked');
    expect(j('show', false, false, true, 'hideVolume')).toBe('limited');
    expect(j('hide', true, false, true, 'hideVolume')).toBe('switch');
    expect(j('show', false, false, true, 'model3d')).toBe('switch');
    expect(j('hide', true, false, false, 'measure')).toBe('switch');
  });

  it('UT-9004 nextHiddenPois は非表示で足し表示で除いて元の集合を書き換えず、pruneHiddenPois はどのノードにも POI として入っていない ID を外し、外すものが無ければ同じ値を返す', () => {
    const cur = new Set([1, 7]);
    expect([...nextHiddenPois(cur, 'hide', [7, 8])].sort()).toEqual([1, 7, 8]);
    expect([...nextHiddenPois(cur, 'show', [7, 8])]).toEqual([1]);
    expect([...cur]).toEqual([1, 7]);
    const kept = new Set([7, 9]);
    expect(pruneHiddenPois(kept, DOC)).toBe(kept);
    expect([...pruneHiddenPois(new Set([7, 1, 9]), DOC)].sort()).toEqual([7, 9]);
    const empty = new Set<number>();
    expect(pruneHiddenPois(empty, DOC)).toBe(empty);
  });

  it('UT-9005 bulkEndNotice は失敗の数・上限の文(max)を返し、両方なら失敗の後に上限を続け、どちらも無ければ null', () => {
    expect(bulkEndNotice({ failed: 0, limitReached: false, maxEnabled: 64 })).toBeNull();
    expect(bulkEndNotice({ failed: 2, limitReached: false, maxEnabled: 64 })).toEqual({ key: BULK_FAILED_KEY, params: { n: 2 } });
    expect(bulkEndNotice({ failed: 0, limitReached: true, maxEnabled: 64 })).toEqual({ key: BULK_LIMIT_KEY, params: { max: 64 } });
    expect(bulkEndNotice({ failed: 1, limitReached: true, maxEnabled: 64 })).toEqual({ key: BULK_FAILED_KEY, params: { n: 1 }, next: { key: BULK_LIMIT_KEY, params: { max: 64 } } });
    expect(BULK_LIMIT_KEY).toBe('hideVolume.notice.hideLimit');
  });
});

describe('POI のピンの行の操作とフォルダのメニュー', () => {
  it('UT-9006 POI の行はピンの目のトグル 1 つで、出しているあいだ目・aria-pressed 真・「ピンを隠す」、隠しているあいだ斜線の目・偽・「ピンを表示」。「⋮」の先頭の項目は無い', () => {
    const shown = projectRowOps({ kind: 'poi', shown: true });
    expect(shown.map((o) => `${o.id}:${o.icon}:${o.pressed}:${o.on}:${o.enabled}:${o.labelKey}`)).toEqual(['pin:eye:true:true:true:project.op.hidePin']);
    const hidden = projectRowOps({ kind: 'poi', shown: false });
    expect(hidden.map((o) => `${o.id}:${o.icon}:${o.pressed}:${o.on}:${o.enabled}:${o.labelKey}`)).toEqual(['pin:eyeOff:false:false:true:project.op.showPin']);
    expect(projectMenuHead({ kind: 'poi', shown: true })).toBeNull();
  });

  it('UT-9007 フォルダの「⋮」は下へと削除のあいだに すべて表示・すべて非表示(目・斜線の目、赤でない)を置き、実行中は押せず、プロジェクトの「⋮」には置かない', () => {
    const o = { addFolder: true, addView: true, up: true, down: true };
    expect(nodeMenuEntries('folder', { ...o, bulk: false }).map((e) => `${e.id}:${e.enabled}`).slice(-4)).toEqual(['down:true', 'showAll:false', 'hideAll:false', 'remove:true']);
    expect(nodeMenuEntries('project', { ...o, bulk: true }).map((e) => e.id)).not.toContain('showAll');
    expect(PROJECT_MENU_ITEMS.showAll).toEqual({ labelKey: 'project.showAll', icon: 'eye', danger: false });
    expect(PROJECT_MENU_ITEMS.hideAll).toEqual({ labelKey: 'project.hideAll', icon: 'eyeOff', danger: false });
  });

  it('UT-9008 ProjectRowPort の POI は一覧にある ID だけ状態を返し(出しているか = 隠した集合に無い)、pin は隠した集合へ足す・除く。一覧に無い POI と他の操作は何もしない', () => {
    let hidden: ReadonlySet<number> = new Set([2]);
    const set = vi.fn((ids: ReadonlySet<number>) => void (hidden = ids));
    const d = {
      poi: { rows: () => [{ id: 1 }, { id: 2 }], hiddenIds: () => hidden, setHidden: set },
      scene: { rows: () => [] },
      hide: { volumes: () => [] },
      measure: { measurements: () => [] },
      viewPreset: { presets: () => [] },
    } as unknown as ProjectRowDeps;
    const port = projectRowPort(d);
    expect(port.state('poi', '1')).toEqual({ kind: 'poi', shown: true });
    expect(port.state('poi', '2')).toEqual({ kind: 'poi', shown: false });
    expect(port.state('poi', '3')).toBeNull();
    port.run('poi', '1', 'pin');
    expect([...hidden].sort()).toEqual([1, 2]);
    port.run('poi', '2', 'pin');
    expect([...hidden]).toEqual([1]);
    port.run('poi', '3', 'pin');
    port.run('poi', '1', 'jump');
    expect(set).toHaveBeenCalledTimes(2);
  });
});

function bulkDeps() {
  const calls: string[] = [];
  const st = { load: 'ready', conflict: null as unknown, visible: false, failLoad: false, editing: null as string | null, enabled: 3 };
  const d: ProjectBulkDeps = {
    scene: { rows: () => [{ id: 'm1', visible: st.visible, load: st.load, conflict: st.conflict }] },
    catalog: {
      setVisible: async (id, v) => {
        calls.push(`catalog.setVisible:${id}:${v}`);
        st.visible = v;
        if (st.failLoad) st.load = 'failed';
      },
    },
    hide: {
      volumes: () => [{ id: 'h1', enabled: false }],
      session: () => (st.editing === null ? null : { targetId: st.editing }),
      enabledCount: () => st.enabled,
      setEnabled: (ids, on) => void calls.push(`hide.setEnabled:${ids.join(',')}:${on}`),
    },
    measure: { measurements: () => [{ id: 'x', visible: true }], setVisible: (id, v) => void calls.push(`measure.setVisible:${id}:${v}`) },
    poi: { rows: () => [], hiddenIds: () => new Set([5]), setHidden: (ids) => void calls.push(`poi.setHidden:${[...ids].join(',')}`) },
  };
  return { port: projectBulkPort(d), calls, st };
}

describe('ProjectBulkPort', () => {
  it('UT-9009 itemState は表示中(除去が有効)と押せない状態(3D モデルの読み込み中・競合、直している立体)を一覧から組み、一覧に無ければ null。setModelVisible は読み込みを待って合ったかを返し、setHideEnabled は空なら呼ばない', async () => {
    const { port, calls, st } = bulkDeps();
    expect(port.itemState('model3d', 'm1')).toEqual({ on: false, blocked: false });
    st.load = 'loading';
    expect(port.itemState('model3d', 'm1')).toEqual({ on: false, blocked: true });
    st.load = 'ready';
    st.conflict = {};
    expect(port.itemState('model3d', 'm1')?.blocked).toBe(true);
    st.conflict = null;
    expect(port.itemState('model3d', 'none')).toBeNull();
    expect(port.itemState('hideVolume', 'h1')).toEqual({ on: false, blocked: false });
    st.editing = 'h1';
    expect(port.itemState('hideVolume', 'h1')).toEqual({ on: false, blocked: true });
    expect(port.itemState('hideVolume', 'none')).toBeNull();
    expect(port.itemState('measure', 'x')).toEqual({ on: true, blocked: false });
    expect(port.itemState('measure', 'none')).toBeNull();
    expect(await port.setModelVisible('m1', true)).toBe(true);
    st.failLoad = true;
    st.visible = false;
    expect(await port.setModelVisible('m1', true)).toBe(false);
    expect(await port.setModelVisible('none', false)).toBe(false);
    port.setHideEnabled([], true);
    port.setHideEnabled(['h1'], false);
    port.setMeasureVisible('x', false);
    port.setHiddenPois(new Set([5, 6]));
    expect(port.hiddenPois()).toEqual(new Set([5]));
    expect(port.hideEnabledCount()).toBe(3);
    expect(calls).toEqual(['catalog.setVisible:m1:true', 'catalog.setVisible:m1:true', 'catalog.setVisible:none:false', 'hide.setEnabled:h1:false', 'measure.setVisible:x:false', 'poi.setHidden:5,6']);
  });
});

/** 偽の bulk(状態は表で持ち、呼ばれた口を控える。3D モデルの表示は外から解く)。 */
function fakeBulk(states: Record<string, BulkItemState | null>, o: { enabled?: number } = {}) {
  const calls: string[] = [];
  let hidden: ReadonlySet<number> = new Set();
  const pending: (() => void)[] = [];
  const results: Record<string, boolean> = {};
  const port: ProjectBulkPort = {
    itemState: (kind, r) => states[`${kind}:${r}`] ?? null,
    hiddenPois: () => hidden,
    setHiddenPois: (ids) => {
      hidden = ids;
      calls.push(`pins:${[...ids].sort().join(',')}`);
    },
    hideEnabledCount: () => o.enabled ?? 0,
    setHideEnabled: (refs, on) => void (refs.length > 0 && calls.push(`hide:${refs.join(',')}:${on}`)),
    setModelVisible: (r, on) => {
      calls.push(`model:${r}:${on}`);
      return new Promise<boolean>((resolve) => pending.push(() => resolve(results[r] ?? true)));
    },
    setMeasureVisible: (r, on) => void calls.push(`measure:${r}:${on}`),
  };
  const resolveNext = async (): Promise<void> => {
    pending.shift()?.();
    await flush();
  };
  return { port, calls, results, resolveNext, hidden: () => hidden };
}

function service(doc: ProjectDoc, bulk?: ProjectBulkPort, known: (kind: string) => ReadonlySet<string> | null = () => null) {
  const s = new ProjectService({
    bridge: { projectGet: async () => ok({ doc, loadFailed: false }), projectPut: async () => ok({ saved: true }), projectPeek: async () => ok([]) },
    notices: { report: vi.fn(), clear: vi.fn() },
    sources: { candidates: () => [], nameOf: () => null, known: (k) => known(k), selectedModel: () => null },
    actions: { open: vi.fn(), saveView: async () => null, goToView: async () => undefined, openSite: async () => true, instanceId: () => 'i', selectModel: vi.fn() },
    ...(bulk === undefined ? {} : { bulk }),
    newId: () => 'n',
    now: () => 0,
    t: (k) => k,
  });
  return s;
}

/** p の下に、3D モデル 2 つ(m1・m2)・領域削除 2 つ(h1・h2)・計測 1 つ(x)・POI 1 つ(7)。 */
const RUN_DOC: ProjectDoc = {
  ...EMPTY_PROJECT_DOC,
  nodes: [node('p', null), node('f', 'p')],
  selectedProjectId: 'p',
  items: [ref('a', 'f', 'model3d', 'm1'), ref('b', 'f', 'hideVolume', 'h1'), ref('c', 'p', 'hideVolume', 'h2'), ref('d', 'p', 'measure', 'x'), ref('e', 'p', 'model3d', 'm2'), ref('g', 'p', 'poi', '7')],
};
const off: BulkItemState = { on: false, blocked: false };
const on: BulkItemState = { on: true, blocked: false };

describe('ProjectService.runBulk', () => {
  it('UT-9010 すべて表示は POI を集合から除き、領域削除と計測をその場で、3D モデルを表示の順に 1 件ずつ待って合わせ、処理中は済んだ件数 / 全件数を知らせて入口を押せず、終わったら知らせを消す', async () => {
    const f = fakeBulk({ 'model3d:m1': off, 'model3d:m2': off, 'hideVolume:h1': off, 'hideVolume:h2': on, 'measure:x': off });
    const s = service(RUN_DOC, f.port);
    await s.siteChanged(1, 7);
    f.port.setHiddenPois(new Set([7, 3]));
    f.calls.length = 0;
    const run = s.runBulk('p', 'show');
    expect(s.bulkRunning()).toBe(true);
    expect(f.calls).toEqual(['pins:3', 'measure:x:true', 'hide:h1:true', 'model:m1:true']);
    expect(s.bulkNotice()).toEqual({ key: BULK_PROGRESS_KEY, params: { n: 3, total: 5 } });
    await s.runBulk('p', 'hide');
    expect(f.calls).toHaveLength(4);
    await f.resolveNext();
    expect(f.calls.at(-1)).toBe('model:m2:true');
    expect(s.bulkNotice()).toEqual({ key: BULK_PROGRESS_KEY, params: { n: 4, total: 5 } });
    await f.resolveNext();
    await run;
    expect(s.bulkNotice()).toBeNull();
    expect(s.bulkRunning()).toBe(false);
  });

  it('UT-9011 押せない 3D モデル・直している立体・一覧を読む前の計測と、表示に合わなかった 3D モデルを失敗に数え、領域削除は上限までツリーの順に有効にして残りを数えず、両方の文を続けて知らせる', async () => {
    const f = fakeBulk(
      { 'model3d:m1': { on: false, blocked: true }, 'model3d:m2': off, 'hideVolume:h1': off, 'hideVolume:h2': off, 'measure:x': null },
      { enabled: HIDE_VOLUME_LIMITS.maxEnabled - 1 },
    );
    f.results['m2'] = false;
    const s = service(RUN_DOC, f.port);
    await s.siteChanged(1, 7);
    const run = s.runBulk('p', 'show');
    await f.resolveNext();
    await run;
    expect(f.calls).toContain('hide:h1:true');
    expect(f.calls.some((c) => c.includes('h2'))).toBe(false);
    expect(s.bulkNotice()).toEqual({ key: 'project.bulkFailed', params: { n: 3 }, next: { key: 'hideVolume.notice.hideLimit', params: { max: HIDE_VOLUME_LIMITS.maxEnabled } } });
    // 直している立体(押せない)は失敗に数え、一覧に無い領域削除(参照切れを示さない種類)は数えない。
    const g = fakeBulk({ 'model3d:m1': on, 'model3d:m2': on, 'hideVolume:h1': { on: true, blocked: true }, 'hideVolume:h2': null, 'measure:x': on });
    const t = service(RUN_DOC, g.port);
    await t.siteChanged(1, 7);
    const run2 = t.runBulk('p', 'hide');
    await g.resolveNext();
    await g.resolveNext();
    await run2;
    expect(g.calls.filter((c) => !c.startsWith('pins'))).toEqual(['measure:x:false', 'model:m1:false', 'model:m2:false']);
    expect(t.bulkNotice()).toEqual({ key: 'project.bulkFailed', params: { n: 1 } });
  });

  it('UT-9012 すべて非表示は POI を集合へ足し、対象が POI だけなら処理中の知らせも実行中も出さない。参照切れは飛ばして失敗に数えず、bulk が無い・無いノードでは何もしない', async () => {
    const f = fakeBulk({});
    const s = service(RUN_DOC, f.port, (k) => (k === 'model3d' ? new Set(['m2']) : null));
    await s.siteChanged(1, 7);
    f.calls.length = 0;
    await s.runBulk('p', 'hide');
    // m1 は参照切れ(読み終えた一覧に無い)なので採らない。m2・h1・h2・x は状態が null。
    expect(f.calls[0]).toBe('pins:7');
    expect(s.bulkNotice()).toEqual({ key: 'project.bulkFailed', params: { n: 2 } });
    const poiOnly: ProjectDoc = { ...EMPTY_PROJECT_DOC, nodes: [node('p', null)], selectedProjectId: 'p', items: [ref('g', 'p', 'poi', '7')] };
    const g = fakeBulk({});
    const t = service(poiOnly, g.port);
    await t.siteChanged(1, 7);
    const run = t.runBulk('p', 'hide');
    expect(t.bulkRunning()).toBe(false);
    await run;
    expect(g.hidden()).toEqual(new Set([7]));
    expect(t.bulkNotice()).toBeNull();
    await t.runBulk('none', 'show');
    expect(g.hidden()).toEqual(new Set([7]));
    const bare = service(RUN_DOC);
    await bare.siteChanged(1, 7);
    await bare.runBulk('p', 'show');
    expect(bare.bulkNotice()).toBeNull();
  });

  it('UT-9013 3D モデルを待つあいだにサイトが替わったら残りを捨て、知らせを出さずに実行中を外す', async () => {
    const f = fakeBulk({ 'model3d:m1': off, 'model3d:m2': off, 'hideVolume:h1': on, 'hideVolume:h2': on, 'measure:x': on });
    const s = service(RUN_DOC, f.port);
    await s.siteChanged(1, 7);
    const run = s.runBulk('p', 'show');
    void s.siteChanged(2, 8);
    await f.resolveNext();
    await run;
    expect(f.calls.filter((c) => c.startsWith('model'))).toEqual(['model:m1:true']);
    expect(s.bulkNotice()).toBeNull();
    expect(s.bulkRunning()).toBe(false);
  });

  it('UT-9014 文書が替わったら、隠した POI のうちどのノードにも入っていないものを集合から外す', async () => {
    const f = fakeBulk({});
    const s = service(RUN_DOC, f.port);
    await s.siteChanged(1, 7);
    f.port.setHiddenPois(new Set([7, 3]));
    s.toggle('f');
    expect(f.hidden()).toEqual(new Set([7]));
    s.removeItem('g');
    expect(f.hidden()).toEqual(new Set());
  });
});

describe('PoiService の隠した POI', () => {
  const poi = (id: number): PoiView => ({ id, typeId: null, location: [id, 0, 0], titles: { ja: `P${id}` }, descriptions: {}, iconId: null, importance: 0, updatedAt: null, attributes: {}, entityId: null, orientation: null, groupRead: null, groupWrite: null, canWrite: false });
  const LIST: PoiList = { pois: [poi(1), poi(2), poi(3)], types: [], groups: [], typesError: null, groupsError: null };

  it('UT-9015 setHidden は 3D 表示の印と 2D フロアマップの印から隠した POI を除き(表示の木の判定と重ねる)、中身が同じなら渡し直さず、サイトを替えると空に戻る', async () => {
    const s = new PoiService({
      bridge: { poisList: async () => ok(LIST), poiIcon: async () => ok({ mime: 'image/png', bytes: new Uint8Array([1]) }) },
      notices: new NoticeService(),
      language: () => 'ja',
      untitled: () => '-',
      decodeIcon: async () => null,
      releaseIcon: () => undefined,
      parseHtml: () => ({ nodeType: 1, nodeName: 'BODY', nodeValue: null, childNodes: [] }),
    });
    const view = { setPois: vi.fn<PoiViewPort['setPois']>(), setPoiIcon: vi.fn(), setPoiState: vi.fn(), focusPoi: vi.fn(() => true), clearPoiIcons: vi.fn() } satisfies PoiViewPort;
    s.attachView(view);
    s.setShown((p) => p.id !== 3);
    s.setSite(1);
    await flush();
    const markers = () => (view.setPois.mock.calls.at(-1)?.[0] ?? []).map((m) => m.id);
    expect(markers()).toEqual([1, 2]);
    s.setHidden(new Set([2]));
    expect(markers()).toEqual([1]);
    expect(s.shownPois().map((p) => p.id)).toEqual([1]);
    const count = view.setPois.mock.calls.length;
    s.setHidden(new Set([2]));
    expect(view.setPois.mock.calls.length).toBe(count);
    expect(s.rows().map((r) => r.id).sort()).toEqual([1, 2, 3]);
    s.setSite(2);
    expect(s.hiddenIds().size).toBe(0);
  });
});

describe('まとめての切り替えの部品・辞書・配線', () => {
  it('UT-9016 区画はプロジェクトの行に project-show-all・project-hide-all(実行中は aria-disabled)と知らせの行 project-bulk-notice を持ち、メニューの showAll・hideAll は runBulk へ渡し、辞書は ja / en にあり、app.config は bulk に projectBulkPort と POI の口を渡す', () => {
    const src = read('app/project-explorer.ts');
    expect(src).toMatch(/data-testid="project-show-all" \[attr\.aria-disabled\]="projects\.bulkRunning\(\) \|\| null"[^>]*\(click\)="runBulk\(p\.id, 'show'\)"/);
    expect(src).toMatch(/data-testid="project-hide-all" \[attr\.aria-disabled\]="projects\.bulkRunning\(\) \|\| null"[^>]*\(click\)="runBulk\(p\.id, 'hide'\)"/);
    const at = (x: string) => src.indexOf(x);
    expect(at('data-testid="project-select"')).toBeLessThan(at('data-testid="project-show-all"'));
    expect(at('data-testid="project-hide-all"')).toBeLessThan(at('data-testid="project-menu"'));
    expect(src).toContain('data-testid="project-bulk-notice"');
    expect(src).toContain("this.runBulk(m.id, cmd === 'showAll' ? 'show' : 'hide');");
    expect(src).toContain('bulk: !this.projects.bulkRunning()');
    expect(src).toContain('if (!this.projects.bulkRunning()) void this.projects.runBulk(nodeId, direction);');
    for (const lang of ['ja', 'en']) {
      const dict = JSON.parse(read(`i18n/${lang}.json`)) as { project: Record<string, unknown> & { op: Record<string, string> } };
      for (const k of ['showAll', 'hideAll', 'bulkProgress', 'bulkFailed']) expect(typeof dict.project[k], `${lang} ${k}`).toBe('string');
      expect(typeof dict.project.op['hidePin']).toBe('string');
      expect(typeof dict.project.op['showPin']).toBe('string');
      expect(dict.project['bulkProgress']).toMatch(/\{n\}.*\{total\}/);
    }
    const cfg = read('app.config.ts');
    expect(cfg).toContain('bulk: projectBulkPort({ scene, catalog, hide, measure, poi: pins }),');
    expect(cfg).toContain('const pins = { rows: () => poi.rows(), hiddenIds: () => poi.hiddenIds(), setHidden: (ids: ReadonlySet<number>) => poi.setHidden(ids) };');
    expect(cfg).toMatch(/rows: projectRowPort\(\{[\s\S]*?poi: pins,\s*\}\),/);
  });
});
