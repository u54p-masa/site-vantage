// mesh.service.ts(詳細設計 §17.5.1・§17.5.2、機能設計 §16.8・§16.10)。偽の bridge と偽の MeshRun で状態の移りを見る。
import { describe, expect, it } from 'vitest';
import { err } from '../../../src/shared/result.ts';
import { aiStatus, listItem, meshHarness, meshStatus, RUN_ID, WORK_ID } from './mesh-fakes.ts';

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

describe('mesh.service', () => {
  it('UT-2114 削った面を履歴に積み、元に戻すは最後の列を戻し、保存で削った面と履歴を空にする', async () => {
    const h = meshHarness();
    await h.service.run();
    expect(h.service.result()?.workId).toBe(RUN_ID);
    // a. [1, 2] を削り、[5] を削り、元に戻す。
    h.service.deleteFaces([1, 2]);
    h.service.deleteFaces([5]);
    expect(h.service.history()).toEqual([[1, 2], [5]]);
    h.service.undo();
    expect([...h.service.deleted()].flatMap((v, i) => (v !== 0 ? [i] : []))).toEqual([1, 2]);
    expect(h.service.history()).toEqual([[1, 2]]);
    // b. 履歴が空で元に戻す。
    const empty = meshHarness();
    await empty.service.run();
    const before = empty.service.deleted();
    empty.service.undo();
    expect(empty.service.deleted()).toBe(before);
    expect(empty.service.history()).toEqual([]);
    // d. 保存が失敗すると削った面と履歴が残る。
    h.bridge.meshSave.mockResolvedValueOnce(err('noSpace'));
    expect(await h.service.save('部屋A')).toBe(false);
    expect(h.service.deletedCount()).toBe(2);
    expect(h.service.history()).toEqual([[1, 2]]);
    expect(h.service.opError()?.kind).toBe('noSpace');
    // c. 保存が成功すると戻りの値で層を作り直し、削った面と履歴が空。
    const shows = (h.view.show as unknown as { mock: { calls: unknown[] } }).mock.calls.length;
    expect(await h.service.save('部屋A')).toBe(true);
    expect(h.bridge.meshSave.mock.calls.at(-1)?.[0]).toMatchObject({ handle: 1, workId: RUN_ID, name: '部屋A', deleted: [1, 2], overwrite: false });
    expect(h.service.deletedCount()).toBe(0);
    expect(h.service.history()).toEqual([]);
    expect(h.service.faceCount()).toBe(10);
    expect(h.service.result()?.resultId).toBe('res-1');
    expect((h.view.show as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBe(shows + 1);
  });

  it('UT-2115 条件は設定の写しで、実行の間は変えさせず、見積もりが 5,000 万を超えれば口を呼ばずに止める', async () => {
    // a. 実行中に条件を変える。
    const a = meshHarness({ holdRun: true });
    const running = a.service.run();
    await flush();
    expect(a.service.running()).toBe(true);
    expect(a.service.setConditions({ voxelSize: 0.05 })).toBe(false);
    expect(a.patch).not.toHaveBeenCalled();
    expect(a.service.conditions().voxelSize).toBe(0.02);
    a.runs[0]!.release();
    await running;
    expect(a.service.setConditions({ voxelSize: 0.05 })).toBe(true);
    expect(a.service.conditions().voxelSize).toBe(0.05);
    // b. 見積もり 50,000,001。
    const b = meshHarness({ estimate: 50_000_001 });
    await b.service.run();
    expect(b.bridge.meshPrepare).not.toHaveBeenCalled();
    expect(b.service.failure()).toEqual({ kind: 'mesh', reason: 'tooManyPoints' });
    expect(b.service.kind()).toBe('failed');
    // c. 50,000,000 は見積もりのまま mesh:prepare を呼ぶ。
    const c = meshHarness({ estimate: 50_000_000 });
    await c.service.run();
    expect(c.bridge.meshPrepare).toHaveBeenCalledTimes(1);
    expect(c.bridge.meshPrepare.mock.calls[0]![0]).toMatchObject({ handle: 1, datasets: [7], estimate: 50_000_000, conditions: c.service.conditions() });
  });

  it('UT-2117 やり直しは面を削っているときと保存していないときに確かめ、人が削った面を引き継がない', async () => {
    // a. 保存済みで削った面なし: 確かめずに mesh:prepare。
    const a = meshHarness();
    await a.service.open('res-1');
    a.bridge.meshPrepare.mockClear();
    await a.service.rerun();
    expect(a.confirmDiscard).not.toHaveBeenCalled();
    expect(a.bridge.meshPrepare).toHaveBeenCalledTimes(1);
    // b. 削った面あり: 確かめの後に mesh:prepare、新しい結果の削った面が空。
    const b = meshHarness();
    await b.service.open('res-1');
    b.service.deleteFaces([0]);
    b.bridge.meshPrepare.mockClear();
    await b.service.rerun();
    expect(b.confirmDiscard).toHaveBeenCalledTimes(1);
    expect(b.bridge.meshPrepare).toHaveBeenCalledTimes(1);
    expect(b.service.deletedCount()).toBe(0);
    expect(b.service.result()?.workId).toBe(RUN_ID);
    // c. 保存していない。
    const c = meshHarness();
    await c.service.run();
    c.bridge.meshPrepare.mockClear();
    await c.service.rerun();
    expect(c.confirmDiscard).toHaveBeenCalledTimes(1);
    expect(c.bridge.meshPrepare).toHaveBeenCalledTimes(1);
    // d. b で確かめを取りやめる: mesh:prepare を呼ばず結果が変わらない。
    const d = meshHarness();
    await d.service.open('res-1');
    d.service.deleteFaces([0]);
    d.confirmDiscard.mockResolvedValueOnce(false);
    d.bridge.meshPrepare.mockClear();
    const before = d.service.result();
    await d.service.rerun();
    expect(d.bridge.meshPrepare).not.toHaveBeenCalled();
    expect(d.service.result()).toBe(before);
    expect(d.service.deletedCount()).toBe(1);
  });

  it('UT-2121 範囲の出どころ: やり直しは出している結果の箱と作業 ID を mesh:prepare に添え、階の範囲(閾値以下)は角 0 の箱と階の ID を添え、範囲が無ければ noCrop', async () => {
    // a. 開き直した結果のやり直し: クロップを切っていても結果の箱で、出どころは結果。
    const a = meshHarness();
    await a.service.open('res-1');
    a.crop.set(null);
    const box0 = a.service.result()!.box;
    a.bridge.meshPrepare.mockClear();
    await a.service.rerun();
    expect(a.bridge.meshPrepare).toHaveBeenCalledTimes(1);
    const req = a.bridge.meshPrepare.mock.calls[0]![0];
    expect(req.box).toEqual(box0);
    expect(req.range).toEqual({ kind: 'result', workId: WORK_ID });
    // b. 階の範囲: 渡した箱と階の ID で mesh:prepare。
    const floorBox = { center: [10, 20, 1.5] as [number, number, number], size: [6.9, 5.6, 3] as [number, number, number], yaw: 0 };
    const b = meshHarness({ range: () => ({ box: floorBox, floorId: 'f-1' }) });
    b.crop.set(null);
    expect(b.service.runBlock()).toBeNull();
    await b.service.run();
    expect(b.bridge.meshPrepare.mock.calls[0]![0]).toMatchObject({ box: floorBox, range: { kind: 'floor', floorId: 'f-1' } });
    // c. クロップの箱: 出どころを添えない。
    const c = meshHarness();
    await c.service.run();
    expect(c.bridge.meshPrepare.mock.calls[0]![0]).not.toHaveProperty('range');
    // d. 範囲が無い: noCrop。
    const d = meshHarness({ range: () => null });
    expect(d.service.runBlock()).toBe('noCrop');
  });

  it('UT-2122 結果に使ったデータセットの名前と推論の部品の形を持つ(実行は表示の行の名前と今の形、開き直しは記録の値)', async () => {
    const a = meshHarness();
    await a.service.run();
    expect(a.service.result()).toMatchObject({ datasetNames: ['mesh-room'], form: 'native', variant: 'gpu' });
    const b = meshHarness();
    await b.service.open('res-1');
    expect(b.service.result()).toMatchObject({ datasetNames: ['DS'], form: 'native', variant: 'cpu' });
  });

  it('UT-2118 推論の部品が使えないときも保存した結果を開いて見る・登録・PLY・削除は使え、見比べとやり直しは出さない', async () => {
    const h = meshHarness({ status: aiStatus(meshStatus({ meshing: { usable: false, reason: 'notInstalled' }, reasons: ['notInstalled'] }), { installed: false, judgement: 'notInstalled' }) });
    h.bridge.meshList.mockResolvedValueOnce({ ok: true, value: { items: [listItem('res-1', '部屋A', '2026-11-03T10:00:00.000Z')] } });
    await h.service.siteChanged(1);
    expect(h.service.kind()).toBe('listOnly');
    expect(h.service.listOpenable()).toBe(true);
    await h.service.open('res-1');
    expect(h.service.result()?.workId).toBe(WORK_ID);
    const ops = h.service.ops();
    expect(ops).toMatchObject({ compare: false, rerun: false, register: true, ply: true, save: true });
    await h.service.register();
    expect(h.bridge.meshGlb).toHaveBeenCalledWith(WORK_ID, []);
    expect(h.service.libraryFile()?.name).toBe('部屋A.glb');
    expect(await h.service.exportPly()).toBe(true);
    expect(h.bridge.meshExportPly).toHaveBeenCalledWith(WORK_ID, [], '部屋A.ply');
    await h.service.remove('res-1');
    expect(h.bridge.meshDelete).toHaveBeenCalledWith(1, 'res-1');
    h.service.openCompare();
    expect(h.service.comparing()).toBeNull();
  });

  it('UT-2119 一覧は保存・削除の戻りの値で直し、印の入切と種類ごとの数を持つ', async () => {
    const h = meshHarness();
    h.bridge.meshList.mockResolvedValueOnce({ ok: true, value: { items: [listItem('old', '古い', '2026-11-01T10:00:00.000Z')] } });
    await h.service.siteChanged(1);
    await h.service.run();
    // a. 保存する: mesh:list を呼び直さずに一覧が直る。
    h.bridge.meshList.mockClear();
    expect(await h.service.save('新しい')).toBe(true);
    expect(h.bridge.meshList).not.toHaveBeenCalled();
    expect(h.service.items().map((i) => i.id)).toEqual(['res-1', 'old']);
    // b. 削除する。
    await h.service.remove('old');
    expect(h.bridge.meshList).not.toHaveBeenCalled();
    expect(h.service.items().map((i) => i.id)).toEqual(['res-1']);
    // c. 印の 4 種を 1 つずつ切る。
    const m = meshHarness();
    await m.service.run();
    const r = m.service.result()!;
    r.marks.set([1, 3, 4, 8, 15]);
    // 数は削った面を除いた印の面の数で、入切で変わらない。
    m.service.deleteFaces([0]);
    m.service.undo();
    const counts = { ...m.service.markCounts() };
    expect(counts).toEqual({ far: 3, filled: 2, suspect: 2, pointed: 2 });
    for (const kind of ['far', 'filled', 'suspect', 'pointed'] as const) {
      m.service.setMarkVisible(kind, false);
      expect(m.service.markVisible()[kind]).toBe(false);
      for (const other of ['far', 'filled', 'suspect', 'pointed'] as const) if (other !== kind) expect(m.service.markVisible()[other]).toBe(true);
      expect(m.service.markCounts()).toEqual(counts);
      m.service.setMarkVisible(kind, true);
    }
  });
});
