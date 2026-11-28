// renderer/app/map-panel.ts の複数の階の配線(詳細設計 §4.62・§5.46。test-unit/app-floor-names.yml の UT-1329〜UT-1332)と、
// 回転の操作(詳細設計 §4.64・§5.48。test-unit/app-map-rotate.yml の UT-1708〜UT-1710)。
// MapPanel を root の範囲の環境の Injector で作り(テンプレートは描かない)、canvas と ResizeObserver の偽物をつないで afterNextRender を流す。
// FloorService・NavigationService は実物。MapRenderer は描く値を受ける口だけを見て、アニメーションフレームは流さない。
import '@angular/compiler';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ApplicationRef, inject, signal } from '@angular/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MapPanel } from '../../../src/renderer/app/map-panel.ts';
import { MapModel } from '../../../src/renderer/map/map-model.ts';
import { MapRenderer, type MapDrawState } from '../../../src/renderer/map/map-renderer.ts';
import { chooseLevel, visibleTargets } from '../../../src/renderer/map/site-map-plan.ts';
import { SiteMapLayer, type SiteMapLayerDeps, type SiteMapWant } from '../../../src/renderer/map/site-map-layer.ts';
import { BundleSession } from '../../../src/renderer/services/bundle-session.service.ts';
import { CloudSettings } from '../../../src/renderer/services/cloud-settings.service.ts';
import { CloudViewService } from '../../../src/renderer/services/cloud-view.service.ts';
import { DatasetStyleService } from '../../../src/renderer/services/dataset-style.service.ts';
import { EditStore } from '../../../src/renderer/services/edit-store.service.ts';
import { ViewBackgroundService } from '../../../src/renderer/services/view-background.service.ts';
import { TopViewColorService } from '../../../src/renderer/services/top-view-color.service.ts';
import { FloorService } from '../../../src/renderer/services/floor.service.ts';
import { I18nService } from '../../../src/renderer/services/i18n.service.ts';
import { NavigationService } from '../../../src/renderer/services/navigation.service.ts';
import { ReaderRequestError } from '../../../src/renderer/services/reader-client.service.ts';
import type { Vec3 } from '../../../src/shared/pano-geometry.ts';
import { parseQuadtree, type SiteMapInfo } from '../../../src/shared/site-map.ts';
import type { BundleSummary, SummaryDataset, SummaryFloor, SummaryPanorama } from '../../../src/shared/summary.ts';
import { horizontal } from '../edit/vertical-fixtures.ts';
import { v0 } from '../edit/fixtures.ts';
import { world } from './component-world.ts';

const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await new Promise<void>((resolve) => setTimeout(resolve, 0));
};

const info = (tileSize: number): SiteMapInfo => ({ offset: [0, 0], orientation: 0, pixelSize: 0.01, depth: 2, quadtree: '610', tileSize, tileSizePx: 256, floorId: '1', nodeCount: 4 });
const floor = (name: string, zMin: number, zMax: number, siteMap: SiteMapInfo | null = null): SummaryFloor => ({ id: name, name, building: null, zMin, zMax, polygon: [], siteMap });
const pano = (key: string, floorIndex: number | null, x: number, y = 0): SummaryPanorama => {
  const position: Vec3 = [x, y, 0];
  return { key, dataset: 0, index: 0, name: key, position, quaternion: [1, 0, 0, 0], footprint: position, hidden: false, hasNvr: true, floor: floorIndex };
};
const dataset = (position: number, mapFloor: number | null): SummaryDataset => ({ position, folder: `d${position}`, displayName: `d${position}`, panoramaFormat: 'equirect', rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [0, 0, 0], points: null, hasMap: true, mapFloor });
const summaryOf = (floors: SummaryFloor[], panoramas: SummaryPanorama[], datasets: SummaryDataset[] = []): BundleSummary => ({
  bundle: { path: '/s.bundle', fileName: 's.bundle', size: 1, serial: '1', siteName: '', kind: 'bundle' },
  datasets,
  panoramas,
  floors,
  warnings: [],
});

/** SiteMapLayer に渡した依存(MapPanel の #onGiveUp を階を選んで呼ぶ口)。 */
const layers = vi.hoisted(() => ({ deps: [] as unknown[] }));
vi.mock('../../../src/renderer/map/site-map-layer.ts', async (original) => {
  const m = await original<typeof import('../../../src/renderer/map/site-map-layer.ts')>();
  class Recording extends m.SiteMapLayer {
    constructor(deps: SiteMapLayerDeps, limit?: number) {
      super(deps, limit);
      layers.deps.push(deps);
    }
  }
  return { ...m, SiteMapLayer: Recording };
});

interface Req {
  readonly op: string;
  readonly args: { readonly dataset?: number; readonly floor?: number; readonly nodes?: readonly number[] };
  resolve(value: unknown): void;
  reject(error: unknown): void;
}

async function make(first: BundleSummary, options: { current?: string | null; volumes?: readonly ReturnType<typeof horizontal>[] } = {}) {
  const canvas = Object.assign(new EventTarget(), {
    clientWidth: 200,
    clientHeight: 200,
    width: 200,
    height: 200,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 200 }),
    setPointerCapture: () => undefined,
    style: { cursor: '' },
    getContext: () => null,
  });
  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      readonly #callback: () => void;
      constructor(callback: () => void) {
        this.#callback = callback;
      }
      observe(): void {
        this.#callback();
      }
      disconnect(): void {}
    },
  );
  vi.stubGlobal('createImageBitmap', async () => ({ width: 2, height: 2, close: () => undefined }));
  const reqs: Req[] = [];
  const client = {
    request: (op: string, args: Req['args']) => new Promise((resolve, reject) => void reqs.push({ op, args, resolve, reject })),
  };
  const summary = signal<BundleSummary | null>(first);
  const session = { summary, client: signal(client), addWarning: () => undefined };
  const nav = new NavigationService();
  nav.current.set(options.current ?? null);
  nav.lastPano.set(options.current ?? null);
  const floors = new FloorService({ summary, nav });
  const style: Pick<DatasetStyleService, 'colors' | 'numbered'> = { colors: signal(new Map()), numbered: signal(new Set()) };
  const background = new ViewBackgroundService({ storage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined } });
  const edit: Pick<EditStore, 'value' | 'selection' | 'drag'> = {
    value: signal({ ...v0(), volumes: options.volumes ?? [] }) as unknown as EditStore['value'],
    selection: signal(null),
    drag: signal(null),
  };
  const fit = vi.spyOn(MapModel.prototype, 'fit');
  const ensure = vi.spyOn(MapModel.prototype, 'ensureVisible');
  const setFloors = vi.spyOn(MapModel.prototype, 'setDisplayFloors');
  const setBounds = vi.spyOn(MapModel.prototype, 'setSiteMapBounds');
  const want = vi.spyOn(SiteMapLayer.prototype, 'want');
  const request = vi.spyOn(MapRenderer.prototype, 'request');
  const cloudSettings = new CloudSettings();
  let app!: ApplicationRef;
  layers.deps.length = 0;
  const panel = world(v0()).create(
    () => {
      app = inject(ApplicationRef);
      return new MapPanel();
    },
    [
      { provide: BundleSession, useValue: session },
      { provide: NavigationService, useValue: nav },
      { provide: CloudViewService, useValue: new CloudViewService() },
      { provide: CloudSettings, useValue: cloudSettings },
      { provide: FloorService, useValue: floors },
      { provide: DatasetStyleService, useValue: style },
      { provide: ViewBackgroundService, useValue: background },
      { provide: TopViewColorService, useValue: new TopViewColorService({ storage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined } }) },
      { provide: EditStore, useValue: edit },
      { provide: I18nService, useValue: { t: (key: string) => key } },
    ],
  );
  (panel as unknown as { canvasRef: () => { nativeElement: unknown } }).canvasRef = () => ({ nativeElement: canvas });
  app.tick();
  await settle();
  return {
    panel,
    background,
    canvas,
    edit,
    reqs,
    summary,
    nav,
    floors,
    fit,
    ensure,
    setFloors,
    setBounds,
    want,
    model: () => fit.mock.contexts[0] as MapModel,
    deps: () => layers.deps[0] as SiteMapLayerDeps,
    /** 最後の描き直しの描く値。 */
    state: (): MapDrawState => (request.mock.lastCall![1] as () => MapDrawState)(),
    wheel(deltaY: number) {
      canvas.dispatchEvent(Object.assign(new Event('wheel', { cancelable: true }), { clientX: 100, clientY: 100, deltaY }));
    },
  };
}

afterEach(async () => {
  await settle();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const assets = { png: new Uint8Array([1]), resolution: 1, origin: [0, 0, 0] };

describe('UT-1329 MapPanel が範囲を全部が入る大きさに取り直すのは、要約が替わる・表示中の階名が変わる・占有図の画像が届くときだけ', () => {
  const FLOORS = () => [floor('1F', 0, 3, info(8)), floor('1F', 0.5, 4), floor('2F', 3, 6, null), floor('3F', 6, 9)];
  const PANOS = () => [pano('a', 0, 0), pano('b', 1, 10), pano('far', 1, 1000, 1000), pano('c', 2, 20), pano('d', 3, 30)];

  it('UT-1329 a〜h', async () => {
    const h = await make(summaryOf(FLOORS(), PANOS(), [dataset(0, 2)]), { current: 'a' });
    h.floors.select(null);
    await settle();
    const expectFit = async (act: () => void, n: number): Promise<void> => {
      const before = h.fit.mock.calls.length;
      act();
      await settle();
      expect(h.fit.mock.calls.length - before).toBe(n);
    };
    const floorsArray = h.model().displayFloors;
    const setBefore = h.setFloors.mock.calls.length;
    // a. 別の建物の同じ名の階の、画面の中の地点へ
    await expectFit(() => h.nav.current.set('b'), 0);
    expect(h.ensure.mock.results.at(-1)!.value).toBe(false);
    // g. 倍率を変える(続く b のために画面を狭くする)
    await expectFit(() => h.wheel(-3000), 0);
    // b. 同じ名の階の、画面の外の地点へ
    await expectFit(() => h.nav.current.set('far'), 0);
    expect(h.ensure.mock.results.at(-1)!.value).toBe(true);
    expect(h.setFloors.mock.calls.length).toBe(setBefore);
    expect(h.model().displayFloors).toBe(floorsArray);
    // f. タイルが届く
    const tiles = h.reqs.findLast((r) => r.op === 'siteMapTiles')!;
    await expectFit(() => tiles.resolve(tiles.args.nodes!.map((node) => ({ node, png: new Uint8Array([1]) }))), 0);
    // c. 別の名の階の地点へ
    await expectFit(() => h.nav.current.set('c'), 1);
    // d. select で階名を替える
    await expectFit(() => h.floors.select('3F'), 1);
    // e. 占有図の画像が届く
    const map = h.reqs.findLast((r) => r.op === 'mapAssets')!;
    await expectFit(() => map.resolve(assets), 1);
    // h. 新しい要約を受ける
    await expectFit(() => h.summary.set(summaryOf(FLOORS(), PANOS())), 1);
  });
});

describe('UT-1330 MapPanel は描き直しのたびにサイト地図の階ごとに段と対象を決めて want に渡し、タイルの大きさの違う階は段が別になる', () => {
  it('UT-1330 a・b', async () => {
    // 表示中の階 A1(tile_size 8)・B1(tile_size 16)・C(siteMap なし)。同じ階名で、地点は 3 階とも近い所に置く。
    const [i8, i16] = [info(8), info(16)];
    const floors = [floor('1F', 0, 3, i8), floor('1F', 3, 6, i16), floor('1F', 6, 9), floor('2F', 9, 12)];
    const panos = [pano('a', 0, 0), pano('b', 1, 1), pano('c', 2, 2), pano('d', 3, 3)];
    const h = await make(summaryOf(floors, panos), { current: 'a' });
    const quad = parseQuadtree('610', 2)!;
    const m = h.model();
    // 1 px が 0.02 m の倍率にする(tile_size 8 は段 1、16 は段 2)。
    m.scale = 50;
    h.wheel(0);
    const wants = h.want.mock.lastCall![0] as readonly SiteMapWant[];
    expect(wants.map((w) => w.floor)).toEqual([0, 1]);
    const levels = [chooseLevel(i8, m.scale), chooseLevel(i16, m.scale)];
    expect(levels[1]! - levels[0]!).toBe(1);
    expect(new Set(wants[0]!.nodes)).toEqual(new Set(visibleTargets(i8, quad, levels[0]!, m.screenCorners())));
    expect(new Set(wants[1]!.nodes)).toEqual(new Set(visibleTargets(i16, quad, levels[1]!, m.screenCorners())));
    // b. 表示中の階を siteMap の無い階だけにする
    h.floors.select('2F');
    await settle();
    expect(h.want.mock.lastCall![0]).toEqual([]);
    // 描く値の floorLayers は表示中の階の順で、サイト地図を出さない階は null。
    expect(h.state().floorLayers).toEqual([{ floor: 3, siteTiles: null }]);
  });
});

describe('UT-1331 サイト地図を諦めた階はその階の占有図だけを求め、表示中の階なら範囲を取り直し、同じ名のほかの階の素材は変えない', () => {
  it('UT-1331 a・b', async () => {
    const floors = [floor('1F', 0, 3, info(8)), floor('1F', 3, 6, info(8)), floor('2F', 6, 9, info(8))];
    const h = await make(summaryOf(floors, [pano('a', 0, 0), pano('b', 1, 1), pano('c', 2, 2)], [dataset(0, 0), dataset(1, 1), dataset(2, 2)]), { current: 'a' });
    expect(h.reqs.filter((r) => r.op === 'mapAssets')).toEqual([]);
    const tiles = h.reqs.findLast((r) => r.op === 'siteMapTiles' && r.args.floor === 0)!;
    tiles.reject(new ReaderRequestError({ code: 'NVR_HASH', params: { entry: 'x' } }));
    await settle();
    // a. D0 だけを求め、B1 の範囲だけを渡す
    expect(new Set(h.reqs.filter((r) => r.op === 'mapAssets').map((r) => r.args.dataset))).toEqual(new Set([0]));
    const bounds = h.setBounds.mock.lastCall![0];
    expect([...bounds.keys()]).toEqual([1]);
    expect(h.model().usesSiteMap(1)).toBe(true);
    // 2. 占有図の画像が届くと fit を 1 回
    const fits = h.fit.mock.calls.length;
    h.reqs.findLast((r) => r.op === 'mapAssets')!.resolve(assets);
    await settle();
    expect(h.fit.mock.calls.length - fits).toBe(1);
    // b. 表示していない A2 を諦める
    const calls = h.setBounds.mock.calls.length;
    h.deps().gaveUp(2);
    await settle();
    expect(h.reqs.filter((r) => r.op === 'mapAssets').map((r) => r.args.dataset)).toEqual([0, 2]);
    expect(h.setBounds.mock.calls.length).toBe(calls);
  });
});

describe('UT-1332 MapPanel はボリュームの高さの範囲を floorRangeOf(floors, displayFloors) で mapVolumeFigures に渡す', () => {
  const shape = { type: 'rect', center: [0, 0], width: 2, depth: 2, rotationDeg: 0 } as const;
  const volumes = [horizontal('V1', shape, 3.5, 3.8), horizontal('V2', shape, 4, 5)];
  const ids = async (floors: SummaryFloor[], panoramas: SummaryPanorama[]): Promise<string[]> => {
    const h = await make(summaryOf(floors, panoramas), { current: 'a', volumes });
    return h.state().volumes.map((v) => v.id);
  };
  // a は別の名の階 X を置いて 1F を A1 だけにする。
  it('UT-1332 a 表示中の階 [A1]', async () => {
    expect(await ids([floor('1F', 0, 3), floor('X', 0.5, 4)], [pano('a', 0, 0)])).toEqual([]);
  });
  it('UT-1332 b 表示中の階 [A1, B1]', async () => {
    expect(await ids([floor('1F', 0, 3), floor('1F', 0.5, 4)], [pano('a', 0, 0)])).toEqual(['V1']);
  });
  it('UT-1332 c 階の無い要約', async () => {
    expect(await ids([], [pano('a', null, 0)])).toEqual(['V1', 'V2']);
  });
});

describe('回転の操作', () => {
  const PANOS = () => [pano('a', null, 0), pano('b', null, 50)];
  /** 画面 200 × 200・倍率 1・中心 (0, 0) にする。b は 0° で (150, 100)、90° で (100, 150)。 */
  const setup = async (panoramas = PANOS(), floors: SummaryFloor[] = []) => {
    const h = await make(summaryOf(floors, panoramas), { current: 'a' });
    const m = h.model();
    m.scale = 1;
    m.centerX = 0;
    m.centerY = 0;
    const moveTo = vi.spyOn(h.nav, 'moveTo').mockImplementation(() => undefined);
    const pointer = (type: string, x: number, y: number, button: number) => {
      const e = Object.assign(new Event(type, { cancelable: true }), { clientX: x, clientY: y, button, pointerId: 1 });
      h.canvas.dispatchEvent(e);
      return e;
    };
    const drag = (button: number, path: readonly (readonly [number, number])[]) => {
      pointer('pointerdown', path[0]![0], path[0]![1], button);
      for (const [x, y] of path.slice(1)) pointer('pointermove', x, y, button);
      const [ux, uy] = path.at(-1)!;
      pointer('pointerup', ux, uy, button);
    };
    // 羅針盤は (0,0)〜(40,40) に置いたものとして押す。
    const target = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 40, height: 40 }), setPointerCapture: () => undefined };
    const compass = h.panel as unknown as { compassDown(e: unknown): void; compassMove(e: unknown): void; compassUp(): void; rotation(): number };
    const dial = (path: readonly (readonly [number, number])[]) => {
      const event = ([clientX, clientY]: readonly [number, number]) => ({ clientX, clientY, pointerId: 1, currentTarget: target });
      compass.compassDown(event(path[0]!));
      for (const p of path.slice(1)) compass.compassMove(event(p));
      compass.compassUp();
    };
    return { ...h, m, moveTo, pointer, drag, dial, compass };
  };

  it('UT-2064 カーソルが canvas の外へ出ると吹き出しが消え、もう一度来ても無いまま', async () => {
    const h = await setup();
    const hover = () => (h.panel as unknown as { hoverText(): unknown }).hoverText();
    h.pointer('pointermove', 150, 100, 0);
    expect(hover()).not.toBeNull();
    h.canvas.dispatchEvent(new Event('pointerleave'));
    expect(hover()).toBeNull();
    h.canvas.dispatchEvent(new Event('pointerleave'));
    expect(hover()).toBeNull();
  });

  describe('UT-1708 右ドラッグは中心の周りに回し、4 px 以内なら回さずクリックになり、ドラッグの直後にクリックが誤発火しない。左・中のドラッグは移動のまま', () => {
    it('UT-1708 a 右ドラッグ', async () => {
      const h = await setup();
      h.drag(2, [[180, 100], [157, 157], [100, 180]]);
      expect(Math.abs(h.m.rotationDeg - 90)).toBeLessThanOrEqual(1e-9);
      expect([h.m.centerX, h.m.centerY, h.m.scale]).toEqual([0, 0, 1]);
      expect(h.moveTo).not.toHaveBeenCalled();
    });
    it('UT-1708 b 4 px 以内の右ボタンは回さずクリック', async () => {
      const h = await setup();
      h.drag(2, [[150, 100], [150, 103]]);
      expect(h.m.rotationDeg).toBe(0);
      expect(h.moveTo.mock.calls).toEqual([['b']]);
    });
    it('UT-1708 c 4 px を超えた右ドラッグは押した位置からの角度を当て、クリックにならない', async () => {
      const h = await setup();
      h.drag(2, [[150, 100], [150, 102], [150, 105]]);
      expect(Math.abs(h.m.rotationDeg - (Math.atan2(5, 50) * 180) / Math.PI)).toBeLessThanOrEqual(1e-9);
      expect(h.moveTo).not.toHaveBeenCalled();
    });
    it.each([
      ['d 左', 0],
      ['e 中', 1],
    ])('UT-1708 %s ボタンのドラッグは移動', async (_, button) => {
      const h = await setup();
      h.drag(button, [[60, 60], [90, 40]]);
      expect(h.m.rotationDeg).toBe(0);
      expect([h.m.centerX, h.m.centerY]).toEqual([-30, -20]);
      expect(h.moveTo).not.toHaveBeenCalled();
    });
    it('UT-1708 f 回した後のクリックは回った位置のマーカーへ移り、前の位置には当たらない', async () => {
      const h = await setup();
      h.drag(2, [[180, 100], [100, 180]]);
      h.drag(0, [[150, 100]]);
      expect(h.moveTo).not.toHaveBeenCalled();
      h.drag(0, [[100, 150]]);
      expect(h.moveTo.mock.calls).toEqual([['b']]);
    });
    it('UT-1708 g contextmenu は既定の動きを止める', async () => {
      const h = await setup();
      expect(h.pointer('contextmenu', 10, 10, 2).defaultPrevented).toBe(true);
    });
  });

  describe('UT-1709 羅針盤のドラッグは自由な角度で回し、クリックで北へ戻し、中心・倍率と全部が入る大きさの取り直しに触らない。開き直しで 0° に戻り、編集の値を変えない', () => {
    it('UT-1709 a〜c 羅針盤', async () => {
      const h = await setup();
      const fits = h.fit.mock.calls.length;
      const value = h.edit.value();
      const selection = h.edit.selection();
      h.dial([[40, 20], [34, 34], [20, 40]]);
      expect(h.m.rotationDeg).toBeCloseTo(90);
      expect(h.compass.rotation()).toBeCloseTo(90);
      h.dial([[20, 40], [34, 34]]);
      expect(h.m.rotationDeg).toBeCloseTo(45);
      h.dial([[30, 30], [31, 31]]);
      expect(h.m.rotationDeg).toBe(0);
      expect(h.compass.rotation()).toBe(0);
      await settle();
      expect([h.m.centerX, h.m.centerY, h.m.scale]).toEqual([0, 0, 1]);
      expect(h.fit.mock.calls.length).toBe(fits);
      expect(h.edit.value()).toBe(value);
      expect(h.edit.selection()).toBe(selection);
      const src = readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/app/map-panel.ts'), 'utf8');
      expect(new Set([...src.matchAll(/this\.#edit\.(\w+)/g)].map((m) => m[1]))).toEqual(new Set(['value', 'selection', 'drag']));
    });
    it('UT-1709 d 新しい要約を受けると 0°', async () => {
      const h = await setup();
      h.m.rotateBy(15);
      h.summary.set(summaryOf([], PANOS()));
      await settle();
      expect(h.m.rotationDeg).toBe(0);
    });
    it('UT-1709 e 表示中の階名を替えても角度を保ち、fit を 1 回', async () => {
      const h = await setup([pano('a', 0, 0), pano('c', 1, 10)], [floor('1F', 0, 3), floor('2F', 3, 6)]);
      h.m.rotateBy(15);
      const fits = h.fit.mock.calls.length;
      h.floors.select('2F');
      await settle();
      expect(h.m.rotationDeg).toBe(15);
      expect(h.fit.mock.calls.length - fits).toBe(1);
    });
  });

  describe('UT-1710 羅針盤の testid と辞書の文言がそろう', () => {
    it('UT-1710 testid と文言', () => {
      const src = readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/app/map-panel.ts'), 'utf8');
      expect(new Set([...src.matchAll(/data-testid="(map-[^"]+)"/g)].map((m) => m[1]))).toEqual(new Set(['map-canvas', 'map-compass', 'map-top-view-building', 'map-top-view-color', 'map-loading']));
      const ja = JSON.parse(readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/i18n/ja.json'), 'utf8')) as { map: Record<string, string> };
      expect(ja.map['compass']).toBe('ドラッグで地図を回す。クリックで北を上に戻す');
    });
  });
});

describe('UT-1771 MapPanel は背景色を描く値へ渡し、変わると描き直す', () => {
  it('UT-1771 2. 既定の色で描き、選ぶと描き直しを求めて描く値が替わる', async () => {
    const h = await make(summaryOf([floor('1F', 0, 3)], [pano('a', 0, 0)]));
    expect(h.state().background).toBe('#16171a');
    const request = vi.mocked(MapRenderer.prototype.request);
    const before = request.mock.calls.length;
    h.background.setMap('#ffffff');
    await settle();
    expect(request.mock.calls.length).toBeGreaterThan(before);
    expect(h.state().background).toBe('#ffffff');
    h.background.setMap(null);
    await settle();
    expect(h.state().background).toBe('#16171a');
  });
});
