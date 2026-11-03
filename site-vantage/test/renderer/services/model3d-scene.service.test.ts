// model3d-scene.service.ts(詳細設計 §14.8.1)。
import { describe, expect, it, vi } from 'vitest';
import { attributeOf, Model3dSceneService, rowFromRecord, transformBlocked, transformOf } from '../../../src/renderer/services/model3d-scene.service.ts';
import { record } from './model3d-fakes.ts';

describe('model3d-scene.service', () => {
  it('UT-1379 場面の状態は確定のたびに値を写して未保存の印を付け、discardAll で全部を捨てる', () => {
    const s = new Model3dSceneService();
    const render = vi.fn();
    s.setRenderListener(render);
    s.setRows([{ ...rowFromRecord(record('a')), visible: true, locked: false }, rowFromRecord(record('b'))]);
    // ギズモを離す・数値の入力・再配置の確定を 1 回ずつ。
    s.commit([{ id: 'a', transform: { position: { x: 1, y: 0, z: 0 } } }]);
    expect(render).toHaveBeenCalledTimes(1);
    expect(s.row('a')!.working.position).toEqual({ x: 1, y: 0, z: 0 });
    s.commit([{ id: 'a', transform: { scale: { x: 2, y: 2, z: 2 } } }]);
    expect(render).toHaveBeenCalledTimes(2);
    expect(attributeOf(s.row('a')!.working, 'mmviewScaleY')).toBe('2');
    s.commit([{ id: 'a', transform: { position: { x: 5, y: 6, z: 7 }, quaternion: { x: 0, y: 0, z: 1, w: 0 } }, attributes: { refLocX: '1' } }]);
    expect(render).toHaveBeenCalledTimes(3);
    expect(transformOf(s.row('a')!.working)).toEqual({ position: { x: 5, y: 6, z: 7 }, quaternion: { x: 0, y: 0, z: 1, w: 0 }, scale: { x: 2, y: 2, z: 2 } });
    expect(attributeOf(s.row('a')!.working, 'refLocX')).toBe('1');
    expect(s.dirtyCount()).toBe(1);
    expect(s.row('b')!.dirty).toBe(false);
    // discardAll で印が消え、変形が記録の値。
    s.discardAll();
    expect(s.dirtyCount()).toBe(0);
    expect(s.row('a')!.working).toEqual(rowFromRecord(record('a')).working);
    // 処理中の行はギズモを出さない。
    expect(transformBlocked(s.row('a')!, new Set())).toBe(false);
    s.busyTargets.set(new Set(['a']));
    expect(transformBlocked(s.row('a')!, s.busyTargets())).toBe(true);
  });

  it('競合の下書きは変形を受けず、discardAll で記録の無いものは消え、あるものは記録へ戻る', () => {
    const s = new Model3dSceneService();
    s.setRows([rowFromRecord(record('a')), rowFromRecord(record('b'))]);
    s.commit([{ id: 'a', transform: { position: { x: 1, y: 1, z: 1 } } }, { id: 'b', transform: { position: { x: 2, y: 2, z: 2 } } }]);
    s.markConflict('a', { reason: 'removed', recordExists: false });
    s.markConflict('b', { reason: 'versionChanged', recordExists: true });
    s.select('a');
    s.setChecked(['a', 'b']);
    expect(s.unsavedCount()).toBe(2);
    expect(s.dirtyCount()).toBe(0);
    const before = s.row('a')!.working;
    s.commit([{ id: 'a', transform: { position: { x: 9, y: 9, z: 9 } } }]);
    expect(s.row('a')!.working).toBe(before);
    s.discardAll();
    expect(s.rows().map((r) => r.id)).toEqual(['b']);
    expect(s.row('b')).toMatchObject({ conflict: null, dirty: false });
    expect(s.selectedId()).toBeNull();
    expect([...s.checked()]).toEqual(['b']);
  });

  it('非表示にするとロックし、clear で全部を捨てる', () => {
    const s = new Model3dSceneService();
    s.setRows([{ ...rowFromRecord(record('a')), visible: true, locked: false }]);
    s.setVisible('a', false);
    expect(s.row('a')).toMatchObject({ visible: false, locked: true });
    s.setMode('relocate');
    s.clear();
    expect(s.rows()).toEqual([]);
    expect(s.mode()).toBe('move');
  });
});
