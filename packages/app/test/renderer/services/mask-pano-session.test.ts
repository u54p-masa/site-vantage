// パノラマの 2D マスクのセッション(詳細設計 §73.21。単体試験仕様 test-unit/mask-7.yml の UT-9663〜UT-9670)と、区画の一覧の操作(§73.24.3。mask-8.yml の UT-9702)、統合の残りの直し(mask-8.yml の UT-9992・UT-9993)。
// MaskService の startPanoCreate・startPanoEdit・effectiveMasks2d と、MaskPanoSession の置き方・パノラマの移り・保存を、
// 本物の HideVolumeService(実物の SettingsService と NoticeService)と作り物の bridge・パノラマの表示の上で確かめる。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import type { Mask2dShape, Point2, Volume } from '../../../src/shared/be-core.ts';
import { DEFAULT_SETTINGS, type AppSettings, type SiteVantageBridge } from '../../../src/shared/bridge-api.ts';
import type { MaskProjectView } from '../../../src/shared/mask-api.ts';
import type { MaskPanoSave, MaskPanoView } from '../../../src/shared/mask-pano.ts';
import type { Box3 } from '../../../src/shared/node-box.ts';
import { err, ok, type Result } from '../../../src/shared/result.ts';
import type { ViewPano } from '../../../src/shared/viewer-api.ts';
import { HideVolumeService } from '../../../src/renderer/services/hide-volume.service.ts';
import { MASK_PANO_DRAFT_ID } from '../../../src/renderer/services/mask-pano-session.ts';
import { MaskService } from '../../../src/renderer/services/mask.service.ts';
import { NoticeService } from '../../../src/renderer/services/notice.service.ts';
import type { ViewKind } from '../../../src/renderer/services/pano-view.service.ts';
import { SettingsService, mergeSettings } from '../../../src/renderer/services/settings.service.ts';
import type { PanoMaskToolEvent } from '../../../src/renderer/view/pano-mask-tool.ts';

const SITE_BOX: Box3 = { min: [0, 0, -1], max: [50, 20, 16] };
const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};
const PATH = '/data/site.mask.json';
const PANO_1 = 1_000_001;
const PANO_2 = 1_000_002;
const viewPano = (imageId: number): ViewPano => ({ imageId, datasetId: 1, position: [0, 0, 1.6], quaternion: [1, 0, 0, 0], hidden: false, floorZ: null });

/** 名前の無いマスク(知らない項目あり)と、名前のあるマスク。 */
const UNNAMED: MaskPanoView = { id: 'p1', mask: { id: 'p1', 'x-note': { keep: 1 }, shape: { type: 'rect', latMin: -10, latMax: 10, lonMin: 0, lonMax: 20, 'x-shape': 2 }, panorama: { method: 'gaussian', 'x-p': 3 } }, imageId: PANO_1 };
const NAMED: MaskPanoView = { id: 'p2', mask: { id: 'p2', name: 'パノラマのマスク 2', shape: { type: 'polygon', points: [[0, 30], [0, 40], [10, 35]] }, panorama: { method: 'mosaic', strengthDeg: 2 } }, imageId: PANO_2 };
const ready = (masks2d: readonly MaskPanoView[], volumes: readonly Volume[] = []): MaskProjectView => ({ kind: 'ready', path: PATH, volumes, masks2d, migrated: false });

const click = (at: Point2, time: number, x = time, y = 0): PanoMaskToolEvent => ({ type: 'click', at, onFirst: false, time, x, y });

function harness() {
  let current: () => AppSettings = () => DEFAULT_SETTINGS;
  const settingsUpdate = vi.fn<SiteVantageBridge['settingsUpdate']>(async (p) => ok({ settings: mergeSettings(current(), p), saved: true }));
  const settings = new SettingsService({ settingsGet: vi.fn(), settingsUpdate });
  current = () => settings.settings();
  const hide = new HideVolumeService({
    settings,
    notices: new NoticeService(),
    bounds: () => SITE_BOX,
    busy: () => false,
    nameFor: (k) => `スペースクリア ${k}`,
    confirmRemoveMany: async () => true,
    beforeStart: () => undefined,
  });
  hide.follow({ instanceId: 'bundle:s', siteId: 1 });
  const loads: ((r: Result<MaskProjectView>) => void)[] = [];
  const saves: ((r: Result<null>) => void)[] = [];
  const maskLoad = vi.fn((_h: number) => new Promise<Result<MaskProjectView>>((r) => loads.push(r)));
  const maskSave = vi.fn((_h: number, _v: readonly Volume[], _m: readonly MaskPanoSave[]) => new Promise<Result<null>>((r) => saves.push(r)));
  const never = <T,>() => vi.fn(() => new Promise<T>(() => {}));
  const bridge = {
    maskLoad,
    maskSave,
    maskReset: never<Result<null>>(),
    maskTools: vi.fn(async () => ok({ ok: true })),
    maskExportPick: never(),
    maskExportStart: never(),
    maskExportAbort: never(),
    maskExportReveal: never(),
    maskExportOpen: never(),
  } as unknown as ConstructorParameters<typeof MaskService>[0]['bridge'];
  // パノラマの表示(PanoViewService の kind・current・open の代わり)。
  const kind = signal<ViewKind>('pano');
  const currentPano = signal<ViewPano | null>(viewPano(PANO_1));
  let openResult = true;
  const open = vi.fn(async (imageId: number, _opts?: { readonly target?: readonly [number, number, number] }) => {
    if (!openResult) return false;
    kind.set('pano');
    currentPano.set(viewPano(imageId));
    return true;
  });
  let n = 0;
  const confirmRemoveMany = vi.fn(async (_count: number) => true);
  const mask = new MaskService({
    bridge,
    hide,
    nameFor: (k) => `マスク ${k}`,
    confirmRemoveMany,
    confirmReset: async () => true,
    confirmOverwrite: async () => true,
    openInstance: async () => undefined,
    newId: () => `new-${++n}`,
    pano: { kind, current: currentPano, open, panos: signal([viewPano(PANO_1), viewPano(PANO_2)]) },
    panoText: (key, params) => (key === 'mask.pano.defaultName' ? `パノラマのマスク ${params?.['n'] ?? ''}` : key),
  });
  const openSite = async (view: MaskProjectView) => {
    mask.follow({ handle: 5, mask: true });
    loads.shift()!(ok(view));
    await flush();
  };
  /** パノラマを移る(app.config.ts の effect の代わりに panoMoved を呼ぶ)。null は点群の表示。 */
  const moveTo = (imageId: number | null) => {
    if (imageId === null) kind.set('cloud');
    else {
      kind.set('pano');
      currentPano.set(viewPano(imageId));
    }
    mask.panoMoved();
  };
  const answer = async (r: Result<null>) => {
    saves.shift()!(r);
    await flush();
  };
  return { mask, hide, kind, currentPano, open, maskSave, confirmRemoveMany, openSite, moveTo, answer, setOpenResult: (v: boolean) => (openResult = v) };
}

/** n 回目の保存で渡った 2D のマスクの列。 */
const savedPano = (h: ReturnType<typeof harness>, n = 0): readonly MaskPanoSave[] => h.maskSave.mock.calls[n]![2];

describe('UT-9663 startPanoCreate はパノラマの表示で canEdit が真のときだけ始め、その間はスペースクリアとマスクの 3D の「追加」が始まらない', () => {
  it('パノラマの表示でない・パノラマが無い・スペースクリアのセッションの間は偽', async () => {
    const h = harness();
    await h.openSite(ready([]));
    h.kind.set('cloud');
    expect(h.mask.startPanoCreate('rect')).toBe(false);
    h.kind.set('pano');
    h.currentPano.set(null);
    expect(h.mask.startPanoCreate('rect')).toBe(false);
    h.currentPano.set(viewPano(PANO_1));
    h.hide.startCreate(null);
    expect(h.mask.startPanoCreate('polygon')).toBe(false);
    expect(h.mask.panoSession()).toBeNull();
    h.hide.cancel();
    // マスクの 3D のセッションの間も偽。
    h.mask.startCreate(null);
    expect(h.mask.editing()).toBe(true);
    expect(h.mask.startPanoCreate('polygon')).toBe(false);
    h.hide.cancel();
    expect(h.hide.foreign()).toBeNull();
  });

  it('始めると hide.foreign にセッションが入り、canStart・canEdit が偽で、スペースクリアの追加とマスクの 3D の追加が始まらない', async () => {
    const h = harness();
    await h.openSite(ready([UNNAMED, NAMED]));
    expect(h.mask.startPanoCreate('rect')).toBe(true);
    const s = h.mask.panoSession()!;
    expect(h.hide.foreign()).toBe(s);
    expect(s.kind).toBe('create');
    expect(s.key).toBe('maskPano');
    expect(s.section).toBe('mask');
    expect(s.title()).toBe('mask.pano.titleCreate');
    expect(s.mode()).toBe('shape');
    expect(s.imageId()).toBeNull();
    expect(s.shape()).toBeNull();
    expect(s.draft()).toEqual({ kind: 'rect', phase: 'before' });
    // 名前: 名前の無いマスクの表示の名前(パノラマのマスク 1)と、名前のあるマスク(パノラマのマスク 2)を避ける。
    expect(s.name()).toBe('パノラマのマスク 3');
    expect(s.panorama()).toEqual({ method: 'gaussian', strengthDeg: 1, fillColor: '#808080' });
    expect(h.hide.canStart()).toBe(false);
    expect(h.mask.canEdit()).toBe(false);
    h.hide.startCreate(null);
    expect(h.hide.session()).toBeNull();
    h.mask.startCreate(null);
    expect(h.mask.editing()).toBe(false);
    expect(h.mask.startPanoCreate('polygon')).toBe(false);
    expect(h.mask.exportBlock()).toBe('editing');
    // スペースクリアの見せ方は替えない。
    expect(h.hide.editing()).toBe(false);
  });

  it('hide.cancel(計測の道具を選ぶ・× の契機)とサイトの切り替えでセッションが終わる', async () => {
    const h = harness();
    await h.openSite(ready([]));
    h.mask.startPanoCreate('rect');
    h.hide.cancel();
    expect(h.mask.panoSession()).toBeNull();
    expect(h.hide.foreign()).toBeNull();
    expect(h.mask.canEdit()).toBe(true);
    h.mask.startPanoCreate('rect');
    h.hide.follow({ instanceId: 'bundle:s', siteId: 2 });
    expect(h.mask.panoSession()).toBeNull();
    expect(h.hide.foreign()).toBeNull();
  });
});

describe('UT-9664 置き方: 1 つ目の点で描く先を決め、置いている途中にパノラマが替わると点を捨てて panoChanged、置いた後に替わると away が立ち形は残る', () => {
  it('矩形を 2 回のクリックで置く。Esc はセッションを閉じる', async () => {
    const h = harness();
    await h.openSite(ready([]));
    h.mask.startPanoCreate('rect');
    const s = h.mask.panoSession()!;
    s.input(click([0, 10], 0));
    expect(s.imageId()).toBe(PANO_1);
    expect(s.draft()).toEqual({ kind: 'rect', phase: 'corner', first: [0, 10] });
    // 幅の足りない 2 点目は受けず、知らせだけ。
    s.input(click([0.1, 10.1], 1000));
    expect(s.notice()).toBe('tooSmall');
    expect(s.shape()).toBeNull();
    s.input(click([5, 20], 2000));
    expect(s.shape()).toEqual({ type: 'rect', latMin: 0, latMax: 5, lonMin: 10, lonMax: 20 });
    expect(s.notice()).toBeNull();
    expect(s.mode()).toBe('shape');
    expect(s.saveBlock()).toBeNull();
    // 置いた後のクリックは受けない。
    s.input(click([30, 30], 3000));
    expect(s.shape()).toEqual({ type: 'rect', latMin: 0, latMax: 5, lonMin: 10, lonMax: 20 });

    h.mask.startPanoCreate('rect');
    h.hide.cancel();
    h.mask.startPanoCreate('polygon');
    const p = h.mask.panoSession()!;
    p.input(click([0, 0], 0));
    p.input({ type: 'key', code: 'Escape' });
    expect(h.mask.panoSession()).toBeNull();
    expect(h.hide.foreign()).toBeNull();
  });

  it('多角形の途中でパノラマを移ると点を捨てて置く前に戻り、移った先で描ける。Backspace で点が無くなると描く先も外す', async () => {
    const h = harness();
    await h.openSite(ready([]));
    h.mask.startPanoCreate('polygon');
    const s = h.mask.panoSession()!;
    s.input(click([0, 0], 0));
    s.input(click([0, 10], 1000));
    expect(s.imageId()).toBe(PANO_1);
    // 同じパノラマの知らせ(effect が改めて走る)では捨てない。
    h.mask.panoMoved();
    expect(s.draft()).toEqual({ kind: 'polygon', points: [[0, 0], [0, 10]] });
    h.moveTo(PANO_2);
    expect(s.draft()).toEqual({ kind: 'polygon', points: [] });
    expect(s.notice()).toBe('panoChanged');
    expect(s.imageId()).toBeNull();
    expect(h.mask.panoSession()).toBe(s);
    // 移った先で描ける(描く先は移った先)。
    s.input(click([0, 0], 5000));
    expect(s.imageId()).toBe(PANO_2);
    expect(s.notice()).toBeNull();
    s.input({ type: 'key', code: 'Backspace' });
    expect(s.draft()).toEqual({ kind: 'polygon', points: [] });
    expect(s.imageId()).toBeNull();
    // 点群の表示ではクリックを受けない。点群の表示へ戻ると点を捨てる。
    s.input(click([0, 0], 9000));
    h.moveTo(null);
    expect(s.draft()).toEqual({ kind: 'polygon', points: [] });
    expect(s.notice()).toBe('panoChanged');
    s.input(click([0, 0], 12000));
    expect(s.imageId()).toBeNull();
  });

  it('置いた後に別のパノラマへ移ると away が真で形は残り、戻ると偽。view は描く先を開く', async () => {
    const h = harness();
    await h.openSite(ready([]));
    h.mask.startPanoCreate('polygon');
    const s = h.mask.panoSession()!;
    for (const [i, at] of ([[0, 0], [0, 10], [10, 5]] as Point2[]).entries()) s.input(click(at, i * 1000, i * 50));
    s.input({ type: 'key', code: 'Enter' });
    const placed: Mask2dShape = { type: 'polygon', points: [[0, 0], [0, 10], [10, 5]] };
    expect(s.shape()).toEqual(placed);
    expect(s.away()).toBe(false);
    h.moveTo(PANO_2);
    expect(s.away()).toBe(true);
    expect(s.shape()).toEqual(placed);
    expect(s.imageId()).toBe(PANO_1);
    expect(s.notice()).toBeNull();
    h.moveTo(null);
    expect(s.away()).toBe(true);
    s.view();
    // 形の中心(緯度 10/3・経度 5)の向き。quaternion が単位なので、撮影位置から局所の方向へ 1 m の点を向く。
    const lat = (10 / 3) * (Math.PI / 180);
    const lon = 5 * (Math.PI / 180);
    const target = h.open.mock.calls[0]![1]!.target!;
    expect(target[0]).toBeCloseTo(Math.cos(lat) * Math.cos(lon));
    expect(target[1]).toBeCloseTo(Math.cos(lat) * Math.sin(lon));
    expect(target[2]).toBeCloseTo(1.6 + Math.sin(lat));
    expect(h.open.mock.calls[0]![0]).toBe(PANO_1);
    await flush();
    h.mask.panoMoved();
    expect(s.away()).toBe(false);
    // 題のダブルクリック(hide.viewSession)もよそのセッションの view に渡る。
    h.hide.viewSession();
    expect(h.open).toHaveBeenCalledTimes(2);
  });
});

describe('UT-9665 [保存]を押せない理由は 置く前・形の誤り・名前が空・名前が 100 文字を越える。読んだ形のままなら形を確かめない', () => {
  it('saveBlock', async () => {
    const h = harness();
    // 0.1° の矩形(bundle-editor の古い形。core の確かめは通るが SiteVantage の 0.2° を下回る)。
    const legacy: MaskPanoView = { id: 'old', mask: { id: 'old', name: '古い', shape: { type: 'rect', latMin: 0, latMax: 0.1, lonMin: 0, lonMax: 5 }, panorama: { method: 'fill' } }, imageId: PANO_1 };
    await h.openSite(ready([legacy]));
    h.mask.startPanoCreate('rect');
    const c = h.mask.panoSession()!;
    expect(c.saveBlock()).toBe('notPlaced');
    h.hide.cancel();
    expect(await h.mask.startPanoEdit('old')).toBe(true);
    const s = h.mask.panoSession()!;
    expect(s.kind).toBe('edit');
    expect(s.title()).toBe('mask.pano.titleEdit');
    expect(s.saveBlock()).toBeNull();
    s.setName('   ');
    expect(s.saveBlock()).toBe('nameEmpty');
    s.setName('あ'.repeat(101));
    expect(s.saveBlock()).toBe('nameTooLong');
    s.setName(` ${'あ'.repeat(100)} `);
    expect(s.saveBlock()).toBeNull();
    s.setShape({ type: 'rect', latMin: 0, latMax: 0.15, lonMin: 0, lonMax: 5 });
    expect(s.saveBlock()).toBe('invalid');
  });
});

describe('UT-9666 保存: 追加は名前・形・処理・描く先を末尾に足し、編集は変えた項目だけを読んだ値へ当てる(名前を触らなかった名前の無いマスクに name を書かず、知らない項目を残す)', () => {
  it('追加', async () => {
    const h = harness();
    await h.openSite(ready([UNNAMED]));
    h.mask.startPanoCreate('rect');
    const s = h.mask.panoSession()!;
    s.input(click([0, 10], 0));
    s.input(click([5, 20], 2000));
    s.setPanorama({ method: 'fill' });
    void s.save();
    await flush();
    expect(h.maskSave).toHaveBeenCalledTimes(1);
    const sent = savedPano(h);
    expect(sent[0]).toBe(UNNAMED);
    expect(sent[1]).toEqual({ id: 'new-1', imageId: PANO_1, mask: { id: 'new-1', name: 'パノラマのマスク 2', shape: { type: 'rect', latMin: 0, latMax: 5, lonMin: 10, lonMax: 20 }, panorama: { method: 'fill', strengthDeg: 1, fillColor: '#808080' } } });
    // 保存の応えを待つ間はセッションが残る。
    expect(h.mask.panoSession()).toBe(s);
    await h.answer(ok(null));
    expect(h.mask.panoSession()).toBeNull();
    expect(h.hide.foreign()).toBeNull();
    expect(h.mask.masks2d().map((m) => m.id)).toEqual(['p1', 'new-1']);
  });

  it('編集: 処理だけを替えると name を書かず、形と知らない項目は読んだ値のまま', async () => {
    const h = harness();
    await h.openSite(ready([UNNAMED, NAMED]));
    expect(await h.mask.startPanoEdit('p1')).toBe(true);
    const s = h.mask.panoSession()!;
    // 名前の欄は表示の名前、描く先は読んだパノラマ。
    expect(s.name()).toBe('パノラマのマスク 1');
    expect(s.imageId()).toBe(PANO_1);
    expect(s.shape()).toBe(UNNAMED.mask.shape);
    s.setPanorama({ strengthDeg: 2.5 });
    void s.save();
    await flush();
    const sent = savedPano(h);
    expect(sent[1]).toBe(NAMED);
    expect(sent[0]).toEqual({ id: 'p1', imageId: PANO_1, mask: { id: 'p1', 'x-note': { keep: 1 }, shape: UNNAMED.mask.shape, panorama: { method: 'gaussian', 'x-p': 3, strengthDeg: 2.5 } } });
    expect('name' in sent[0]!.mask).toBe(false);
    expect(sent[0]!.mask.shape).toBe(UNNAMED.mask.shape);
    await h.answer(ok(null));
    expect(h.mask.panoSession()).toBeNull();
  });

  it('編集: 名前と形を替えると両方を当て、処理は読んだ値のまま', async () => {
    const h = harness();
    await h.openSite(ready([UNNAMED, NAMED]));
    await h.mask.startPanoEdit('p2');
    const s = h.mask.panoSession()!;
    expect(s.name()).toBe('パノラマのマスク 2');
    s.setName('  窓の外 ');
    s.setShape({ type: 'polygon', points: [[0, 30], [0, 45], [10, 35]] });
    void s.save();
    await flush();
    expect(savedPano(h)[1]).toEqual({ id: 'p2', imageId: PANO_2, mask: { id: 'p2', name: '窓の外', shape: { type: 'polygon', points: [[0, 30], [0, 45], [10, 35]] }, panorama: NAMED.mask.panorama } });
    expect(savedPano(h)[1]!.mask.panorama).toBe(NAMED.mask.panorama);
  });
});

describe('UT-9667 保存の失敗は notice を saveFailed にしてセッションを続け、もう一度保存できる。応えを待つ間の 2 度目の保存は捨てる', () => {
  it('失敗 → 再保存', async () => {
    const h = harness();
    await h.openSite(ready([UNNAMED]));
    await h.mask.startPanoEdit('p1');
    const s = h.mask.panoSession()!;
    s.setName('受付');
    void s.save();
    void s.save();
    await flush();
    expect(h.maskSave).toHaveBeenCalledTimes(1);
    await h.answer(err('invalidArgument'));
    expect(h.mask.panoSession()).toBe(s);
    expect(h.hide.foreign()).toBe(s);
    expect(s.notice()).toBe('saveFailed');
    expect(h.mask.masks2d()).toEqual([UNNAMED]);
    void s.save();
    await flush();
    expect(h.maskSave).toHaveBeenCalledTimes(2);
    await h.answer(ok(null));
    expect(h.mask.panoSession()).toBeNull();
    expect(h.mask.masks2d()[0]!.mask.name).toBe('受付');
  });

  it('編集の対象が読み直しで消えていれば保存せず saveFailed', async () => {
    const h = harness();
    await h.openSite(ready([UNNAMED]));
    await h.mask.startPanoEdit('p1');
    const s = h.mask.panoSession()!;
    s.setName('受付');
    // 読み直しの代わりに、保存した列から消す(別の書き込みで消えた)。
    void h.mask.savePano([]);
    await flush();
    await h.answer(ok(null));
    await s.save();
    expect(h.maskSave).toHaveBeenCalledTimes(1);
    expect(s.notice()).toBe('saveFailed');
    expect(h.mask.panoSession()).toBe(s);
  });
});

describe('UT-9668 effectiveMasks2d は保存した値にセッションの途中の形を当てる(追加は MASK_PANO_DRAFT_ID で足す)。セッションが無ければ masks2d と同じ参照', () => {
  it('追加・編集', async () => {
    const h = harness();
    await h.openSite(ready([UNNAMED]));
    expect(h.mask.effectiveMasks2d()).toBe(h.mask.masks2d());
    h.mask.startPanoCreate('rect');
    const s = h.mask.panoSession()!;
    // 置く前は足さない。
    expect(h.mask.effectiveMasks2d()).toEqual([UNNAMED]);
    s.input(click([0, 10], 0));
    s.input(click([5, 20], 2000));
    const eff = h.mask.effectiveMasks2d();
    expect(eff).toHaveLength(2);
    expect(eff[1]).toEqual({ id: MASK_PANO_DRAFT_ID, imageId: PANO_1, mask: { id: MASK_PANO_DRAFT_ID, shape: { type: 'rect', latMin: 0, latMax: 5, lonMin: 10, lonMax: 20 }, panorama: { method: 'gaussian', strengthDeg: 1, fillColor: '#808080' } } });
    h.hide.cancel();
    expect(h.mask.effectiveMasks2d()).toBe(h.mask.masks2d());
    await h.mask.startPanoEdit('p1');
    const e = h.mask.panoSession()!;
    e.setShape({ type: 'rect', latMin: -10, latMax: 10, lonMin: 0, lonMax: 30 });
    e.setPanorama({ method: 'fill' });
    const edited = h.mask.effectiveMasks2d()[0]!;
    expect(edited.id).toBe('p1');
    expect(edited.mask.shape).toEqual({ type: 'rect', latMin: -10, latMax: 10, lonMin: 0, lonMax: 30 });
    expect(edited.mask.panorama.method).toBe('fill');
    expect(edited.mask['x-note']).toEqual({ keep: 1 });
  });
});

describe('UT-9669 startPanoEdit は描く先のパノラマへ移ってから始め、開けない・見つからない・始められなければ偽', () => {
  it('移る・今のパノラマ・開けない・見つからない', async () => {
    const h = harness();
    const lost: MaskPanoView = { ...NAMED, id: 'lost', mask: { ...NAMED.mask, id: 'lost' }, imageId: null };
    await h.openSite(ready([UNNAMED, NAMED, lost]));
    // 今のパノラマなら開き直さない。
    expect(await h.mask.startPanoEdit('p1')).toBe(true);
    expect(h.open).not.toHaveBeenCalled();
    h.hide.cancel();
    // 別のパノラマなら開いてから始める。
    expect(await h.mask.startPanoEdit('p2')).toBe(true);
    expect(h.open).toHaveBeenCalledWith(PANO_2, expect.anything());
    expect(h.mask.panoSession()!.away()).toBe(false);
    h.hide.cancel();
    h.setOpenResult(false);
    expect(await h.mask.startPanoEdit('p1')).toBe(false);
    expect(h.mask.panoSession()).toBeNull();
    h.setOpenResult(true);
    expect(await h.mask.startPanoEdit('lost')).toBe(false);
    expect(await h.mask.startPanoEdit('none')).toBe(false);
    // スペースクリアのセッションの間は偽。
    h.hide.startCreate(null);
    expect(await h.mask.startPanoEdit('p1')).toBe(false);
    expect(h.hide.foreign()).toBeNull();
  });
});

describe('UT-9670 形状編集: 選んだ頂点の削除(3 点より少なくしない)・領域をポリゴンにする・モード', () => {
  it('removeSelected・toPolygon・setMode', async () => {
    const h = harness();
    await h.openSite(ready([UNNAMED, NAMED]));
    await h.mask.startPanoEdit('p2');
    const s = h.mask.panoSession()!;
    s.selectVertex(1);
    s.removeSelected();
    expect(s.notice()).toBe('tooFew');
    expect(s.shape()).toBe(NAMED.mask.shape);
    s.setMode('move');
    expect(s.mode()).toBe('move');
    s.setMode('attributes');
    expect(s.mode()).toBe('attributes');
    h.hide.cancel();
    await h.mask.startPanoEdit('p1');
    const r = h.mask.panoSession()!;
    r.toPolygon();
    expect(r.shape()).toEqual({ type: 'polygon', points: [[-10, 0], [-10, 20], [10, 20], [10, 0]] });
    r.selectVertex(0);
    r.removeSelected();
    expect(r.shape()).toEqual({ type: 'polygon', points: [[-10, 20], [10, 20], [10, 0]] });
    expect(r.selected()).toBeNull();
    // 置く前はモードを替えない。
    h.hide.cancel();
    h.mask.startPanoCreate('rect');
    h.mask.panoSession()!.setMode('move');
    expect(h.mask.panoSession()!.mode()).toBe('shape');
  });
});

describe('UT-9705 形状編集: 頂点を除いた形が自己交差になるなら除かず、知らせを出して形と選んだ頂点をそのままにする', () => {
  it('凹んだ多角形の頂点の削除', async () => {
    const CONCAVE: MaskPanoView = { id: 'p3', mask: { id: 'p3', shape: { type: 'polygon', points: [[0, 0], [0, 10], [10, 10], [1, 5], [10, 0]] }, panorama: { method: 'gaussian' } }, imageId: PANO_1 };
    const h = harness();
    await h.openSite(ready([CONCAVE]));
    await h.mask.startPanoEdit('p3');
    const s = h.mask.panoSession()!;
    s.selectVertex(0);
    s.removeSelected();
    expect(s.notice()).toBe('selfIntersect');
    expect(s.shape()).toBe(CONCAVE.mask.shape);
    expect(s.selected()).toBe(0);
    // 交差しない頂点は除ける。
    s.selectVertex(2);
    s.removeSelected();
    expect(s.notice()).toBeNull();
    expect(s.shape()).toEqual({ type: 'polygon', points: [[0, 0], [0, 10], [1, 5], [10, 0]] });
    expect(s.selected()).toBeNull();
  });
});

describe('UT-9674 パノラマのプレビューは MaskService.effectiveMasks2d(保存した値 + セッションの途中の形)から今のパノラマの分を添える', () => {
  it('原文', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const src = readFileSync(join(process.cwd(), 'src/renderer/services/mask-preview.service.ts'), 'utf8');
    expect(src).toContain('masks2d: deps.mask.effectiveMasks2d(),');
    expect(src).not.toContain('deps.mask.masks2d()');
  });
});

/** 3D の区画(まとめての削除で 2D のマスクと一緒に消す)。 */
const VOL = (id: string): Volume => ({ id, name: id, shape: { type: 'rect', center: [1, 2], width: 2, depth: 1, rotationDeg: 0 }, zBottom: 0, zTop: 2, panorama: { method: 'gaussian' }, pointCloud: { method: 'cut' } });

describe('UT-9702 区画の一覧の操作はパノラマのマスクにも効く: まとめての削除は 3D の区画と合わせた数で確かめ 1 回の保存で消す。輪郭・ホバーはパノラマのマスクの id を受ける。viewPano は描いたパノラマへ移り形の中心を向く(詳細設計 §73.24.3)', () => {
  it('removeMany: 両方を合わせた数で確かめ、1 回の maskSave で両方から消す。直しているパノラマのマスクは外す', async () => {
    const h = harness();
    await h.openSite(ready([UNNAMED, NAMED], [VOL('v1'), VOL('v2')]));
    const removing = h.mask.removeMany(['v1', 'p2', 'gone']);
    await flush();
    expect(h.confirmRemoveMany).toHaveBeenCalledWith(2);
    expect(h.maskSave).toHaveBeenCalledTimes(1);
    expect(h.maskSave.mock.calls[0]![1].map((v) => v.id)).toEqual(['v2']);
    // 残す 2D のマスクは読んだ値のまま(知らない項目も残す)。
    expect(savedPano(h)).toEqual([UNNAMED]);
    await h.answer(ok(null));
    expect(await removing).toBe(true);
    expect(h.mask.volumes().map((v) => v.id)).toEqual(['v2']);
    expect(h.mask.masks2d().map((m) => m.id)).toEqual(['p1']);
    // 2D のマスクだけを消すときも 1 回で書き、3D の区画はそのまま。
    const only = h.mask.removeMany(['p1']);
    await flush();
    expect(h.confirmRemoveMany).toHaveBeenLastCalledWith(1);
    expect(h.maskSave.mock.calls[1]![1].map((v) => v.id)).toEqual(['v2']);
    expect(savedPano(h, 1)).toEqual([]);
    await h.answer(ok(null));
    expect(await only).toBe(true);
  });

  it('removeMany: 直しているパノラマのマスクは数えず消さない(それだけなら確かめを出さない)', async () => {
    const h = harness();
    await h.openSite(ready([UNNAMED, NAMED]));
    expect(await h.mask.startPanoEdit('p1')).toBe(true);
    expect(await h.mask.removeMany(['p1'])).toBe(false);
    expect(h.confirmRemoveMany).not.toHaveBeenCalled();
    const removing = h.mask.removeMany(['p1', 'p2']);
    await flush();
    expect(h.confirmRemoveMany).toHaveBeenCalledWith(1);
    expect(savedPano(h).map((m) => m.id)).toEqual(['p1']);
    await h.answer(ok(null));
    expect(await removing).toBe(true);
  });

  it('setOutlined・setOutlinedMany・setHover はパノラマのマスクの id を受け、読み込んだ直後は輪郭を出さない。消したマスクの輪郭とホバーは外す', async () => {
    const h = harness();
    await h.openSite(ready([UNNAMED, NAMED], [VOL('v1')]));
    // 既定は新しく読んだ区画と同じ(出さない)。
    expect([...h.mask.outlined()]).toEqual([]);
    h.mask.setOutlined('p1', true);
    expect([...h.mask.outlined()]).toEqual(['p1']);
    h.mask.setOutlinedMany(['v1', 'p2', 'gone'], true);
    expect([...h.mask.outlined()].sort()).toEqual(['p1', 'p2', 'v1']);
    h.mask.setOutlinedMany(['p1', 'p2'], false);
    expect([...h.mask.outlined()]).toEqual(['v1']);
    h.mask.setOutlined('gone', true);
    expect([...h.mask.outlined()]).toEqual(['v1']);
    h.mask.setHover('p2');
    expect(h.mask.hoverId()).toBe('p2');
    h.mask.setHover('gone');
    expect(h.mask.hoverId()).toBeNull();
    h.mask.setOutlined('p2', true);
    h.mask.setHover('p2');
    // 消したマスクの輪郭とホバーは外し、残る区画の輪郭は残す。
    const removing = h.mask.removeMany(['p2']);
    await flush();
    await h.answer(ok(null));
    expect(await removing).toBe(true);
    expect([...h.mask.outlined()]).toEqual(['v1']);
    expect(h.mask.hoverId()).toBeNull();
    // 3D の区画の保存(区画だけの削除)でも、パノラマのマスクの輪郭は残す。
    h.mask.setOutlined('p1', true);
    const vol = h.mask.removeMany(['v1']);
    await flush();
    await h.answer(ok(null));
    expect(await vol).toBe(true);
    expect([...h.mask.outlined()]).toEqual(['p1']);
  });

  it('viewPano: 描いたパノラマを形の中心の向き(target)で開く。見つからない・開けないなら偽', async () => {
    const h = harness();
    const lost: MaskPanoView = { ...NAMED, id: 'lost', mask: { ...NAMED.mask, id: 'lost' }, imageId: null };
    await h.openSite(ready([UNNAMED, NAMED, lost]));
    h.kind.set('cloud');
    expect(await h.mask.viewPano('p2')).toBe(true);
    // 中心 (lat 10/3, lon 35) を、四元数が単位の地点の位置から向く(latLonTarget と同じ点)。
    const opts = h.open.mock.calls[0]![1] as { target: readonly [number, number, number] };
    const { latLonTarget } = await import('../../../src/renderer/view/pano-mask-project.ts');
    expect(h.open).toHaveBeenCalledWith(PANO_2, { target: latLonTarget(viewPano(PANO_2), [10 / 3, 35]) });
    expect(opts.target.every(Number.isFinite)).toBe(true);
    // 今のパノラマでも向きを替える(開き直す)。
    expect(await h.mask.viewPano('p2')).toBe(true);
    expect(h.open).toHaveBeenCalledTimes(2);
    expect(await h.mask.viewPano('lost')).toBe(false);
    expect(await h.mask.viewPano('none')).toBe(false);
    expect(h.open).toHaveBeenCalledTimes(2);
    h.setOpenResult(false);
    expect(await h.mask.viewPano('p1')).toBe(false);
  });
});

describe('UT-9992 名前の欄は前後の空白を除いて比べる(空白だけを足しても名前を書かない)。別のパノラマのクリックが移りの知らせより先に届いても「パノラマを移った」を出したままにする', () => {
  it('名前の無いマスクの表示の名前の後ろに空白を足しても name を書かない。名前のあるマスクも同じ', async () => {
    const h = harness();
    await h.openSite(ready([UNNAMED, NAMED]));
    await h.mask.startPanoEdit('p1');
    const s = h.mask.panoSession()!;
    s.setName(`${s.name()}  `);
    s.setPanorama({ strengthDeg: 2 });
    void s.save();
    await flush();
    expect('name' in savedPano(h)[0]!.mask).toBe(false);
    await h.answer(ok(null));
    await h.mask.startPanoEdit('p2');
    const t = h.mask.panoSession()!;
    t.setName(` ${t.name()}`);
    t.setPanorama({ strengthDeg: 3 });
    void t.save();
    await flush();
    expect(savedPano(h, 1)[1]!.mask.name).toBe('パノラマのマスク 2');
    expect(savedPano(h, 1)[1]!.mask).toEqual({ ...NAMED.mask, panorama: { ...NAMED.mask.panorama, strengthDeg: 3 } });
  });

  it('置いている途中で別のパノラマをクリックした(移りの effect より先に届いた)ときも、点を捨てて新しい 1 点目を置き、知らせは panoChanged のまま', async () => {
    const h = harness();
    await h.openSite(ready([]));
    h.mask.startPanoCreate('polygon');
    const s = h.mask.panoSession()!;
    s.input(click([0, 0], 0));
    s.input(click([0, 10], 1000));
    // effect の前: 表示だけが替わっている。
    h.currentPano.set(viewPano(PANO_2));
    s.input(click([5, 5], 5000));
    expect(s.draft()).toEqual({ kind: 'polygon', points: [[5, 5]] });
    expect(s.imageId()).toBe(PANO_2);
    expect(s.notice()).toBe('panoChanged');
    // 遅れて届いた effect は何もしない(描く先は今のパノラマ)。
    h.mask.panoMoved();
    expect(s.notice()).toBe('panoChanged');
    // 次の点で知らせを下ろす(effect が先に届いたときと同じ)。
    s.input(click([5, 15], 7000));
    expect(s.notice()).toBeNull();
  });
});

describe('UT-9993 2D のマスクの保存とまとめての削除は、どちらも savePano を通り、書き始めるときの列から作る(削除の書き込みの途中で[保存]を押しても消したマスクが戻らない)', () => {
  it('削除の書き込みを待つ間にセッションを保存すると、2 回目の書き込みは消した後の列に直したマスクを当てる', async () => {
    const h = harness();
    await h.openSite(ready([UNNAMED, NAMED]));
    expect(await h.mask.startPanoEdit('p1')).toBe(true);
    const s = h.mask.panoSession()!;
    s.setName('受付');
    const removing = h.mask.removeMany(['p2']);
    await flush();
    expect(h.maskSave).toHaveBeenCalledTimes(1);
    void s.save();
    await flush();
    await h.answer(ok(null));
    expect(await removing).toBe(true);
    expect(h.maskSave).toHaveBeenCalledTimes(2);
    expect(savedPano(h, 1).map((m) => m.id)).toEqual(['p1']);
    expect(savedPano(h, 1)[0]!.mask.name).toBe('受付');
    await h.answer(ok(null));
    expect(h.mask.masks2d().map((m) => m.id)).toEqual(['p1']);
    expect(h.mask.panoSession()).toBeNull();
  });

  it('savePano は列を作る関数と区画を作る関数を受け、書き始めるときの値から作る。関数が null を返せば書かずに偽で saveFailed', async () => {
    const h = harness();
    await h.openSite(ready([UNNAMED, NAMED], [VOL('v1'), VOL('v2')]));
    const first = h.mask.savePano((list) => list.filter((m) => m.id !== 'p1'));
    const second = h.mask.savePano((list) => list, (vols) => vols.filter((v) => v.id !== 'v1'));
    await flush();
    await h.answer(ok(null));
    await h.answer(ok(null));
    expect(await first).toBe(true);
    expect(await second).toBe(true);
    expect(savedPano(h, 1).map((m) => m.id)).toEqual(['p2']);
    expect(h.maskSave.mock.calls[1]![1].map((v) => v.id)).toEqual(['v2']);
    expect(await h.mask.savePano(() => null)).toBe(false);
    expect(h.maskSave).toHaveBeenCalledTimes(2);
    expect(h.mask.notice()).toEqual({ kind: 'saveFailed', reason: 'other' });
  });

  it('removeMany は #write を直に呼ばず savePano を通る(原文)', () => {
    const src = readFileSync(join(process.cwd(), 'src/renderer/services/mask.service.ts'), 'utf8');
    const body = /async removeMany\([\s\S]*?\n  \}\n/.exec(src)![0];
    expect(body).toContain('this.savePano(');
    expect(body).not.toContain('this.#write(');
  });
});
