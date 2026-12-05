// ProjectService(詳細設計 §63.5)。偽の bridge・sources・actions で試す。
import { describe, expect, it, vi } from 'vitest';
import { BUNDLE_CAPABILITIES, IVION_CAPABILITIES } from '../../../src/shared/bridge-api.ts';
import { EMPTY_PROJECT_DOC, type ProjectDoc, type ProjectItem, type SavedView } from '../../../src/shared/project-api.ts';
import type { Result } from '../../../src/shared/result.ts';
import { NOTICE_PROJECT_LOAD, NOTICE_PROJECT_OPEN, NOTICE_PROJECT_SAVE, type ProjectActions, ProjectService, type ProjectSources } from '../../../src/renderer/services/project.service.ts';

const view: SavedView = { position: [1, 2, 3], yaw: 10, pitch: -5, fov: 60, projection: 'perspective', nav: 'firstPerson' };

interface Deferred<T> {
  promise: Promise<T>;
  resolve(v: T): void;
}
const deferred = <T,>(): Deferred<T> => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};
const flush = () => new Promise((r) => setTimeout(r, 0));

function make(initial: ProjectDoc = EMPTY_PROJECT_DOC, over: { sources?: Partial<ProjectSources>; actions?: Partial<ProjectActions> } = {}) {
  let n = 0;
  const docs = new Map<number, ProjectDoc>([[1, initial]]);
  const puts: ProjectDoc[] = [];
  const bridge = {
    projectGet: vi.fn(async (h: number): Promise<Result<{ doc: ProjectDoc; loadFailed: boolean }>> => ({ ok: true, value: { doc: docs.get(h) ?? EMPTY_PROJECT_DOC, loadFailed: false } })),
    projectPut: vi.fn(async (_h: number, d: ProjectDoc): Promise<Result<{ saved: boolean }>> => {
      puts.push(d);
      return { ok: true, value: { saved: true } };
    }),
    projectPeek: vi.fn(async () => ({ ok: true as const, value: [] })),
  };
  const notices = { report: vi.fn(), clear: vi.fn() };
  const sources: ProjectSources = { candidates: () => [], nameOf: () => null, known: () => null, selectedModel: () => null, ...over.sources };
  const actions: ProjectActions = { open: vi.fn(), saveView: vi.fn(async () => ({ id: 'vp1', name: 'ビュー 1' })), goToView: vi.fn(async () => undefined), openSite: vi.fn(async () => true), instanceId: () => 'inst', selectModel: vi.fn(), ...over.actions };
  const s = new ProjectService({ bridge, notices, sources, actions, newId: () => `id${++n}`, now: () => 100, t: (k) => ({ 'project.defaultProject': 'プロジェクト', 'project.defaultFolder': 'フォルダ', 'project.defaultView': '視点' })[k] ?? k });
  return { s, bridge, notices, actions, docs, puts };
}

const base = (): ProjectDoc => ({ ...EMPTY_PROJECT_DOC, nodes: [{ id: 'p', parentId: null, name: 'P', createdAt: 0 }, { id: 'f', parentId: 'p', name: 'F', createdAt: 0 }, { id: 'g', parentId: 'p', name: 'G', createdAt: 0 }], selectedProjectId: 'p' });
const measureItem = (id: string, nodeId: string, ref: string): ProjectItem => ({ id, nodeId, kind: 'measure', ref, name: ref, createdAt: 0 });

describe('ProjectService', () => {
  it('UT-6925 siteChanged は読み込み、違う世代の応答を捨て、loadFailed を知らせ、null で閉じる', async () => {
    const { s, bridge, notices, docs } = make(base());
    const slow = deferred<Result<{ doc: ProjectDoc; loadFailed: boolean }>>();
    bridge.projectGet.mockImplementationOnce(() => slow.promise);
    const first = s.siteChanged(1, 7);
    expect(s.state()).toBe('loading');
    docs.set(2, { ...EMPTY_PROJECT_DOC });
    await s.siteChanged(2, 8);
    slow.resolve({ ok: true, value: { doc: base(), loadFailed: false } });
    await first;
    expect(s.doc()).toEqual(EMPTY_PROJECT_DOC);
    bridge.projectGet.mockResolvedValueOnce({ ok: true, value: { doc: base(), loadFailed: true } });
    await s.siteChanged(1, 7);
    expect(s.state()).toBe('ready');
    expect(notices.report).toHaveBeenCalledWith(NOTICE_PROJECT_LOAD, 'projectLoadFailed');
    await s.siteChanged(null, null);
    expect(s.state()).toBe('closed');
    expect(s.doc()).toBeNull();
  });

  it('UT-6926 保存は送っている間の変更を最新の 1 つにまとめ、失敗を知らせて成功で消し、aborted は知らせない', async () => {
    const { s, bridge, notices } = make(base());
    await s.siteChanged(1, 7);
    const gate = deferred<Result<{ saved: boolean }>>();
    bridge.projectPut.mockImplementationOnce(() => gate.promise);
    s.toggle('f');
    s.toggle('g');
    s.rename('f', 'F2');
    expect(bridge.projectPut).toHaveBeenCalledTimes(1);
    gate.resolve({ ok: true, value: { saved: false } });
    await flush();
    expect(notices.report).toHaveBeenCalledWith(NOTICE_PROJECT_SAVE, 'projectSaveFailed');
    expect(bridge.projectPut).toHaveBeenCalledTimes(2);
    expect(bridge.projectPut.mock.calls[1]![1]).toEqual(s.doc());
    await flush();
    expect(notices.clear).toHaveBeenCalledWith(NOTICE_PROJECT_SAVE);
    notices.report.mockClear();
    bridge.projectPut.mockResolvedValueOnce({ ok: false, error: { kind: 'aborted' } });
    s.toggle('f');
    await flush();
    expect(notices.report).not.toHaveBeenCalled();
  });

  it('UT-6927 作る・改名・削除・並べ替え・選ぶ・展開は写しを替えて保存し、選んだ行を消すと選びを外す', async () => {
    const { s, puts } = make();
    await s.siteChanged(1, 7);
    expect(s.defaultNodeName(null)).toBe('プロジェクト 1');
    const p = s.createProject('本館')!;
    expect(s.selectedProject()?.name).toBe('本館');
    expect(s.defaultNodeName(p)).toBe('フォルダ 1');
    const f1 = s.createFolder(p, 'A')!;
    const f2 = s.createFolder(p, 'B')!;
    expect(s.createProject('  ')).toBeNull();
    s.rename(f1, 'A2');
    s.move(f2, -1);
    expect(s.rows().map((r) => r.id)).toEqual([f2, f1]);
    s.toggle(f1);
    expect(s.doc()!.expanded).toEqual([p, f1]);
    s.select(f1);
    s.removeNode(f1);
    expect(s.selectedRow()).toBeNull();
    for (let i = 0; i < 5; i++) await flush();
    expect(puts.at(-1)).toEqual(s.doc());
    expect(s.doc()!.nodes.map((n) => n.name)).toEqual(['本館', 'B']);
    s.createProject('Q');
    s.selectProject(p);
    expect(s.selectedProject()?.id).toBe(p);
  });

  it('UT-6928 notifyCreated は取り込み先があって鍵が無いときだけ足し、undoIntake がリンクだけを外す', async () => {
    const { s } = make(base());
    await s.siteChanged(1, 7);
    s.notifyCreated('measure', 'm1', '距離 1');
    expect(s.doc()!.items).toHaveLength(0);
    s.setIntake('f');
    s.notifyCreated('measure', 'm1', '距離 1');
    expect(s.doc()!.items).toMatchObject([{ nodeId: 'f', kind: 'measure', ref: 'm1', name: '距離 1' }]);
    expect(s.lastIntake()?.name).toBe('距離 1');
    s.notifyCreated('measure', 'm1', '距離 1');
    expect(s.doc()!.items).toHaveLength(1);
    s.undoIntake();
    expect(s.doc()!.items).toHaveLength(0);
    expect(s.lastIntake()).toBeNull();
  });

  it('UT-6929 poisChanged は世代の最初の一覧を基準にし、後で増えた ID だけを取り込む', async () => {
    const { s } = make({ ...base(), intakeId: 'f' });
    await s.siteChanged(1, 7);
    s.poisChanged([{ id: 1, title: 'a' }, { id: 2, title: 'b' }]);
    s.poisChanged([{ id: 1, title: 'a' }, { id: 2, title: 'b' }, { id: 3, title: 'c' }]);
    expect(s.doc()!.items.map((i) => (i.kind === 'poi' ? i.ref : ''))).toEqual(['3']);
    await s.siteChanged(1, 7);
    s.poisChanged([{ id: 4, title: 'd' }]);
    s.poisChanged([{ id: 4, title: 'd' }, { id: 5, title: 'e' }]);
    expect(s.doc()!.items.map((i) => (i.kind === 'poi' ? i.ref : ''))).toEqual(['5']);
  });

  it('UT-6930 addRefs は入らなかった最初の道筋を返し、addViewpoint は今のビューをビュープリセットとして保存してそのアイテムを足し(保存できなければ足さない)、addRelated は鍵で重ねない', async () => {
    let saved: { id: string; name: string } | null = { id: 'vp1', name: 'ビュー 2026-11-22 10:00' };
    const { s } = make({ ...base(), items: [measureItem('a', 'f', 'm1')] }, { actions: { saveView: async () => saved } });
    await s.siteChanged(1, 7);
    expect(s.addRefs('g', 'measure', [{ ref: 'm1', name: '距離 1' }])).toEqual({ added: 0, already: { name: '距離 1', path: 'P / F' } });
    expect(s.already()).toEqual({ name: '距離 1', path: 'P / F' });
    expect(await s.addViewpoint('g')).toBe(true);
    expect(s.doc()!.items.at(-1)).toMatchObject({ kind: 'viewPreset', ref: 'vp1', name: 'ビュー 2026-11-22 10:00', nodeId: 'g' });
    saved = null;
    expect(await s.addViewpoint('g')).toBe(false);
    const link = { instanceId: 'inst', siteId: 8, projectId: 'px' };
    expect(s.addRelated('g', link, 'S / X').added).toBe(1);
    expect(s.addRelated('g', link, 'S / X').added).toBe(0);
  });

  it('UT-6931 open は種類ごとに actions を呼び(領域削除も)、開けない関連を知らせ、関連の先で読んだ後にプロジェクトを選ぶ', async () => {
    const link = { instanceId: 'inst', siteId: 8, projectId: 'q' };
    const items: ProjectItem[] = [
      { id: 'a', nodeId: 'f', kind: 'poi', ref: '12', name: 'p', createdAt: 0 },
      { id: 'b', nodeId: 'f', kind: 'hideVolume', ref: 'h', name: 'h', createdAt: 0 },
      { id: 'c', nodeId: 'f', kind: 'viewpoint', view, name: 'v', createdAt: 0 },
      { id: 'd', nodeId: 'f', kind: 'related', link, name: 'r', createdAt: 0 },
      measureItem('e', 'f', 'm1'),
    ];
    const { s, actions, notices, docs } = make({ ...base(), items });
    await s.siteChanged(1, 7);
    await s.open('a');
    await s.open('e');
    expect(actions.open).toHaveBeenNthCalledWith(1, 'poi', '12');
    expect(actions.open).toHaveBeenNthCalledWith(2, 'measure', 'm1');
    await s.open('b');
    expect(actions.open).toHaveBeenNthCalledWith(3, 'hideVolume', 'h');
    expect(notices.report).not.toHaveBeenCalled();
    await s.open('c');
    expect(actions.goToView).toHaveBeenCalledWith(view);
    (actions.openSite as ReturnType<typeof vi.fn>).mockResolvedValueOnce(false);
    await s.open('d');
    expect(notices.report).toHaveBeenCalledWith(NOTICE_PROJECT_OPEN, 'projectSiteUnavailable');
    await s.open('d');
    expect(actions.openSite).toHaveBeenLastCalledWith(link);
    docs.set(2, { ...EMPTY_PROJECT_DOC, nodes: [{ id: 'o', parentId: null, name: 'O', createdAt: 0 }, { id: 'q', parentId: null, name: 'Q', createdAt: 0 }], selectedProjectId: 'o' });
    await s.siteChanged(2, 8);
    expect(s.selectedProject()?.id).toBe('q');
    await s.siteChanged(1, 7);
    await s.open('d');
    docs.set(3, EMPTY_PROJECT_DOC);
    await s.siteChanged(3, 8);
    expect(notices.report).toHaveBeenCalledWith(NOTICE_PROJECT_OPEN, 'projectRelatedMissing');
  });

  it('UT-6932 displayName は今の名前を優先し、isBroken は known が集合で ref が無いときだけ真', () => {
    let name: string | null = '今の名前';
    let known: ReadonlySet<string> | null = null;
    const { s } = make(EMPTY_PROJECT_DOC, { sources: { nameOf: () => name, known: () => known } });
    const item = measureItem('a', 'f', 'm1');
    expect(s.displayName(item)).toBe('今の名前');
    name = null;
    expect(s.displayName(item)).toBe('m1');
    expect(s.isBroken(item)).toBe(false);
    known = new Set(['m1']);
    expect(s.isBroken(item)).toBe(false);
    known = new Set(['m2']);
    expect(s.isBroken(item)).toBe(true);
  });
});

// 選んだ行と 3D モデルの選択の連動(詳細設計 §63.5.1)。偽の sources.selectedModel と、呼ばれた actions.selectModel を控える偽で試す。
const node = (id: string, parentId: string | null): ProjectDoc['nodes'][number] => ({ id, parentId, name: id.toUpperCase(), createdAt: 0 });
const modelItem = (id: string, nodeId: string, ref: string): ProjectItem => ({ id, nodeId, kind: 'model3d', ref, name: ref, createdAt: 0 });
const poiItem = (id: string, nodeId: string, ref: string): ProjectItem => ({ id, nodeId, kind: 'poi', ref, name: ref, createdAt: 0 });
const docOf = (nodes: ProjectDoc['nodes'], items: ProjectItem[], over: Partial<ProjectDoc> = {}): ProjectDoc => ({ ...EMPTY_PROJECT_DOC, nodes, items, selectedProjectId: 'p', expanded: ['p'], ...over });

/** 選択中のモデルを差し替えられる偽(model.current)。 */
function makeLinked(initial: ProjectDoc, over: { known?: ReadonlySet<string> | null; actions?: Partial<ProjectActions> } = {}) {
  const model = { current: null as string | null };
  const known = over.known ?? null;
  const m = make(initial, { sources: { selectedModel: () => model.current, known: (k) => (k === 'model3d' ? known : null) }, actions: over.actions });
  return { ...m, model, selectModel: m.actions.selectModel as ReturnType<typeof vi.fn> };
}

describe('ProjectService の選んだ行と 3D モデルの選択', () => {
  it('UT-6948 modelSelectionChanged はモデルの行が選んだプロジェクトの直下にあればその行を選んで revealSerial を進め、展開が変わらなければ保存しない', async () => {
    const { s, bridge, selectModel } = makeLinked(docOf([node('p', null)], [modelItem('ia', 'p', 'a')]));
    await s.siteChanged(1, 7);
    s.modelSelectionChanged('a');
    expect(s.selectedRow()).toBe('ia');
    expect(s.revealSerial()).toBe(1);
    expect(s.doc()!.expanded).toEqual(['p']);
    await flush();
    expect(bridge.projectPut).not.toHaveBeenCalled();
    expect(selectModel).not.toHaveBeenCalled();
  });

  it('UT-6949 modelSelectionChanged は深いフォルダの中のモデルなら畳んだ祖先を全部開いて 1 回だけ保存し、その行を選ぶ', async () => {
    const { s, puts } = makeLinked(docOf([node('p', null), node('f1', 'p'), node('f2', 'f1'), node('f3', 'f2')], [modelItem('ib', 'f3', 'b')]));
    await s.siteChanged(1, 7);
    s.modelSelectionChanged('b');
    expect(s.doc()!.expanded).toEqual(expect.arrayContaining(['f1', 'f2', 'f3']));
    await flush();
    expect(puts).toHaveLength(1);
    expect(puts[0]).toEqual(s.doc());
    expect(s.selectedRow()).toBe('ib');
    expect(s.revealSerial()).toBe(1);
    expect(s.rows().some((r) => r.id === 'ib')).toBe(true);
  });

  it('UT-8650 modelSelectionChanged は直前と同じ値と、文書が null の間は何もしない', async () => {
    const d = docOf([node('p', null), node('f', 'p')], [modelItem('ia', 'p', 'a')]);
    // a. 同じ値の 2 回目
    const a = makeLinked(d);
    await a.s.siteChanged(1, 7);
    a.s.modelSelectionChanged('a');
    a.s.select('f');
    a.s.modelSelectionChanged('a');
    expect(a.s.selectedRow()).toBe('f');
    expect(a.s.revealSerial()).toBe(1);
    // b. null の 2 回目
    const b = makeLinked(d);
    await b.s.siteChanged(1, 7);
    b.s.modelSelectionChanged('a');
    b.s.modelSelectionChanged(null);
    const after = { row: b.s.selectedRow(), serial: b.s.revealSerial(), doc: b.s.doc() };
    b.s.modelSelectionChanged(null);
    expect({ row: b.s.selectedRow(), serial: b.s.revealSerial(), doc: b.s.doc() }).toEqual(after);
    // c. 文書が null(siteChanged の前)
    const c = makeLinked(d);
    expect(() => c.s.modelSelectionChanged('a')).not.toThrow();
    expect(c.s.selectedRow()).toBeNull();
    expect(c.s.revealSerial()).toBe(0);
    await flush();
    expect(c.bridge.projectPut).not.toHaveBeenCalled();
  });

  it('UT-8651 モデルの選択が null になったら、選んだ行が直前のモデルの行なら外し、別の行なら残す', async () => {
    const d = docOf([node('p', null), node('f', 'p')], [modelItem('ia', 'p', 'a')]);
    const a = makeLinked(d);
    await a.s.siteChanged(1, 7);
    a.s.modelSelectionChanged('a');
    a.s.modelSelectionChanged(null);
    expect(a.s.selectedRow()).toBeNull();
    expect(a.s.revealSerial()).toBe(1);
    const b = makeLinked(d);
    await b.s.siteChanged(1, 7);
    b.s.modelSelectionChanged('a');
    b.s.select('f');
    b.s.modelSelectionChanged(null);
    expect(b.s.selectedRow()).toBe('f');
    expect(b.s.revealSerial()).toBe(1);
    // c. 選んだ行が無いままモデルの選択が外れる(ツリーに無いモデル z を選んでから null)
    const c = makeLinked(d);
    await c.s.siteChanged(1, 7);
    c.s.modelSelectionChanged('z');
    c.s.modelSelectionChanged(null);
    expect(c.s.selectedRow()).toBeNull();
    expect(c.s.revealSerial()).toBe(0);
    await flush();
    for (const m of [a, b, c]) expect(m.bridge.projectPut).not.toHaveBeenCalled();
  });

  it('UT-8652 modelSelectionChanged はモデルの行が別のプロジェクトにある・どこにも無いとき、選んだ行も展開も変えない', async () => {
    const { s, bridge } = makeLinked(docOf([node('p', null), node('f', 'p'), node('q', null), node('qg', 'q')], [modelItem('ic', 'qg', 'c')]));
    await s.siteChanged(1, 7);
    s.select('f');
    s.modelSelectionChanged('c');
    expect(s.selectedRow()).toBe('f');
    expect(s.doc()!.expanded).toEqual(['p']);
    s.modelSelectionChanged('z');
    expect(s.selectedRow()).toBe('f');
    expect(s.doc()!.expanded).toEqual(['p']);
    expect(s.revealSerial()).toBe(0);
    await flush();
    expect(bridge.projectPut).not.toHaveBeenCalled();
  });

  it('UT-8653 modelSelectionChanged はモデルの行が既に選んだ行のときも revealSerial を進め、選んだ行は変えず selectModel を呼び返さない', async () => {
    const { s, selectModel } = makeLinked(docOf([node('p', null)], [modelItem('ia', 'p', 'a')]));
    await s.siteChanged(1, 7);
    s.select('ia');
    s.modelSelectionChanged('a');
    expect(s.selectedRow()).toBe('ia');
    expect(s.revealSerial()).toBe(1);
    expect(selectModel.mock.calls).toEqual([['a']]);
  });

  it('UT-8654 select は 3D モデルの行なら選んだ行を先に置いてから selectModel(ref) を呼び、revealSerial を進めない', async () => {
    const seen: (string | null)[] = [];
    let svc: ProjectService | null = null;
    const m = makeLinked(docOf([node('p', null)], [modelItem('ia', 'p', 'a')]), { known: new Set(['a']), actions: { selectModel: vi.fn(() => void seen.push(svc!.selectedRow())) } });
    svc = m.s;
    await m.s.siteChanged(1, 7);
    m.s.select('ia');
    expect(m.selectModel.mock.calls).toEqual([['a']]);
    expect(seen).toEqual(['ia']);
    expect(m.s.selectedRow()).toBe('ia');
    expect(m.s.revealSerial()).toBe(0);
  });

  it('UT-8655 select は参照切れのモデルの行をモデル以外の行と同じに扱い、known が null のモデルの行は参照切れでないとしてモデルを選ぶ', async () => {
    const d = docOf([node('p', null)], [modelItem('ix', 'p', 'x')]);
    const a = makeLinked(d, { known: new Set(['a']) });
    a.model.current = 'a';
    await a.s.siteChanged(1, 7);
    a.s.select('ix');
    expect(a.selectModel.mock.calls).toEqual([[null]]);
    expect(a.s.selectedRow()).toBe('ix');
    expect(a.s.revealSerial()).toBe(0);
    const b = makeLinked(d, { known: null });
    await b.s.siteChanged(1, 7);
    b.s.select('ix');
    expect(b.selectModel.mock.calls).toEqual([['x']]);
    expect(b.s.selectedRow()).toBe('ix');
    expect(b.s.revealSerial()).toBe(0);
  });

  it('UT-8656 select はモデル以外の行ではモデルを選んでいれば selectModel(null) の後に選んだ行を置き、いなければ呼ばず、文書に無い ID は無視する', async () => {
    const d = docOf([node('p', null), node('f', 'p')], [poiItem('ip', 'p', '12'), measureItem('im', 'p', 'm1')]);
    // a. モデルを選んでいる
    const seen: (string | null)[] = [];
    let svc: ProjectService | null = null;
    const a = makeLinked(d, { actions: { selectModel: vi.fn(() => void seen.push(svc!.selectedRow())) } });
    svc = a.s;
    a.model.current = 'a';
    await a.s.siteChanged(1, 7);
    a.s.select('f');
    expect(a.selectModel.mock.calls).toEqual([[null]]);
    expect(seen).toEqual([null]);
    expect(a.s.selectedRow()).toBe('f');
    // b. モデルを選んでいない
    const b = makeLinked(d);
    await b.s.siteChanged(1, 7);
    const rows: (string | null)[] = [];
    b.s.select('ip');
    rows.push(b.s.selectedRow());
    b.s.select('im');
    rows.push(b.s.selectedRow());
    expect(rows).toEqual(['ip', 'im']);
    // c. 文書に無い ID と、文書が無い間(siteChanged の前)の select
    const none = makeLinked(d);
    none.model.current = 'a';
    none.s.select('f');
    expect(none.s.selectedRow()).toBeNull();
    expect(none.selectModel).not.toHaveBeenCalled();
    b.s.select('nope');
    expect(b.s.selectedRow()).toBe('im');
    expect(b.selectModel).not.toHaveBeenCalled();
    expect(a.s.revealSerial()).toBe(0);
    expect(b.s.revealSerial()).toBe(0);
  });

  it('UT-8657 行のクリックからモデルの選択が返ってきても往復は止まり、選んだ行は変わらず revealSerial だけが進む', async () => {
    let svc: ProjectService | null = null;
    const current = { id: null as string | null };
    const selectModel = vi.fn((id: string | null) => {
      current.id = id;
      svc!.modelSelectionChanged(id);
    });
    const m = make(docOf([node('p', null)], [modelItem('ia', 'p', 'a'), modelItem('ib', 'p', 'b')]), { sources: { selectedModel: () => current.id }, actions: { selectModel } });
    svc = m.s;
    await m.s.siteChanged(1, 7);
    m.s.select('ia');
    expect(m.s.selectedRow()).toBe('ia');
    const before = m.s.revealSerial();
    selectModel.mockClear();
    m.s.select('ib');
    expect(selectModel.mock.calls).toEqual([['b']]);
    expect(m.s.selectedRow()).toBe('ib');
    expect(m.s.revealSerial()).toBe(before + 1);
  });

  it('UT-8658 選んだプロジェクトを替えたとき、新しいプロジェクトに選択中のモデルの行があれば祖先を開いて 1 回で保存してその行を選び、無ければ選んだ行を null にする', async () => {
    const d = docOf([node('p', null), node('pf', 'p'), node('q', null), node('g', 'q'), node('r', null), node('rf', 'r')], [modelItem('ia', 'g', 'a')]);
    const start = async (model: string | null) => {
      const m = makeLinked(d);
      await m.s.siteChanged(1, 7);
      m.s.select('pf');
      m.model.current = model;
      return m;
    };
    // a. Q に a の行がある
    const a = await start('a');
    a.s.selectProject('q');
    await flush();
    expect(a.puts).toHaveLength(1);
    expect(a.puts[0]!.selectedProjectId).toBe('q');
    expect(a.puts[0]!.expanded).toEqual(expect.arrayContaining(['q', 'g']));
    expect(a.s.selectedRow()).toBe('ia');
    expect(a.s.revealSerial()).toBe(1);
    // b. R に a の行が無い
    const b = await start('a');
    b.s.selectProject('r');
    expect(b.s.selectedRow()).toBeNull();
    expect(b.s.revealSerial()).toBe(0);
    // c. モデルを選んでいない
    const c = await start(null);
    c.s.selectProject('q');
    expect(c.s.selectedRow()).toBeNull();
    expect(c.s.revealSerial()).toBe(0);
    for (const m of [a, b, c]) expect(m.selectModel).not.toHaveBeenCalled();
  });

  it('UT-8659 createProject・選んだプロジェクトの removeNode も選んだプロジェクトの変化として扱う', async () => {
    const d = docOf([node('p', null), node('f', 'p'), node('q', null)], [modelItem('ia', 'q', 'a')]);
    const a = makeLinked(d);
    await a.s.siteChanged(1, 7);
    a.s.select('f');
    a.model.current = 'a';
    const created = a.s.createProject('新');
    expect(a.s.selectedProject()?.id).toBe(created);
    expect(a.s.selectedRow()).toBeNull();
    expect(a.s.revealSerial()).toBe(0);
    expect(a.selectModel).not.toHaveBeenCalled();
    const b = makeLinked(d);
    await b.s.siteChanged(1, 7);
    b.s.select('f');
    b.model.current = 'a';
    b.s.removeNode('p');
    expect(b.s.selectedProject()?.id).toBe('q');
    expect(b.s.selectedRow()).toBe('ia');
    expect(b.s.revealSerial()).toBe(1);
  });

  it('UT-8660 関連プロジェクトから開いた先ではそのプロジェクトのモデルの行を選び、ふつうの siteChanged の読み込みでは選ばない', async () => {
    const link = { instanceId: 'inst', siteId: 8, projectId: 't' };
    const here = docOf([node('p', null)], [{ id: 'rel', nodeId: 'p', kind: 'related', link, name: 'r', createdAt: 0 }]);
    const there = docOf([node('s', null), node('t', null)], [modelItem('ia', 't', 'a')], { selectedProjectId: 's', expanded: [] });
    // a. 関連から開く
    const a = makeLinked(here);
    a.model.current = 'a';
    a.docs.set(2, there);
    await a.s.siteChanged(1, 7);
    await a.s.open('rel');
    await a.s.siteChanged(2, 8);
    expect(a.s.selectedProject()?.id).toBe('t');
    expect(a.s.selectedRow()).toBe('ia');
    expect(a.s.revealSerial()).toBe(1);
    // b. ふつうに開く
    const b = makeLinked(here);
    b.model.current = 'a';
    b.docs.set(2, there);
    await b.s.siteChanged(2, 8);
    expect(b.s.selectedProject()?.id).toBe('s');
    expect(b.s.selectedRow()).toBeNull();
    expect(b.s.revealSerial()).toBe(0);
  });

  it('UT-8661 removeItem・removeNode で選んだ行が消えたら、展開を変えずに表示中の選択中のモデルの行を選び、revealSerial は進めない', async () => {
    const d = docOf([node('p', null), node('f', 'p')], [modelItem('ia', 'p', 'a'), measureItem('im', 'p', 'm1')]);
    for (const [row, remove] of [['im', (s: ProjectService) => s.removeItem('im')], ['f', (s: ProjectService) => s.removeNode('f')]] as const) {
      const m = makeLinked(d);
      m.model.current = 'a';
      await m.s.siteChanged(1, 7);
      m.s.select(row);
      const serial = m.s.revealSerial();
      remove(m.s);
      expect(m.s.selectedRow(), row).toBe('ia');
      expect(m.s.doc()!.expanded, row).toEqual(['p']);
      expect(m.s.revealSerial(), row).toBe(serial);
    }
  });

  it('UT-8662 undoIntake で選んだ行が消えたときも同じに扱い、選択中のモデルの行が畳んだフォルダの中・モデルの選択が無いときは選んだ行を null にする', async () => {
    // a. P の直下に a、取り込んだ計測の行を選んで undoIntake
    const a = makeLinked(docOf([node('p', null)], [modelItem('ia', 'p', 'a')], { intakeId: 'p' }));
    await a.s.siteChanged(1, 7);
    a.s.notifyCreated('measure', 'm1', '距離');
    a.s.select(a.s.lastIntake()!.itemId);
    a.model.current = 'a';
    a.s.undoIntake();
    expect(a.s.selectedRow()).toBe('ia');
    expect(a.s.revealSerial()).toBe(0);
    // b・c. a が畳んだフォルダ g の中 / モデルの選択が無い
    for (const model of ['a', null]) {
      const m = makeLinked(docOf([node('p', null), node('g', 'p')], [modelItem('ia', 'g', 'a')], { intakeId: 'p' }));
      await m.s.siteChanged(1, 7);
      m.s.notifyCreated('measure', 'm1', '距離');
      m.s.select(m.s.lastIntake()!.itemId);
      m.model.current = model;
      m.s.removeItem(m.s.lastIntake()!.itemId);
      expect(m.s.selectedRow(), String(model)).toBeNull();
      expect(m.s.doc()!.expanded, String(model)).not.toContain('g');
      expect(m.s.revealSerial(), String(model)).toBe(0);
    }
  });

  it('UT-8731 pickClick は拾うモードでなければ偽で何もせず、モードなら真を返して次のマイクロタスクで取り込み先へ入れ、入れた知らせを置き、すでに入っていれば道筋を示す', async () => {
    const names: Record<string, string> = { 'poi:7': 'ポンプ', 'measure:x': '距離 X' };
    const { s } = make({ ...base(), items: [measureItem('i1', 'g', 'x')] }, { sources: { nameOf: (k, r) => names[`${k}:${r}`] ?? null } });
    await s.siteChanged(1, 7);
    // a. 取り込み先が無ければモードに入らず、pickClick は偽。
    s.setPicking(true);
    expect(s.picking()).toBe(false);
    expect(s.pickClick('poi', '7')).toBe(false);
    s.setIntake('f');
    s.setPicking(true);
    expect(s.picking()).toBe(true);
    // b. 拾うと真を返し、決めるのはマイクロタスクの後。
    expect(s.pickClick('poi', '7')).toBe(true);
    expect(s.doc()!.items).toHaveLength(1);
    await flush();
    expect(s.doc()!.items.at(-1)).toMatchObject({ nodeId: 'f', kind: 'poi', ref: '7', name: 'ポンプ' });
    expect(s.lastIntake()?.name).toBe('ポンプ');
    expect(s.doc()!.expanded).toContain('f');
    // c. 名前が分からなければ種類の名前で入れる。
    s.pickClick('measure', 'y');
    await flush();
    expect(s.doc()!.items.at(-1)).toMatchObject({ kind: 'measure', ref: 'y', name: 'project.kind.measure' });
    // d. すでに入っているものは入れず、入っている道筋を示し、入れた知らせは前のまま。
    const last = s.lastIntake();
    s.pickClick('measure', 'x');
    await flush();
    expect(s.doc()!.items.filter((i) => 'ref' in i && i.ref === 'x')).toHaveLength(1);
    expect(s.already()).toEqual({ name: '距離 X', path: 'P / G' });
    expect(s.lastIntake()).toEqual(last);
    expect(s.picking()).toBe(true);
  });

  it('UT-8732 同じクリックで来た拾いは 1 件だけ入れ、POI → 計測 → 3D モデルの順に採る', async () => {
    const { s } = make(base());
    await s.siteChanged(1, 7);
    s.setIntake('f');
    s.setPicking(true);
    s.pickClick('model3d', 'm1');
    s.pickClick('measure', 'x');
    s.pickClick('poi', '7');
    await flush();
    expect(s.doc()!.items.map((i) => `${i.kind}:${'ref' in i ? i.ref : ''}`)).toEqual(['poi:7']);
    s.pickClick('model3d', 'm1');
    s.pickClick('measure', 'x');
    await flush();
    expect(s.doc()!.items.map((i) => `${i.kind}:${'ref' in i ? i.ref : ''}`)).toEqual(['poi:7', 'measure:x']);
    s.pickClick('model3d', 'm1');
    await flush();
    expect(s.doc()!.items.map((i) => `${i.kind}:${'ref' in i ? i.ref : ''}`)).toEqual(['poi:7', 'measure:x', 'model3d:m1']);
  });

  it('UT-8733 拾うモードは取り込み先の解除・取り込み先のノードの削除・サイトの切り替え・setPicking(false) で抜け、抜けるとまだ決めていない拾いを捨てる', async () => {
    const { s } = make(base());
    await s.siteChanged(1, 7);
    const enter = (node: string) => {
      s.setIntake(node);
      s.setPicking(true);
      expect(s.picking()).toBe(true);
    };
    enter('f');
    s.setIntake(null);
    expect(s.picking()).toBe(false);
    enter('f');
    s.removeNode('f');
    expect(s.picking()).toBe(false);
    enter('g');
    // 別のノードを取り込み先にしてもモードは続く。
    s.setIntake('p');
    expect(s.picking()).toBe(true);
    s.pickClick('poi', '7');
    s.setPicking(false);
    await flush();
    expect(s.doc()!.items).toHaveLength(0);
    enter('g');
    await s.siteChanged(1, 7);
    expect(s.picking()).toBe(false);
  });
});

describe('UT-9346 ProjectService は開いているサイトの機能の有無で、木の行と足すダイアログの種類を絞る(詳細設計 §72.7.6)', () => {
  const items = (): ProjectItem[] => [
    { id: 'i1', nodeId: 'p', kind: 'poi', ref: '1', name: '1', createdAt: 0 },
    { id: 'i2', nodeId: 'p', kind: 'model3d', ref: 'm', name: 'm', createdAt: 0 },
    measureItem('i3', 'p', 'x'),
  ];
  it('capabilities が無い・IVION なら今の行と 6 種類、bundle なら POI のほかの 5 種類', async () => {
    const plain = make({ ...base(), items: items() });
    await plain.s.siteChanged(1, 7);
    expect(plain.s.rows().map((r) => r.id)).toEqual(['f', 'g', 'i1', 'i2', 'i3']);
    expect(plain.s.candidateKinds()).toEqual(['poi', 'model3d', 'hideVolume', 'viewPreset', 'measure', 'volume']);
    let caps = IVION_CAPABILITIES;
    const m = make({ ...base(), items: items() }, { sources: { capabilities: () => caps } });
    await m.s.siteChanged(1, 7);
    expect(m.s.rows().map((r) => r.id)).toEqual(['f', 'g', 'i1', 'i2', 'i3']);
    caps = BUNDLE_CAPABILITIES;
    const b = make({ ...base(), items: items() }, { sources: { capabilities: () => caps } });
    await b.s.siteChanged(1, 7);
    expect(b.s.rows().map((r) => r.id)).toEqual(['f', 'g', 'i2', 'i3']);
    expect(b.s.candidateKinds()).toEqual(['model3d', 'hideVolume', 'viewPreset', 'measure', 'volume']);
  });
});
