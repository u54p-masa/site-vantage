// ProjectService(詳細設計 §63.5)。偽の bridge・sources・actions で試す。
import { describe, expect, it, vi } from 'vitest';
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
  const sources: ProjectSources = { candidates: () => [], nameOf: () => null, known: () => null, ...over.sources };
  const actions: ProjectActions = { open: vi.fn(), currentView: () => view, goToView: vi.fn(async () => undefined), openSite: vi.fn(async () => true), instanceId: () => 'inst', ...over.actions };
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

  it('UT-6930 addRefs は入らなかった最初の道筋を返し、addViewpoint は「視点 N」で足し、addRelated は鍵で重ねない', async () => {
    let current: SavedView | null = view;
    const { s } = make({ ...base(), items: [measureItem('a', 'f', 'm1')] }, { actions: { currentView: () => current } });
    await s.siteChanged(1, 7);
    expect(s.addRefs('g', 'measure', [{ ref: 'm1', name: '距離 1' }])).toEqual({ added: 0, already: { name: '距離 1', path: 'P / F' } });
    expect(s.already()).toEqual({ name: '距離 1', path: 'P / F' });
    expect(s.addViewpoint('g')).toBe(true);
    expect(s.doc()!.items.at(-1)).toMatchObject({ kind: 'viewpoint', name: '視点 1', view, nodeId: 'g' });
    current = null;
    expect(s.addViewpoint('g')).toBe(false);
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
