// MapPanel の上面図(詳細設計 §4.75.9・§5.58.3。test-unit/nvd.yml の UT-2032〜UT-2039・UT-W353。test-unit/nvd-top-view.yml の UT-2073〜UT-2078)。
import '@angular/compiler';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ApplicationRef, inject, signal } from '@angular/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MapPanel } from '../../../src/renderer/app/map-panel.ts';
import { MapModel } from '../../../src/renderer/map/map-model.ts';
import { MapRenderer } from '../../../src/renderer/map/map-renderer.ts';
import { SiteMapLayer, type SiteMapLayerDeps } from '../../../src/renderer/map/site-map-layer.ts';
import { BundleSession } from '../../../src/renderer/services/bundle-session.service.ts';
import { CloudSettings } from '../../../src/renderer/services/cloud-settings.service.ts';
import { CloudViewService } from '../../../src/renderer/services/cloud-view.service.ts';
import { DatasetStyleService } from '../../../src/renderer/services/dataset-style.service.ts';
import { EditStore } from '../../../src/renderer/services/edit-store.service.ts';
import { FloorService } from '../../../src/renderer/services/floor.service.ts';
import { I18nService } from '../../../src/renderer/services/i18n.service.ts';
import { NavigationService } from '../../../src/renderer/services/navigation.service.ts';
import { TOP_VIEW_COLOR_STORAGE_KEY, TopViewColorService } from '../../../src/renderer/services/top-view-color.service.ts';
import { ViewBackgroundService } from '../../../src/renderer/services/view-background.service.ts';
import type { SiteMapInfo } from '../../../src/shared/site-map.ts';
import type { BundleSummary, ProtocolError, SummaryDataset, SummaryFloor, SummaryPanorama } from '../../../src/shared/summary.ts';
import { v0 } from '../edit/fixtures.ts';
import { source, tagWith, world } from './component-world.ts';

const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await new Promise<void>((resolve) => setTimeout(resolve, 0));
};
const SITE: SiteMapInfo = { offset: [0, 0], orientation: 0, pixelSize: 0.01, depth: 2, quadtree: '610', tileSize: 8, tileSizePx: 256, floorId: '1', nodeCount: 4 };
const pano = (dataset: number, floor: number | null = null): SummaryPanorama => ({ key: `${dataset}/0`, dataset, index: 0, name: '0', position: [0, 0, 0], quaternion: [1, 0, 0, 0], footprint: [0, 0, 0], hidden: false, hasNvr: true, floor });
const ds = (position: number, over: Partial<SummaryDataset> = {}): SummaryDataset => ({ position, folder: `d${position}`, displayName: `d${position}`, panoramaFormat: 'equirect', rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [0, 0, 0], points: 10, hasMap: false, mapFloor: null, ...over });
const summaryOf = (datasets: SummaryDataset[], floors: SummaryFloor[] = []): BundleSummary => ({
  bundle: { path: '/s.nvd', fileName: 's.nvd', size: 1, serial: '1', siteName: '', kind: 'nvd' },
  datasets,
  panoramas: datasets.map((d) => pano(d.position, d.mapFloor)),
  floors,
  warnings: [],
});
const two = (): BundleSummary => summaryOf([ds(0), ds(1)]);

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
  readonly args: { readonly dataset?: number };
  readonly priority: string;
  resolve(value: unknown): void;
  reject(error: unknown): void;
}
const ASSETS = { png: new Uint8Array([1]), resolution: 0.1, origin: [1, 2, 0] };

async function make(first: BundleSummary, options: { decode?: (blob: Blob) => Promise<unknown>; color?: 'color' } = {}) {
  const canvas = Object.assign(new EventTarget(), { clientWidth: 200, clientHeight: 200, width: 200, height: 200, getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 200 }), setPointerCapture: () => undefined, style: { cursor: '' }, getContext: () => null });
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
  const close = vi.fn();
  vi.stubGlobal('createImageBitmap', options.decode ?? (async () => ({ width: 2, height: 2, close })));
  const reqs: Req[] = [];
  const client = { request: (op: string, args: Req['args'], priority: string) => new Promise((resolve, reject) => void reqs.push({ op, args, priority, resolve, reject })) };
  const summary = signal<BundleSummary | null>(null);
  const warnings: ProtocolError[] = [];
  const session = { summary, client: signal(client), addWarning: (w: ProtocolError) => warnings.push(w) };
  const nav = new NavigationService();
  const settings = new CloudSettings();
  const floors = new FloorService({ summary, nav });
  const style: Pick<DatasetStyleService, 'colors' | 'numbered'> = { colors: signal(new Map()), numbered: signal(new Set()) };
  const background = new ViewBackgroundService({ storage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined } });
  const color = new TopViewColorService({ storage: { getItem: () => options.color ?? null, setItem: () => undefined, removeItem: () => undefined } });
  const w = world(v0());
  const edit: Pick<EditStore, 'value' | 'selection' | 'drag'> = { value: signal(v0()) as unknown as EditStore['value'], selection: signal(null), drag: signal(null) };
  const addImage = vi.spyOn(MapModel.prototype, 'addImage');
  const fit = vi.spyOn(MapModel.prototype, 'fit');
  const ensure = vi.spyOn(MapModel.prototype, 'ensureVisible');
  const draw = vi.spyOn(MapRenderer.prototype, 'request');
  let app!: ApplicationRef;
  layers.deps.length = 0;
  const panel = w.create(
    () => {
      app = inject(ApplicationRef);
      return new MapPanel();
    },
    [
      { provide: BundleSession, useValue: session },
      { provide: NavigationService, useValue: nav },
      { provide: CloudViewService, useValue: new CloudViewService() },
      { provide: CloudSettings, useValue: settings },
      { provide: FloorService, useValue: floors },
      { provide: DatasetStyleService, useValue: style },
      { provide: ViewBackgroundService, useValue: background },
      { provide: TopViewColorService, useValue: color },
      { provide: EditStore, useValue: edit },
      { provide: I18nService, useValue: { t: (key: string) => key } },
    ],
  );
  (panel as unknown as { canvasRef: () => { nativeElement: unknown } }).canvasRef = () => ({ nativeElement: canvas });
  app.tick();
  await settle();
  summary.set(first);
  app.tick();
  await settle();
  const tick = async (): Promise<void> => {
    app.tick();
    await settle();
  };
  const views = () => reqs.filter((r) => r.op === 'topViewMap');
  return {
    panel,
    reqs,
    views,
    summary,
    settings,
    warnings,
    nav,
    color,
    floors,
    addImage,
    fit,
    ensure,
    draw,
    close,
    w,
    tick,
    building: () => (panel as unknown as { topViewBuilding(): boolean }).topViewBuilding(),
    /** 準備の結果を流す。 */
    async states(s: BundleSummary, states: readonly (readonly [number, 'ready' | 'failed'])[]): Promise<void> {
      settings.cloudStates.set({ summary: s, states: new Map(states) });
      await tick();
    },
    deps: () => layers.deps[0] as SiteMapLayerDeps,
  };
}

afterEach(async () => {
  await settle();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('UT-2032 MapPanel は対象が ready になったら優先度 map で topViewMap を送り、failed なら送らず外す', () => {
  it('UT-2032 a〜c', async () => {
    const s = two();
    const h = await make(s);
    expect(h.views()).toEqual([]);
    await h.states(s, [[0, 'ready']]);
    expect(h.views().map((r) => [r.args.dataset, r.priority])).toEqual([[0, 'map']]);
    await h.states(s, [[0, 'ready'], [1, 'failed']]);
    expect(h.views()).toHaveLength(1);
    expect(h.building()).toBe(true);
    h.views()[0]!.resolve(ASSETS);
    await h.tick();
    expect(h.building()).toBe(false);
  });
});

describe('UT-2033 サイト地図の階の対象は諦めたときに足され、すでに ready ならその場で要求する', () => {
  it('UT-2033 D0・D1', async () => {
    const floor: SummaryFloor = { id: 'F0', name: 'F0', building: null, zMin: 0, zMax: 3, polygon: [], siteMap: SITE };
    const s = summaryOf([ds(0, { mapFloor: 0 }), ds(1, { mapFloor: 0 })], [floor]);
    const h = await make(s);
    await h.states(s, [[0, 'ready']]);
    expect(h.views()).toEqual([]);
    h.deps().gaveUp(0);
    await h.tick();
    expect(h.views().map((r) => r.args.dataset)).toEqual([0]);
    await h.states(s, [[0, 'ready'], [1, 'ready']]);
    expect(h.views().map((r) => r.args.dataset)).toEqual([0, 1]);
    expect(h.reqs.filter((r) => r.op === 'mapAssets')).toEqual([]);
  });
});

describe('UT-2034 topViewBuilding は対象の集合が空でない間だけ真で、文言の要素は操作を受けない', () => {
  it('UT-2034 値の移り変わり', async () => {
    const s = two();
    const h = await make(s);
    expect(h.building()).toBe(true);
    await h.states(s, [[0, 'ready'], [1, 'ready']]);
    h.views()[0]!.resolve(ASSETS);
    await h.tick();
    expect(h.building()).toBe(true);
    h.views()[1]!.resolve(ASSETS);
    await h.tick();
    expect(h.building()).toBe(false);
    const none = await make(summaryOf([ds(0, { hasMap: true })]));
    expect(none.building()).toBe(false);
  });
  it('UT-2034 テンプレート', () => {
    const src = source('map-panel.ts');
    expect(src).toMatch(/@if \(topViewBuilding\(\)\) \{\s*<div class="top-view-building" data-testid="map-top-view-building">\{\{ i18n\.t\('map\.topViewBuilding'\) \}\}/);
    expect(tagWith(src, 'data-testid="map-top-view-building"')).toContain('top-view-building');
    expect(src).toMatch(/\.top-view-building \{[^}]*pointer-events: none/);
  });
});

describe('UT-2035 届いた図は占有図と同じ #placeMap を通り、復号して addImage・fit・ensureVisible・#redraw の順で置く', () => {
  it('UT-2035 a・b', async () => {
    const s = summaryOf([ds(0), ds(1, { hasMap: true })]);
    const h = await make(s);
    h.nav.current.set('0/0');
    await h.tick();
    await h.states(s, [[0, 'ready']]);
    const order = (): number[] => [h.addImage, h.fit, h.ensure, h.draw].map((m) => m.mock.invocationCallOrder.at(-1)!);
    h.views()[0]!.resolve(ASSETS);
    await h.tick();
    const a = order();
    expect(a).toEqual([...a].sort((x, y) => x - y));
    const first = h.addImage.mock.calls[0]![0];
    expect(first.dataset).toBe(0);
    h.reqs.find((r) => r.op === 'mapAssets')!.resolve(ASSETS);
    await h.tick();
    const second = h.addImage.mock.calls[1]![0];
    expect(second.dataset).toBe(1);
    expect([second.width, second.height, second.placement]).toEqual([first.width, first.height, first.placement]);
  });
});

describe('UT-2036 図の復号の失敗は上面図では TOP_VIEW_UNAVAILABLE を足して外し、占有図の警告コードは変わらない', () => {
  it('UT-2036 a・b', async () => {
    const decode = async () => {
      throw new Error('壊れた');
    };
    const s = two();
    const a = await make(s, { decode });
    await a.states(s, [[0, 'ready'], [1, 'failed']]);
    a.views()[0]!.resolve(ASSETS);
    await a.tick();
    expect(a.warnings).toEqual([{ code: 'TOP_VIEW_UNAVAILABLE', params: { dataset: 'd0' } }]);
    expect(a.building()).toBe(false);
    const b = await make(summaryOf([ds(0, { hasMap: true })]), { decode });
    b.reqs.find((r) => r.op === 'mapAssets')!.resolve(ASSETS);
    await b.tick();
    expect(b.warnings).toEqual([{ code: 'MAP_UNREADABLE', params: { dataset: 'd0' } }]);
    expect(b.views()).toEqual([]);
  });
});

describe('UT-2037 応答の null と要求の拒否は外して追加の警告を足さず、同じ入力の間に求め直さない', () => {
  it.each([
    ['a null', (r: Req) => r.resolve(null)],
    ['b reject', (r: Req) => r.reject(new Error('終了'))],
  ])('UT-2037 %s', async (_, act) => {
    const floor: SummaryFloor = { id: 'F0', name: 'F0', building: null, zMin: 0, zMax: 3, polygon: [], siteMap: null };
    const s = summaryOf([ds(0, { mapFloor: 0 })], [floor]);
    const h = await make(s);
    await h.states(s, [[0, 'ready']]);
    act(h.views()[0]!);
    await h.tick();
    expect(h.building()).toBe(false);
    expect(h.warnings).toEqual([]);
    await h.states(s, [[0, 'ready']]);
    h.deps().gaveUp(0);
    await h.tick();
    expect(h.views()).toHaveLength(1);
    expect(h.building()).toBe(false);
  });
});

describe('UT-2038 古い要約の応答は捨て、前の入力の cloudStates を読まず、#onSummary で図を閉じる', () => {
  it('UT-2038 a・b', async () => {
    const s1 = two();
    const h = await make(s1);
    await h.states(s1, [[0, 'ready'], [1, 'ready']]);
    h.views()[0]!.resolve(ASSETS);
    await h.tick();
    expect(h.addImage).toHaveBeenCalledTimes(1);
    const s2 = two();
    h.summary.set(s2);
    await h.tick();
    expect(h.close).toHaveBeenCalledTimes(1);
    h.views()[1]!.resolve(ASSETS);
    await h.tick();
    expect(h.addImage).toHaveBeenCalledTimes(1);
    const sent = h.views().length;
    await h.states(s1, [[0, 'ready'], [1, 'ready']]);
    expect(h.views()).toHaveLength(sent);
    expect(h.building()).toBe(true);
  });
});

describe('UT-2039 上面図はプロジェクトと未保存の印に関わらない', () => {
  it('UT-2039 置いても変わらない', async () => {
    const s = summaryOf([ds(0)]);
    const h = await make(s);
    const before = h.w.project.value();
    await h.states(s, [[0, 'ready']]);
    h.views()[0]!.resolve(ASSETS);
    await h.tick();
    expect(h.addImage).toHaveBeenCalledTimes(1);
    expect(h.w.project.dirty()).toBe(false);
    expect(h.w.project.value()).toBe(before);
    expect(h.w.setValues).toEqual([]);
  });
});

describe('UT-W353 #syncTopViews の枝: cloudStates が null・今と別の要約・集合が空・準備の途中・同じ状態の繰り返しでは要求しない', () => {
  it('UT-W353 a〜e', async () => {
    const s = two();
    const h = await make(s);
    expect(h.views()).toEqual([]);
    await h.states(two(), [[0, 'ready']]);
    expect(h.views()).toEqual([]);
    const none = summaryOf([ds(0, { hasMap: true })]);
    const c = await make(none);
    await c.states(none, [[0, 'ready']]);
    expect(c.views()).toEqual([]);
    await h.states(s, []);
    expect(h.views()).toEqual([]);
    await h.states(s, [[0, 'ready']]);
    await h.states(s, [[0, 'ready']]);
    expect(h.views()).toHaveLength(1);
  });
});

describe('UT-2051 地図の素材を読み込んでいる間は読み込みの表示を出す', () => {
  const loading = (h: Awaited<ReturnType<typeof make>>): boolean => (h.panel as unknown as { mapLoading(): boolean }).mapLoading();

  it('UT-2051 a. 占有図の要求の間だけ真', async () => {
    const h = await make(summaryOf([ds(0, { hasMap: true })]));
    expect(h.reqs.filter((r) => r.op === 'mapAssets')).toHaveLength(1);
    expect(loading(h)).toBe(true);
    h.reqs.find((r) => r.op === 'mapAssets')!.resolve(null);
    await h.tick();
    expect(loading(h)).toBe(false);
  });

  it('UT-2051 b. タイルの要求の間だけ真', async () => {
    const h = await make(two());
    h.deps().busy?.(true);
    expect(loading(h)).toBe(true);
    h.deps().busy?.(false);
    expect(loading(h)).toBe(false);
  });

  it('UT-2051 c. 別の要約を開くと 0 に戻り、古い応答で負にならない', async () => {
    const h = await make(summaryOf([ds(0, { hasMap: true })]));
    const old = h.reqs.find((r) => r.op === 'mapAssets')!;
    h.summary.set(two());
    await h.tick();
    expect(loading(h)).toBe(false);
    old.resolve(null);
    await h.tick();
    expect(loading(h)).toBe(false);
  });
});

describe('UT-2073〜UT-2078 上面図の白黒と実物の色の切り替え', () => {
  const COLOR_ASSETS = { png: new Uint8Array([1]), colorPng: new Uint8Array([2, 2]), resolution: 0.1, origin: [1, 2, 0] };
  /** Blob の大きさで版を見分ける偽の復号(白黒は 1 バイト、実物の色は 2 バイト)。 */
  function decoder(fail: (version: 'gray' | 'color') => boolean = () => false) {
    const log: { version: 'gray' | 'color'; close: ReturnType<typeof vi.fn> }[] = [];
    const decode = async (blob: Blob) => {
      const version = blob.size === 2 ? ('color' as const) : ('gray' as const);
      if (fail(version)) throw new Error('壊れた');
      const entry = { version, close: vi.fn() };
      log.push(entry);
      return { width: 2, height: 2, close: entry.close, version };
    };
    return { log, decode };
  }
  const shown = (h: Awaited<ReturnType<typeof make>>): boolean => (h.panel as unknown as { topViewColorShown(): boolean }).topViewColorShown();
  const drawnVersion = (h: Awaited<ReturnType<typeof make>>, dataset: number): string => {
    const getState = h.draw.mock.calls.at(-1)![1] as unknown as () => { bitmaps: ReadonlyMap<number, { version: string }> };
    return getState().bitmaps.get(dataset)!.version;
  };

  it('UT-2073 a. 既定は白黒だけを復号し、切り替えは実物の色だけを復号して前の画像を閉じ、要求も置き方も増やさない', async () => {
    const d = decoder();
    const s = summaryOf([ds(0)]);
    const h = await make(s, { decode: d.decode });
    await h.states(s, [[0, 'ready']]);
    h.views()[0]!.resolve(COLOR_ASSETS);
    await h.tick();
    expect(d.log.map((e) => e.version)).toEqual(['gray']);
    const [requests, added, fits, ensures] = [h.reqs.length, h.addImage.mock.calls.length, h.fit.mock.calls.length, h.ensure.mock.calls.length];
    const placement = h.addImage.mock.calls[0]![0].placement;
    h.color.toggle();
    await h.tick();
    expect(d.log.map((e) => e.version)).toEqual(['gray', 'color']);
    expect(d.log[0]!.close).toHaveBeenCalledTimes(1);
    expect(drawnVersion(h, 0)).toBe('color');
    expect([h.reqs.length, h.addImage.mock.calls.length, h.fit.mock.calls.length, h.ensure.mock.calls.length]).toEqual([requests, added, fits, ensures]);
    expect(h.addImage.mock.calls[0]![0].placement).toBe(placement);
    h.color.toggle();
    await h.tick();
    expect(d.log.map((e) => e.version)).toEqual(['gray', 'color', 'gray']);
    expect(d.log[1]!.close).toHaveBeenCalledTimes(1);
    expect(drawnVersion(h, 0)).toBe('gray');
  });

  it('UT-2073 b. 選択が実物の色なら届いたときに実物の色だけを復号して置く', async () => {
    const d = decoder();
    const s = summaryOf([ds(0)]);
    const h = await make(s, { decode: d.decode, color: 'color' });
    await h.states(s, [[0, 'ready']]);
    h.views()[0]!.resolve(COLOR_ASSETS);
    await h.tick();
    expect(d.log.map((e) => e.version)).toEqual(['color']);
    expect(h.addImage).toHaveBeenCalledTimes(1);
  });

  it('UT-2074 複数の上面図は全部が切り替わり、占有図の画像は変わらない', async () => {
    const d = decoder();
    const s = summaryOf([ds(0), ds(1), ds(2, { hasMap: true })]);
    const h = await make(s, { decode: d.decode });
    await h.states(s, [[0, 'ready'], [1, 'ready']]);
    h.views()[0]!.resolve(COLOR_ASSETS);
    h.views()[1]!.resolve(COLOR_ASSETS);
    h.reqs.find((r) => r.op === 'mapAssets')!.resolve(ASSETS);
    await h.tick();
    expect(d.log).toHaveLength(3);
    h.color.toggle();
    await h.tick();
    expect(d.log.filter((e) => e.version === 'color')).toHaveLength(2);
    expect(drawnVersion(h, 0)).toBe('color');
    expect(drawnVersion(h, 1)).toBe('color');
    expect(drawnVersion(h, 2)).toBe('gray');
    expect(d.log.filter((e) => e.close.mock.calls.length > 0)).toHaveLength(2);
  });

  it('UT-2075 a. 実物の色の復号に失敗したら警告を 1 件足して白黒を残し、復号し直さずボタンも消す', async () => {
    const d = decoder((v) => v === 'color');
    const s = summaryOf([ds(0)]);
    const h = await make(s, { decode: d.decode });
    await h.states(s, [[0, 'ready']]);
    h.views()[0]!.resolve(COLOR_ASSETS);
    await h.tick();
    expect(shown(h)).toBe(true);
    h.color.toggle();
    await h.tick();
    expect(h.warnings).toEqual([{ code: 'TOP_VIEW_UNAVAILABLE', params: { dataset: 'd0' } }]);
    expect(d.log[0]!.close).not.toHaveBeenCalled();
    expect(drawnVersion(h, 0)).toBe('gray');
    expect(shown(h)).toBe(false);
    h.color.toggle();
    await h.tick();
    h.color.toggle();
    await h.tick();
    expect(h.warnings).toHaveLength(1);
    expect(d.log.map((e) => e.version)).toEqual(['gray']);
  });

  it('UT-2075 b. 選択が実物の色で届いた図の復号に失敗したら警告を足して白黒で置く', async () => {
    const d = decoder((v) => v === 'color');
    const s = summaryOf([ds(0)]);
    const h = await make(s, { decode: d.decode, color: 'color' });
    await h.states(s, [[0, 'ready']]);
    h.views()[0]!.resolve(COLOR_ASSETS);
    await h.tick();
    expect(h.warnings).toHaveLength(1);
    expect(d.log.map((e) => e.version)).toEqual(['gray']);
    expect(h.addImage).toHaveBeenCalledTimes(1);
  });

  it('UT-2075 c. 白黒も復号できなければ置かず、実物の色から戻す白黒の失敗では実物の色を残す', async () => {
    const both = decoder(() => true);
    const s = summaryOf([ds(0)]);
    const a = await make(s, { decode: both.decode, color: 'color' });
    await a.states(s, [[0, 'ready']]);
    a.views()[0]!.resolve(COLOR_ASSETS);
    await a.tick();
    expect(a.warnings).toHaveLength(2);
    expect(a.addImage).not.toHaveBeenCalled();
    expect(shown(a)).toBe(false);
    vi.restoreAllMocks();
    const back = decoder((v) => v === 'gray');
    const b = await make(s, { decode: back.decode, color: 'color' });
    await b.states(s, [[0, 'ready']]);
    b.views()[0]!.resolve(COLOR_ASSETS);
    await b.tick();
    b.color.toggle();
    await b.tick();
    expect(b.warnings).toHaveLength(1);
    expect(back.log[0]!.close).not.toHaveBeenCalled();
    expect(drawnVersion(b, 0)).toBe('color');
  });

  it('UT-2076 ボタンは色を持つ上面図が表示中の階にあるときだけ出す', async () => {
    const floor = (id: string): SummaryFloor => ({ id, name: id, building: null, zMin: 0, zMax: 3, polygon: [], siteMap: null });
    const s = summaryOf([ds(0, { mapFloor: 0 }), ds(1, { mapFloor: 1, points: null })], [floor('F0'), floor('F1')]);
    const h = await make(s, { decode: decoder().decode });
    expect(shown(h)).toBe(false);
    await h.states(s, [[0, 'ready']]);
    h.views()[0]!.resolve(COLOR_ASSETS);
    await h.tick();
    expect(shown(h)).toBe(true);
    h.floors.select('F1');
    await h.tick();
    expect(shown(h)).toBe(false);
    h.floors.select('F0');
    await h.tick();
    expect(shown(h)).toBe(true);
    vi.restoreAllMocks();
    const plain = summaryOf([ds(0)]);
    const g = await make(plain, { decode: decoder().decode });
    await g.states(plain, [[0, 'ready']]);
    g.views()[0]!.resolve({ ...ASSETS, colorPng: null });
    await g.tick();
    expect(g.addImage).toHaveBeenCalledTimes(1);
    expect(shown(g)).toBe(false);
    const occupancy = summaryOf([ds(0, { hasMap: true })]);
    const o = await make(occupancy, { decode: decoder().decode });
    o.reqs.find((r) => r.op === 'mapAssets')!.resolve(ASSETS);
    await o.tick();
    expect(shown(o)).toBe(false);
  });

  it('UT-2077 a. 復号の間に選択が戻れば戻った版を残し、別の入力を開いたら復号した画像を閉じる', async () => {
    const d = decoder();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    let hold = false;
    const decode = async (blob: Blob) => {
      if (hold) await gate;
      return d.decode(blob);
    };
    const s = summaryOf([ds(0)]);
    const h = await make(s, { decode });
    await h.states(s, [[0, 'ready']]);
    h.views()[0]!.resolve(COLOR_ASSETS);
    await h.tick();
    hold = true;
    h.color.toggle();
    await h.tick();
    h.color.toggle();
    await h.tick();
    hold = false;
    release();
    await h.tick();
    expect(d.log.map((e) => e.version)).toEqual(['gray', 'color', 'gray']);
    expect(drawnVersion(h, 0)).toBe('gray');

    let releaseB: () => void = () => undefined;
    const gateB = new Promise<void>((r) => (releaseB = r));
    hold = false;
    const e = decoder();
    let holdB = false;
    const b = await make(s, { decode: async (blob) => {
      if (holdB) await gateB;
      return e.decode(blob);
    } });
    await b.states(s, [[0, 'ready']]);
    b.views()[0]!.resolve(COLOR_ASSETS);
    await b.tick();
    holdB = true;
    b.color.toggle();
    await b.tick();
    b.summary.set(summaryOf([ds(0)]));
    await b.tick();
    releaseB();
    await b.tick();
    expect(e.log.at(-1)!.version).toBe('color');
    expect(e.log.at(-1)!.close).toHaveBeenCalledTimes(1);
  });

  it('UT-2077 b. 別の入力を開いた後に届いた復号の失敗は警告しない', async () => {
    let fail: () => void = () => undefined;
    let first = true;
    const decode = (): Promise<unknown> => {
      if (first) {
        first = false;
        return Promise.resolve({ width: 2, height: 2, close: vi.fn() });
      }
      return new Promise((_, reject) => (fail = () => reject(new Error('壊れた'))));
    };
    const s = summaryOf([ds(0)]);
    const h = await make(s, { decode });
    await h.states(s, [[0, 'ready']]);
    h.views()[0]!.resolve(COLOR_ASSETS);
    await h.tick();
    h.color.toggle();
    await h.tick();
    h.summary.set(summaryOf([ds(0)]));
    await h.tick();
    fail();
    await h.tick();
    expect(h.warnings).toEqual([]);
  });

  it('UT-2078 a. 切り替えはプロジェクトと未保存の印に関わらない', async () => {
    const s = summaryOf([ds(0)]);
    const h = await make(s, { decode: decoder().decode });
    const before = h.w.project.value();
    await h.states(s, [[0, 'ready']]);
    h.views()[0]!.resolve(COLOR_ASSETS);
    await h.tick();
    h.color.toggle();
    await h.tick();
    expect(h.w.project.dirty()).toBe(false);
    expect(h.w.project.value()).toBe(before);
    expect(h.w.setValues).toEqual([]);
  });

  it('UT-2078 b. テンプレートと辞書', () => {
    const src = source('map-panel.ts');
    const tag = tagWith(src, 'data-testid="map-top-view-color"');
    expect(src).toMatch(/@if \(topViewColorShown\(\)\) \{\s*<button type="button" class="top-view-color"/);
    for (const part of ['[title]="topViewColorLabel()"', '[attr.aria-label]="topViewColorLabel()"', '(click)="topViewColor.toggle()"', '[attr.data-mode]="topViewColor.mode()"', `[attr.aria-pressed]="topViewColor.mode() === 'color'"`]) expect(tag).toContain(part);
    const d = JSON.parse(readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/i18n/ja.json'), 'utf8'));
    expect(d.map.topViewColorGray).toBe('上面図: 白黒(押すと実物の色に切り替え)');
    expect(d.map.topViewColorReal).toBe('上面図: 実物の色(押すと白黒に切り替え)');
    expect(TOP_VIEW_COLOR_STORAGE_KEY).toBe('bundle-editor:top-view-color');
  });
});
