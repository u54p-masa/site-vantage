// プロジェクトのツリーの純関数(詳細設計 §63.4)。
import { describe, expect, it } from 'vitest';
import { EMPTY_PROJECT_DOC, PROJECT_LIMITS, type ProjectDoc, type ProjectItem, type ProjectNode } from '../../src/shared/project-api.ts';
import { BUNDLE_CAPABILITIES, IVION_CAPABILITIES } from '../../src/shared/bridge-api.ts';
import { REF_ITEM_KINDS } from '../../src/shared/project-api.ts';
import * as t from '../../src/shared/project-tree.ts';

const node = (id: string, parentId: string | null, name = id): ProjectNode => ({ id, parentId, name, createdAt: 0 });
const ref = (id: string, nodeId: string, kind: 'poi' | 'measure' | 'model3d', r: string): ProjectItem => ({ id, nodeId, kind, ref: r, name: id, createdAt: 0 });
const vp = (id: string, nodeId: string): ProjectItem => ({ id, nodeId, kind: 'viewpoint', name: id, createdAt: 0, view: { position: [0, 0, 0], yaw: 0, pitch: 0, fov: 60, projection: 'perspective', nav: 'firstPerson' } });
const doc = (nodes: ProjectNode[], items: ProjectItem[] = [], over: Partial<ProjectDoc> = {}): ProjectDoc => ({ ...EMPTY_PROJECT_DOC, nodes, items, selectedProjectId: nodes.find((n) => n.parentId === null)?.id ?? null, ...over });

describe('プロジェクトのツリーの純関数', () => {
  it('UT-6905 itemKey・refKey・findItemByKey', () => {
    const related: ProjectItem = { id: 'r', nodeId: 'p', kind: 'related', name: 'r', createdAt: 0, link: { instanceId: 'i', siteId: 7, projectId: 'p1' } };
    expect(t.itemKey(ref('a', 'p', 'poi', '12'))).toBe('poi#12');
    expect(t.itemKey(ref('b', 'p', 'measure', 'm1'))).toBe('measure#m1');
    expect(t.itemKey(related)).toBe('related#i/7/p1');
    expect(t.itemKey(vp('v', 'p'))).toBeNull();
    expect(t.refKey('measure', 'm1')).toBe('measure#m1');
    const d = doc([node('p', null)], [ref('b', 'p', 'measure', 'm1'), related]);
    expect(t.findItemByKey(d, 'measure#m1')?.id).toBe('b');
    expect(t.findItemByKey(d, 'measure#x')).toBeUndefined();
  });

  it('UT-6906 addNode', () => {
    const a = t.addNode(EMPTY_PROJECT_DOC, node('p', null));
    expect(a.ok && a.value.selectedProjectId).toBe('p');
    const d1 = a.ok ? a.value : EMPTY_PROJECT_DOC;
    const b = t.addNode(d1, node('f1', 'p'));
    const d2 = b.ok ? b.value : d1;
    expect(d2.expanded).toEqual(['p']);
    const c = t.addNode(d2, node('f2', 'f1'));
    const d3 = c.ok ? c.value : d2;
    expect(t.depthOf(d3, 'f1')).toBe(2);
    expect(t.depthOf(d3, 'f2')).toBe(3);
    expect(t.projectOf(d3, 'f2')).toBe('p');
    expect(t.addNode(d3, node('x', 'none'))).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    const deep = doc(Array.from({ length: PROJECT_LIMITS.depth }, (_, i) => node(`n${i}`, i === 0 ? null : `n${i - 1}`)));
    expect(t.addNode(deep, node('x', `n${PROJECT_LIMITS.depth - 1}`)).ok).toBe(false);
    const full = doc(Array.from({ length: PROJECT_LIMITS.nodes }, (_, i) => node(`n${i}`, null)));
    expect(t.addNode(full, node('x', null)).ok).toBe(false);
    expect(d3.nodes).toHaveLength(3);
  });

  it('UT-6907 renameNode・renameItem', () => {
    const d = doc([node('p', null, 'old')], [ref('a', 'p', 'poi', '1')]);
    expect(t.renameNode(d, 'p', ' 新しい名前 ').nodes[0]!.name).toBe('新しい名前');
    expect(t.renameNode(d, 'p', '  ')).toBe(d);
    expect(t.renameNode(d, 'p', 'x'.repeat(101))).toBe(d);
    expect(t.renameItem(d, 'a', '視点')).toMatchObject({ items: [{ name: '視点' }] });
    expect(t.renameItem(d, 'a', '')).toBe(d);
  });

  it('UT-6908 removeNode', () => {
    const d = doc([node('p', null), node('f1', 'p'), node('f2', 'f1'), node('f3', 'p'), node('q', null)], [ref('a', 'f2', 'poi', '1'), ref('b', 'f3', 'poi', '2')], { intakeId: 'f2', expanded: ['f1', 'f3'] });
    expect(t.subtree(d, 'f1')).toEqual({ nodes: new Set(['f1', 'f2']), items: 1 });
    const r = t.removeNode(d, 'f1');
    expect(r.nodes.map((n) => n.id)).toEqual(['p', 'f3', 'q']);
    expect(r.items.map((i) => i.id)).toEqual(['b']);
    expect(r.intakeId).toBeNull();
    expect(r.expanded).toEqual(['f3']);
    expect(r.selectedProjectId).toBe('p');
    expect(t.removeNode(d, 'p').selectedProjectId).toBe('q');
    expect(t.removeNode(doc([node('p', null)]), 'p').selectedProjectId).toBeNull();
  });

  it('UT-6909 addItems・removeItem', () => {
    const d = doc([node('p', null), node('f', 'p')], [ref('a', 'p', 'measure', 'm1')]);
    const r = t.addItems(d, 'f', [ref('x1', '', 'measure', 'm1'), ref('x2', '', 'measure', 'm2'), ref('x3', '', 'measure', 'm2'), vp('v1', ''), vp('v2', '')]);
    expect(r.added.map((i) => i.id)).toEqual(['x2', 'v1', 'v2']);
    expect(r.added.every((i) => i.nodeId === 'f')).toBe(true);
    expect(r.skipped.map((s) => [s.item.id, s.existing?.id])).toEqual([['x1', 'a'], ['x3', 'x2']]);
    const full = doc([node('p', null)], Array.from({ length: PROJECT_LIMITS.items }, (_, i) => vp(`v${i}`, 'p')));
    expect(t.addItems(full, 'p', [ref('y', '', 'poi', '1')]).skipped).toEqual([{ item: expect.objectContaining({ id: 'y' }), existing: null }]);
    expect(t.removeItem(r.doc, 'x2').items.map((i) => i.id)).toEqual(['a', 'v1', 'v2']);
  });

  it('UT-6910 moveSibling・canMoveSibling', () => {
    const d = doc([node('p', null), node('a', 'p'), node('x', 'a'), node('b', 'p'), node('c', 'p')], [ref('i1', 'p', 'poi', '1'), ref('j', 'a', 'poi', '9'), ref('i2', 'p', 'poi', '2'), ref('i3', 'p', 'poi', '3')]);
    expect(t.moveSibling(d, 'b', -1).nodes.map((n) => n.id)).toEqual(['p', 'b', 'x', 'a', 'c']);
    expect(t.canMoveSibling(d, 'a', -1)).toBe(false);
    expect(t.moveSibling(d, 'a', -1)).toBe(d);
    expect(t.moveSibling(d, 'c', 1)).toBe(d);
    expect(t.canMoveSibling(d, 'p', 1)).toBe(false);
    expect(t.moveSibling(d, 'i1', 1).items.map((i) => i.id)).toEqual(['i2', 'j', 'i1', 'i3']);
  });

  it('UT-6911 treeRows・nodePath・defaultName', () => {
    const d = doc([node('p', null, 'P'), node('A', 'p', 'A'), node('B', 'A', 'B')], [ref('i1', 'p', 'poi', '1'), ref('i2', 'A', 'poi', '2'), ref('i3', 'B', 'poi', '3')], { expanded: ['A'] });
    expect(t.treeRows(d, 'p').map((r) => [r.id, r.depth])).toEqual([['A', 0], ['B', 1], ['i2', 1], ['i1', 0]]);
    expect(t.treeRows(d, null)).toEqual([]);
    expect(t.nodePath(d, 'B')).toEqual(['P', 'A', 'B']);
    expect(t.childNodes(d, 'p').map((n) => n.id)).toEqual(['A']);
    expect(t.childItems(d, 'A').map((i) => i.id)).toEqual(['i2']);
    expect(t.defaultName('フォルダ', 2)).toBe('フォルダ 3');
    expect(Array.from(t.defaultName('x'.repeat(120), 0))).toHaveLength(100);
  });

  it('UT-6912 setIntake・selectProject・toggleExpanded・expandTo', () => {
    const d = doc([node('p', null), node('f', 'p')], [], { intakeId: 'f' });
    expect(t.setIntake(d, 'none')).toBe(d);
    expect(t.setIntake(d, null).intakeId).toBeNull();
    expect(t.selectProject(d, 'f')).toBe(d);
    const once = t.toggleExpanded(d, 'f');
    expect(once.expanded).toEqual(['f']);
    expect(t.toggleExpanded(once, 'f').expanded).toEqual([]);
    expect(t.toggleExpanded(d, 'none')).toBe(d);
    const deep = doc([node('p', null), node('f', 'p'), node('g', 'f')], [], { expanded: ['f'] });
    expect(t.expandTo(deep, 'g').expanded).toEqual(['f', 'p', 'g']);
    expect(t.expandTo(t.expandTo(deep, 'g'), 'g').expanded).toEqual(['f', 'p', 'g']);
  });
  it('UT-6947 modelItemIn はそのプロジェクトの下(深さを問わない)にあるモデルのアイテムを返し、別のプロジェクト・無い・projectId が null なら undefined', () => {
    const d = doc([node('P', null), node('f1', 'P'), node('f2', 'f1'), node('f3', 'f2'), node('Q', null)], [ref('ia', 'P', 'model3d', 'a'), ref('ib', 'f3', 'model3d', 'b'), ref('ic', 'Q', 'model3d', 'c')], { expanded: ['P'] });
    const before = structuredClone(d);
    expect(t.modelItemIn(d, 'P', 'a')?.id).toBe('ia');
    expect(t.modelItemIn(d, 'P', 'b')?.id).toBe('ib');
    expect(t.modelItemIn(d, 'P', 'c')).toBeUndefined();
    expect(t.modelItemIn(d, 'P', 'z')).toBeUndefined();
    expect(t.modelItemIn(d, null, 'a')).toBeUndefined();
    expect(d).toEqual(before);
  });
});

describe('bundle のプロジェクトの木(詳細設計 §72.7.6)', () => {
  const item = (id: string, nodeId: string, kind: (typeof REF_ITEM_KINDS)[number]): ProjectItem => ({ id, nodeId, kind, ref: id, name: id, createdAt: 0 });
  const related: ProjectItem = { id: 'r', nodeId: 'p', kind: 'related', name: 'r', createdAt: 0, link: { instanceId: 'i', siteId: 7, projectId: 'p1' } };
  const d = doc(
    [node('p', null), node('A', 'p'), node('B', 'p')],
    [item('poi1', 'p', 'poi'), item('m3d', 'p', 'model3d'), item('hv', 'p', 'hideVolume'), item('vp', 'p', 'viewPreset'), item('me', 'p', 'measure'), item('vo', 'p', 'volume'), vp('v', 'p'), related, item('poi2', 'A', 'poi'), item('me2', 'B', 'measure')],
    { expanded: ['A', 'B'] },
  );

  it('UT-9322 bundle では POI の枝を出さず(3D モデル・計測・体積・スペースクリア・ビュープリセット)、IVION では今の木と同じ', () => {
    expect(t.refKindsFor(IVION_CAPABILITIES)).toEqual(REF_ITEM_KINDS);
    expect(t.refKindsFor(BUNDLE_CAPABILITIES)).toEqual(['model3d', 'hideVolume', 'viewPreset', 'measure', 'volume']);
    expect(t.refKindsFor({ ...IVION_CAPABILITIES, poi: false })).toEqual(['model3d', 'hideVolume', 'viewPreset', 'measure', 'volume']);
    // IVION: 引数を渡しても渡さなくても今の木。
    expect(t.treeRows(d, 'p', IVION_CAPABILITIES)).toEqual(t.treeRows(d, 'p'));
    expect(t.treeRows(d, 'p').map((r) => r.id)).toEqual(['A', 'poi2', 'B', 'me2', 'poi1', 'm3d', 'hv', 'vp', 'me', 'vo', 'v', 'r']);
    // bundle: POI の行を出さず、POI だけを持つフォルダは子が無い扱い。視点と関連は機能の一覧ではないので残す。
    const rows = t.treeRows(d, 'p', BUNDLE_CAPABILITIES);
    expect(rows.map((r) => r.id)).toEqual(['A', 'B', 'me2', 'm3d', 'hv', 'vp', 'me', 'vo', 'v', 'r']);
    const kinds = new Set(rows.flatMap((r) => (r.type === 'item' && r.item.kind !== 'viewpoint' && r.item.kind !== 'related' ? [r.item.kind] : [])));
    expect([...kinds].sort()).toEqual(['hideVolume', 'measure', 'model3d', 'viewPreset', 'volume']);
    const a = rows.find((r) => r.id === 'A');
    expect(a?.type === 'node' && a.hasChildren).toBe(false);
    const b = rows.find((r) => r.id === 'B');
    expect(b?.type === 'node' && b.hasChildren).toBe(true);
    // 文書は書き換えない。
    expect(d.items).toHaveLength(10);
  });
});
