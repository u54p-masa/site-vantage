// ビュープリセットのサービス(詳細設計 §70.5)。偽の口で試す。
import { describe, expect, it, vi } from 'vitest';
import type { Result } from '../../../src/shared/result.ts';
import type { ViewPreset, ViewPresetState } from '../../../src/shared/view-preset-api.ts';
import { NOTICE_VIEW_PRESET_LOAD, NOTICE_VIEW_PRESET_RESTORE, type RestoreOutcome, ViewPresetService, presetDateLabel, stateToSave, visiblePresets } from '../../../src/renderer/services/view-preset.service.ts';

const view = { position: [1, 2, 3], yaw: 30, pitch: -10, fov: 60, projection: 'perspective', nav: 'orbit' } as const;
const box = { center: [1, 2, 3], size: [4, 5, 6], yaw: 0 } as const;
const cloud = (x = 1): ViewPresetState => ({ display: 'cloud', view: { ...view, position: [x, 2, 3] }, crop: box });
const preset = (id: string, name: string, over: Partial<ViewPreset> = {}): ViewPreset => ({ id, name, memo: '', createdAt: 1, updatedAt: 1, state: cloud(), thumb: null, ...over });
const THUMB = 'data:image/jpeg;base64,QUJD';

function make(initial: readonly ViewPreset[] = []) {
  let n = 0;
  let current: ViewPresetState | null = cloud(9);
  let capture: string | null = THUMB;
  let putResult: Result<{ saved: boolean }> = { ok: true, value: { saved: true } };
  const applied: ViewPresetState[] = [];
  let applyOutcome: RestoreOutcome = 'ok';
  let applyGate: Promise<void> | null = null;
  const bridge = {
    viewPresetList: vi.fn(async (): Promise<Result<{ presets: readonly ViewPreset[]; loadFailed: boolean }>> => ({ ok: true, value: { presets: initial, loadFailed: false } })),
    viewPresetPut: vi.fn(async () => putResult),
    viewPresetRemove: vi.fn(async (): Promise<Result<{ saved: boolean }>> => ({ ok: true, value: { saved: true } })),
  };
  const notices = { report: vi.fn(), clear: vi.fn() };
  const confirm = vi.fn(async () => true);
  const s = new ViewPresetService({
    bridge,
    notices,
    view: {
      read: () => current,
      capture: () => capture,
      apply: async (state, alive) => {
        applied.push(state);
        if (applyGate !== null) await applyGate;
        return alive() ? applyOutcome : 'stale';
      },
    },
    confirm,
    newId: () => `id${++n}`,
    now: () => new Date(2026, 10, 22, 9, 5).getTime(),
    t: (k, p) => (p === undefined ? k : `${k}:${JSON.stringify(p)}`),
  });
  return {
    s,
    bridge,
    notices,
    confirm,
    applied,
    setCurrent: (v: ViewPresetState | null) => void (current = v),
    setCapture: (v: string | null) => void (capture = v),
    setPut: (r: Result<{ saved: boolean }>) => void (putResult = r),
    setOutcome: (o: RestoreOutcome) => void (applyOutcome = o),
    gate: () => {
      let open!: () => void;
      applyGate = new Promise<void>((r) => (open = r));
      return () => {
        applyGate = null;
        open();
      };
    },
  };
}

describe('ViewPresetService', () => {
  it('UT-8768 siteChanged は一覧を読み、読めなければ知らせ、サイトを替えると選択・印・パネルを捨てて並べ替えと名前の文字列は残す', async () => {
    const { s, bridge, notices } = make([preset('a', 'A')]);
    await s.siteChanged(1);
    expect(s.state()).toBe('ready');
    expect(s.presets().map((p) => p.id)).toEqual(['a']);
    s.toggleChecked('a');
    s.cycleSort();
    s.query.set('x');
    s.openCreate();
    bridge.viewPresetList.mockResolvedValueOnce({ ok: false, error: { kind: 'storage' } } as never);
    await s.siteChanged(2);
    expect(notices.report).toHaveBeenCalledWith(NOTICE_VIEW_PRESET_LOAD, 'viewPresetLoadFailed');
    expect(s.presets()).toEqual([]);
    expect(s.checked().size).toBe(0);
    expect(s.session()).toBeNull();
    expect(s.sort()).toBe('asc');
    expect(s.query()).toBe('x');
    bridge.viewPresetList.mockResolvedValueOnce({ ok: true, value: { presets: [], loadFailed: true } });
    await s.siteChanged(3);
    expect(notices.report).toHaveBeenCalledTimes(2);
    await s.siteChanged(null);
    expect(s.state()).toBe('closed');
    expect(s.openCreate()).toBe(false);
  });

  it('UT-8769 visiblePresets は名前の部分一致(大文字・小文字を区別しない)で絞り、並べ替えは 元の並び → 昇順 → 降順 → 元の並び と巡る。全選択は見えている行だけを選ぶ', async () => {
    const list = [preset('1', 'b Room'), preset('2', 'A room'), preset('3', 'c hall')];
    expect(visiblePresets(list, ' ROOM ', 'default').map((p) => p.id)).toEqual(['1', '2']);
    expect(visiblePresets(list, '', 'asc').map((p) => p.id)).toEqual(['2', '1', '3']);
    expect(visiblePresets(list, '', 'desc').map((p) => p.id)).toEqual(['3', '1', '2']);
    const { s } = make(list);
    await s.siteChanged(1);
    expect(s.sort()).toBe('default');
    s.cycleSort();
    s.cycleSort();
    s.cycleSort();
    expect(s.sort()).toBe('default');
    s.toggleChecked('3');
    s.query.set('room');
    s.selectAll();
    expect([...s.checked()].sort()).toEqual(['1', '2']);
    s.clearChecked();
    expect(s.checked().size).toBe(0);
  });

  it('UT-8770 openCreate は今のビューとキャプチャを読んで既定の名前で開き、recapture は状態とキャプチャだけを替え、save はクロップを保存しないなら crop の項目を持たずに書いて閉じ、created を立てる', async () => {
    const { s, bridge, setCurrent, setCapture } = make();
    await s.siteChanged(1);
    expect(presetDateLabel(new Date(2026, 10, 22, 9, 5).getTime())).toBe('2026-11-22 09:05');
    expect(s.openCreate()).toBe(true);
    expect(s.session()).toMatchObject({ kind: 'create', name: 'viewPreset.defaultName:{"date":"2026-11-22 09:05"}', memo: '', state: cloud(9), capture: THUMB, saveCrop: true, saveThumb: true, reset: true });
    s.setName('  本館 2F  ');
    s.setMemo(' メモ ');
    setCurrent(cloud(5));
    setCapture(null);
    s.recapture();
    expect(s.session()).toMatchObject({ name: '  本館 2F  ', state: cloud(5), capture: null, saveThumb: false });
    s.setSaveThumb(true);
    expect(s.session()!.saveThumb).toBe(false);
    s.setSaveCrop(false);
    expect(await s.save()).toBe(true);
    const put = bridge.viewPresetPut.mock.calls[0] as unknown as [number, ViewPreset];
    expect(put[1]).toMatchObject({ id: 'id1', name: '本館 2F', memo: 'メモ', state: stateToSave(cloud(5), false), thumb: null });
    expect('crop' in put[1].state).toBe(false);
    expect(s.session()).toBeNull();
    expect(s.created()).toEqual({ id: 'id1', name: '本館 2F' });
    expect(s.presets().map((p) => p.id)).toEqual(['id1']);
  });

  it('UT-8771 save は名前が空・ビューを読めないと押せず、失敗はパネルに知らせて開いたまま、ファイルへ書けないときは写しへ当てて閉じ知らせの行に出し、保存中は替え・閉じを受けない', async () => {
    const { s, setPut, setCurrent } = make();
    await s.siteChanged(1);
    s.openCreate();
    s.setName('  ');
    expect(s.canSave()).toBe(false);
    s.setName('A');
    setCurrent(null);
    s.recapture();
    expect(s.canSave()).toBe(false);
    setCurrent(cloud());
    s.recapture();
    setPut({ ok: false, error: { kind: 'invalidArgument' } } as never);
    expect(await s.save()).toBe(false);
    expect(s.session()!.error).toBe('viewPreset.editor.full');
    setPut({ ok: false, error: { kind: 'storage' } } as never);
    expect(await s.save()).toBe(false);
    expect(s.session()!.error).toBe('viewPreset.editor.saveFailed');
    setPut({ ok: true, value: { saved: false } });
    const pending = s.save();
    expect(s.session()!.saving).toBe(true);
    s.cancel();
    expect(s.openCreate()).toBe(false);
    expect(s.session()).not.toBeNull();
    expect(await pending).toBe(true);
    expect(s.session()).toBeNull();
    expect(s.message()).toEqual({ key: 'viewPreset.message.writeFailed' });
    expect(s.presets()).toHaveLength(1);
  });

  it('UT-8772 openEdit は元の値で開き、再設定しなければ名前とメモだけを書き、再設定で今のビューとキャプチャに替え、元に戻すで戻し、サムネイルは取れなければ変えず外せば消す', async () => {
    const a = preset('a', 'A', { state: { display: 'cloud', view }, thumb: 'data:image/jpeg;base64,T0xE' });
    const { s, bridge, setCapture } = make([a]);
    await s.siteChanged(1);
    s.openEdit('a');
    expect(s.session()).toMatchObject({ kind: 'edit', targetId: 'a', name: 'A', state: a.state, reset: false, saveCrop: false, capture: null });
    s.setName('B');
    await s.save();
    expect((bridge.viewPresetPut.mock.calls[0] as unknown as [number, ViewPreset])[1]).toMatchObject({ id: 'a', name: 'B', state: a.state, thumb: a.thumb, createdAt: 1 });
    s.openEdit('a');
    s.resetToCurrent();
    expect(s.session()).toMatchObject({ reset: true, state: cloud(9), capture: THUMB, saveThumb: true });
    s.undoReset();
    expect(s.session()).toMatchObject({ reset: false, state: a.state, capture: null, saveCrop: false });
    s.resetToCurrent();
    s.setSaveCrop(true);
    s.setSaveThumb(false);
    await s.save();
    expect((bridge.viewPresetPut.mock.calls[1] as unknown as [number, ViewPreset])[1]).toMatchObject({ state: cloud(9), thumb: null });
    setCapture(null);
    s.openEdit('a');
    s.resetToCurrent();
    await s.save();
    expect((bridge.viewPresetPut.mock.calls[2] as unknown as [number, ViewPreset])[1].thumb).toBeNull();
    expect(s.created()).toBeNull();
  });

  it('UT-8773 removeChecked は見えている選んだ行だけを確認のうえ消し(隠れた件数を本文に添える)、対象が無ければ知らせ、消した行の印と編集のパネルを捨てる', async () => {
    const { s, bridge, confirm } = make([preset('a', 'room A'), preset('b', 'room B'), preset('c', 'hall')]);
    await s.siteChanged(1);
    await s.removeChecked();
    expect(s.message()).toEqual({ key: 'viewPreset.message.noTarget' });
    await s.restore('a');
    s.openEdit('a');
    s.toggleChecked('a');
    s.toggleChecked('c');
    s.query.set('room');
    confirm.mockResolvedValueOnce(false);
    await s.removeChecked();
    expect(bridge.viewPresetRemove).not.toHaveBeenCalled();
    await s.removeChecked();
    expect(confirm).toHaveBeenLastCalledWith('viewPreset.remove.title', 'viewPreset.remove.body:{"count":1}viewPreset.remove.excluded:{"count":1}', 'viewPreset.remove.confirm');
    expect(bridge.viewPresetRemove).toHaveBeenCalledWith(1, ['a']);
    expect(s.presets().map((p) => p.id)).toEqual(['b', 'c']);
    expect([...s.checked()]).toEqual(['c']);
    expect(s.restoredId()).toBeNull();
    expect(s.session()).toBeNull();
  });

  it('UT-8774 restore は状態を口へ渡し、当たったら印を移し、パノラマが無い・失敗は知らせて印を変えず、後から始めた再現と interrupt は前の再現を打ち切る', async () => {
    const pano: ViewPresetState = { display: 'pano', pano: { imageId: 3, position: [0, 0, 0], yaw: 1, pitch: 2, fov: 70 } };
    const { s, notices, applied, setOutcome, gate } = make([preset('a', 'A'), preset('b', 'B', { state: pano })]);
    await s.siteChanged(1);
    expect(await s.restore('a')).toBe('ok');
    expect(applied).toEqual([cloud()]);
    expect(s.restoredId()).toBe('a');
    expect(notices.clear).toHaveBeenCalledWith(NOTICE_VIEW_PRESET_RESTORE);
    setOutcome('panoMissing');
    expect(await s.restore('b')).toBe('panoMissing');
    expect(notices.report).toHaveBeenLastCalledWith(NOTICE_VIEW_PRESET_RESTORE, 'viewPresetPanoMissing', 1);
    setOutcome('failed');
    await s.restore('b');
    expect(notices.report).toHaveBeenLastCalledWith(NOTICE_VIEW_PRESET_RESTORE, 'viewPresetRestoreFailed', 1);
    expect(s.restoredId()).toBe('a');
    setOutcome('ok');
    const open = gate();
    const first = s.restore('b');
    s.interrupt();
    open();
    expect(await first).toBe('stale');
    expect(s.restoredId()).toBe('a');
    const open2 = gate();
    const older = s.restore('a');
    open2();
    const newer = s.restore('b');
    expect(await older).toBe('stale');
    expect(await newer).toBe('ok');
    expect(s.restoredId()).toBe('b');
    expect(await s.restore('none')).toBe('failed');
  });

  it('UT-8775 saveQuick はパネルを出さずに既定の名前・今のビュー・キャプチャで保存し、created を立てない。ビューを読めない・書けなければ null', async () => {
    const { s, bridge, setCurrent, setPut } = make();
    await s.siteChanged(1);
    const p = await s.saveQuick();
    expect(p).toMatchObject({ id: 'id1', name: 'viewPreset.defaultName:{"date":"2026-11-22 09:05"}', state: cloud(9), thumb: THUMB });
    expect(bridge.viewPresetPut).toHaveBeenCalledTimes(1);
    expect(s.created()).toBeNull();
    expect(s.session()).toBeNull();
    setPut({ ok: false, error: { kind: 'storage' } } as never);
    expect(await s.saveQuick()).toBeNull();
    setCurrent(null);
    expect(await s.saveQuick()).toBeNull();
    expect(s.presets()).toHaveLength(1);
  });
});
