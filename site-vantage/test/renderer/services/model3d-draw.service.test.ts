// model3d-draw.service.ts(詳細設計 §69.7)と PlacementCatalogService.saveDrawing(§69.8)。偽のコントローラ・偽の目録の口・偽の置き場と、
// 目録は実物(偽の保存先の口。model3d-fakes.ts)で試す。
import { describe, expect, it, vi } from 'vitest';
import { err, ok } from '../../../src/shared/result.ts';
import { Model3dDrawService, NOTICE_DRAW, type DrawPort, type DrawSaveRequest, type Model3dDrawDeps } from '../../../src/renderer/services/model3d-draw.service.ts';
import { Model3dSceneService } from '../../../src/renderer/services/model3d-scene.service.ts';
import { NoticeService } from '../../../src/renderer/services/notice.service.ts';
import { horizontalFrame } from '../../../src/renderer/view/model3d/draw-geometry.ts';
import { readDrawModel, serializeDrawModel, type DrawSpec } from '../../../src/renderer/view/model3d/draw-model.ts';
import { addPoint, beginPolygon, closePolygon, startDraw, startEdit, type DrawState } from '../../../src/renderer/view/model3d/draw-session.ts';
import { catalogHarness, flush, openWith, record, SITE_CTX } from './model3d-fakes.ts';

const SPEC: DrawSpec = { shape: 'polygon', orientation: 'horizontal', points: [[-1, -1], [1, -1], [1, 1], [-1, 1]], height: 1 };

/** 形が決まった多角形(面は原点 (10, 0, 0) の水平面)。 */
function closedState(): DrawState {
  let s = beginPolygon(startDraw('polygon'), horizontalFrame([10, 0, 0]), [0, 0]);
  for (const p of [[2, 0], [2, 1], [0, 1]] as const) s = addPoint(s, p, 100).state;
  return closePolygon(s).state;
}

/** 偽のコントローラ(呼ばれた操作を数え、状態はサービスへ changed で返す)。 */
function fakePort(service: () => Model3dDrawService): DrawPort & { calls: string[] } {
  const calls: string[] = [];
  let state: DrawState | null = null;
  const set = (s: DrawState | null): void => {
    state = s;
    service().changed(s, null);
  };
  return {
    calls,
    get state() {
      return state;
    },
    start: (shape) => {
      calls.push(`start:${shape}`);
      set(startDraw(shape));
    },
    startEdit: (id, spec, frame, scale) => {
      calls.push(`edit:${id}:${scale.x}`);
      set(startEdit(id, spec, frame, scale));
    },
    stop: () => {
      calls.push('stop');
      set(null);
    },
    setOrientation: (o) => void calls.push(`orientation:${o}`),
    setHeight: (h) => (calls.push(`height:${h}`), h > 0),
    close: () => void calls.push('close'),
    clear: () => void calls.push('clear'),
    removeVertex: (i) => void calls.push(`remove:${i}`),
  };
}

function harness(over: Partial<Model3dDrawDeps> = {}) {
  const scene = new Model3dSceneService();
  const notices = new NoticeService();
  const hide = vi.fn<Model3dDrawDeps['hide']>();
  const saveDrawing = vi.fn<Model3dDrawDeps['catalog']['saveDrawing']>(async () => ok(undefined));
  const readFile = vi.fn<Model3dDrawDeps['storage']['readFile']>(async () => ok({ bytes: serializeDrawModel(SPEC), version: 'f1' }));
  let service!: Model3dDrawService;
  service = new Model3dDrawService({
    catalog: { saveDrawing },
    scene,
    storage: { readFile },
    notices,
    handle: () => 7,
    hide,
    t: (key, params) => `${key}${params === undefined ? '' : JSON.stringify(params)}`,
    ...over,
  });
  const port = fakePort(() => service);
  service.attach(port);
  const opened: DrawSaveRequest[] = [];
  service.openSave = (r) => void opened.push(r);
  return { service, port, scene, notices, hide, saveDrawing, readFile, opened };
}

describe('UT-7640 入口: 始めるとコントローラの状態を写し、編集は行のファイルを読んで行の位置・向き・スケールで始めてそのモデルを隠す', () => {
  it('始める・パネルの操作を渡す', () => {
    const h = harness();
    expect(h.service.active()).toBe(false);
    h.service.start('rect');
    expect(h.port.calls).toEqual(['start:rect']);
    expect(h.service.active()).toBe(true);
    expect(h.service.phase()).toBe('empty');
    h.service.setOrientation('vertical');
    expect(h.service.setHeight(2)).toBe(true);
    h.service.close();
    h.service.clear();
    h.service.removeVertex(1);
    expect(h.port.calls.slice(1)).toEqual(['orientation:vertical', 'height:2', 'close', 'clear', 'remove:1']);
    h.service.changed(closedState(), 'limit');
    expect(h.service.reject()).toBe('limit');
    expect(h.service.vertices().map((v) => [v.x, v.y, v.z])).toEqual([[10, 0, 0], [12, 0, 0], [12, 1, 0], [10, 1, 0]]);
    expect(h.service.measures()).toMatchObject({ area: 2, perimeter: 6, volume: 2 });
  });
  it('編集', async () => {
    const h = harness();
    h.scene.setRows([{ ...rowOf('rec', 'draw.svdraw'), visible: true, load: 'ready' }]);
    expect((await h.service.edit('rec')).ok).toBe(true);
    expect(h.readFile).toHaveBeenCalledWith({ area: 'placementModel', handle: 7, id: 'rec', name: 'draw.svdraw' });
    expect(h.port.calls).toEqual(['edit:rec:2']);
    expect(h.port.state?.frame?.origin).toEqual([1, 2, 3]);
    expect(h.hide).toHaveBeenLastCalledWith('rec');
    h.service.cancel();
    expect(h.hide).toHaveBeenLastCalledWith(null);
    expect(h.service.state()).toBeNull();
  });
  it('描画モデルでない行・読めない・壊れたファイルは始めない(壊れたものは帯で知らせる)', async () => {
    const h = harness();
    h.scene.setRows([rowOf('glb', 'a.glb'), rowOf('rec', 'draw.svdraw')]);
    expect(await h.service.edit('glb')).toEqual(err('invalid'));
    expect(await h.service.edit('none')).toEqual(err('aborted'));
    h.readFile.mockResolvedValueOnce(ok({ bytes: new TextEncoder().encode('{}'), version: 'f1' }));
    expect(await h.service.edit('rec')).toEqual(err('corrupt'));
    expect(h.notices.of(NOTICE_DRAW)?.kind).toBe('corrupt');
    h.readFile.mockResolvedValueOnce(err('notFound'));
    expect((await h.service.edit('rec')).ok).toBe(false);
    expect(h.port.calls).toEqual([]);
    expect(h.hide).not.toHaveBeenCalled();
  });
});

describe('UT-7641 保存: 新しい描画は配置ダイアログ(型 draw)を開き作成で終える。編集は saveDrawing で上書きし成立で終える(失敗では続ける)。サイトの切り替えで終える', () => {
  it('新しい描画', async () => {
    const h = harness();
    h.service.start('polygon');
    expect((await h.service.save()).ok).toBe(false);
    h.service.changed(closedState(), null);
    expect((await h.service.save()).ok).toBe(true);
    const r = h.opened[0]!;
    expect(r.file.name).toBe('draw.svdraw');
    expect(r.position).toEqual({ x: 11, y: 0.5, z: 0 });
    expect(r.quaternion).toEqual({ x: 0, y: 0, z: 0, w: 1 });
    expect(r.title).toBe('model3dDraw.save.titlePolygon' + JSON.stringify({ area: '2.000', perimeter: '6.000', height: '1.000', width: '2.000', depth: '1.000' }));
    expect(r.memo).toContain('model3dDraw.shape.polygon');
    expect(readDrawModel(new Uint8Array(await r.file.arrayBuffer()))?.points).toEqual([[-1, -0.5], [1, -0.5], [1, 0.5], [-1, 0.5]]);
    expect(h.service.active()).toBe(true);
    r.submitted();
    expect(h.service.active()).toBe(false);
    expect(h.port.calls).toContain('stop');
  });
  it('編集の上書き', async () => {
    const h = harness();
    h.scene.setRows([rowOf('rec', 'draw.svdraw')]);
    await h.service.edit('rec');
    h.saveDrawing.mockResolvedValueOnce(err('network'));
    expect((await h.service.save()).ok).toBe(false);
    expect(h.service.active()).toBe(true);
    expect((await h.service.save()).ok).toBe(true);
    const [id, bytes, position] = h.saveDrawing.mock.calls[1]!;
    expect(id).toBe('rec');
    expect(readDrawModel(bytes)?.points).toEqual(SPEC.points);
    expect(position).toEqual({ x: 1, y: 2, z: 3 });
    expect(h.service.active()).toBe(false);
    expect(h.hide).toHaveBeenLastCalledWith(null);
    expect(h.opened).toEqual([]);
  });
  it('サイトの切り替え・外す', () => {
    const h = harness();
    h.service.start('polygon');
    h.service.siteChanged();
    expect(h.service.active()).toBe(false);
    h.service.start('rect');
    h.service.attach(null);
    expect(h.service.active()).toBe(false);
    const calls = h.port.calls.length;
    h.service.start('rect');
    expect(h.port.calls.length).toBe(calls);
  });
});

/** 位置 (1, 2, 3)・スケール 2 の描画モデルの行。 */
function rowOf(id: string, fileName: string) {
  const v = record(id, 'v1', { position: { x: 1, y: 2, z: 3 }, attributes: [{ name: 'mmviewCadFilename', value: fileName }, { name: 'mmviewScaleX', value: '2' }, { name: 'mmviewScaleY', value: '2' }, { name: 'mmviewScaleZ', value: '2' }] });
  return { id, record: v.content, version: v.version, writable: true, working: v.content, dirty: false, visible: false, locked: true, edges: false, transparent: false, boundingBox: false, load: 'idle' as const, loadError: null, conflict: null };
}

describe('UT-7642 saveDrawing: 同じ名前のファイルを model の役で準備し、行の今の中身の位置・向きを替えた記録を読んだ版で公開して、行を替え未保存を外し表示中なら読み直す', () => {
  it('上書き', async () => {
    const h = catalogHarness();
    await openWith(h, [record('rec', 'v1', { attributes: [{ name: 'mmviewCadFilename', value: 'draw.svdraw' }] })]);
    h.scene.setVisible('rec', true);
    h.scene.patchRow('rec', { dirty: true, working: { ...h.scene.row('rec')!.working, title: 'moved' } });
    const bytes = new Uint8Array([1, 2, 3]);
    const res = await h.catalog.saveDrawing('rec', bytes, { x: 5, y: 6, z: 7 }, { x: 0, y: 0, z: 1, w: 0 });
    expect(res.ok).toBe(true);
    expect(h.bridge.prepareBegin).toHaveBeenCalledTimes(1);
    const begin = h.bridge.prepareBegin.mock.calls[0]!;
    expect(begin).toEqual(expect.arrayContaining(['model', 'draw.svdraw']));
    const put = h.bridge.placementPut.mock.calls[0]!;
    expect(put[0]).toBe(SITE_CTX.handle);
    expect(put[1]).toBe('rec');
    expect(put[2]).toMatchObject({ title: 'moved', position: { x: 5, y: 6, z: 7 }, quaternion: { x: 0, y: 0, z: 1, w: 0 } });
    expect(put[3]).toBe('v1');
    const row = h.scene.row('rec')!;
    expect(row).toMatchObject({ version: 'v2', dirty: false });
    expect(row.record.position).toEqual({ x: 5, y: 6, z: 7 });
    expect(h.loader.reload).toHaveBeenCalledWith('rec');
  });
  it('拒む・失敗を帯で知らせる', async () => {
    const h = catalogHarness();
    await openWith(h, [record('rec'), record('ro')]);
    h.scene.patchRow('ro', { writable: false });
    h.scene.patchRow('rec', { conflict: { kind: 'removed' } as never });
    expect(await h.catalog.saveDrawing('rec', new Uint8Array(), { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0, w: 1 })).toEqual(err('conflict'));
    expect(await h.catalog.saveDrawing('ro', new Uint8Array(), { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0, w: 1 })).toEqual(err('readOnly'));
    expect(await h.catalog.saveDrawing('none', new Uint8Array(), { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0, w: 1 })).toEqual(err('aborted'));
    const g = catalogHarness();
    await openWith(g, [record('rec', 'v1', { attributes: [{ name: 'mmviewCadFilename', value: 'draw.svdraw' }] })]);
    g.bridge.placementPut.mockImplementation(async () => err('readOnly'));
    const res = await g.catalog.saveDrawing('rec', new Uint8Array([1]), { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0, w: 1 });
    expect(res.ok).toBe(false);
    await flush();
    expect(g.notices.of(NOTICE_DRAW)?.kind).toBe('readOnly');
    expect(g.loader.reload).not.toHaveBeenCalled();
  });
});
