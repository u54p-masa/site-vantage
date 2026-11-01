// renderer/services/edit-store.service.ts(詳細設計 §2.11・§4.26・§5.19〜§5.21。test-unit/app-edit.yml の UT-605〜UT-607・UT-612・UT-629・UT-630、app-edit-branches.yml の UT-W177、app-edit-draft.yml の UT-708・UT-709、app-vertical-volume.yml の UT-1193・UT-1202)。
// ProjectStore は閲覧の実物を偽の口(fakes.ts)でつなぐ。
import { describe, expect, it, vi } from 'vitest';
import type { Volume } from '@bundle-editor/core/geometry';
import { EditHistory } from '../../../src/renderer/edit/edit-history.ts';
import { thicknessToAttrs, type ProjectValue } from '../../../src/renderer/edit/mask-ops.ts';
import { C, P1, P2, V1 } from '../edit/vertical-fixtures.ts';
import { EditStore, textEntryFocused, toolFitsMode, type EditTool } from '../../../src/renderer/services/edit-store.service.ts';
import { ProjectStore } from '../../../src/renderer/services/project-store.service.ts';
import { A, B, M, t, v0 } from '../edit/fixtures.ts';
import { dragMask2d } from '../../../src/renderer/edit/handles.ts';
import { fakeProjectDeps } from './fakes.ts';

const P = '/d/s.mask.json';
const SOURCE = { fileName: 's.bundle', size: 10, serial: '1' };
const C_SHAPE = { type: 'rect', center: [5, 5], width: 1, depth: 1, rotationDeg: 0 } as const;

function world(value: ProjectValue = v0()) {
  let n = 0;
  const f = fakeProjectDeps({ projectOpen: async () => ({ kind: 'opened', defaultPath: P, path: P, value, migration: null }) , openProjectDialog: async () => P });
  const project = new ProjectStore(f.deps);
  project.applyProbe({ kind: 'opened', defaultPath: P, path: P, value, migration: null }, '/d/s.bundle', SOURCE);
  const history = new EditHistory();
  const edit = new EditStore({ project, volumeLabel: () => 'ボリューム', mask2dLabel: () => 'Panoマスク', newId: () => `id-${++n}`, history });
  const v = () => edit.value() as ProjectValue;
  return { project, edit, history, calls: f.calls, v, saved: JSON.stringify(value, null, 2) + '\n' };
}

describe('UT-605 EditStore は操作を setValue と push の 1 か所で行い、取り消しで保存した時点に戻ると未保存の印が下り、export は戻さない', () => {
  it('UT-605 1〜3', () => {
    const w = world();
    const setValue = vi.spyOn(w.project, 'setValue');
    const push = vi.spyOn(w.history, 'push');
    const c = w.edit.addVolume(C_SHAPE, 0)!;
    expect([setValue.mock.calls.length, push.mock.calls.length]).toEqual([1, 1]);
    expect(w.project.dirty()).toBe(true);
    expect(w.edit.selection()).toEqual({ id: c.id, vertex: null });
    w.edit.undo();
    expect(JSON.stringify(w.v(), null, 2) + '\n').toBe(w.saved);
    expect(w.project.dirty()).toBe(false);
    expect(w.calls.filter((x) => x.name === 'setDirty').map((x) => x.args[0])).toEqual([true, false]);
    w.edit.redo();
    expect(w.v().volumes.map((x) => x.id)).toEqual(['A', 'B', c.id]);
    expect(w.edit.selection()?.id).toBe(c.id);
  });

  it('UT-605 4・5', () => {
    const w = world();
    w.edit.addVolume(C_SHAPE, 0);
    const value = w.v();
    w.project.setValue({ ...value, export: { ...value.export, panorama: { strengthDeg: 2 } } });
    w.edit.undo();
    expect((w.v().export['panorama'] as { strengthDeg: number }).strengthDeg).toBe(2);
    expect(w.v().volumes).toEqual([A, B]);
    const e = world();
    e.edit.addVolume(C_SHAPE, 0);
    expect(e.edit.undo()).toBe(true);
    const before = e.v();
    const dirty = e.project.dirty();
    expect(e.edit.undo()).toBe(false);
    expect(e.v()).toBe(before);
    expect(e.project.dirty()).toBe(dirty);
  });
});

describe('UT-606 取り消し・やり直しの後は前後で参照の変わったマスクのうち値にある最初のものを選び、無ければ選択を外す', () => {
  it('UT-606 1〜3', () => {
    const w = world();
    w.edit.select('B', 2);
    w.edit.remove();
    w.edit.undo();
    expect(w.edit.selection()).toEqual({ id: 'B', vertex: null });
    w.edit.redo();
    expect(w.edit.selection()).toBeNull();

    const c = world();
    c.edit.select('M');
    c.edit.setAttrs('A', { name: '壁' });
    c.edit.undo();
    expect(c.edit.selection()?.id).toBe('A');

    const d = world({ ...v0(), volumes: [A] });
    const added = d.edit.addVolume(B.shape, 0)!;
    expect(d.edit.selection()?.id).toBe(added.id);
    d.edit.undo();
    expect(d.edit.selection()).toBeNull();
    d.edit.redo();
    expect(d.edit.selection()?.id).toBe(added.id);
  });
});

describe('UT-607 EditStore は書き出し中(readOnly)に操作を受けず、clear は開く・新規で呼び保存では呼ばず、cancelPending は途中のものを捨てる', () => {
  it('UT-607 1. readOnly の間は足す・消す・属性・undo が値・履歴・印を変えない', () => {
    const w = world();
    w.edit.addVolume(C_SHAPE, 0);
    w.edit.readOnly.set(true);
    const before = w.v();
    const push = vi.spyOn(w.history, 'push');
    expect(w.edit.addVolume(C_SHAPE, 0)).toBeNull();
    expect(w.edit.remove('A')).toBe(false);
    expect(w.edit.setAttrs('A', { name: 'x' })).toBe(false);
    expect(w.edit.undo()).toBe(false);
    expect(w.v()).toBe(before);
    expect(push).not.toHaveBeenCalled();
    expect(w.project.dirty()).toBe(true);
  });

  it('UT-607 2. 開く・開く・新規の後の undo は値を変えず、保存の後は効く', async () => {
    const opens: [string, (w: ReturnType<typeof world>) => Promise<unknown> | void][] = [
      ['BundleSession の開く', (w) => {
        w.project.clear();
        w.project.applyProbe({ kind: 'opened', defaultPath: P, path: P, value: v0(), migration: null }, '/d/s.bundle', SOURCE);
      }],
      ['ProjectStore の開く', (w) => w.project.openFromDialog()],
      ['新規', (w) => w.project.newProject()],
    ];
    for (const [label, open] of opens) {
      const w = world();
      w.edit.addVolume(C_SHAPE, 0);
      await open(w);
      const before = w.v();
      expect(w.edit.undo(), label).toBe(false);
      expect(w.v(), label).toBe(before);
    }
    const s = world();
    s.edit.addVolume(C_SHAPE, 0);
    expect(await s.project.save()).toBe(true);
    expect(s.edit.undo()).toBe(true);
    expect(s.v().volumes).toEqual([A, B]);
  });

  it('UT-607 3・4. cancelPending は下書きを捨て、開き直しの後は既定へ戻る', () => {
    const w = world();
    w.edit.setTool('volumePolygon');
    w.edit.clickPolygon('volume', [0, 0], 100);
    w.edit.clickPolygon('volume', [1, 0], 100);
    expect(w.edit.placing()).not.toBeNull();
    w.edit.cancelPending();
    expect(w.edit.placing()).toBeNull();
    const push = vi.spyOn(w.history, 'push');
    w.edit.beginDrag('A', { kind: 'body' });
    w.edit.dragTo({ ...A, shape: { ...(A.shape as object), center: [3, 3] } } as unknown as Volume);
    w.edit.cancelPending();
    expect(w.edit.drag()).toBeNull();
    expect(w.v().volumes[0]).toBe(A);
    expect(push).not.toHaveBeenCalled();

    w.edit.setTool('maskRect');
    w.edit.select('A');
    w.edit.highlight.set(true);
    w.edit.preview.set(true);
    w.project.clear();
    w.project.applyProbe({ kind: 'opened', defaultPath: P, path: P, value: v0(), migration: null }, '/d/s.bundle', SOURCE);
    expect([w.edit.tool(), w.edit.selection(), w.edit.preview(), w.edit.highlight()]).toEqual(['select', null, false, false]);
  });
});

describe('UT-612 離したときの扱い: 動かさずに離す・自己交差・Esc は履歴に入れず、属性の確定で高さの差 0.01 m 未満と空の名前は元に戻す', () => {
  it('UT-612 1. 動かさずに離す・自己交差・Esc', () => {
    const w = world();
    const push = vi.spyOn(w.history, 'push');
    w.edit.beginDrag('A', { kind: 'corner', index: 2 });
    expect(w.edit.endDrag()).toBe(false);
    w.edit.beginDrag('B', { kind: 'midpoint', index: 0 });
    expect(w.edit.endDrag()).toBe(false);
    expect((w.v().volumes[1]!.shape as unknown as { points: unknown[] }).points).toHaveLength(4);
    w.edit.beginDrag('B', { kind: 'vertex', index: 2 });
    w.edit.dragTo({ ...B, shape: { type: 'polygon', points: [[0, 0], [2, 0], [-1, 1], [0, 2]] } });
    expect(w.edit.endDrag()).toBe(false);
    expect(w.edit.notice()).toBe('selfIntersect');
    expect(w.v().volumes[1]).toBe(B);
    w.edit.beginDrag('A', { kind: 'corner', index: 2 });
    w.edit.dragTo({ ...A, zTop: 5 });
    expect(w.edit.handleKey({ key: 'Escape' })).toBe(true);
    expect(w.edit.drag()).toBeNull();
    expect(w.v().volumes[0]).toBe(A);
    expect(push).not.toHaveBeenCalled();
  });

  it('UT-612 2. 高さの差 0.009 と空の名前は値を変えず、0.01 と「壁」は 1 回ずつ積む', () => {
    const w = world();
    const push = vi.spyOn(w.history, 'push');
    expect(w.edit.setAttrs('A', { zTop: 0.009 })).toBe(false);
    expect(push).toHaveBeenCalledTimes(0);
    expect(w.edit.setAttrs('A', { zTop: 0.01 })).toBe(true);
    expect(push).toHaveBeenCalledTimes(1);
    expect(w.edit.setAttrs('A', { name: '' })).toBe(false);
    expect(push).toHaveBeenCalledTimes(1);
    expect(w.edit.setAttrs('A', { name: '壁' })).toBe(true);
    expect(push).toHaveBeenCalledTimes(2);
    expect(w.v().volumes[0]!.name).toBe('壁');
  });
});

describe('EditStore のキー・頂点の削除・2D マスク・多角形の置き方(詳細設計 §4.26・機能設計 §2.17。分岐の網羅)', () => {
  it('Esc・Delete・Backspace・Enter・Ctrl+Z / Ctrl+Shift+Z', () => {
    const w = world();
    expect(w.edit.handleKey({ key: 'Escape' })).toBe(false);
    w.edit.select('B', 1);
    expect(w.edit.handleKey({ key: 'Delete' })).toBe(true);
    expect((w.v().volumes[1]!.shape as unknown as { points: unknown[] }).points).toHaveLength(3);
    expect(w.edit.selection()).toEqual({ id: 'B', vertex: null });
    w.edit.select('B', 0);
    expect(w.edit.removeVertex()).toBe(false);
    expect(w.edit.handleKey({ key: 'Backspace' })).toBe(true);
    expect(w.v().volumes.map((v) => v.id)).toEqual(['A']);
    expect(w.edit.handleKey({ key: 'z', ctrlKey: true })).toBe(true);
    expect(w.v().volumes.map((v) => v.id)).toEqual(['A', 'B']);
    expect(w.edit.handleKey({ key: 'Z', metaKey: true, shiftKey: true })).toBe(true);
    expect(w.v().volumes.map((v) => v.id)).toEqual(['A']);
    expect(w.edit.handleKey({ key: 's', ctrlKey: true })).toBe(false);
    expect(w.edit.handleKey({ key: 'x' })).toBe(false);
    w.edit.select('A');
    expect(w.edit.handleKey({ key: 'Escape' })).toBe(true);
    expect(w.edit.selection()).toBeNull();
    w.edit.setTool('maskRect');
    expect(w.edit.handleKey({ key: 'Escape' })).toBe(true);
    expect(w.edit.tool()).toBe('select');
  });

  it('多角形を置いて閉じる・Backspace・Enter・拒む理由、2D マスクの矩形を足す、ドラッグの 2D マスク', () => {
    const w = world();
    w.edit.setTool('volumePolygon');
    expect(w.edit.clickPolygon('volume', [0, 0], 100, 1)).toBeNull();
    w.edit.clickPolygon('volume', [4, 0], 100);
    w.edit.clickPolygon('volume', [4, 4], 100);
    expect(w.edit.handleKey({ key: 'Backspace' })).toBe(true);
    w.edit.clickPolygon('volume', [4, 4], 100);
    expect(w.edit.placingFloorZ()).toBe(1);
    expect(w.edit.handleKey({ key: 'Enter' })).toBe(true);
    expect(w.edit.placing()).toBeNull();
    w.edit.clickPolygon('volume', [0, 0], 100);
    w.edit.clickPolygon('volume', [4, 4], 100);
    w.edit.clickPolygon('volume', [4, 0], 100);
    expect(w.edit.clickPolygon('volume', [0, 4], 100)).toBeNull();
    expect(w.edit.notice()).toBe('selfIntersect');
    w.edit.handleKey({ key: 'Escape' });
    w.edit.reject('noPoint');
    expect(w.edit.notice()).toBe('noPoint');
    w.edit.beginRect('mask2d', [10, 10]);
    w.edit.moveRect([20, 20]);
    expect(w.edit.placing()).toMatchObject({ kind: 'rect', current: [20, 20] });
    const m = w.edit.addMask2d({ dataset: 'ds-a', index: 0 }, { type: 'rect', latMin: 0, latMax: 1, lonMin: 0, lonMax: 1 })!;
    expect(w.edit.selection()?.id).toBe(m.id);
    w.edit.beginDrag(m.id, { kind: 'body' });
    w.edit.dragTo({ ...m, shape: { type: 'polygon', points: [[80, 0], [80, 120], [80, -120]] } });
    expect(w.edit.dragInvalid()).toBe(true);
    expect(w.edit.endDrag()).toBe(false);
    expect(w.edit.notice()).toBe('pole');
    w.edit.beginDrag(m.id, { kind: 'body' });
    w.edit.dragTo({ ...m, shape: { type: 'rect', latMin: 1, latMax: 2, lonMin: 0, lonMax: 1 } });
    expect(w.edit.endDrag()).toBe(true);
    expect(w.edit.beginDrag('nothing', { kind: 'body' })).toBe(false);
    expect(w.edit.toPolygon('A')).toBe(true);
    expect(w.edit.canUndo()).toBe(true);
  });
});

describe('UT-W177 EditStore の残りの枝: 既定の履歴と id、値が無いとき、書き出し中の道具と置く操作、選択なしのキー、2D マスクの頂点の削除、ボリュームのドラッグの確定、置いている途中の床の高さ', () => {
  it('UT-W177 1. 履歴と id を渡さなければ自前の履歴と UUID で足し、やり直せる間だけ canRedo', () => {
    const f = fakeProjectDeps();
    const project = new ProjectStore(f.deps);
    project.applyProbe({ kind: 'opened', defaultPath: P, path: P, value: v0(), migration: null }, '/d/s.bundle', SOURCE);
    const edit = new EditStore({ project, volumeLabel: () => 'ボリューム', mask2dLabel: () => 'Panoマスク' });
    const c = edit.addVolume(C_SHAPE, 0)!;
    expect(c.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect([edit.canUndo(), edit.canRedo()]).toEqual([true, false]);
    edit.undo();
    expect([edit.canUndo(), edit.canRedo()]).toEqual([false, true]);
    edit.readOnly.set(true);
    expect(edit.canRedo()).toBe(false);
  });

  it('UT-W177 2. 値が無い(閉じた・形の違う値)ときは足す・消す・属性・ドラッグ・取り消しが偽か null で、値を作らない', () => {
    for (const make of [(w: ReturnType<typeof world>) => w.project.clear(), (w: ReturnType<typeof world>) => w.project.setValue({ version: 1 } as never)]) {
      const w = world();
      make(w);
      expect(w.edit.value()).toBeNull();
      expect([
        w.edit.addMask2d({ dataset: 'ds-a', index: 0 }, { type: 'rect', latMin: 0, latMax: 1, lonMin: 0, lonMax: 1 }),
        w.edit.remove('A'),
        w.edit.setAttrs('A', { name: 'x' }),
        w.edit.toPolygon('A'),
        w.edit.beginDrag('A', { kind: 'body' }),
        w.edit.undo(),
        w.edit.redo(),
      ]).toEqual([null, false, false, false, false, false, false]);
    }
  });

  it('UT-W177 3. 書き出し中は select 以外の道具・矩形・多角形・2D マスクを受けず、select には替えられる', () => {
    const w = world();
    w.edit.setTool('volumeRect');
    w.edit.beginRect('volume', [0, 0]);
    w.edit.releaseRect([0, 0], true);
    const armed = w.edit.placing();
    const before = w.v();
    w.edit.readOnly.set(true);
    expect(w.edit.releaseRect([2, 3], false)).toBeNull();
    expect([w.edit.placing(), w.v(), w.edit.canUndo()]).toEqual([armed, before, false]);
    w.edit.cancelPending();
    w.edit.setTool('maskPolygon');
    expect(w.edit.tool()).toBe('volumeRect');
    w.edit.beginRect('volume', [0, 0]);
    expect(w.edit.clickPolygon('volume', [0, 0], 100)).toBeNull();
    expect(w.edit.placing()).toBeNull();
    expect(w.edit.addMask2d({ dataset: 'ds-a', index: 0 }, { type: 'rect', latMin: 0, latMax: 1, lonMin: 0, lonMax: 1 })).toBeNull();
    w.edit.setTool('select');
    expect(w.edit.tool()).toBe('select');
  });

  it('UT-W177 4. 選択が無い・頂点が無い・無い id のときの消す・頂点・属性・ドラッグ・置く操作は何もしない', () => {
    const w = world();
    const before = w.v();
    w.edit.select('A');
    w.edit.select(null);
    expect(w.edit.selection()).toBeNull();
    expect([w.edit.remove(), w.edit.removeVertex(), w.edit.setAttrs('X', { name: 'x' })]).toEqual([false, false, false]);
    expect([w.edit.handleKey({ key: 'Delete' }), w.edit.handleKey({ key: 'Enter' })]).toEqual([false, false]);
    w.edit.dragTo(A);
    expect(w.edit.drag()).toBeNull();
    w.edit.clickPolygon('volume', [0, 0], 100);
    w.edit.moveRect([5, 5]);
    expect(w.edit.releaseRect([5, 5], false)).toBeNull();
    expect(w.edit.placing()).toEqual({ kind: 'polygon', draft: { kind: 'volume', points: [[0, 0]], floorZ: 0 } });
    expect(w.edit.handleKey({ key: 'Backspace' })).toBe(true);
    expect(w.edit.placing()).toBeNull();
    expect(w.edit.closePolygon()).toBeNull();
    expect(w.v()).toBe(before);
  });

  it('UT-W177 5. 2D マスクの多角形の頂点を消し、頂点のドラッグの自己交差(極でない)は selfIntersect で戻す', () => {
    const poly = { id: 'N', target: { dataset: 'ds-a', index: 0 }, shape: { type: 'polygon' as const, points: [[0, 0], [10, 0], [10, 10], [0, 10]] as [number, number][] }, panorama: { method: 'gaussian' as const } };
    const w = world({ ...v0(), masks2d: [poly] });
    w.edit.select('N', 1);
    expect(w.edit.removeVertex()).toBe(true);
    expect(w.v().masks2d[0]!.shape).toEqual({ type: 'polygon', points: [[0, 0], [10, 10], [0, 10]] });
    w.edit.undo();
    w.edit.beginDrag('N', { kind: 'vertex', index: 2 });
    w.edit.dragTo({ ...poly, shape: { type: 'polygon', points: [[0, 0], [10, 0], [-5, 5], [0, 10]] } });
    expect(w.edit.dragInvalid()).toBe(true);
    expect(w.edit.endDrag()).toBe(false);
    expect(w.edit.notice()).toBe('selfIntersect');
  });

  it('UT-W177 6. ボリューム(矩形)のドラッグは自己交差を見ずに確定し、1 操作として積む', () => {
    const w = world();
    const moved = { ...A, shape: { ...(A.shape as Extract<Volume['shape'], { type: 'rect' }>), center: [3, 3] as [number, number] } };
    w.edit.beginDrag('A', { kind: 'body' });
    w.edit.dragTo(moved);
    expect(w.edit.dragInvalid()).toBe(false);
    expect(w.edit.endDrag()).toBe(true);
    expect(w.v().volumes[0]).toEqual(moved);
    expect(w.v().volumes[1]).toBe(B);
    expect(w.edit.canUndo()).toBe(true);
  });

  it('UT-W177 7. 置いている途中の床の高さは、無ければ 0・矩形はその床・多角形は下書きの床', () => {
    const w = world();
    expect(w.edit.placingFloorZ()).toBe(0);
    w.edit.beginRect('volume', [0, 0], 1.5);
    expect(w.edit.placingFloorZ()).toBe(1.5);
    w.edit.releaseRect([0, 0], true);
    expect([w.edit.placing()?.kind === 'rect' && w.edit.placing()!.kind === 'rect' ? (w.edit.placing() as { phase: string }).phase : null, w.edit.placingFloorZ()]).toEqual(['armed', 1.5]);
    w.edit.cancelPending();
    w.edit.clickPolygon('volume', [0, 0], 100, -0.5);
    expect(w.edit.placingFloorZ()).toBe(-0.5);
  });
});

describe('UT-629 多角形は最初の頂点のクリック・ダブルクリック・Enter のどれで閉じても EditStore が足し、3D は始めの床の高さ、2D は今の地点を対象にする', () => {
  const square = (w: ReturnType<typeof world>, kind: 'volume' | 'mask2d', floorZ: number): void => {
    w.edit.clickPolygon(kind, [0, 0], 100, floorZ);
    w.edit.clickPolygon(kind, [4, 0], 100);
    w.edit.clickPolygon(kind, [4, 4], 100);
    w.edit.clickPolygon(kind, [0, 4], 100);
  };

  it('UT-629 1. Enter で閉じた 3D の多角形は床 1.5 の高さで足され、選択中になり、道具は「選ぶ」へ戻る', () => {
    const w = world();
    w.edit.setTool('volumePolygon');
    square(w, 'volume', 1.5);
    expect(w.edit.handleKey({ key: 'Enter' })).toBe(true);
    const added = w.v().volumes[2]!;
    expect(added.shape).toEqual({ type: 'polygon', points: [[0, 0], [4, 0], [4, 4], [0, 4]] });
    expect([added.zBottom, added.zTop]).toEqual([1.4, 1.6]);
    expect(w.edit.selection()).toEqual({ id: added.id, vertex: null });
    expect([w.edit.tool(), w.edit.placing()]).toEqual(['select', null]);
    expect(w.history.canUndo).toBe(true);
  });

  it('UT-629 2. ダブルクリック(closePolygon)で閉じても床の高さは始めの床(0 にならない)、最初の頂点のクリックでも同じ', () => {
    const w = world();
    w.edit.setTool('volumePolygon');
    square(w, 'volume', -0.5);
    expect(w.edit.closePolygon()).toEqual([[0, 0], [4, 0], [4, 4], [0, 4]]);
    expect([w.v().volumes[2]!.zBottom, w.v().volumes[2]!.zTop]).toEqual([-0.6, -0.4]);
    w.edit.setTool('volumePolygon');
    square(w, 'volume', 2);
    expect(w.edit.clickPolygon('volume', [0, 0], 3)).not.toBeNull();
    expect([w.v().volumes[3]!.zBottom, w.v().volumes[3]!.zTop]).toEqual([1.9, 2.1]);
    expect(w.v().volumes).toHaveLength(4);
  });

  it('UT-629 3. 2D は今の地点の口が返す対象で足し、口が無い・null なら足さずに下書きだけを捨てる', () => {
    const w = world();
    w.edit.setTool('maskPolygon');
    square(w, 'mask2d', 0);
    expect(w.edit.handleKey({ key: 'Enter' })).toBe(true);
    expect(w.v().masks2d).toHaveLength(1);
    expect(w.edit.placing()).toBeNull();
    w.edit.setMask2dTarget(() => ({ dataset: 'ds-a', index: 3 }));
    square(w, 'mask2d', 0);
    expect(w.edit.closePolygon()).not.toBeNull();
    const m = w.v().masks2d[1]!;
    expect([m.target, m.shape]).toEqual([{ dataset: 'ds-a', index: 3 }, { type: 'polygon', points: [[0, 0], [4, 0], [4, 4], [0, 4]] }]);
    expect(w.edit.selection()?.id).toBe(m.id);
    w.edit.setMask2dTarget(null);
    square(w, 'mask2d', 0);
    w.edit.closePolygon();
    expect(w.v().masks2d).toHaveLength(2);
  });
});

describe('UT-630 道具がその表示の道具の列にあるか: 「選ぶ」はどちらにもあり、点群はボリュームの道具、パノラマは 2D マスクの道具だけ', () => {
  it('UT-630 6 つの道具 × 2 つの表示', () => {
    const tools: EditTool[] = ['select', 'volumeRect', 'volumePolygon', 'volumeVertical', 'maskRect', 'maskPolygon'];
    expect(tools.filter((t) => toolFitsMode(t, 'cloud'))).toEqual(['select', 'volumeRect', 'volumePolygon', 'volumeVertical']);
    expect(tools.filter((t) => toolFitsMode(t, 'pano'))).toEqual(['select', 'maskRect', 'maskPolygon']);
  });
});

describe('UT-708 EditStore の矩形のクリック 2 回: クリックで armed、ホバーで対角を追い、2 回目の押しで始め直さず、離して置く。小さすぎる位置では armed のまま、ドラッグでも置ける', () => {
  const RECT = { type: 'rect', center: [1, 1.5], width: 2, depth: 3, rotationDeg: 0 };

  it('UT-708 1・2. クリック → ホバー → 押す → 離す', () => {
    const w = world();
    const setValue = vi.spyOn(w.project, 'setValue');
    const push = vi.spyOn(w.history, 'push');
    w.edit.setTool('volumeRect');
    const before = w.v();
    w.edit.beginRect('volume', [0, 0], 1.5);
    expect(w.edit.releaseRect([0, 0], true)).toBeNull();
    expect(w.edit.placing()).toMatchObject({ kind: 'rect', phase: 'armed', start: [0, 0], floorZ: 1.5 });
    expect([w.v(), setValue.mock.calls.length, push.mock.calls.length]).toEqual([before, 0, 0]);
    w.edit.moveRect([2, 3]);
    expect(w.edit.placing()).toMatchObject({ current: [2, 3] });
    w.edit.beginRect('volume', [2, 3], 9);
    expect(w.edit.placing()).toMatchObject({ phase: 'armed', start: [0, 0], floorZ: 1.5 });
    const added = w.edit.releaseRect([2, 3], true) as Volume;
    expect([added.shape, added.zBottom, added.zTop]).toEqual([RECT, 1.4, 1.6]);
    expect([setValue.mock.calls.length, push.mock.calls.length]).toEqual([1, 1]);
    expect([w.edit.selection()?.id, w.edit.placing()]).toEqual([added.id, null]);
  });

  it('UT-708 3. 小さすぎる位置では armed のまま、ドラッグは 1 回の離しで置く', () => {
    const w = world();
    w.edit.setTool('volumeRect');
    const before = w.v();
    w.edit.beginRect('volume', [0, 0], 1.5);
    w.edit.releaseRect([0, 0], true);
    expect(w.edit.releaseRect([0.04, 3], true)).toBeNull();
    expect(w.edit.placing()).toMatchObject({ phase: 'armed', start: [0, 0] });
    expect([w.v(), w.edit.canUndo()]).toEqual([before, false]);
    const f = world();
    f.edit.setTool('volumeRect');
    f.edit.beginRect('volume', [0, 0], 1.5);
    f.edit.moveRect([2, 3]);
    const added = f.edit.releaseRect([2, 3], false) as Volume;
    expect([added.shape, added.zBottom, added.zTop]).toEqual([RECT, 1.4, 1.6]);
    expect(f.v().volumes).toHaveLength(3);
  });
});

describe('UT-709 矩形の armed・pressed は Esc と道具の切り替えで取りやめ(選択は外さない)、2D の矩形もクリック 2 回で今の地点に置く', () => {
  it('UT-709 1. Esc・道具の切り替え', () => {
    for (const cancel of ['esc', 'tool', 'pressedEsc'] as const) {
      const w = world();
      w.edit.select('A');
      w.edit.setTool('volumeRect');
      const before = w.v();
      w.edit.beginRect('volume', [5, 5], 0);
      if (cancel !== 'pressedEsc') w.edit.releaseRect([5, 5], true);
      if (cancel === 'tool') w.edit.setTool('volumePolygon');
      else expect(w.edit.handleKey({ key: 'Escape' })).toBe(true);
      expect([w.edit.placing(), w.v(), w.edit.canUndo()]).toEqual([null, before, false]);
      if (cancel !== 'tool') expect(w.edit.selection()?.id).toBe('A');
    }
  });

  it('UT-709 2. 2D の矩形のクリック 2 回は今の地点を対象に足す', () => {
    const w = world();
    const push = vi.spyOn(w.history, 'push');
    w.edit.setMask2dTarget(() => ({ dataset: 'ds-a', index: 2 }));
    w.edit.setTool('maskRect');
    const count = w.v().masks2d.length;
    w.edit.beginRect('mask2d', [10, 30]);
    w.edit.releaseRect([10, 30], true);
    w.edit.beginRect('mask2d', [20, 40]);
    w.edit.releaseRect([20, 40], true);
    expect(w.v().masks2d.slice(count).map((m) => [m.target, m.shape])).toEqual([[{ dataset: 'ds-a', index: 2 }, { type: 'rect', latMin: 10, latMax: 20, lonMin: 30, lonMax: 40 }]]);
    expect(push).toHaveBeenCalledTimes(1);
  });
});

// ---- 続けて読む経度(正距円筒の表示。詳細設計 §4.40。test-unit/app-pano-equirect.yml の UT-872) ----

describe('UT-872 EditStore は写しの口の経度の持ち方を矩形・多角形・ドラッグへ渡し、続の経度の差の拒否は閉じる 3 つの入口すべてで知らせの行に出す', () => {
  const P_TARGET = { dataset: 'ds-a', index: 3 };
  const setup = () => {
    const w = world();
    w.edit.setMask2dTarget(() => P_TARGET);
    const push = vi.spyOn(w.history, 'push');
    return { ...w, push };
  };
  const NOTICE = t('edit.rejectLonSpan');
  it('UT-872 1. 矩形の 2 回クリック', () => {
    const w = setup();
    w.edit.setTool('maskRect');
    w.edit.beginRect('mask2d', [10, 170], 0, 'continuous');
    w.edit.releaseRect([10, 170], true);
    w.edit.beginRect('mask2d', [20, 200], 0, 'continuous');
    const added = w.edit.releaseRect([20, 200], true);
    expect(added).toMatchObject({ target: P_TARGET, shape: { type: 'rect', latMin: 10, latMax: 20, lonMin: 170, lonMax: -160 } });
    expect(w.push).toHaveBeenCalledTimes(1);
  });
  it('UT-872 2. 多角形の経度の差は閉じる 3 つの入口すべてで拒み、知らせの行に出す', () => {
    expect(NOTICE.length).toBeGreaterThan(0);
    for (const close of ['enter', 'closePolygon', 'first'] as const) {
      const w = setup();
      w.edit.setTool('maskPolygon');
      for (const p of [[0, 0], [10, 100], [20, 200]] as const) w.edit.clickPolygon('mask2d', [p[0], p[1]], Number.POSITIVE_INFINITY, 0, 'continuous');
      if (close === 'enter') w.edit.handleKey({ key: 'Enter', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false } as never);
      else if (close === 'closePolygon') w.edit.closePolygon();
      else w.edit.clickPolygon('mask2d', [0, 0], 0, 0, 'continuous');
      expect(w.v().masks2d.length, close).toBe(1);
      const p = w.edit.placing();
      expect(p?.kind === 'polygon' ? p.draft.points.length : -1, close).toBe(3);
      expect(w.edit.notice(), close).toBe('lonSpan');
      expect(w.push).not.toHaveBeenCalled();
    }
    const c = setup();
    c.edit.setTool('maskPolygon');
    c.edit.clickPolygon('mask2d', [0, 0], Number.POSITIVE_INFINITY, 0, 'continuous');
    c.edit.clickPolygon('mask2d', [10, 180], Number.POSITIVE_INFINITY, 0, 'continuous');
    const p = c.edit.placing();
    expect(p?.kind === 'polygon' ? p.draft.points.length : -1).toBe(1);
    expect(c.edit.notice()).toBe('lonSpan');
  });
  it('UT-872 3. 本体のドラッグと短の多角形', () => {
    const w = setup();
    expect(w.edit.beginDrag('M', { kind: 'body' })).toBe(true);
    w.edit.dragTo(dragMask2d(M, { kind: 'body' }, [15, 35], [15, -365], 'continuous'));
    w.edit.endDrag();
    expect(w.v().masks2d.find((m) => m.id === 'M')?.shape).toMatchObject({ lonMin: -10, lonMax: 0 });
    expect(w.push).toHaveBeenCalledTimes(1);
    const e = setup();
    e.edit.setTool('maskPolygon');
    e.edit.clickPolygon('mask2d', [0, 170], Number.POSITIVE_INFINITY);
    e.edit.clickPolygon('mask2d', [10, -170], Number.POSITIVE_INFINITY);
    const q = e.edit.placing();
    expect(q?.kind === 'polygon' ? q.draft.points.length : -1).toBe(2);
  });
});

// ---- 垂直のボリューム(詳細設計 §4.56・§4.59。単体試験仕様 test-unit/app-vertical-volume.yml の UT-1193・UT-1202) ----

const emptyValue = (): ProjectValue => ({ version: 3, source: SOURCE, volumes: [], masks2d: [], export: {} });

describe('UT-1193 厚みの入力は手前を zTop、奥を符号を反転した zBottom にし、負の厚みを受け、合計 0.01 ちょうどは受け、下回れば値を変えない', () => {
  it('UT-1193 1. thicknessToAttrs', () => {
    expect([thicknessToAttrs('front', 0.3), thicknessToAttrs('back', 0.2)]).toEqual([{ zTop: 0.3 }, { zBottom: -0.2 }]);
    expect(Object.is(thicknessToAttrs('back', 0).zBottom, 0)).toBe(true);
  });

  it('UT-1193 2. EditStore.setAttrs での手前 −0.05 → 奥 0.06 → 奥 0.055', () => {
    const w = world({ ...emptyValue(), volumes: [V1] });
    const push = vi.spyOn(w.history, 'push');
    const vol = () => w.v().volumes[0]!;
    expect(w.edit.setAttrs('V1', thicknessToAttrs('front', -0.05))).toBe(true);
    expect([vol().zTop, vol().zBottom]).toEqual([-0.05, -0.25]);
    expect(w.edit.setAttrs('V1', thicknessToAttrs('back', 0.06))).toBe(true);
    expect(vol().zBottom).toBe(-0.06);
    expect(w.edit.setAttrs('V1', thicknessToAttrs('back', 0.055))).toBe(false);
    expect([vol().zBottom, vol().zTop]).toEqual([-0.06, -0.05]);
    expect(push).toHaveBeenCalledTimes(2);
  });
});

describe('UT-1202 道具 volumeVertical は点群表示だけで選べ、置けたら 1 操作で足して選択中にし「選ぶ」へ戻り、理由つきの待ちは知らせの行に出す', () => {
  it('UT-1202 1〜5', () => {
    expect([toolFitsMode('volumeVertical', 'cloud'), toolFitsMode('volumeVertical', 'pano')]).toEqual([true, false]);
    const w = world(emptyValue());
    const push = vi.spyOn(w.history, 'push');
    w.edit.setTool('volumeVertical');
    w.edit.beginVertical(P1);
    const added = w.edit.releaseVertical(P2, false, C)!;
    expect(w.v().volumes).toHaveLength(1);
    const v = w.v().volumes[0]!;
    expect([v.orientation, v.plane, v.shape, v.zBottom, v.zTop]).toEqual(['vertical', { origin: [1, 0], headingDeg: 0 }, { type: 'rect', center: [0, 1.5], width: 2, depth: 1, rotationDeg: 0 }, -0.1, 0.1]);
    expect([w.edit.selection()?.id, w.edit.tool(), w.edit.placing()]).toEqual([added.id, 'select', null]);
    expect(push).toHaveBeenCalledTimes(1);
    w.edit.undo();
    expect(w.v().volumes).toHaveLength(0);
    w.edit.setTool('volumeVertical');
    w.edit.beginVertical(P1);
    w.edit.releaseVertical(P2, true, C);
    w.edit.releaseVertical([0.05, 0, 2], false, C);
    const p = w.edit.placing();
    expect([w.edit.notice(), p?.kind === 'vertical' ? [p.phase, p.start] : p]).toEqual(['verticalStacked', ['armed', P1]]);
    // 表示をパノラマへ切り替える(AppShell が toolFitsMode で道具を戻す)。
    if (!toolFitsMode(w.edit.tool(), 'pano')) w.edit.setTool('select');
    expect([w.edit.placing(), w.edit.tool()]).toEqual([null, 'select']);
  });
});

describe('UT-1280 編集のキーを止めるのは文字の入力欄(文字を打つ input・textarea・select・contenteditable)にフォーカスがあるときだけで、チェックボックスやボタンでは止めない', () => {
  it('UT-1280 フォーカスの種類ごとの判定', () => {
    const el = (tagName: string, type?: string, isContentEditable = false) => ({ tagName, type, isContentEditable });
    const typing = [el('INPUT', 'text'), el('INPUT', 'number'), el('INPUT', 'search'), el('INPUT', ''), el('INPUT'), el('input', 'text'), el('TEXTAREA'), el('SELECT'), el('DIV', undefined, true)];
    const notTyping = [null, el('INPUT', 'checkbox'), el('INPUT', 'radio'), el('INPUT', 'range'), el('INPUT', 'button'), el('INPUT', 'color'), el('INPUT', 'CHECKBOX'), el('BUTTON'), el('BODY'), el('DIV')];
    expect(typing.map((e) => textEntryFocused(e))).toEqual(typing.map(() => true));
    expect(notTyping.map((e) => textEntryFocused(e))).toEqual(notTyping.map(() => false));
  });
});

// ---- 2D マスクごとの処理(詳細設計 §4.26。単体試験仕様 test-unit/mask2d-process.yml の UT-1659) ----

describe('UT-1659 EditStore は 2D マスクの処理を 1 操作として履歴に入れ、新しく置く 2D マスク・ボリュームは export を見ず固定の既定を持つ', () => {
  const shape = { type: 'rect', latMin: 0, latMax: 1, lonMin: 0, lonMax: 1 } as const;

  it('UT-1659 1. setMask2dPanorama は真を返して履歴に入り、取り消し・やり直しで戻り、同じ値は偽。書き出し中は偽', () => {
    const w = world(v0());
    expect(w.edit.setMask2dPanorama('M', { method: 'fill' })).toBe(true);
    expect(w.v().masks2d[0]?.panorama.method).toBe('fill');
    expect(w.edit.setMask2dPanorama('M', { method: 'fill' })).toBe(false);
    expect(w.edit.undo()).toBe(true);
    expect(w.v().masks2d[0]?.panorama.method).toBe('gaussian');
    expect(w.edit.redo()).toBe(true);
    expect(w.v().masks2d[0]?.panorama.method).toBe('fill');
    w.edit.readOnly.set(true);
    expect(w.edit.setMask2dPanorama('M', { method: 'mosaic' })).toBe(false);
  });

  it('UT-1659 2. export に値があっても、新しく置くものの処理は固定の既定で、export は変えない', () => {
    const exportValue = { panorama: { method: 'fill', strengthDeg: 3, fillColor: '#000000' }, pointCloud: { strengthCm: 12, fillColor: '#111111' } } as const;
    const w = world({ ...v0(), export: exportValue });
    const m = w.edit.addMask2d({ dataset: 'ds-a', index: 0 }, shape);
    const v = w.edit.addVolume({ type: 'rect', center: [0, 0], width: 1, depth: 1, rotationDeg: 0 }, 0);
    expect(m?.panorama).toEqual({ method: 'gaussian', strengthDeg: 1, fillColor: '#808080' });
    expect(v?.panorama).toEqual({ method: 'gaussian', strengthDeg: 1, fillColor: '#808080' });
    expect(v?.pointCloud).toEqual({ method: 'cut', strengthCm: 5, fillColor: '#808080' });
    expect(w.v().export).toBe(exportValue);
  });
});
