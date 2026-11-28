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

  it('UT-1405 ロック解除・選び直し・操作モード・座標系の切り替え・参照アイテムの選び直しはそれぞれ描き直しを 1 回頼む', () => {
    const s = new Model3dSceneService();
    s.setRows([{ ...rowFromRecord(record('a')), visible: true }, { ...rowFromRecord(record('b')), visible: true }]);
    s.select('a');
    const render = vi.fn();
    s.setRenderListener(render);
    // ロックを外す(カメラは動かさない)。
    s.setLocked('a', false);
    expect(render).toHaveBeenCalledTimes(1);
    expect(s.row('a')!.locked).toBe(false);
    // 一覧で別の行を選び直す。
    s.select('b');
    expect(render).toHaveBeenCalledTimes(2);
    expect(s.selectedId()).toBe('b');
    // 移動 → 回転へ替える。
    s.setMode('rotate');
    expect(render).toHaveBeenCalledTimes(3);
    expect(s.mode()).toBe('rotate');
    // 座標系を替える。
    s.setSpace('site');
    expect(render).toHaveBeenCalledTimes(4);
    expect(s.space()).toBe('site');
    // 参照アイテムを選び直す(ロックを外した a・b のうち b)。
    s.setLocked('b', false);
    expect(render).toHaveBeenCalledTimes(5);
    s.setReference('b');
    expect(render).toHaveBeenCalledTimes(6);
    expect(s.simultaneousRef()).toBe('b');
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

  it('UT-1397 参照アイテムはロックを外した行の集合から規則で決まる(空なら無し、今の参照が出たらロックを外した順の最も古い 1 件)', () => {
    const s = new Model3dSceneService();
    const visible = (id: string) => ({ ...rowFromRecord(record(id)), visible: true });
    s.setRows([visible('a'), visible('b'), visible('c')]);
    expect(s.simultaneousRef()).toBeNull();
    // 規則 1: 1 件目のロックを外すとそれ
    s.setLocked('b', false);
    expect(s.simultaneousRef()).toBe('b');
    s.setLocked('c', false);
    s.setLocked('a', false);
    expect(s.simultaneousRef()).toBe('b');
    // 規則 2: 参照をロックすると、残りのうちロックを外した順の最も古い c(一覧の順の a ではない)
    s.setLocked('b', true);
    expect(s.simultaneousRef()).toBe('c');
    // 非表示(自動でロック)・競合の下書き・行の削除でも同じ規則
    s.setVisible('c', false);
    expect(s.simultaneousRef()).toBe('a');
    s.setLocked('b', false);
    s.markConflict('a', { reason: 'removed', recordExists: true });
    expect(s.simultaneousRef()).toBe('b');
    s.setLocked('c', false);
    s.removeRows(['b']);
    expect(s.simultaneousRef()).toBe('c');
    // 規則 3: 集合が空なら無し。もう一度ロックを外すと新しい番号で決め直す
    s.setLocked('c', true);
    expect(s.simultaneousRef()).toBeNull();
    s.upsertRow({ ...visible('d'), locked: false });
    expect(s.simultaneousRef()).toBe('d');
    s.clear();
    expect(s.simultaneousRef()).toBeNull();
  });

  it('UT-1398 setReference はロックを外した行だけを受け、同じ行を押しても外さず、選択を変えない', () => {
    const s = new Model3dSceneService();
    s.setRows([{ ...rowFromRecord(record('a')), visible: true, locked: false }, { ...rowFromRecord(record('b')), visible: true, locked: false }, { ...rowFromRecord(record('c')), visible: true }]);
    s.select('a');
    expect(s.simultaneousRef()).toBe('a');
    s.setReference('b');
    expect(s.simultaneousRef()).toBe('b');
    s.setReference('b');
    expect(s.simultaneousRef()).toBe('b');
    // ロック中の c と知らない ID は無視する
    s.setReference('c');
    s.setReference('none');
    expect(s.simultaneousRef()).toBe('b');
    expect(s.selectedId()).toBe('a');
    // 確定(変形)では変えない
    s.commit([{ id: 'a', transform: { position: { x: 1, y: 0, z: 0 } } }]);
    expect(s.simultaneousRef()).toBe('b');
  });

  it('UT-8735 形のクリックの受け手は 1 つで、後の登録が前を置き換え、外す関数は自分が登録中のときだけ外し、受け手の例外は偽にする', () => {
    const s = new Model3dSceneService();
    expect(s.offerPickClick('a')).toBe(false);
    const seen: string[] = [];
    const first = (id: string) => (seen.push(`1:${id}`), true);
    const offFirst = s.registerPickClickReceiver(first);
    expect(s.offerPickClick('a')).toBe(true);
    const offSecond = s.registerPickClickReceiver((id) => (seen.push(`2:${id}`), false));
    expect(s.offerPickClick('b')).toBe(false);
    offFirst();
    expect(s.offerPickClick('c')).toBe(false);
    expect(seen).toEqual(['1:a', '2:b', '2:c']);
    offSecond();
    expect(s.offerPickClick('d')).toBe(false);
    expect(seen).toHaveLength(3);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    s.registerPickClickReceiver(() => {
      throw new Error('x');
    });
    expect(s.offerPickClick('e')).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
    expect(s.selectedId()).toBeNull();
  });
});
