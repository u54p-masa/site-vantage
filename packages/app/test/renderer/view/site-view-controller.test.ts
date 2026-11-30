// SiteViewController の配線(詳細設計 §1.5・§5.6・§5.7)。WebGL を持たない three の Scene の上で試す。
import { BufferAttribute, OrthographicCamera, PerspectiveCamera, Points, Scene } from 'three';
import { VolumeLayer } from '../../../src/renderer/view/volume-layer.ts';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_CENTER_LAYOUT, setPaneView } from '../../../src/shared/center-layout.ts';
import { DEFAULT_PANE_DISPLAY } from '../../../src/shared/pane-display.ts';
import { DEFAULT_SETTINGS, type AffineMatrix12, type AppSettings, type SiteVantageBridge } from '../../../src/shared/bridge-api.ts';
import { ok, type Result } from '../../../src/shared/result.ts';
import { SettingsService } from '../../../src/renderer/services/settings.service.ts';
import { OPENED, SITE, flush as flushService, siteHarness } from '../services/service-fakes.ts';
import type { CloudStats, NodeLoader } from '../../../src/renderer/view/cloud-view.ts';
import { LOAD_RENDER_INTERVAL_MS, RESELECT_INTERVAL_MS } from '../../../src/renderer/view/constants.ts';
import type { DecodedNode } from '../../../src/renderer/view/node-decode.ts';
import { NodeTree } from '../../../src/renderer/view/node-tree.ts';
import type { HierarchyChunk } from '../../../src/shared/potree-hierarchy.ts';
import { cropBoxAt, cropBoxFromBounds, cropCorners, cropHandleId } from '../../../src/renderer/view/crop-box.ts';
import { FIT_YAW_DEG, farPlane, fitSphereView, fitView, unionBoxes } from '../../../src/renderer/view/site-fit.ts';
import { showBox } from '../../../src/renderer/view/ceiling.ts';
import { depthSlab, slabDistance } from '../../../src/renderer/view/crop-mode.ts';
import { boxCorners, fitBoxDistance, fitBoxView } from '../../../src/renderer/view/fit-box.ts';
import { clampOrthoDistance, orbitKeeping, orbitMaxDistance, orbitView, orbitToCamera } from '../../../src/renderer/view/orbit-camera.ts';
import { lockAheadCenter } from '../../../src/renderer/view/view-lock.ts';
import type { CropBox } from '../../../src/shared/crop.ts';
import { ORTHO_INITIAL_MPP, depthMatchingMpp, orthoDistanceMatching, orthoDistanceOf, viewDirection } from '../../../src/renderer/view/cloud-camera.ts';
import { SiteViewController, type PoiPointerEvent, type SiteHideSession, type SiteModel3d, type SiteViewDeps, type ViewEnginePort, combineClaims } from '../../../src/renderer/view/site-view-controller.ts';
import { POI_RENDER_ORDER, PoiLayer } from '../../../src/renderer/view/poi-layer.ts';
import { PANO_MODEL_OCCLUDE_BIAS_M } from '../../../src/renderer/view/mark-occlusion.ts';
import { pickDepth } from '../../../src/renderer/view/pick.ts';
import type { PointerClaim } from '../../../src/renderer/view/cloud-navigator.ts';
import { FrameScheduler, ViewCameras, createViewCamera } from '../../../src/renderer/view/view-engine.ts';

const IDENTITY: AffineMatrix12 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const rows = (n: number, points = 10) => Array.from({ length: n }, (_, i) => ({ name: i === 0 ? 'r' : `r${i - 1}`, points, offset: i * 10, size: 10 }));
const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

function deferredLoader() {
  const nodes: { name: string; resolve: (r: Result<DecodedNode>) => void }[] = [];
  const loader: NodeLoader = {
    loadNode: (_d, name) => new Promise((resolve) => nodes.push({ name, resolve })),
    loadProxy: () => new Promise(() => undefined),
  };
  return { loader, nodes };
}

function controllerHarness(chunk: HierarchyChunk = { nodes: rows(1), proxies: [] }, over: { contextLost?: () => boolean; height?: number; width?: number; cropChanged?: (box: CropBox, done: boolean) => void; extra?: Partial<SiteViewDeps> } = {}) {
  let now = 1000;
  const timers: { at: number; fn: () => void }[] = [];
  const scheduled: (() => void)[] = [];
  const pendingFrames: ((t: number) => void)[] = [];
  const frames = new FrameScheduler({ request: (cb) => pendingFrames.push(cb), cancel: () => undefined }, () => undefined);
  const lost: (() => void)[] = [];
  const restored: (() => void)[] = [];
  const cameras = new ViewCameras();
  const engine: ViewEnginePort = {
    scene: new Scene(),
    camera: cameras.camera,
    get activeCamera() {
      return cameras.activeCamera;
    },
    setPlan: vi.fn((view, box) => cameras.setPlan(view, box)),
    setCloudOrtho: (cam) => cameras.setCloudOrtho(cam),
    width: over.width ?? 200,
    height: over.height ?? 100,
    pixelRatio: 1,
    requestRender: vi.fn(() => frames.requestRender()),
    onBeforeRender: (fn) => frames.onBeforeRender(fn),
    beforeEachRender: (fn) => frames.beforeEachRender(fn),
    onResize: () => () => true,
    onContextLost: (fn) => {
      lost.push(fn);
      return () => true;
    },
    onContextRestored: (fn) => {
      restored.push(fn);
      return () => true;
    },
    setBackground: vi.fn(),
    dispose: vi.fn(),
  };
  const { loader, nodes } = deferredLoader();
  const fatal: boolean[] = [];
  const stats: CloudStats[] = [];
  let lowered = true;
  const c = new SiteViewController({
    engine,
    loader,
    stats: (s) => stats.push(s),
    contextLost: over.contextLost ?? (() => lowered),
    fatal: (f) => fatal.push(f),
    now: () => now,
    schedule: (fn, ms) => {
      scheduled.push(fn);
      timers.push({ at: now + ms, fn });
    },
    ...(over.cropChanged === undefined ? {} : { cropChanged: over.cropChanged }),
    ...over.extra,
  });
  const prepared = (min: number, max: number) => ({ rootBox: { min: [min, min, min], max: [max, max, max] } as const, matrix: IDENTITY, tree: new NodeTree(chunk, null), pointBytes: 26 });
  /** 時計を進め、期限の来たタイマーを動かす。 */
  const runTo = (ms: number): void => {
    now += ms;
    for (const t of timers.filter((x) => x.at <= now)) {
      timers.splice(timers.indexOf(t), 1);
      t.fn();
    }
  };
  const runFrame = (): void => {
    for (const cb of pendingFrames.splice(0)) cb(now);
  };
  return { c, engine, cameras, nodes, scheduled, prepared, fatal, lost, restored, stats, advance: (ms: number) => (now += ms), runTo, runFrame, setLowered: (v: boolean) => (lowered = v) };
}

describe('SiteViewController', () => {
  it('UT-257 選び直しはカメラが動く間 100 ms に 1 回に間引く', () => {
    const h = controllerHarness();
    h.c.setDatasets([0]);
    h.c.addPrepared(0, h.prepared(0, 8));
    const update = vi.spyOn(h.c.view, 'update');
    let x = 0;
    h.c.navigator.down(0, 0, 0, {});
    const moveOnce = (): void => {
      x += 10;
      h.c.navigator.move(x, 0);
    };
    for (let i = 0; i < 9; i++) {
      h.runTo(10);
      moveOnce();
    }
    h.runTo(9); // 99 ms
    expect(update).toHaveBeenCalledTimes(0);
    h.runTo(1); // 100 ms
    expect(update).toHaveBeenCalledTimes(1);
    moveOnce();
    for (let i = 0; i < 20; i++) {
      h.runTo(10);
      moveOnce();
    }
    // 30 回の変更(300 ms)で、選び直しは 100 ms ごとの 3 回だけ。
    expect(update).toHaveBeenCalledTimes(3);
  });

  it('UT-258 初期視点は最初に準備できたデータセットで当て、後のデータセットは動かしていなければ当て直す', () => {
    const h = controllerHarness();
    const box = (min: number, max: number) => ({ min: [min, min, min], max: [max, max, max] }) as const;
    const aspect = 2;
    const fitted = (...boxes: ReturnType<typeof box>[]) => fitView(unionBoxes(boxes)!, aspect).camera;
    h.c.setDatasets([0, 1, 2]);
    // a. 他を待たずに 1 つ目の箱へ当て、選択を始める。
    h.c.addPrepared(0, h.prepared(0, 8));
    expect(h.c.navigator.camera).toEqual(fitted(box(0, 8)));
    expect(h.nodes.length).toBeGreaterThan(0);
    // b. 操作なしで 2 つ目が届くと 2 つの箱へ当て直す。
    h.c.addPrepared(1, h.prepared(0, 80));
    expect(h.c.navigator.camera).toEqual(fitted(box(0, 8), box(0, 80)));
    // c. 視点を動かしてから 3 つ目が届いても変えない。
    h.c.navigator.down(0, 0, 0, {});
    h.c.navigator.move(10, 0);
    h.c.navigator.up();
    const moved = h.c.navigator.camera!;
    h.c.addPrepared(2, h.prepared(0, 800));
    expect(h.c.navigator.camera).toEqual(moved);
    // d. 全体を表示で 3 つの箱を今の向きのまま収める(詳細設計 §5.6.1)。
    h.c.fitSite();
    expect(h.c.navigator.camera).toEqual(fitBoxView(boxCorners(unionBoxes([box(0, 8), box(0, 80), box(0, 800)])!), moved, aspect, null).camera);
    // f. 準備済みのデータセットを消しても箱は変わらない。
    const bounds = h.c.view.bounds();
    h.c.setHidden(new Set([2]));
    expect(h.c.view.bounds()).toEqual(bounds);

    // e. 失敗したデータセットは準備が届かないので箱に含まれず、他を止めない。
    const e = controllerHarness();
    e.c.setDatasets([0, 1, 2]);
    e.c.addPrepared(0, e.prepared(0, 8));
    e.c.addPrepared(2, e.prepared(10, 20));
    expect(e.c.view.bounds()).toEqual({ min: [0, 0, 0], max: [20, 20, 20] });
    expect(e.c.view.preparedCount).toBe(2);
  });

  it('UT-268 点の上限を下げると次の描画までに選び直して上限を超えない', async () => {
    const M = 1_000_000;
    const big = (points: number): DecodedNode => ({ points, positions: new Float32Array(3), colors: new Uint8Array(3) });
    const pointsOf: Record<string, number> = { r: 2 * M, r0: 1.5 * M, r1: 1.5 * M, r2: 1.5 * M, r3: 1.5 * M };
    const chunk: HierarchyChunk = { nodes: Object.entries(pointsOf).map(([name, points], i) => ({ name, points, offset: i * 10, size: 10 })), proxies: [] };
    const h = controllerHarness(chunk, { width: 2000, height: 1000 });
    h.c.setDatasets([0]);
    h.c.addPrepared(0, h.prepared(0, 8));
    for (const n of h.nodes) n.resolve(ok(big(pointsOf[n.name]!)));
    await flush();
    h.runFrame();
    h.c.reselectNow();
    expect(h.stats[h.stats.length - 1]!.drawn).toBe(8 * M);
    const update = vi.spyOn(h.c.view, 'update');
    h.c.setBudget(2 * M);
    // 間引きを待たない(時計を進めていない)。
    expect(update).toHaveBeenCalledTimes(1);
    expect(h.stats[h.stats.length - 1]!.drawn).toBeLessThanOrEqual(2 * M);
    h.runFrame();
    expect(h.stats[h.stats.length - 1]!.drawn).toBeLessThanOrEqual(2 * M);
  });

  it('UT-269 GPU のメモリ不足は点の上限を 1 段下げて保存し、最小の段で復帰できなければ止める', () => {
    /** viewport.ts の contextLost と同じつなぎ方。 */
    const wire = (pointBudget: number) => {
      const settingsUpdate = vi.fn<SiteVantageBridge['settingsUpdate']>(async (patch) => ok({ settings: { ...DEFAULT_SETTINGS, ...patch } as AppSettings, saved: true }));
      const settings = new SettingsService({ settingsGet: vi.fn(), settingsUpdate });
      // 副ペインの上限は最小にしておき、プライマリの上限だけで下げられるかが決まるようにする(副ペインの段下げは UT-6547)。
      const minPanes = setPaneView(setPaneView(DEFAULT_CENTER_LAYOUT, 'top-right', { display: { ...DEFAULT_PANE_DISPLAY, pointBudget: 2_000_000 } }), 'bottom-right', { display: { ...DEFAULT_PANE_DISPLAY, pointBudget: 2_000_000 } });
      settings.settings.set({ ...DEFAULT_SETTINGS, pointBudget, center: minPanes });
      const notice = vi.fn();
      const h = controllerHarness(undefined, {
        contextLost: () => {
          const lowered = settings.stepDownBudget();
          if (lowered) notice('gpuBudgetLowered');
          return lowered;
        },
      });
      return { h, settings, settingsUpdate, notice };
    };

    const a = wire(8_000_000);
    a.h.lost[0]!();
    expect(a.settings.settings().pointBudget).toBe(4_000_000);
    // 副ペインの上限も一緒に下げて center を送る(2026-11-07)。
    expect(a.settingsUpdate).toHaveBeenCalledWith(expect.objectContaining({ pointBudget: 4_000_000, cloudQuality: { preset: 'custom' } }));
    expect(a.notice).toHaveBeenCalledTimes(1);
    expect(a.h.fatal).toEqual([]);
    const renders = vi.mocked(a.h.engine.requestRender).mock.calls.length;
    a.h.restored[0]!();
    expect(vi.mocked(a.h.engine.requestRender).mock.calls.length).toBeGreaterThan(renders);

    const b = wire(2_000_000);
    b.h.lost[0]!();
    expect(b.settings.settings().pointBudget).toBe(2_000_000);
    expect(b.settingsUpdate).not.toHaveBeenCalled();
    expect(b.h.fatal).toEqual([true]);
  });

  it('最初に準備できたデータセットで視点を決めて読み込みを始める', () => {
    const h = controllerHarness();
    h.c.setDatasets([0, 1]);
    expect(h.c.navigator.camera).toBeNull();
    h.c.addPrepared(0, h.prepared(0, 8));
    expect(h.c.navigator.camera?.pitch).toBe(-45);
    expect(h.nodes.length).toBeGreaterThan(0);
  });

  it('後から箱が広がると、動かしていなければ当て直し、動かしていれば変えない', () => {
    const h = controllerHarness();
    h.c.setDatasets([0, 1, 2]);
    h.c.addPrepared(0, h.prepared(0, 8));
    const first = h.c.navigator.camera!;
    h.c.addPrepared(1, h.prepared(0, 80));
    const second = h.c.navigator.camera!;
    expect(second.position).not.toEqual(first.position);
    expect(h.c.userMoved).toBe(false);
    h.c.navigator.down(0, 0, 0, {});
    h.c.navigator.move(10, 0);
    h.c.navigator.up();
    expect(h.c.userMoved).toBe(true);
    const moved = h.c.navigator.camera!;
    h.c.addPrepared(2, h.prepared(0, 800));
    expect(h.c.navigator.camera).toEqual(moved);
    h.c.fitSite();
    expect(h.c.userMoved).toBe(false);
    expect(h.c.navigator.camera!.position).not.toEqual(moved.position);
  });

  it('遠平面は箱の最も遠い点までの距離に合わせ、近平面は 0.1', () => {
    const h = controllerHarness();
    h.c.setDatasets([0]);
    h.c.addPrepared(0, h.prepared(0, 8));
    const p = h.c.navigator.camera!.position;
    const far = Math.hypot(...[0, 1, 2].map((i) => Math.max(Math.abs(p[i]!), Math.abs(p[i]! - 8))));
    expect(h.engine.camera.far).toBeCloseTo(far * 1.01);
    expect(h.engine.camera.near).toBe(0.1);
  });

  it('選び直しは 100 ms に 1 回へ間引く', () => {
    const h = controllerHarness();
    h.c.setDatasets([0]);
    h.c.addPrepared(0, h.prepared(0, 8));
    h.c.requestReselect();
    h.c.requestReselect();
    expect(h.scheduled.length).toBe(1);
    h.advance(RESELECT_INTERVAL_MS);
    h.scheduled[0]!();
    h.advance(RESELECT_INTERVAL_MS);
    h.c.requestReselect();
    expect(h.scheduled.length).toBe(1);
  });

  it('UT-4310 読み込みの進みによる描き直しは、前に描いてから 150 ms 経つまで待ち(待ちは 1 本)、経っていれば待たない', async () => {
    const M = 1_000_000;
    const chunk: HierarchyChunk = { nodes: ['r', 'r0', 'r1', 'r2', 'r3'].map((name, i) => ({ name, points: M, offset: i * 10, size: 10 })), proxies: [] };
    const h = controllerHarness(chunk, { width: 2000, height: 1000 });
    h.c.setDatasets([0]);
    h.c.addPrepared(0, h.prepared(0, 8));
    h.runFrame();
    expect(LOAD_RENDER_INTERVAL_MS).toBe(150);
    const render = h.engine.requestRender as ReturnType<typeof vi.fn>;
    expect(h.nodes.length).toBeGreaterThan(1);
    const before = render.mock.calls.length;
    const timers = h.scheduled.length;
    h.nodes[0]!.resolve(ok({ points: 1, positions: new Float32Array(3), colors: new Uint8Array(3) }));
    h.nodes[1]!.resolve(ok({ points: 1, positions: new Float32Array(3), colors: new Uint8Array(3) }));
    await flush();
    // 描いた直後なので待つ(2 つ届いても待ちは 1 本)。
    expect(render.mock.calls.length).toBe(before);
    const waits = h.scheduled.length - timers;
    h.runTo(LOAD_RENDER_INTERVAL_MS - 1);
    expect(render.mock.calls.length).toBe(before);
    h.runTo(1);
    expect(render.mock.calls.length).toBe(before + 1);
    // 描いてから 150 ms 以上経っていれば待たない。
    h.runFrame();
    h.runTo(LOAD_RENDER_INTERVAL_MS);
    const after = render.mock.calls.length;
    const t2 = h.scheduled.length;
    h.nodes[2]!.resolve(ok({ points: 1, positions: new Float32Array(3), colors: new Uint8Array(3) }));
    await flush();
    expect(render.mock.calls.length).toBeGreaterThan(after);
    expect(waits).toBeGreaterThanOrEqual(1);
    expect(h.scheduled.length - t2).toBeLessThanOrEqual(1);
  });

  it('ダイアログの間は操作を受けない', () => {
    const h = controllerHarness();
    h.c.setDatasets([0]);
    h.c.addPrepared(0, h.prepared(0, 8));
    h.c.setInputEnabled(false);
    const before = h.c.navigator.camera;
    h.c.navigator.wheel(0, 0, 100);
    expect(h.c.navigator.camera).toBe(before);
    h.c.setInputEnabled(true);
    h.c.navigator.wheel(0, 0, 100);
    expect(h.c.navigator.camera).not.toBe(before);
  });

  it('サイトの外ではホイールの量が距離で伸びる', () => {
    const h = controllerHarness();
    h.c.setDatasets([0]);
    h.c.addPrepared(0, h.prepared(0, 800));
    const a = h.c.navigator.camera!.position;
    h.c.navigator.wheel(100, 50, -80);
    const b = h.c.navigator.camera!.position;
    expect(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])).toBeGreaterThan(1.5);
  });

  it('コンテキストの喪失: 下げられれば fatal にせず、最小の段なら戻るまで fatal', () => {
    const h = controllerHarness();
    h.lost[0]!();
    expect(h.fatal).toEqual([]);
    h.setLowered(false);
    h.lost[0]!();
    expect(h.fatal).toEqual([true]);
    h.restored[0]!();
    expect(h.fatal).toEqual([true, false]);
  });

  it('dispose で全部捨てる', () => {
    const h = controllerHarness();
    h.c.setDatasets([0]);
    h.c.dispose();
    expect(h.engine.dispose).toHaveBeenCalled();
    h.c.requestReselect();
    expect(h.scheduled.length).toBe(0);
  });
});

describe('UT-270 範囲と全体表示は contentBox を使い、無ければ rootBox', () => {
  const content = { min: [1, 1, 1], max: [3, 2, 4] } as const;

  it('CloudView の bounds と fitSite は contentBox を使い、LOD の根は rootBox のまま', () => {
    const h = controllerHarness();
    h.c.setDatasets([0]);
    const prepared = h.prepared(0, 8);
    h.c.addPrepared(0, { ...prepared, contentBox: content });
    expect(h.c.view.bounds()).toEqual(content);
    h.c.fitSite();
    expect(h.c.navigator.camera).toEqual(fitBoxView(boxCorners(content), fitView(content, 2).camera, 2, null).camera);
    expect(prepared.rootBox).toEqual({ min: [0, 0, 0], max: [8, 8, 8] });
  });

  it('contentBox が無ければ rootBox', () => {
    const h = controllerHarness();
    h.c.setDatasets([0]);
    h.c.addPrepared(0, h.prepared(0, 8));
    expect(h.c.view.bounds()).toEqual({ min: [0, 0, 0], max: [8, 8, 8] });
    h.c.fitSite();
    const root = { min: [0, 0, 0], max: [8, 8, 8] } as const;
    expect(h.c.navigator.camera).toEqual(fitBoxView(boxCorners(root), fitView(root, 2).camera, 2, null).camera);
  });

  it('SiteService は opened.contentBox を bounds とビューへ渡し、rootBox は metadata の箱', async () => {
    const h = siteHarness({ datasetOpen: (async () => ok({ ...OPENED, contentBox: content })) as never });
    await flushService();
    await h.s.openSite(SITE);
    await flushService();
    expect(h.s.bounds()).toEqual({ min: [11, 1, 1], max: [13, 2, 4] });
    expect(h.view.addPrepared).toHaveBeenCalledWith(1, expect.objectContaining({ rootBox: OPENED.metadata.boundingBox, contentBox: content }));
  });
});

/** 取っ手の画面の位置(識別で引く)。 */
const handleAt = (c: SiteViewController, id: string): [number, number] => {
  const h = c.crop.handles().find((p) => cropHandleId(p.handle) === id)!;
  return [h.point!.px[0], h.point!.px[1]];
};

describe('UT-844 SiteViewController は箱の変化で選び直し、ドラッグの間だけ間引く', () => {
  it('a〜d', () => {
    const changed: [CropBox, boolean][] = [];
    const h = controllerHarness(undefined, { cropChanged: (box, done) => void changed.push([box, done]) });
    h.c.setDatasets([0]);
    h.c.addPrepared(0, h.prepared(0, 8));
    const update = vi.spyOn(h.c.view, 'update');
    const box = cropBoxFromBounds({ min: [0, 0, 0], max: [8, 8, 8] });
    h.c.setCrop(box);
    expect(update).toHaveBeenCalledTimes(1);
    expect(h.c.view.crop).toBe(box);
    h.c.setCrop(null);
    expect(update).toHaveBeenCalledTimes(2);
    expect(h.c.view.crop).toBeNull();
    h.c.setCrop(box);
    expect(update).toHaveBeenCalledTimes(3);

    h.runTo(1000);
    update.mockClear();
    // 面の丸はギズモ(設定 cropGizmo)を入れている間だけ出す(詳細設計 §10.14.4)。
    h.c.crop.setGizmo(true);
    const [x, y] = handleAt(h.c, 'face:z+');
    h.c.navigator.down(x, y, 0, {});
    for (let i = 1; i <= 30; i++) {
      h.runTo(10);
      h.c.navigator.move(x, y - i);
    }
    expect(changed).toHaveLength(30);
    expect(changed.every(([, done]) => !done)).toBe(true);
    // 30 回の動き(300 ms)で、選び直しは 100 ms ごとの 3 回だけ。
    expect(update).toHaveBeenCalledTimes(3);
    h.c.navigator.up();
    expect(changed).toHaveLength(31);
    expect(changed[30]![1]).toBe(true);
  });
});

describe('UT-845 入れたときの箱を求める口は今の位置(一人称はカメラの位置、オービットは注視点)を中心にした既定の大きさの箱を返し、クロップ中の全体を表示はクロップの箱を収めて一人称のまま、遠平面はサイトの箱のまま', () => {
  it('a. 一人称の口の値 a2. オービットの口の値 b. 全体を表示と遠平面 c. サイトの箱が無い', () => {
    const h = controllerHarness();
    expect(h.c.initialCropBox()).toBeNull();
    h.c.setDatasets([0]);
    h.c.addPrepared(0, h.prepared(0, 8));
    h.c.navigator.down(0, 0, 0, {});
    h.c.navigator.move(30, 10);
    h.c.navigator.up();
    const cam = h.c.navigator.camera!;
    expect(h.c.initialCropBox()).toEqual(cropBoxAt(cam.position));
    expect(h.c.initialCropBox()).toEqual({ center: [...cam.position], size: [10, 10, 3], yaw: 0 });

    const o = controllerHarness();
    o.c.setDatasets([0]);
    o.c.addPrepared(0, o.prepared(0, 8));
    const oc = o.c.navigator.camera!;
    o.c.navigator.setOrbit({ target: [3, 4, 2], distance: 6, yaw: oc.yaw, pitch: -20, fov: oc.fov }, false);
    expect(o.c.navigator.camera!.position).not.toEqual([3, 4, 2]);
    expect(o.c.initialCropBox()).toEqual({ center: [3, 4, 2], size: [10, 10, 3], yaw: 0 });

    const plain = controllerHarness();
    plain.c.setDatasets([0]);
    plain.c.addPrepared(0, plain.prepared(0, 8));
    const small = { center: [1, 1, 1] as [number, number, number], size: [1, 1, 1] as [number, number, number], yaw: 0.4 };
    h.c.setCrop(small);
    h.c.fitSite();
    plain.c.fitSite();
    closeCam(h.c.navigator.camera, fitBoxView(cropCorners(small), cam, 2, null).camera);
    expect(h.c.navigator.state?.kind).toBe('firstPerson');
    expect(h.c.navigator.camera!.position).not.toEqual(plain.c.navigator.camera!.position);
    expect(h.engine.camera.far).toBeCloseTo(farPlane(h.c.navigator.camera!.position, { min: [0, 0, 0], max: [8, 8, 8] }), 9);
  });
});

describe('UT-846 CropController のカーソルを canvas の style へ当てる', () => {
  it('grab・grabbing・既定', () => {
    const h = controllerHarness();
    const canvas = Object.assign(new EventTarget(), { getBoundingClientRect: () => ({ left: 0, top: 0 }), setPointerCapture: () => undefined, style: { cursor: '' } });
    h.c.attach(canvas as unknown as Parameters<SiteViewController['attach']>[0], new EventTarget() as unknown as Window);
    h.c.setDatasets([0]);
    h.c.addPrepared(0, h.prepared(0, 8));
    h.c.setCrop(cropBoxFromBounds({ min: [0, 0, 0], max: [8, 8, 8] }));
    // 面の丸はギズモ(設定 cropGizmo)を入れている間だけ出す(詳細設計 §10.14.4)。
    h.c.crop.setGizmo(true);
    const [x, y] = handleAt(h.c, 'face:z+');
    const seen: string[] = [];
    h.c.navigator.move(x, y);
    seen.push(canvas.style.cursor);
    h.c.navigator.down(x, y, 0, {});
    seen.push(canvas.style.cursor);
    h.c.navigator.up();
    h.c.navigator.move(2, 2);
    seen.push(canvas.style.cursor);
    expect(seen).toEqual(['grab', 'grabbing', '']);
  });
});

// ---- オービットとドールハウス(詳細設計 §12.7.2) ----

describe('UT-1071 setDollhouse は視点を動かさず、setCamera はオービットと一人称を視点を動かさずに行き来する', () => {
  it('a〜c', () => {
    const h = controllerHarness();
    h.c.setDatasets([0]);
    h.c.addPrepared(0, h.prepared(0, 8));
    const c = { position: [1, 2, 3] as const, yaw: 40, pitch: -10, fov: 60 };
    h.c.navigator.set({ ...c, position: [1, 2, 3] });
    const before = h.c.navigator.state;
    h.c.setDollhouse(true);
    expect(h.c.navigator.state).toBe(before);
    expect(h.c.view.sharedUniforms.uDollhouse.value).toBe(true);
    expect(h.c.cameraKind).toBe('firstPerson');
    h.c.setCamera('orbit', false);
    expect(h.c.cameraKind).toBe('orbit');
    const s = h.c.navigator.state;
    expect(s?.kind).toBe('orbit');
    // 入っても視点は動かない(pitch は c のまま)。
    expect(s?.kind === 'orbit' ? s.orbit.pitch : null).toBe(-10);
    expect(h.c.view.sharedUniforms.uDollhouse.value).toBe(true);
    h.c.setCamera('firstPerson', false);
    const back = h.c.navigator.state;
    expect(back?.kind).toBe('firstPerson');
    if (back?.kind === 'firstPerson') {
      back.cam.position.forEach((v, i) => expect(v).toBeCloseTo(c.position[i]!, 9));
      expect(back.cam).toMatchObject({ yaw: 40, pitch: -10, fov: 60 });
    }
    h.c.setDollhouse(false);
    expect(h.c.view.sharedUniforms.uDollhouse.value).toBe(false);
  });
});

describe('UT-1029 オービットの入切で視点は変わらず、入れると視線の上の注視点のオービット、切ると今のカメラの一人称になる', () => {
  const site = { min: [0, 0, 0], max: [8, 8, 8] } as const;
  const center = [4, 4, 4] as const;
  it('a. 入る b. 戻る', () => {
    const h = controllerHarness();
    h.c.setDatasets([0]);
    h.c.addPrepared(0, h.prepared(0, 8));
    const c = { position: [1, 2, 3] as const, yaw: 40, pitch: -10, fov: 60 };
    h.c.navigator.set({ ...c, position: [1, 2, 3] });
    const setOrbit = vi.spyOn(h.c.navigator, 'setOrbit');
    const setFirstPerson = vi.spyOn(h.c.navigator, 'setFirstPerson');
    h.c.setCamera('orbit', true);
    const orbit = orbitKeeping({ ...c, position: [1, 2, 3] }, center);
    expect(setOrbit).toHaveBeenCalledExactlyOnceWith(orbit, false);
    const cam = h.c.navigator.camera!;
    cam.position.forEach((v, i) => expect(v).toBeCloseTo(c.position[i]!, 9));
    expect(cam.yaw).toBe(40);
    expect(cam.pitch).toBe(-10);
    h.c.setCamera('firstPerson', true);
    expect(setFirstPerson).toHaveBeenCalledExactlyOnceWith(orbitToCamera(orbit), false);
  });
  it('c. 見上げている視点では下からも見られるオービット', () => {
    const h = controllerHarness();
    h.c.setDatasets([0]);
    h.c.addPrepared(0, h.prepared(0, 8));
    h.c.navigator.set({ position: [1, 2, 3], yaw: 40, pitch: 20, fov: 60 });
    h.c.setCamera('orbit', true);
    expect(h.c.navigator.state).toMatchObject({ kind: 'orbit', orbit: { pitch: 20, pitchMax: 89.9 } });
  });
  it('d. オービットで開いたサイトから戻っても視点は変わらない', () => {
    const h = controllerHarness();
    h.c.setDatasets([0]);
    h.c.setCamera('orbit', false);
    h.c.addPrepared(0, h.prepared(0, 8));
    const orbit = orbitView(site, 2, FIT_YAW_DEG);
    const setFirstPerson = vi.spyOn(h.c.navigator, 'setFirstPerson');
    h.c.setCamera('firstPerson', true);
    expect(setFirstPerson).toHaveBeenCalledExactlyOnceWith(orbitToCamera(orbit), false);
    expect(setFirstPerson).not.toHaveBeenCalledWith(fitView(site, 2).camera, expect.anything());
  });
});

describe('UT-1030 視点を持つ前に受けた表示の種類で最初の視点を置く', () => {
  const site = { min: [0, 0, 0], max: [8, 8, 8] } as const;
  it('a. ドールハウス b. 通常', () => {
    const a = controllerHarness();
    a.c.setDatasets([0]);
    a.c.setCamera('orbit', false);
    expect(a.c.navigator.camera).toBeNull();
    a.c.addPrepared(0, a.prepared(0, 8));
    expect(a.c.navigator.state).toEqual({ kind: 'orbit', orbit: orbitView(site, 2, FIT_YAW_DEG) });
    expect(a.c.navigator.camera).toEqual(orbitToCamera(orbitView(site, 2, FIT_YAW_DEG)));
    const b = controllerHarness();
    b.c.setDatasets([0]);
    b.c.setCamera('orbit', false);
    b.c.setCamera('firstPerson', false);
    b.c.addPrepared(0, b.prepared(0, 8));
    expect(b.c.navigator.state).toEqual({ kind: 'firstPerson', cam: fitView(site, 2).camera });
  });
});

describe('UT-1031 ドールハウスの間の全体を表示と当て直しはドールハウスの視点で置く', () => {
  const site = { min: [0, 0, 0], max: [8, 8, 8] } as const;
  const wide = { min: [0, 0, 0], max: [80, 80, 80] } as const;
  const inDollhouse = () => {
    const h = controllerHarness();
    h.c.setDatasets([0, 1]);
    h.c.setCamera('orbit', false);
    h.c.addPrepared(0, h.prepared(0, 8));
    const s = h.c.navigator.state;
    if (s?.kind !== 'orbit') throw new Error('not orbit');
    h.c.navigator.setOrbit({ ...s.orbit, yaw: 120, distance: 3 }, false);
    return h;
  };
  it('a. 全体を表示(b. 天井の間の全体を表示は 2026-11-07 に階の切り取りとともに廃止)', () => {
    // 全体を表示は今の方位・仰角のまま見せる範囲の 8 頂点を収める(詳細設計 §5.6.1)。
    const kept = (box: { readonly min: readonly number[]; readonly max: readonly number[] }) => {
      const o = orbitView(box as never, 2, 120);
      return { kind: 'orbit', orbit: { ...o, distance: fitBoxDistance(boxCorners(box as never), o, 2, o.fov) } };
    };
    const a = inDollhouse();
    a.c.fitSite();
    expect(a.c.navigator.state).toEqual(kept(showBox(site, null)));
  });
  it('c. 操作なしで箱が広がる d. 入る動きの後に箱が広がる', () => {
    const c = inDollhouse();
    c.c.addPrepared(1, c.prepared(0, 80));
    expect(c.c.navigator.state).toEqual({ kind: 'orbit', orbit: orbitView(wide, 2, 120) });
    const d = controllerHarness();
    d.c.setDatasets([0, 1]);
    d.c.addPrepared(0, d.prepared(0, 8));
    d.c.setCamera('orbit', true);
    d.runFrame();
    d.advance(600);
    d.runFrame();
    expect(d.c.userMoved).toBe(false);
    d.c.addPrepared(1, d.prepared(0, 80));
    expect(d.c.navigator.state).toEqual({ kind: 'orbit', orbit: orbitView(wide, 2, FIT_YAW_DEG) });
  });
});

describe('UT-1032 クロップの奥行きを当てても視点を動かさず選び直さず、サイトを切り替えてからオービットを切っても視点を動かさない', () => {
  it('a. 奥行き 1〜5(天井の高さは 2026-11-07 に奥行きのスラブへ置き換えた)', () => {
    const h = controllerHarness();
    h.c.setDatasets([0]);
    h.c.setCamera('orbit', false);
    h.c.addPrepared(0, h.prepared(0, 8));
    const setDepth = vi.spyOn(h.c.view, 'setDepth');
    const update = vi.spyOn(h.c.view, 'update');
    const before = h.c.navigator.camera;
    h.c.setDepthCrop({ near: 1, far: 5 });
    expect(setDepth).toHaveBeenCalledOnce();
    expect(setDepth.mock.lastCall![0]).toMatchObject({ near: 1, far: 5, origin: before!.position });
    expect(update).not.toHaveBeenCalled();
    expect(h.c.navigator.camera).toBe(before);
    h.c.setDepthCrop(null);
    expect(h.c.view.depth).toBeNull();
  });
  it('b. サイトを切り替えてから切っても、今のオービットのカメラのまま', () => {
    const h = controllerHarness();
    h.c.setDatasets([0]);
    h.c.addPrepared(0, h.prepared(0, 8));
    h.c.navigator.set({ position: [1, 2, 3], yaw: 40, pitch: 0, fov: 60 });
    h.c.setCamera('orbit', false);
    h.c.setDatasets([0]);
    h.c.addPrepared(0, h.prepared(0, 20));
    const state = h.c.navigator.state;
    expect(state?.kind).toBe('orbit');
    const setFirstPerson = vi.spyOn(h.c.navigator, 'setFirstPerson');
    h.c.setCamera('firstPerson', true);
    expect(setFirstPerson).toHaveBeenCalledExactlyOnceWith(orbitToCamera(state?.kind === 'orbit' ? state.orbit : orbitView({ min: [0, 0, 0], max: [20, 20, 20] }, 2, FIT_YAW_DEG)), false);
    expect(setFirstPerson).not.toHaveBeenCalledWith(fitView({ min: [0, 0, 0], max: [20, 20, 20] }, 2).camera, expect.anything());
  });
});

describe('UT-988 平面図の間はナビゲータを止めて入力を平面図へ渡し、切り替えで視点を当て直す', () => {
  it('P で始め、Q へ動かして 3D・平面図・終える', () => {
    const h = controllerHarness();
    h.c.setDatasets([0]);
    h.c.addPrepared(0, h.prepared(0, 8));
    const P = h.c.navigator.camera!;
    h.c.beginMeasure();
    expect(h.c.planOn).toBe(true);
    expect(h.engine.activeCamera).toBeInstanceOf(OrthographicCamera);
    // 平面図の間はナビゲータが入力を受けない。
    h.c.navigator.down(0, 0, 0, {});
    h.c.navigator.move(50, 0);
    expect(h.c.navigator.camera).toEqual(P);
    const Q = { cx: 3, cy: 4, height: 6 };
    h.c.setPlanView(Q);
    h.c.setPlan(false);
    expect(h.c.navigator.camera).toEqual(P);
    expect(h.engine.activeCamera).toBeInstanceOf(PerspectiveCamera);
    h.c.setPlan(true);
    expect(h.c.planView).toEqual(Q);
    // 重ね表示の差し替えは Scene に 1 組だけ置く。
    const a = new VolumeLayer();
    const b = new VolumeLayer();
    h.c.setOverlay(a);
    h.c.setOverlay(b);
    h.c.setOverlay(b);
    expect(h.engine.scene.children.filter((o) => o.name === 'volume')).toEqual([b.group]);
    h.c.endMeasure();
    expect(h.c.planOn).toBe(false);
    expect(h.c.navigator.camera).toEqual(P);
    expect(h.engine.scene.children.filter((o) => o.name === 'volume')).toEqual([]);
  });
});

/** 実物の口から型を取った偽の持ち手。 */
/** 修飾なしの左の押下。 */
const LEFT = { button: 0, shift: false, ctrl: false, alt: false, pointerId: 1 } as const;

function claimOf(name: string, downResult: boolean, log: string[]): PointerClaim {
  return {
    down: () => (log.push(`${name}.down`), downResult),
    move: () => void log.push(`${name}.move`),
    up: () => void log.push(`${name}.up`),
    cancel: () => void log.push(`${name}.cancel`),
    hover: () => void log.push(`${name}.hover`),
    click: () => void log.push(`${name}.click`),
    key: () => (log.push(`${name}.key`), false),
    lookDelayPx: () => 0,
  };
}

describe('持ち手の列(詳細設計 §13.9.2)', () => {
  it('UT-1140 SiteViewController は複数の持ち手を先の順に問い、計測が先', () => {
    for (const [first, second, expected] of [
      [true, true, ['measure.down', 'measure.move', 'measure.up']],
      [false, true, ['measure.down', 'other.down', 'other.move', 'other.up']],
      [false, false, ['measure.down', 'other.down']],
    ] as const) {
      const log: string[] = [];
      const c = combineClaims([claimOf('measure', first, log), claimOf('other', second, log)]);
      const taken = c.down(0, 0, 0, LEFT);
      if (taken) {
        c.move(1, 1);
        c.up(1, 1, 0);
      }
      expect(log).toEqual(expected);
      expect(taken).toBe(first || second);
    }
    // 計測が先: 置いた SiteViewController の列は計測の持ち手から問う。
    const log: string[] = [];
    const writer = { render: () => undefined, labelAt: () => null };
    const events = { add: vi.fn(), update: vi.fn(), select: vi.fn(), confirmRemove: vi.fn(), tool: vi.fn(), section: vi.fn(), cursor: vi.fn() };
    const h = controllerHarness(undefined, { extra: { measure: { writer, events, nameFor: () => 'n', newId: () => 'i' }, pointerClaims: [claimOf('other', true, log)] } });
    h.c.setDatasets([0]);
    h.c.addPrepared(0, h.prepared(0, 8));
    const spy = vi.spyOn(h.c.measure!, 'down');
    h.c.navigator.down(0, 0, 0, {});
    expect(spy).toHaveBeenCalledOnce();
    expect(log).toEqual(['other.down']);
    h.c.navigator.move(30, 0);
    expect(log).toEqual(['other.down', 'other.move']);
    // 3 つ目: どちらも取らなければ見回す。
    const none = controllerHarness();
    none.c.setDatasets([0]);
    none.c.addPrepared(0, none.prepared(0, 8));
    const yaw = none.c.navigator.camera!.yaw;
    none.c.navigator.down(0, 0, 0, {});
    none.c.navigator.move(30, 0);
    expect(none.c.navigator.camera!.yaw).not.toBe(yaw);
  });

  it('データセットの表示の切り替え・サイトの切り替え・入力の止めで置いている計測をやめ、「見る」は向きを保つ', () => {
    const writer = { render: () => undefined, labelAt: () => null };
    const tool: (string | null)[] = [];
    const events = { add: vi.fn(), update: vi.fn(), select: vi.fn(), confirmRemove: vi.fn(), tool: (k: string | null) => void tool.push(k), section: vi.fn(), cursor: vi.fn() };
    const h = controllerHarness(undefined, { extra: { measure: { writer, events, nameFor: () => 'n', newId: () => 'i' } } });
    h.c.setDatasets([0, 1]);
    h.c.addPrepared(0, h.prepared(0, 8));
    const m = h.c.measure!;
    m.setTool('polyline');
    h.c.setHidden(new Set());
    expect(m.state.mode).toBe('armed');
    h.c.setHidden(new Set([1]));
    expect(m.state.mode).toBe('idle');
    m.setTool('polyline');
    h.c.setInputEnabled(false);
    expect(m.state.mode).toBe('idle');
    h.c.setInputEnabled(true);
    m.setTool('areaFree');
    h.c.setDatasets([0]);
    expect(m.state.mode).toBe('idle');
    expect(tool).toEqual(['polyline', null, 'polyline', null, 'areaFree', null]);
    h.c.addPrepared(0, h.prepared(0, 8));
    const before = h.c.navigator.camera!;
    h.c.fitPoints([[100, 100, 0]]);
    const after = h.c.navigator.camera!;
    expect([after.yaw, after.pitch]).toEqual([before.yaw, before.pitch]);
    expect(h.c.userMoved).toBe(true);
    h.runFrame();
  });
});

// ---- POI(詳細設計 §9.4.4〜§9.4.7・§9.5)----

const marker = (id: number, location: readonly [number, number, number]) => ({ id, location, importance: 0, iconId: null });
const poiPoints = (scene: Scene): Points => scene.children.find((o): o is Points => o instanceof Points && o.renderOrder === POI_RENDER_ORDER)!;
const key = (code: string, target: unknown = null) => ({ code, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, preventDefault: () => undefined, target });

describe('UT-682 POI の箱は遠平面にだけ入れ、初期視点と全体を表示の箱に入れない', () => {
  it('初期視点と全体を表示は POI が無いときと同じで、遠平面が (500, 0, 0) を含む', () => {
    const plain = controllerHarness();
    plain.c.setDatasets([0]);
    plain.c.addPrepared(0, plain.prepared(0, 10));
    const withPoi = controllerHarness();
    withPoi.c.setDatasets([0]);
    withPoi.c.setPois([marker(1, [500, 0, 0])]);
    withPoi.c.addPrepared(0, withPoi.prepared(0, 10));
    expect(withPoi.c.navigator.camera).toEqual(plain.c.navigator.camera);
    withPoi.c.fitSite();
    plain.c.fitSite();
    expect(withPoi.c.navigator.camera).toEqual(plain.c.navigator.camera);
    const p = withPoi.c.navigator.camera!.position;
    const distance = Math.hypot(500 - p[0], 0 - p[1], 0 - p[2]);
    expect(withPoi.engine.camera.far).toBeGreaterThan(distance);
    expect(plain.engine.camera.far).toBeLessThan(distance);
  });
});

describe('UT-683 印は視点が決まった後だけ出し、ホバーとクリックを当たり判定へつなぐ', () => {
  const setup = () => {
    const h = controllerHarness();
    const events: PoiPointerEvent[] = [];
    h.c.onPoiPointer((e) => events.push(e));
    h.c.setDatasets([0]);
    return { ...h, events };
  };

  it('a. 準備の前は出さず当たらない、b. 準備の後は出す、c. 印を消すと出さない', () => {
    const h = setup();
    h.c.setPois([marker(1, [5, 5, 5])]);
    expect(poiPoints(h.engine.scene).visible).toBe(false);
    expect(h.c.poiScreenPositions()).toEqual([]);
    h.c.navigator.hover(100, 50);
    expect(h.events.at(-1)).toEqual({ kind: 'hover', id: null, x: 100, y: 50 });
    h.c.addPrepared(0, h.prepared(0, 10));
    expect(poiPoints(h.engine.scene).visible).toBe(true);
    const [p] = h.c.poiScreenPositions();
    expect(p!.id).toBe(1);
    expect(p!.x).toBeCloseTo(100, 6);
    expect(p!.y).toBeCloseTo(50, 6);
    // 表示を切る(サービスが空の列を渡す)。
    h.c.setPois([]);
    expect(poiPoints(h.engine.scene).visible).toBe(false);
    h.c.navigator.hover(100, 50);
    expect(h.events.at(-1)).toEqual({ kind: 'hover', id: null, x: 100, y: 50 });
  });

  it('移動は当たった ID と位置、印の上のクリックは ID、無いところは null。Escape はフォーカスなしだけ', () => {
    const h = setup();
    h.c.setPois([marker(1, [5, 5, 5])]);
    h.c.addPrepared(0, h.prepared(0, 10));
    h.c.navigator.hover(103, 52);
    expect(h.events.at(-1)).toEqual({ kind: 'hover', id: 1, x: 103, y: 52 });
    h.c.navigator.press(100, 50, 0, false);
    h.c.navigator.release(101, 50);
    expect(h.events.at(-1)).toEqual({ kind: 'click', id: 1 });
    h.c.navigator.press(10, 10, 0, false);
    h.c.navigator.release(10, 10);
    expect(h.events.at(-1)).toEqual({ kind: 'click', id: null });
    const before = h.events.length;
    h.c.navigator.keydown(key('Escape', { tagName: 'INPUT', type: 'text' }));
    expect(h.events).toHaveLength(before);
    h.c.navigator.keydown(key('Escape'));
    expect(h.events.at(-1)).toEqual({ kind: 'escape' });
  });

  it('選択中の印は手前に描き、状態だけの変更でも列を渡し直す', () => {
    const h = setup();
    h.c.setPois([marker(1, [5, 5, 5]), marker(2, [5, 5, 5])]);
    h.c.addPrepared(0, h.prepared(0, 10));
    h.c.setPoiState(1, null);
    expect(h.c.poiScreenPositions().map((p) => p.id)).toEqual([2, 1]);
    h.c.navigator.hover(100, 50);
    expect(h.events.at(-1)).toMatchObject({ kind: 'hover', id: 1 });
    expect(h.c.focusPoi(1)).toBe(true);
    expect(h.c.focusPoi(99)).toBe(false);
  });
});

describe('UT-4340 パノラマの表示の間は、visibility_check の POI を奥行きの判定で隠して当たりからも外し、印の外のホバー・クリックを当たりへつなぐ', () => {
  it('a 隠れる・b 隠れない POI と occlude の無い POI・c 点群の表示では受けない・d 判定を外す', () => {
    const h = controllerHarness();
    const events: PoiPointerEvent[] = [];
    h.c.onPoiPointer((e) => events.push(e));
    h.c.setDatasets([0]);
    h.c.setPois([{ ...marker(1, [5, 5, 5]), occlude: true }]);
    h.c.addPrepared(0, h.prepared(0, 10));
    const [p] = h.c.poiScreenPositions();
    // c: 点群の表示の間は panoPoiPointer を受けない。
    h.c.panoPoiPointer({ kind: 'hover', x: p!.x, y: p!.y });
    expect(events).toEqual([]);
    h.c.setPanoMode(true);
    let hidden = true;
    h.c.setPanoHidden(() => hidden);
    // a: 隠れた POI は描く列にも当たりにも無い。
    expect(h.c.poiScreenPositions()).toEqual([]);
    h.c.panoPoiPointer({ kind: 'hover', x: p!.x, y: p!.y });
    expect(events.at(-1)).toEqual({ kind: 'hover', id: null, x: p!.x, y: p!.y });
    expect(h.c.poiIdAt(p!.x, p!.y)).toBeNull();
    // b: 隠れなければホバーとクリックで当たる。occlude の無い POI は判定に依らない。
    hidden = false;
    h.c.refreshPois();
    h.c.panoPoiPointer({ kind: 'hover', x: p!.x, y: p!.y });
    expect(events.at(-1)).toEqual({ kind: 'hover', id: 1, x: p!.x, y: p!.y });
    h.c.panoPoiPointer({ kind: 'click', x: p!.x, y: p!.y });
    expect(events.at(-1)).toEqual({ kind: 'click', id: 1 });
    h.c.panoPoiPointer({ kind: 'leave' });
    expect(events.at(-1)).toEqual({ kind: 'leave' });
    hidden = true;
    h.c.setPois([marker(2, [5, 5, 5])]);
    expect(h.c.poiIdAt(p!.x, p!.y)).toBe(2);
    // d: 判定を外すと隠さない。
    h.c.setPois([{ ...marker(1, [5, 5, 5]), occlude: true }]);
    h.c.setPanoHidden(null);
    expect(h.c.poiIdAt(p!.x, p!.y)).toBe(1);
  });
});

describe('UT-4355 パノラマの表示の間は POI の印の深度を比べず(戻ると比べる)、panoHides は隠れの判定へ 3D モデルの寄せ PANO_MODEL_OCCLUDE_BIAS_M を渡す', () => {
  it('a 点群の表示・b パノラマの表示・c 点群の表示へ戻る', () => {
    const h = controllerHarness();
    const material = poiPoints(h.engine.scene).material as import('three').ShaderMaterial;
    const seen: (number | undefined)[] = [];
    h.c.setPanoHidden((_p, bias) => (seen.push(bias), true));
    // a: 点群の表示は深度を比べ、panoHides は偽(判定を呼ばない)。
    expect(material.depthTest).toBe(true);
    expect(h.c.panoHides([1, 2, 3])).toBe(false);
    expect(seen).toEqual([]);
    // b: パノラマの表示は比べず、panoHides は 0.1 m の寄せで問う。
    h.c.setPanoMode(true);
    expect(material.depthTest).toBe(false);
    expect(h.c.panoHides([1, 2, 3])).toBe(true);
    expect(seen.at(-1)).toBe(PANO_MODEL_OCCLUDE_BIAS_M);
    expect(PANO_MODEL_OCCLUDE_BIAS_M).toBe(0.1);
    // c: 戻ると比べる。
    h.c.setPanoMode(false);
    expect(material.depthTest).toBe(true);
    h.c.setPanoHidden(null);
  });
});

describe('UT-4311 選び直しの POI の並べ直しは、並び・絵・状態が前と同じなら描き直さない', () => {
  it('a 同じ・b 状態が替わる・c 印の列を替える・d 印が無いまま', () => {
    const h = controllerHarness();
    h.c.setDatasets([0]);
    h.c.setPois([marker(1, [2, 2, 2]), marker(2, [8, 8, 8])]);
    h.c.addPrepared(0, h.prepared(0, 10));
    h.runFrame();
    const render = h.engine.requestRender as ReturnType<typeof vi.fn>;
    let n = render.mock.calls.length;
    h.c.reselectNow();
    expect(render.mock.calls.length).toBe(n);
    h.c.setPoiState(1, null);
    expect(render.mock.calls.length).toBe(n + 1);
    n = render.mock.calls.length;
    h.c.setPois([marker(1, [2, 2, 2]), marker(2, [8, 8, 8])]);
    expect(render.mock.calls.length).toBeGreaterThan(n);
    h.c.setPois([]);
    n = render.mock.calls.length;
    h.c.reselectNow();
    expect(render.mock.calls.length).toBe(n);
  });
});

describe('UT-684 カメラが動いたら重なりの順を 100 ms に 1 回並べ直し、視点の移動の後は当て直さない', () => {
  it('a. 10 ms ごとの視点の変更で、99 ms の間は並べ直さず 100 ms の境で 1 回', () => {
    const h = controllerHarness();
    h.c.setDatasets([0]);
    h.c.setPois([marker(1, [2, 2, 2]), marker(2, [8, 8, 8])]);
    h.c.addPrepared(0, h.prepared(0, 10));
    const draw = vi.spyOn(PoiLayer.prototype, 'setMarkers');
    let x = 0;
    h.c.navigator.down(0, 0, 0, {});
    const moveOnce = (): void => {
      x += 10;
      h.c.navigator.move(x, 0);
    };
    for (let i = 0; i < 9; i++) {
      h.runTo(10);
      moveOnce();
    }
    h.runTo(9);
    expect(draw).toHaveBeenCalledTimes(0);
    h.runTo(1);
    expect(draw).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 20; i++) {
      h.runTo(10);
      moveOnce();
    }
    expect(draw).toHaveBeenCalledTimes(3);
    draw.mockRestore();
  });

  it('b. POI への視点の移動の後に届いた準備では視点を当て直さない', () => {
    const h = controllerHarness();
    h.c.setDatasets([0, 1]);
    h.c.setPois([marker(1, [2, 2, 2])]);
    h.c.addPrepared(0, h.prepared(0, 10));
    expect(h.c.focusPoi(1)).toBe(true);
    for (let i = 0; i < 6; i++) {
      h.advance(100);
      h.runFrame();
    }
    const moved = h.c.navigator.camera!;
    expect(Math.hypot(2 - moved.position[0], 2 - moved.position[1], 2 - moved.position[2])).toBeCloseTo(8, 6);
    h.c.addPrepared(1, h.prepared(0, 100));
    expect(h.c.navigator.camera).toEqual(moved);
    expect(h.c.userMoved).toBe(true);
  });
});

describe('機能の間の入力の取り合いと表示の範囲(詳細設計 §13.9.2)', () => {
  it('UT-1143 持ち手はクロップの取っ手 > 計測の順に問い、取った持ち手の dragging を列が返す', () => {
    const writer = { render: () => undefined, labelAt: () => null };
    const events = { add: vi.fn(), update: vi.fn(), select: vi.fn(), confirmRemove: vi.fn(), tool: vi.fn(), section: vi.fn(), cursor: vi.fn() };
    const h = controllerHarness(undefined, { extra: { measure: { writer, events, nameFor: () => 'n', newId: () => 'i' } } });
    h.c.setDatasets([0]);
    h.c.addPrepared(0, h.prepared(0, 8));
    const crop = vi.spyOn(h.c.crop, 'down');
    const measure = vi.spyOn(h.c.measure!, 'down');
    h.c.navigator.down(0, 0, 0, {});
    expect(crop).toHaveBeenCalledOnce();
    expect(measure).toHaveBeenCalledOnce();
    expect(crop.mock.invocationCallOrder[0]!).toBeLessThan(measure.mock.invocationCallOrder[0]!);
    const log: string[] = [];
    const dragging: PointerClaim = { ...claimOf('crop', true, log), dragging: true };
    const list = combineClaims([dragging, claimOf('measure', true, log)]);
    expect(list.dragging).toBe(false);
    list.down(0, 0, 0, LEFT);
    expect(list.dragging).toBe(true);
    expect(log).toEqual(['crop.down']);
  });

  it('UT-687 POI の印はクロップの箱の外と奥行きのスラブの外では出さない', () => {
    const h = controllerHarness();
    h.c.setDatasets([0]);
    h.c.addPrepared(0, h.prepared(0, 10));
    h.c.setPois([marker(1, [5, 5, 5]), marker(2, [5, 5, 9])]);
    expect(h.c.poiScreenPositions().map((p) => p.id).sort()).toEqual([1, 2]);
    // 奥行き: 視点から 2 つの印までの距離の間でファーを切る(天井は 2026-11-07 に奥行きのスラブへ置き換えた)。
    const cam = h.c.navigator.camera!;
    const slab = depthSlab(cam, { near: 0, far: 1 });
    const d1 = slabDistance(slab, [5, 5, 5]);
    const d2 = slabDistance(slab, [5, 5, 9]);
    const nearer = d1 < d2 ? 1 : 2;
    h.c.setDepthCrop({ near: 0, far: (d1 + d2) / 2 });
    expect(h.c.poiScreenPositions().map((p) => p.id)).toEqual([nearer]);
    h.c.setDepthCrop(null);
    h.c.setCrop({ center: [5, 5, 9], size: [2, 2, 2], yaw: 0 });
    h.c.reselectNow();
    expect(h.c.poiScreenPositions().map((p) => p.id)).toEqual([2]);
  });

  const measured = () => {
    const writer = { render: () => undefined, labelAt: () => null };
    const events = { add: vi.fn(), update: vi.fn(), select: vi.fn(), confirmRemove: vi.fn(), tool: vi.fn(), section: vi.fn(), cursor: vi.fn() };
    const h = controllerHarness(undefined, { extra: { measure: { writer, events, nameFor: () => 'n', newId: () => 'i' } } });
    const canvas = Object.assign(new EventTarget(), { getBoundingClientRect: () => ({ left: 0, top: 0 }), setPointerCapture: () => undefined, style: { cursor: '' } });
    h.c.attach(canvas as unknown as Parameters<SiteViewController['attach']>[0], new EventTarget() as unknown as Window);
    h.c.setDatasets([0]);
    h.c.addPrepared(0, h.prepared(0, 8));
    return { ...h, canvas };
  };

  it('UT-857 カーソルはクロップの取っ手の掴む形だけを当て、計測の道具と POI の印のホバーでは形を変えない', () => {
    const h = measured();
    h.c.setPoiState(null, 1);
    expect(h.canvas.style.cursor).toBe('');
    h.c.measure!.setTool('polyline');
    expect(h.canvas.style.cursor).toBe('');
    h.c.setCrop(cropBoxFromBounds({ min: [0, 0, 0], max: [8, 8, 8] }));
    // 面の丸はギズモ(設定 cropGizmo)を入れている間だけ出す(詳細設計 §10.14.4)。
    h.c.crop.setGizmo(true);
    const [x, y] = handleAt(h.c, 'face:z+');
    h.c.navigator.move(x, y);
    expect(h.canvas.style.cursor).toBe('grab');
    h.c.setPoiState(null, 2);
    expect(h.canvas.style.cursor).toBe('grab');
    h.c.navigator.down(x, y, 0, {});
    h.c.setPoiState(null, 3);
    expect(h.canvas.style.cursor).toBe('grabbing');
    h.c.navigator.up();
    h.c.setCrop(null);
    h.c.navigator.move(2, 2);
    h.c.measure!.setTool(null);
    expect(h.canvas.style.cursor).toBe('');
    h.c.setPoiState(null, null);
    expect(h.canvas.style.cursor).toBe('');
  });

  it('UT-1144 計測の道具を選んでいる間のクリックは POI を選ばない', () => {
    const h = measured();
    const events: PoiPointerEvent[] = [];
    h.c.onPoiPointer((e) => events.push(e));
    h.c.setPois([marker(1, [4, 4, 4])]);
    h.c.navigator.press(10, 10, 0, false);
    h.c.navigator.release(10, 10);
    expect(events.filter((e) => e.kind === 'click')).toHaveLength(1);
    h.c.measure!.setTool('point');
    h.c.navigator.press(10, 10, 0, false);
    h.c.navigator.release(10, 10);
    expect(events.filter((e) => e.kind === 'click')).toHaveLength(1);
  });

  it('UT-1060 ドールハウスで始めた体積の計測を終えるとオービットへ戻り、計測の間に通常へ替えたら通常の視点を残す', () => {
    const h = controllerHarness();
    h.c.setDatasets([0]);
    h.c.addPrepared(0, h.prepared(0, 8));
    h.c.setCamera('orbit', false);
    const orbit = h.c.navigator.state;
    expect(orbit?.kind).toBe('orbit');
    h.c.beginMeasure();
    h.c.setPlan(false);
    expect(h.c.navigator.state).toEqual(orbit);
    h.c.setPlan(true);
    h.c.endMeasure();
    expect(h.c.navigator.state).toEqual(orbit);
    h.c.beginMeasure();
    h.c.setCamera('firstPerson', false);
    const normal = h.c.navigator.state;
    expect(normal?.kind).toBe('firstPerson');
    h.c.endMeasure();
    expect(h.c.navigator.state).toEqual(normal);
  });
});

describe('UT-2950 パノラマの表示の間は点群を隠し、ナビゲータの入力と点群の選び直しを止め、戻すと選び直す', () => {
  it('入る・入力を受けない・選び直さない・戻す', () => {
    const h = controllerHarness();
    h.c.setDatasets([0]);
    h.c.addPrepared(0, h.prepared(0, 8));
    const before = h.c.navigator.camera!;
    const update = vi.spyOn(h.c.view, 'update');
    h.c.setPanoMode(true);
    expect(h.c.panoOn).toBe(true);
    expect(h.c.view.root.visible).toBe(false);
    h.c.navigator.down(0, 0, 0, {});
    h.c.navigator.move(50, 0);
    expect(h.c.navigator.camera).toEqual(before);
    update.mockClear();
    h.c.reselectNow();
    expect(update).not.toHaveBeenCalled();
    h.c.setPanoMode(true);
    h.c.setPanoMode(false);
    expect(h.c.panoOn).toBe(false);
    expect(h.c.view.root.visible).toBe(true);
    expect(update).toHaveBeenCalled();
  });
});

describe('UT-2951 setLook は視点を置き換え、利用者が動かしたものとして数える', () => {
  it('位置と向きと画角を置き、userMoved が真', () => {
    const h = controllerHarness();
    h.c.setDatasets([0]);
    h.c.addPrepared(0, h.prepared(0, 8));
    expect(h.c.userMoved).toBe(false);
    const cam = { position: [1, 2, 3] as const, yaw: 40, pitch: -10, fov: 70 };
    h.c.setLook(cam);
    expect(h.c.navigator.camera).toEqual(cam);
    expect(h.c.userMoved).toBe(true);
    expect(h.engine.camera.fov).toBe(70);
  });
});

describe('UT-2952 パノラマの表示の間は POI のホバー・クリックを知らせない', () => {
  it('入る前は知らせ、入った後は知らせない', () => {
    const h = controllerHarness();
    const events: PoiPointerEvent[] = [];
    h.c.onPoiPointer((e) => events.push(e));
    h.c.setDatasets([0]);
    h.c.setPois([marker(1, [5, 5, 5])]);
    h.c.addPrepared(0, h.prepared(0, 10));
    h.c.navigator.hover(100, 50);
    const n = events.length;
    expect(n).toBeGreaterThan(0);
    h.c.setPanoMode(true);
    h.c.navigator.hover(100, 50);
    h.c.navigator.press(100, 50, 0, false);
    h.c.navigator.release(100, 50);
    expect(events).toHaveLength(n);
  });
});

describe('UT-4042 隠れる印(visibility_check)は、その画素の点群が印より 0.3 m を超えて手前なら当たらず、隠れない印は当たる(詳細設計 §33.8)', () => {
  it('a. 手前に点群がある隠れる印は外れ、次の候補へ進む b. 隠れない印は点群が手前でも当たる c. 点群が印の奥なら当たる', () => {
    const h = controllerHarness();
    const events: PoiPointerEvent[] = [];
    h.c.onPoiPointer((e) => events.push(e));
    h.c.setDatasets([0]);
    h.c.setPois([{ ...marker(1, [5, 5, 5]), occlude: true }]);
    h.c.addPrepared(0, h.prepared(0, 10));
    const cam = h.engine.camera.position;
    const toward = (t: number): [number, number, number] => [cam.x + (5 - cam.x) * t, cam.y + (5 - cam.y) * t, cam.z + (5 - cam.z) * t];
    const pick = vi.spyOn(h.c, 'pickAt').mockReturnValue({ point: toward(0.5) } as unknown as ReturnType<typeof h.c.pickAt>);
    h.c.navigator.hover(100, 50);
    expect(events.at(-1)).toEqual({ kind: 'hover', id: null, x: 100, y: 50 });
    expect((poiPoints(h.engine.scene).geometry.getAttribute('aOcclude') as BufferAttribute).getX(0)).toBe(1);
    h.c.setPois([marker(1, [5, 5, 5])]);
    h.c.navigator.hover(101, 50);
    expect(events.at(-1)).toMatchObject({ kind: 'hover', id: 1 });
    h.c.setPois([{ ...marker(1, [5, 5, 5]), occlude: true }]);
    pick.mockReturnValue({ point: toward(1.01) } as unknown as ReturnType<typeof h.c.pickAt>);
    h.c.navigator.hover(102, 50);
    expect(events.at(-1)).toMatchObject({ kind: 'hover', id: 1 });
  });
});

// ---- クロップ中の視点と向きのボタン(詳細設計 §45.4) ----

const closeCam = (a: CloudCameraLike | null, b: CloudCameraLike, eps = 1e-9): void => {
  expect(a).not.toBeNull();
  a!.position.forEach((v, i) => expect(Math.abs(v - b.position[i]!)).toBeLessThanOrEqual(eps));
  expect(Math.abs(a!.yaw - b.yaw)).toBeLessThanOrEqual(eps);
  expect(Math.abs(a!.pitch - b.pitch)).toBeLessThanOrEqual(eps);
  expect(a!.fov).toBe(b.fov);
};
interface CloudCameraLike {
  readonly position: readonly number[];
  readonly yaw: number;
  readonly pitch: number;
  readonly fov: number;
}
const START = { position: [1, 2, 3] as [number, number, number], yaw: 40, pitch: -10, fov: 60 };
const CROP_BOX = cropBoxFromBounds({ min: [0, 0, 0], max: [8, 8, 8] });
function cropHarness() {
  const h = controllerHarness();
  h.c.setDatasets([0]);
  h.c.addPrepared(0, h.prepared(0, 8));
  h.c.navigator.set(START);
  return h;
}

describe('UT-5720 クロップとカメラの種類は独立: 一人称はクロップを入れても切っても一人称のまま、オービットは入れると視点を変えずにクロップのオービットにし、切ると普段のオービットへ戻す', () => {
  it('a. 一人称 b. 箱の置き換え c. 切る', () => {
    const h = cropHarness();
    h.c.setCrop(CROP_BOX);
    expect(h.c.navigator.state?.kind).toBe('firstPerson');
    closeCam(h.c.navigator.camera, START);
    h.c.setCrop({ ...CROP_BOX, yaw: 0.3 });
    closeCam(h.c.navigator.camera, START);
    h.c.setCrop(null);
    expect(h.c.navigator.state?.kind).toBe('firstPerson');
    closeCam(h.c.navigator.camera, START);
  });
  it('d. オービットの種類はクロップのオービットにし、切ると普段のオービットへ戻す', () => {
    const h = cropHarness();
    h.c.setCamera('orbit', false);
    const before = h.c.navigator.camera!;
    h.c.setCrop(CROP_BOX);
    const c = h.c.navigator.state;
    expect(c?.kind === 'orbit' ? c.orbit.pitchMax : null).toBe(89.9);
    closeCam(h.c.navigator.camera, before, 1e-6);
    expect(h.c.orient('bottom')).toBe(true);
    h.c.setCrop(null);
    const s = h.c.navigator.state;
    expect(s?.kind).toBe('orbit');
    expect(s?.kind === 'orbit' ? [s.orbit.pitch, 'pitchMax' in s.orbit] : null).toEqual([0, false]);
  });
});

describe('UT-5721 クロップ中も setCamera が視点を動かさずに種類を替え、全体を表示・パノラマの表示から戻る・fitSphere は選んでいる種類で置く(オービットはクロップのオービット)', () => {
  it('a. setCamera b. 全体を表示', () => {
    const h = cropHarness();
    h.c.setCrop(CROP_BOX);
    h.c.setCamera('orbit', false);
    const s = h.c.navigator.state;
    expect(s?.kind === 'orbit' ? s.orbit.pitchMax : null).toBe(89.9);
    closeCam(h.c.navigator.camera, START, 1e-6);
    expect(h.c.cameraKind).toBe('orbit');
    h.c.setCamera('firstPerson', false);
    expect(h.c.navigator.state?.kind).toBe('firstPerson');
    closeCam(h.c.navigator.camera, START, 1e-6);

    const f = cropHarness();
    const plain = cropHarness();
    f.c.setCrop(CROP_BOX);
    f.c.fitSite();
    plain.c.fitSite();
    expect(f.c.navigator.state?.kind).toBe('firstPerson');
    closeCam(f.c.navigator.camera, plain.c.navigator.camera!);
    const o = cropHarness();
    o.c.setCamera('orbit', false);
    o.c.setCrop(CROP_BOX);
    o.c.fitSite();
    const os = o.c.navigator.state;
    expect(os?.kind === 'orbit' ? os.orbit.pitchMax : null).toBe(89.9);
  });
  it('c. パノラマの表示から戻る d. fitSphere', () => {
    for (const kind of ['firstPerson', 'orbit'] as const) {
      const h = cropHarness();
      h.c.setCamera(kind, false);
      h.c.setCrop(CROP_BOX);
      const look = { position: [2, 2, 1.5] as [number, number, number], yaw: 10, pitch: 5, fov: 60 };
      h.c.setPanoMode(true);
      h.c.setLook(look);
      expect(h.c.navigator.state?.kind).toBe('firstPerson');
      h.c.setPanoMode(false);
      expect(h.c.navigator.state?.kind).toBe(kind);
      closeCam(h.c.navigator.camera, look);
      h.c.fitSphere([4, 4, 4], 1);
      expect(h.c.navigator.state?.kind).toBe(kind);
    }
  });
});

describe('UT-5722 orient はクロップ中に箱の中心を向いて距離を保つオービットに、一人称の間は一人称のまま置き、パノラマの表示・平面図の間は偽を返す', () => {
  it('a. クロップ中のトップ・ボトム', () => {
    const h = cropHarness();
    h.c.setCrop(CROP_BOX);
    const d0 = Math.hypot(...START.position.map((v, i) => v - CROP_BOX.center[i]!));
    for (const [b, pitch] of [['top', -89.9], ['bottom', 89.9]] as const) {
      expect(h.c.orient(b)).toBe(true);
      const s = h.c.navigator.state;
      expect(s?.kind).toBe('orbit');
      if (s?.kind !== 'orbit') return;
      expect(s.orbit.target).toEqual(CROP_BOX.center);
      expect(s.orbit.distance).toBeCloseTo(d0, 9);
      expect(s.orbit.pitch).toBe(pitch);
    }
  });
  it('b. 一人称のサイド', () => {
    const h = cropHarness();
    expect(h.c.orient('side')).toBe(true);
    const s = h.c.navigator.state;
    expect(s?.kind).toBe('firstPerson');
    expect(h.c.navigator.camera!.pitch).toBe(0);
    expect(h.c.navigator.camera!.yaw).toBe(40);
  });
  it('c. パノラマの表示 d. 平面図', () => {
    const h = cropHarness();
    h.c.setPanoMode(true);
    const s = h.c.navigator.state;
    expect(h.c.orient('top')).toBe(false);
    expect(h.c.navigator.state).toBe(s);
    h.c.setPanoMode(false);
    h.c.beginMeasure();
    expect(h.c.orient('top')).toBe(false);
  });
});

describe('UT-868 地図のドラッグの途中の箱は SiteViewController.setCrop から live 真で CropController へ渡り、視点を動かさない', () => {
  it('d', () => {
    const h = controllerHarness();
    h.c.setDatasets([0]);
    h.c.addPrepared(0, h.prepared(0, 8));
    const X = cropBoxFromBounds({ min: [0, 0, 0], max: [8, 8, 8] });
    h.c.setCrop(X);
    const cam = h.c.navigator.camera;
    const spy = vi.spyOn(h.c.crop, 'setCrop');
    const Y = { ...X, center: [5, 4, 4] as const };
    h.c.setCrop(Y, true);
    expect(spy).toHaveBeenCalledExactlyOnceWith(Y, true);
    expect(h.c.navigator.camera).toEqual(cam);
  });
});

// ---- 点群の表示の透視と平行投影の切り替え(詳細設計 §53.6。単体試験仕様 test-unit/projection.yml) ----

const orthoOf = (h: ReturnType<typeof cropHarness>): number | undefined => h.c.navigator.camera?.orthoMpp;

describe('UT-6309 setProjection(ortho) は一人称のまま視点を動かさず IVION と同じ初めの縮尺 1/15 m/px にし、オービットは注視点と向きを保って距離 20 m(クロップのオービットは距離のまま)にして、平行投影のカメラで描く', () => {
  it('a. 一人称 b. オービット c. クロップのオービット', () => {
    const h = cropHarness();
    h.c.setProjection('ortho');
    expect(h.c.projection).toBe('ortho');
    expect(h.c.navigator.state?.kind).toBe('firstPerson');
    expect(h.c.cameraKind).toBe('firstPerson');
    closeCam(h.c.navigator.camera, START);
    expect(orthoOf(h)).toBe(ORTHO_INITIAL_MPP);
    expect(h.c.navigator.firstPersonOrthoMpp).toBe(ORTHO_INITIAL_MPP);
    expect(h.engine.activeCamera).toBe(h.cameras.orthoCamera);
    expect(h.c.camera).toBe(h.cameras.orthoCamera);

    const o = cropHarness();
    o.c.setCamera('orbit', false);
    const before = orbitOf(o.c)!;
    o.c.setProjection('ortho');
    const after = orbitOf(o.c)!;
    expect(after).toEqual({ ...before, distance: expect.closeTo(20, 9) });
    expect(orthoOf(o)).toBeCloseTo(1 / 15, 12);

    const c = cropHarness();
    c.c.setCamera('orbit', false);
    c.c.setCrop(CROP_BOX);
    const crop = orbitOf(c.c)!;
    c.c.setProjection('ortho');
    expect(orbitOf(c.c)).toEqual(crop);
    expect(orthoOf(c)).toBeCloseTo(crop.distance / 300, 12);
  });
});

describe('UT-6310 setProjection(perspective) は動かしていなければ切り替える前の視点へ戻し、動かしていれば画面の中央の物の大きさを保って一人称の透視へ戻す', () => {
  it('a. 動かさない b. ホイールで見える高さを替えた c. オービットの種類', () => {
    const h = cropHarness();
    const before = h.c.navigator.state;
    h.c.setProjection('ortho');
    h.c.setProjection('perspective');
    expect(h.c.navigator.state?.kind).toBe('firstPerson');
    closeCam(h.c.navigator.camera, START);
    expect(sameNavStateLike(h.c.navigator.state, before)).toBe(true);
    expect(h.engine.activeCamera).toBe(h.cameras.camera);

    const m = cropHarness();
    m.c.setProjection('ortho');
    const h0 = orthoOf(m)!;
    // 画面の中央のホイール: 縮尺だけが 1.1 ^ (100 ÷ 40) 倍に替わり、位置は動かない
    m.c.navigator.wheel(100, 50, 100);
    const moved = m.c.navigator.camera!;
    expect(moved.orthoMpp! / h0).toBeCloseTo(1.1 ** 2.5, 9);
    closeCam(moved, START);
    // 画面の中央の点の奥行き(同じ視点でオービットへ入ったときの距離)
    const ref = cropHarness();
    ref.c.setCamera('orbit', false);
    const t = orbitOf(ref.c)!.distance;
    m.c.setProjection('perspective');
    const back = m.c.navigator.camera!;
    expect(m.c.navigator.state?.kind).toBe('firstPerson');
    expect(back.orthoMpp).toBeUndefined();
    expect([back.yaw, back.pitch, back.fov]).toEqual([START.yaw, START.pitch, START.fov]);
    // 位置は視線に沿ってだけ動き(横へずれない)、中央の点の奥行きが縮尺と同じ見かけの奥行き 縮尺 × 100 ÷ (2 tan 30°) になる
    const dir = viewDirection(back);
    const delta = [0, 1, 2].map((k) => back.position[k]! - START.position[k]!);
    const along = delta[0]! * dir[0] + delta[1]! * dir[1] + delta[2]! * dir[2];
    expect(Math.hypot(...delta.map((v, k) => v - along * dir[k]!))).toBeLessThan(1e-6);
    expect(along).toBeCloseTo(t - depthMatchingMpp(moved.orthoMpp!, 60, 100), 6);

    const o = cropHarness();
    o.c.setCamera('orbit', false);
    o.c.setProjection('ortho');
    o.c.navigator.wheel(100, 50, 100);
    o.c.setProjection('perspective');
    expect(o.c.navigator.state?.kind).toBe('orbit');
    expect(orthoOf(o)).toBeUndefined();
  });
});

const sameNavStateLike = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

describe('UT-6311 平行投影の間も setCamera で一人称とオービットを見える高さを保って行き来でき、クロップを切ると種類へ戻り、全体を表示・fitSphere は種類のまま置く', () => {
  it('a. setCamera b. クロップを切る c. 全体を表示 d. fitSphere', () => {
    const h = cropHarness();
    h.c.setProjection('ortho');
    const h0 = orthoOf(h)!;
    h.c.setCamera('orbit', false);
    expect(h.c.navigator.state?.kind).toBe('orbit');
    expect(orthoOf(h)).toBeCloseTo(h0, 9);
    expect([h.c.navigator.camera!.yaw, h.c.navigator.camera!.pitch]).toEqual([START.yaw, START.pitch].map((v) => expect.closeTo(v, 9)));
    h.c.setCamera('firstPerson', false);
    expect(h.c.navigator.state?.kind).toBe('firstPerson');
    expect(h.c.cameraKind).toBe('firstPerson');
    expect(orthoOf(h)).toBeCloseTo(h0, 9);
    // クロップとカメラの種類は独立(2026-11-06): 一人称のまま見える高さも変えない。
    h.c.setCrop(CROP_BOX);
    expect(h.c.navigator.state?.kind).toBe('firstPerson');
    expect(orthoOf(h)).toBeCloseTo(h0, 9);
    h.c.setCrop(null);
    expect(h.c.navigator.state?.kind).toBe('firstPerson');
    expect(orthoOf(h)).toBeCloseTo(h0, 9);
    h.c.fitSite();
    expect(h.c.navigator.state?.kind).toBe('firstPerson');
    expect(orthoOf(h)).toBeGreaterThan(0);
    h.c.fitSphere([4, 4, 4], 1);
    const f = h.c.navigator.camera!;
    expect(h.c.navigator.state?.kind).toBe('firstPerson');
    const dir = viewDirection(f);
    const depth = [0, 1, 2].reduce((a, k) => a + ([4, 4, 4][k]! - f.position[k]!) * dir[k]!, 0);
    expect(f.orthoMpp).toBeCloseTo((2 * depth * Math.tan(Math.PI / 6)) / 100, 8);
  });
});

const close3 = (a: readonly number[], b: readonly number[], eps: number): void => a.forEach((v, i) => expect(Math.abs(v - b[i]!)).toBeLessThanOrEqual(eps));

describe('UT-6312 パノラマの表示の間は透視で描き、点群の表示へ戻ると平行投影の一人称にする。平面図の間は平面図のカメラ', () => {
  it('a. パノラマ b. 平面図', () => {
    const h = cropHarness();
    h.c.setProjection('ortho');
    const look = { position: [2, 2, 1.5] as [number, number, number], yaw: 10, pitch: -5, fov: 60 };
    h.c.setLook(look);
    h.c.setPanoMode(true);
    expect(h.engine.activeCamera).toBe(h.cameras.camera);
    expect(h.c.navigator.camera?.orthoMpp).toBeUndefined();
    h.c.setPanoMode(false);
    expect(h.c.navigator.state?.kind).toBe('firstPerson');
    expect(h.c.navigator.camera?.orthoMpp).toBeGreaterThan(0);
    closeCam(h.c.navigator.camera, look);
    expect(h.engine.activeCamera).toBe(h.cameras.orthoCamera);
    h.c.beginMeasure();
    expect(h.engine.activeCamera).toBe(h.cameras.planCamera);
    h.c.endMeasure();
    expect(h.engine.activeCamera).toBe(h.cameras.orthoCamera);
    expect(h.c.navigator.state?.kind).toBe('firstPerson');
  });
});

describe('UT-6320 setLook は縮尺を持つ視点を平行投影の間はその縮尺で置き、透視の間は縮尺を使わない', () => {
  it('a. 平行投影 b. 透視', () => {
    const h = cropHarness();
    h.c.setProjection('ortho');
    const look = { position: [2, 2, 1.5] as [number, number, number], yaw: 10, pitch: -5, fov: 60, orthoMpp: 0.2 };
    h.c.setLook(look);
    expect(h.c.navigator.camera?.orthoMpp).toBe(0.2);
    expect(h.c.navigator.firstPersonOrthoMpp).toBe(0.2);
    expect(h.c.navigator.state?.kind === 'firstPerson' ? h.c.navigator.state.cam.orthoMpp : 0).toBeUndefined();
    const p = cropHarness();
    p.c.setLook(look);
    expect(p.c.navigator.camera?.orthoMpp).toBeUndefined();
    expect(p.c.navigator.firstPersonOrthoMpp).toBeNull();
  });
});

describe('UT-6323 平行投影のオービットで視点を寄せると、注視点は寄せる先に最も近い視線の上の点で、距離はその奥行きの物が透視と同じ見かけになる縮尺の距離', () => {
  it('fitSphere', () => {
    const h = cropHarness();
    h.c.setCamera('orbit', false);
    h.c.setProjection('ortho');
    const next = fitSphereView(h.c.navigator.camera!, [4, 4, 4], 1, 2)!;
    const depth = orbitKeeping(next, [4, 4, 4]).distance;
    h.c.fitSphere([4, 4, 4], 1);
    const o = orbitOf(h.c)!;
    const cam = h.c.navigator.camera!;
    const dir = viewDirection(cam);
    // 注視点は視線の上で (4, 4, 4) に最も近い点
    const t = [0, 1, 2].reduce((a, k) => a + ([4, 4, 4][k]! - o.target[k]!) * dir[k]!, 0);
    expect(Math.abs(t)).toBeLessThan(1e-6);
    // 距離は fitSphereView の視点から寄せる先までの奥行きの物が透視と同じ見かけになる縮尺の距離(描く面の高さ 100 px)
    expect(o.distance).toBeCloseTo(orthoDistanceMatching(o.fov, depth, 100), 9);
    expect(cam.orthoMpp).toBeCloseTo(o.distance / 300, 12);
  });
});

describe('UT-6317 平行投影でクロップ中にパノラマから点群へ戻ると、箱の中心が視点の近くでも直前の見える高さを保ち、視点は動かない', () => {
  it('パノラマから戻る', () => {
    const h = cropHarness();
    // クロップのオービットはオービットの種類のとき(2026-11-06 にクロップとカメラの種類を独立にした)。
    h.c.setProjection('ortho');
    h.c.setCamera('orbit', false);
    h.c.setCrop(CROP_BOX);
    const h0 = h.c.navigator.camera?.orthoMpp;
    expect(h0).toBeGreaterThan(0.01);
    // 撮影位置が箱の中心(注視点までの距離が 0.5 m になる所)
    const look = { position: [...CROP_BOX.center] as [number, number, number], yaw: 10, pitch: -5, fov: 60 };
    h.c.setLook(look);
    h.c.setPanoMode(true);
    h.c.setPanoMode(false);
    const s = h.c.navigator.state;
    expect(s?.kind).toBe('orbit');
    closeCam(h.c.navigator.camera, look);
    expect(h.c.navigator.camera?.orthoMpp).toBeCloseTo(h0!, 6);
    expect(s?.kind === 'orbit' ? s.orbit.distance : 0).toBeGreaterThan(0.6);
  });
  it('透視でも注視点は画面の中央の点(無ければ見せる範囲の中心)より手前にしない', () => {
    const h = cropHarness();
    h.c.setCamera('orbit', false);
    // 箱の中心 = 撮影位置(1, 1, 1)。見せる範囲の中心 (4, 4, 4) はその先にある
    h.c.setCrop({ ...CROP_BOX, center: [1, 1, 1] });
    const look = { position: [1, 1, 1] as [number, number, number], yaw: 45, pitch: -35, fov: 60 };
    h.c.setLook(look);
    h.c.setPanoMode(true);
    h.c.setPanoMode(false);
    const s = h.c.navigator.state;
    closeCam(h.c.navigator.camera, look);
    expect(s?.kind === 'orbit' ? s.orbit.distance : 0).toBeGreaterThan(0.6);
  });
});

describe('UT-6315 平行投影の間の pickQuery は光線を視線に平行にして起点を戻し、ortho を持ち、選び直しと写しは平行投影のカメラを使う', () => {
  it('a. pickQuery b. projectPoint c. 透視', () => {
    const h = cropHarness();
    h.c.setProjection('ortho');
    const cam = h.c.navigator.camera!;
    const q = h.c.pickQuery(150, 30)!;
    expect(q.ortho?.metersPerPx).toBe(cam.orthoMpp);
    expect(q.near).toBe(0);
    const f = [Math.cos((cam.pitch * Math.PI) / 180) * Math.cos((cam.yaw * Math.PI) / 180), Math.cos((cam.pitch * Math.PI) / 180) * Math.sin((cam.yaw * Math.PI) / 180), Math.sin((cam.pitch * Math.PI) / 180)];
    close3(q.ray.direction, f, 1e-12);
    const back = q.ray.origin.map((v, i) => v - cam.position[i]!).reduce((a, v, i) => a + v * f[i]!, 0);
    expect(back).toBeCloseTo(-300, 6);
    // 一人称の平行投影でも視線の上の点は画面の中央に写る
    const target = [0, 1, 2].map((k) => cam.position[k]! + f[k]! * 7) as [number, number, number];
    const p = h.c.projectPoint(target);
    close3([p!.x, p!.y], [100, 50], 1e-6);
    h.c.setProjection('perspective');
    expect(h.c.pickQuery(150, 30)!.ortho).toBeUndefined();
  });
});

describe('UT-1565 groundPickAt は地の源(点群の表示は点群、パノラマの表示は奥行きの画像の面)と 3D モデルのメッシュのうち奥行きの小さいものを返し、パノラマの表示では隠した点群を拾わず、面が無ければ null', () => {
  it('a 点群の表示 b パノラマの表示の面 c 面が無い d メッシュが手前 e メッシュが奥', () => {
    const h = cropHarness();
    const cloudHit = { point: [4, 5, 1] as const, depth: 3, source: 'cloud' as const };
    vi.spyOn(h.c.cloudPickable, 'pick').mockReturnValue(cloudHit);
    const asked: [number, number][] = [];
    let surface: { point: readonly [number, number, number]; normal: readonly [number, number, number] } | null = { point: [6, 7, 0], normal: [0, 0, 1] };
    h.c.setPanoSurface((x, y) => (asked.push([x, y]), surface));
    // a: 点群の表示は pickAt と同じ点群の当たりで、面を問わない。
    expect(h.c.groundPickAt(120, 60)).toEqual(cloudHit);
    expect(h.c.pickAt(120, 60)).toEqual(cloudHit);
    expect(asked).toEqual([]);
    // b: パノラマの表示は隠した点群ではなく、その点の面を pano の当たり(法線付き・視線の向きの奥行き)で返す。pickAt は今までどおり。
    h.c.setPanoMode(true);
    const q = h.c.pickQuery(120, 60)!;
    const hit = h.c.groundPickAt(120, 60)!;
    expect(asked).toEqual([[120, 60]]);
    expect(hit.source).toBe('pano');
    expect(hit.point).toEqual([6, 7, 0]);
    expect(hit.normal).toEqual([0, 0, 1]);
    expect(hit.depth).toBeCloseTo(pickDepth(q, [6, 7, 0]), 9);
    expect(h.c.pickAt(120, 60)).toEqual(cloudHit);
    // c: 奥行きの値が無い方向は当たり無し(点群へ落ちない)。
    surface = null;
    expect(h.c.groundPickAt(120, 60)).toBeNull();
    // d・e: 3D モデルを載せると、メッシュの当たりと奥行きで比べる。
    surface = { point: [6, 7, 0], normal: [0, 0, 1] };
    let mesh = { point: [2, 3, 2] as const, depth: hit.depth - 1, source: 'mesh' as const, normal: [1, 0, 0] as const };
    const idle: PointerClaim = { down: () => false, move: () => undefined, up: () => undefined, cancel: () => undefined, hover: () => undefined, click: () => undefined, key: () => false, lookDelayPx: () => 0 };
    const off = h.c.useModel3d({ before: idle, after: idle, panoClick: () => undefined, pickable: { pick: () => mesh }, bounds: () => null, beforeRender: () => undefined, viewChanged: () => undefined, cursor: () => '' });
    expect(h.c.groundPickAt(120, 60)).toEqual(mesh);
    mesh = { ...mesh, depth: hit.depth + 1 };
    expect(h.c.groundPickAt(120, 60)!.source).toBe('pano');
    off();
    h.c.setPanoMode(false);
  });
});

describe('UT-6517 addLodView の口は選び直しに足され、パノラマの表示の間は足した口だけで選び直し、口が無ければ選び直さない', () => {
  it('点群の表示は 2 つ、パノラマの表示は足した口だけ、外した後のパノラマの表示は選び直さない', () => {
    const h = controllerHarness();
    h.c.setDatasets([0]);
    h.c.addPrepared(0, h.prepared(0, 8));
    const extra = { camera: new OrthographicCamera(-1, 1, 1, -1, 1, 100), height: 50 };
    const off = h.c.addLodView(() => extra);
    const updateViews = vi.spyOn(h.c.view, 'updateViews');
    h.c.reselectNow();
    expect(updateViews).toHaveBeenLastCalledWith([{ camera: h.engine.activeCamera, height: 100 }, extra]);
    h.c.setPanoMode(true);
    updateViews.mockClear();
    h.c.reselectNow();
    expect(updateViews).toHaveBeenCalledTimes(1);
    expect(updateViews).toHaveBeenLastCalledWith([extra]);
    off();
    updateViews.mockClear();
    h.c.reselectNow();
    expect(updateViews).not.toHaveBeenCalled();
  });
});

// ---- ビューの固定(詳細設計 §60.4。単体試験仕様 test-unit/view-lock.yml) ----

function lockHarness() {
  const locks: string[] = [];
  const h = controllerHarness(undefined, { extra: { viewLockChanged: (l) => locks.push(l) } });
  h.c.setDatasets([0, 1]);
  h.c.addPrepared(0, h.prepared(0, 8));
  h.c.addPrepared(1, h.prepared(20, 30));
  h.c.navigator.set(START);
  return { ...h, locks };
}
const orbitOf = (c: SiteViewController) => {
  const s = c.navigator.state;
  return s?.kind === 'orbit' ? s.orbit : null;
};

describe('UT-6706 setViewLock(top・bottom) は今の高さ・方位を保って焦点の真上(真下)へアニメーションなしで置き、平行投影の見える高さを保ち、知らせを呼ぶ', () => {
  it('a. 一人称からトップ b. オービットからボトム', () => {
    const h = lockHarness();
    expect(h.c.setViewLock('top')).toBe(true);
    const cam = h.c.navigator.camera!;
    // 画面の中央に点が無いので、焦点は視線の 5 m 先(向きのボタンの回転の中心と同じ)。
    const f = viewDirection(START).map((v, i) => START.position[i]! + v * 5);
    close3(cam.position, [f[0]!, f[1]!, START.position[2]], 1e-9);
    expect([cam.yaw, cam.pitch, cam.fov]).toEqual([40, -89.9, 60]);
    expect(h.c.navigator.state?.kind).toBe('firstPerson');
    expect(h.c.viewLock).toBe('top');
    expect(h.locks).toEqual(['top']);
    expect(h.c.userMoved).toBe(true);

    const o = lockHarness();
    o.c.setCamera('orbit', false);
    const target = orbitOf(o.c)!.target;
    const z = o.c.navigator.camera!.position[2];
    expect(o.c.setViewLock('bottom')).toBe(true);
    const b = o.c.navigator.camera!;
    close3(b.position, [target[0], target[1], z], 1e-9);
    expect(b.pitch).toBe(89.9);
    expect(o.c.navigator.state?.kind).toBe('firstPerson');
  });
  it('c. 平行投影の見える高さを保つ d. 同じ種類は何もしない', () => {
    const h = lockHarness();
    h.c.setProjection('ortho');
    const h0 = h.c.navigator.camera!.orthoMpp!;
    h.c.setViewLock('top');
    expect(h.c.navigator.camera!.orthoMpp).toBeCloseTo(h0, 9);
    const cam = h.c.navigator.camera;
    expect(h.c.setViewLock('top')).toBe(true);
    expect(h.c.navigator.camera).toBe(cam);
    expect(h.locks).toEqual(['top']);
  });
});

/** 画面の中央の点を差し替える(null は当たりなし)。 */
const pickCenter = (c: SiteViewController, point: readonly [number, number, number] | null) =>
  vi.spyOn(c, 'pickAt').mockReturnValue(point === null ? null : ({ point: [...point], depth: 1, source: 'cloud' } as unknown as ReturnType<SiteViewController['pickAt']>));
const dist3 = (a: readonly number[], b: readonly number[]): number => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);

describe('UT-6707 setViewLock(side) はクロップ無しなら画面の中央の点、クロップ中は箱の中心を注視点に仰角 0° のオービットへ置き、データセットの入切では追わず、クロップの箱は追い、切っても中心を残す。トップの固定はクロップを入れてもクロップのオービットへ替えない', () => {
  it('a. 画面の中央の点とデータセットの入切', () => {
    const h = lockHarness();
    pickCenter(h.c, [5, 6, 7]);
    h.c.setViewLock('side');
    const o = orbitOf(h.c)!;
    expect(o.target).toEqual([5, 6, 7]);
    expect([o.yaw, o.pitch, 'pitchMax' in o]).toEqual([40, 0, false]);
    expect(o.distance).toBeCloseTo(dist3(START.position, [5, 6, 7]), 9);
    h.c.setHidden(new Set([1]));
    h.c.setHidden(new Set());
    expect(orbitOf(h.c)).toEqual(o);
  });
  it('b. クロップの箱の中心と置き換えの追従・切っても残す c. トップの固定はクロップのオービットへ替えない', () => {
    const h = lockHarness();
    const pick = pickCenter(h.c, [5, 6, 7]);
    h.c.setCrop(CROP_BOX);
    h.c.setViewLock('side');
    expect(pick).not.toHaveBeenCalled();
    const o = orbitOf(h.c)!;
    expect(o.target).toEqual([4, 4, 4]);
    h.c.setCrop({ ...CROP_BOX, center: [6, 5, 4] }, true);
    const m = orbitOf(h.c)!;
    expect(m.target).toEqual([6, 5, 4]);
    expect([m.distance, m.yaw, m.pitch, 'pitchMax' in m]).toEqual([o.distance, o.yaw, 0, false]);
    h.c.setCrop(null);
    expect(orbitOf(h.c)!.target).toEqual([6, 5, 4]);
    const t = lockHarness();
    t.c.setViewLock('top');
    const cam = t.c.navigator.camera;
    t.c.setCrop(CROP_BOX);
    expect(t.c.navigator.state?.kind).toBe('firstPerson');
    expect(t.c.navigator.camera).toBe(cam);
  });
});

describe('UT-6708 固定を解くと視点を動かさずに種類を戻す: 一人称・オービットの種類・クロップのオービット', () => {
  it('a. 一人称 b. オービットの種類 c. クロップ中', () => {
    const h = lockHarness();
    h.c.setViewLock('side');
    const cam = h.c.navigator.camera!;
    expect(h.c.setViewLock('none')).toBe(true);
    expect(h.c.navigator.state?.kind).toBe('firstPerson');
    closeCam(h.c.navigator.camera, cam);
    expect(h.locks).toEqual(['side', 'none']);

    const o = lockHarness();
    o.c.setCamera('orbit', false);
    o.c.setViewLock('top');
    const top = o.c.navigator.camera!;
    o.c.setViewLock('none');
    expect(o.c.navigator.state?.kind).toBe('orbit');
    closeCam(o.c.navigator.camera, top, 1e-6);

    const c = lockHarness();
    c.c.setCamera('orbit', false);
    c.c.setCrop(CROP_BOX);
    c.c.setViewLock('top');
    const ct = c.c.navigator.camera!;
    c.c.setViewLock('none');
    expect(orbitOf(c.c)?.pitchMax).toBe(89.9);
    closeCam(c.c.navigator.camera, ct, 1e-6);
  });
});

describe('UT-6709 固定の間は orient が偽で setCamera が種類だけを覚え、パノラマの表示へ入る・サイトを替えると none になって知らせ、パノラマの表示・平面図の間は入れない', () => {
  it('a. orient・setCamera b. パノラマ c. サイト d. 入れない', () => {
    const h = lockHarness();
    h.c.setViewLock('top');
    const cam = h.c.navigator.camera;
    expect(h.c.orient('side')).toBe(false);
    h.c.setCamera('orbit', false);
    expect(h.c.cameraKind).toBe('orbit');
    expect(h.c.navigator.camera).toBe(cam);
    h.c.setLook({ position: [2, 2, 1.5], yaw: 10, pitch: 5, fov: 60 });
    h.c.setPanoMode(true);
    expect(h.c.viewLock).toBe('none');
    expect(h.locks).toEqual(['top', 'none']);
    expect(h.c.setViewLock('side')).toBe(false);
    h.c.setPanoMode(false);
    h.c.beginMeasure();
    expect(h.c.setViewLock('side')).toBe(false);
    h.c.endMeasure();

    const s = lockHarness();
    s.c.setViewLock('side');
    s.c.setDatasets([0]);
    expect(s.c.viewLock).toBe('none');
    expect(s.locks).toEqual(['side', 'none']);
  });
});

describe('UT-6710 固定の間の全体を表示は固定の向きのまま見せる範囲を収め、平行投影の切り替えは固定を保つ', () => {
  it('a. トップの全体を表示 b. サイドの全体を表示 c. 平行投影', () => {
    const h = lockHarness();
    h.c.setViewLock('top');
    h.c.fitSite();
    // 固定の向きのまま見せる範囲の 8 頂点を収める距離(詳細設計 §5.6.1)。
    const corners = boxCorners({ min: [0, 0, 0], max: [30, 30, 30] });
    const d = fitBoxDistance(corners, { yaw: START.yaw, pitch: -89.9 }, 2, 60);
    const cam = h.c.navigator.camera!;
    close3(cam.position, [15, 15, 15 + d], 1e-9);
    expect(cam.pitch).toBe(-89.9);
    expect(h.c.viewLock).toBe('top');
    h.c.setProjection('ortho');
    expect(h.c.viewLock).toBe('top');
    expect(h.c.navigator.camera!.pitch).toBe(-89.9);
    h.c.setProjection('perspective');
    expect(h.c.navigator.camera!.pitch).toBe(-89.9);
    expect(h.c.navigator.state?.kind).toBe('firstPerson');

    const s = lockHarness();
    pickCenter(s.c, [15, 15, 15]);
    s.c.setViewLock('side');
    s.c.fitSite();
    const o = orbitOf(s.c)!;
    expect(o.target).toEqual([15, 15, 15]);
    expect(o.distance).toBeCloseTo(fitBoxDistance(corners, { yaw: START.yaw, pitch: 0 }, 2, 60), 9);
    s.c.setProjection('ortho');
    s.c.setProjection('perspective');
    expect(orbitOf(s.c)?.pitch).toBe(0);
    expect(s.c.viewLock).toBe('side');
  });
});

describe('UT-6713 透視・平行投影 × 一人称・オービット × クロップの有無で固定を解いても、視点・見える高さ・サイドの注視点までの距離が変わらない', () => {
  it('16 通り', () => {
    for (const proj of ['perspective', 'ortho'] as const)
      for (const kind of ['firstPerson', 'orbit'] as const)
        for (const crop of [false, true])
          for (const lock of ['side', 'top'] as const) {
            const h = lockHarness();
            if (kind === 'orbit') h.c.setCamera('orbit', false);
            if (crop) h.c.setCrop({ ...CROP_BOX, center: [2, 2, 2] });
            h.c.setProjection(proj);
            h.c.setViewLock(lock);
            const a = h.c.navigator.camera!;
            const d0 = orbitOf(h.c)?.distance;
            h.c.setViewLock('none');
            const b = h.c.navigator.camera!;
            const tag = `${proj} ${kind} ${crop} ${lock}`;
            a.position.forEach((v, i) => expect(Math.abs(v - b.position[i]!), tag).toBeLessThanOrEqual(1e-6));
            expect(Math.abs(a.yaw - b.yaw), tag).toBeLessThanOrEqual(1e-6);
            expect(Math.abs(a.pitch - b.pitch), tag).toBeLessThanOrEqual(1e-6);
            if (a.orthoMpp === undefined) expect(b.orthoMpp, tag).toBeUndefined();
            else expect(Math.abs(b.orthoMpp! / a.orthoMpp - 1), tag).toBeLessThanOrEqual(1e-9);
            const d1 = orbitOf(h.c)?.distance;
            if (lock === 'side' && d1 !== undefined) expect(Math.abs(d1 - d0!), tag).toBeLessThanOrEqual(1e-9);
          }
  });
});

const SITE30 = { min: [0, 0, 0], max: [30, 30, 30] } as const;

describe('UT-8613 setViewLock(bird) の中心はクロップ中は箱の中心、クロップ無しは画面の中央の点、当たらなければ視線の 10 m 先で、仰角 −45° のオービットへ方位を保って置き、知らせを呼ぶ', () => {
  it('a. クロップ中 b. 画面の中央の点 c. 当たらない', () => {
    const cases: [string, (h: ReturnType<typeof lockHarness>) => void, readonly number[] | null][] = [
      ['a', (h) => h.c.setCrop(CROP_BOX), [4, 4, 4]],
      ['b', () => undefined, [5, 6, 7]],
      ['c', () => undefined, null],
    ];
    for (const [tag, prep, expected] of cases) {
      const h = lockHarness();
      prep(h);
      const pick = pickCenter(h.c, tag === 'c' ? null : [5, 6, 7]);
      const before = h.c.navigator.camera!;
      expect(h.c.setViewLock('bird'), tag).toBe(true);
      const o = orbitOf(h.c)!;
      if (tag === 'a') expect(pick, tag).not.toHaveBeenCalled();
      else expect(pick, tag).toHaveBeenCalledWith(100, 50);
      close3(o.target, expected ?? lockAheadCenter(before), 1e-9);
      expect([o.yaw, o.pitch, 'pitchMax' in o], tag).toEqual([40, -45, false]);
      expect(h.c.viewLock, tag).toBe('bird');
      expect(h.locks, tag).toEqual(['bird']);
      expect(h.c.userMoved, tag).toBe(true);
    }
  });
});

describe('UT-8614 サイド・バードに入るときの距離は平行投影なら縮尺 × 300、オービットなら注視点までの距離、一人称でクロップ無しならカメラから中心まで、一人称でクロップ中は箱を収める距離で、透視は 0.5 m〜上限、平行投影は clampOrthoDistance に挟む', () => {
  const along = (d: number): [number, number, number] => {
    const v = viewDirection(START);
    return [START.position[0] + v[0] * d, START.position[1] + v[1] * d, START.position[2] + v[2] * d];
  };
  const enter = (lock: 'side' | 'bird', prep: (h: ReturnType<typeof lockHarness>) => void, point: readonly [number, number, number] | null = null) => {
    const h = lockHarness();
    prep(h);
    pickCenter(h.c, point);
    h.c.setViewLock(lock);
    return { h, o: orbitOf(h.c)! };
  };
  it('a〜d と g(side でも同じ)', () => {
    for (const lock of ['bird', 'side'] as const) {
      // a. 平行投影
      const a = enter(lock, (h) => h.c.setProjection('ortho'));
      expect(a.o.distance, lock).toBeCloseTo(ORTHO_INITIAL_MPP * 300, 9);
      expect(a.h.c.navigator.camera!.orthoMpp, lock).toBeCloseTo(ORTHO_INITIAL_MPP, 12);
      // b. 透視のオービット
      const b = enter(lock, (h) => {
        h.c.setCamera('orbit', false);
        h.c.navigator.setOrbit({ ...orbitOf(h.c)!, distance: 12 }, false);
      });
      expect(b.o.distance, lock).toBeCloseTo(12, 9);
      // c. 一人称・クロップ無し
      const c = enter(lock, () => undefined, along(7));
      expect(c.o.distance, lock).toBeCloseTo(7, 9);
      // d. 一人称・クロップ中
      const d = enter(lock, (h) => h.c.setCrop(CROP_BOX));
      expect(d.o.distance, lock).toBeCloseTo(fitView({ min: [0, 0, 0], max: [8, 8, 8] }, 2, 60).distance, 9);
    }
  });
  it('e. 透視の下限と上限 f. 平行投影の範囲', () => {
    const near = enter('bird', () => undefined, along(0.2));
    expect(near.o.distance).toBe(0.5);
    const max = orbitMaxDistance(showBox(SITE30, null), 2);
    const far = enter('bird', () => undefined, along(max * 2));
    expect(far.o.distance).toBeCloseTo(max, 9);
    const f = enter('bird', (h) => {
      h.c.setProjection('ortho');
      h.c.navigator.setOrtho(true, 100);
    });
    expect(f.o.distance).toBe(clampOrthoDistance(orthoDistanceOf(100)));
    expect(f.o.distance).not.toBe(orthoDistanceOf(100));
  });
});

describe('UT-8615 バードの固定の間にクロップを入れると距離・方位・仰角を保って中心が箱の中心へ移り、箱を動かすと追い、切っても中心を残し、データセットの入切と準備の到着では動かない', () => {
  it('a〜d', () => {
    const h = lockHarness();
    pickCenter(h.c, [5, 6, 7]);
    h.c.setViewLock('bird');
    const o = orbitOf(h.c)!;
    expect(o.target).toEqual([5, 6, 7]);
    // a. データセットの入切と準備の到着
    h.c.setHidden(new Set([1]));
    h.c.setHidden(new Set());
    h.c.addPrepared(0, h.prepared(0, 8));
    expect(orbitOf(h.c)).toEqual(o);
    // b. クロップを入れる
    h.c.setCrop(CROP_BOX);
    const b = orbitOf(h.c)!;
    expect(b.target).toEqual([4, 4, 4]);
    expect([b.distance, b.yaw, b.pitch, 'pitchMax' in b]).toEqual([o.distance, o.yaw, -45, false]);
    // c. live の置き換えと、取っ手のドラッグ(離した時だけ追う)
    h.c.setCrop({ ...CROP_BOX, center: [6, 5, 4] }, true);
    expect(orbitOf(h.c)!.target).toEqual([6, 5, 4]);
    h.c.crop.setGizmo(true);
    const [x, y] = handleAt(h.c, 'face:z+');
    h.c.navigator.down(x, y, 0, {});
    for (let i = 1; i <= 5; i++) h.c.navigator.move(x, y - i * 4);
    expect(orbitOf(h.c)!.target).toEqual([6, 5, 4]);
    h.c.navigator.up(x, y - 20);
    const moved = h.c.crop.box!;
    expect(moved.center).not.toEqual([6, 5, 4]);
    const c = orbitOf(h.c)!;
    expect(c.target).toEqual([...moved.center]);
    expect([c.distance, c.yaw, c.pitch]).toEqual([o.distance, o.yaw, -45]);
    // d. 切っても残す
    h.c.setCrop(null);
    expect(orbitOf(h.c)!.target).toEqual([...moved.center]);
    expect(h.c.viewLock).toBe('bird');
  });
});

/** 頂点 p に、c について点対称な点(2c − p)を足した列(サイド・バードの全体を表示。詳細設計 §60.4)。 */
const withMirror = (corners: readonly (readonly number[])[], c: readonly [number, number, number]): [number, number, number][] => [
  ...corners.map((p): [number, number, number] => [p[0]!, p[1]!, p[2]!]),
  ...corners.map((p): [number, number, number] => [2 * c[0] - p[0]!, 2 * c[1] - p[1]!, 2 * c[2] - p[2]!]),
];

describe('UT-8616 サイドからバードへ替えると中心を決め直し、バードの間の全体を表示は中心を動かさず仰角 −45° のまま距離だけを決め直し、平行投影の切り替えはバードを保つ', () => {
  it('a〜d', () => {
    const h = lockHarness();
    const pick = pickCenter(h.c, [5, 6, 7]);
    h.c.setViewLock('side');
    const side = orbitOf(h.c)!;
    pick.mockReturnValue({ point: [1, 1, 1], depth: 1, source: 'cloud' } as unknown as ReturnType<SiteViewController['pickAt']>);
    h.c.setViewLock('bird');
    const a = orbitOf(h.c)!;
    expect(a.target).toEqual([1, 1, 1]);
    expect([a.pitch, a.yaw]).toEqual([-45, side.yaw]);
    expect(h.locks).toEqual(['side', 'bird']);
    // b. 全体を表示
    h.c.fitSite();
    const b = orbitOf(h.c)!;
    expect(b.target).toEqual([1, 1, 1]);
    expect([b.pitch, b.yaw]).toEqual([-45, a.yaw]);
    expect(b.distance).toBeCloseTo(fitBoxDistance(withMirror(boxCorners(SITE30), [1, 1, 1]), { yaw: a.yaw, pitch: -45 }, 2, 60), 9);
    // 8 頂点がすべて画面(200 × 100)の中に写る。8 頂点だけで求めた距離では、はみ出す頂点がある。
    const inside = (): boolean => boxCorners(SITE30).every((p) => {
      const q = h.c.projectPoint(p);
      return q !== null && q.x >= 0 && q.x <= 200 && q.y >= 0 && q.y <= 100;
    });
    expect(inside()).toBe(true);
    h.c.navigator.setOrbit({ ...b, distance: fitBoxDistance(boxCorners(SITE30), { yaw: a.yaw, pitch: -45 }, 2, 60) }, false);
    expect(inside()).toBe(false);
    h.c.navigator.setOrbit(b, false);
    // c. クロップを入れて全体を表示
    h.c.setCrop(CROP_BOX);
    h.c.fitSite();
    const c = orbitOf(h.c)!;
    expect(c.target).toEqual([4, 4, 4]);
    expect(c.distance).toBeCloseTo(fitBoxDistance(withMirror(cropCorners(CROP_BOX), [4, 4, 4]), { yaw: a.yaw, pitch: -45 }, 2, 60), 9);
    // d. 平行投影の切り替え
    h.c.setProjection('ortho');
    expect(h.c.viewLock).toBe('bird');
    expect([orbitOf(h.c)?.pitch, orbitOf(h.c)?.target]).toEqual([-45, [4, 4, 4]]);
    h.c.setProjection('perspective');
    expect(h.c.viewLock).toBe('bird');
    expect([orbitOf(h.c)?.pitch, orbitOf(h.c)?.target]).toEqual([-45, [4, 4, 4]]);
  });
});

describe('UT-8617 固定の間の「見る」(fitPoints・fitSphere・placeViewAt): サイド・バードは解いて viewLockChanged(none) を知らせて置き、トップ・ボトムは固定を保って高さ・向き・縮尺を保つ水平へ置き、入口が null なら何もしない', () => {
  const lookCases: [string, 'side' | 'bird', (c: SiteViewController) => void][] = [
    ['a', 'side', (c) => c.fitPoints([[20, 20, 20], [22, 22, 22]])],
    ['b', 'bird', (c) => c.fitSphere([25, 25, 25], 2)],
  ];
  it('a. side の fitPoints b. bird の fitSphere', () => {
    for (const [tag, lock, look] of lookCases) {
      const h = lockHarness();
      h.c.setViewLock(lock);
      look(h.c);
      expect(h.locks.at(-1), tag).toBe('none');
      expect(h.c.viewLock, tag).toBe('none');
      expect(h.c.userMoved, tag).toBe(true);
      // 固定なしで同じ視点から同じ操作をしたとき。
      const f = lockHarness();
      f.c.setViewLock(lock);
      f.c.setViewLock('none');
      look(f.c);
      expect(h.c.navigator.state, tag).toEqual(f.c.navigator.state);
      expect(h.c.navigator.camera, tag).toEqual(f.c.navigator.camera);
    }
  });
  it('c. top の placeViewAt(透視・平行投影)', () => {
    for (const proj of ['perspective', 'ortho'] as const) {
      const h = lockHarness();
      h.c.setProjection(proj);
      h.c.setViewLock('top');
      const before = h.c.navigator.camera!;
      h.c.placeViewAt({ position: [26, 27, 1], yaw: 90, pitch: 0, fov: 60 }, [26, 27, 0]);
      const cam = h.c.navigator.camera!;
      expect(h.c.navigator.state?.kind, proj).toBe('firstPerson');
      expect([cam.position[0], cam.position[1]], proj).toEqual([26, 27]);
      expect([cam.position[2], cam.yaw, cam.pitch, cam.orthoMpp], proj).toEqual([before.position[2], before.yaw, -89.9, before.orthoMpp]);
      expect(h.c.viewLock, proj).toBe('top');
      expect(h.locks, proj).toEqual(['top']);
    }
  });
  it('d. 入口が null', () => {
    const h = lockHarness();
    h.c.setViewLock('side');
    vi.spyOn(h.c.navigator, 'lockTransit').mockReturnValue(null);
    const cam = h.c.navigator.camera;
    const moved = h.c.userMoved;
    h.c.fitPoints([[20, 20, 20], [22, 22, 22]]);
    expect(h.c.navigator.camera).toBe(cam);
    expect([h.c.viewLock, h.c.userMoved, h.locks]).toEqual(['side', moved, ['side']]);
  });
});

describe('UT-8618 プライマリの飛ぶ口(focusPoi・flyToPlate): サイド・バードは解いて viewLockChanged(none) を知らせ、カメラの種類の設定へ戻して飛び、トップは固定を保って水平に動く', () => {
  const finish = (h: ReturnType<typeof lockHarness>): void => {
    for (let i = 0; i < 5; i++) {
      h.advance(1000);
      h.runFrame();
    }
  };
  const FAR = { position: [28, 28, 5] as [number, number, number], target: [29, 28, 5] as [number, number, number], up: [0, 0, 1] as [number, number, number] };
  it('a. 一人称の種類の side で focusPoi', () => {
    const h = lockHarness();
    h.c.setPois([marker(1, [28, 28, 10])]);
    h.c.setViewLock('side');
    expect(h.c.focusPoi(1)).toBe(true);
    finish(h);
    expect(h.locks.at(-1)).toBe('none');
    expect(h.c.viewLock).toBe('none');
    expect(h.c.navigator.state?.kind).toBe('firstPerson');
    const f = lockHarness();
    f.c.setPois([marker(1, [28, 28, 10])]);
    f.c.setViewLock('side');
    f.c.setViewLock('none');
    f.c.focusPoi(1);
    finish(f);
    expect(h.c.navigator.camera).toEqual(f.c.navigator.camera);
  });
  it('b. オービットの種類・クロップ中の bird で flyToPlate c. top で flyToPlate', () => {
    const h = lockHarness();
    h.c.setCamera('orbit', false);
    h.c.setCrop(CROP_BOX);
    h.c.setViewLock('bird');
    expect(h.c.flyToPlate(FAR)).toBe(true);
    finish(h);
    expect(h.locks.at(-1)).toBe('none');
    expect(h.c.viewLock).toBe('none');
    expect(orbitOf(h.c)?.pitchMax).toBe(89.9);

    const t = lockHarness();
    t.c.setViewLock('top');
    const before = t.c.navigator.camera!;
    t.c.flyToPlate(FAR);
    finish(t);
    const cam = t.c.navigator.camera!;
    close3(cam.position, [28, 28, before.position[2]], 1e-9);
    expect([cam.yaw, cam.pitch]).toEqual([before.yaw, before.pitch]);
    expect(t.c.viewLock).toBe('top');
    expect(t.locks).toEqual(['top']);
  });
});

describe('UT-8619 透視・平行投影 × 一人称・オービット × クロップの有無でバードの固定を解いても、視点・縮尺・注視点までの距離が変わらない', () => {
  it('8 通り', () => {
    for (const proj of ['perspective', 'ortho'] as const)
      for (const kind of ['firstPerson', 'orbit'] as const)
        for (const crop of [false, true]) {
          const h = lockHarness();
          if (kind === 'orbit') h.c.setCamera('orbit', false);
          if (crop) h.c.setCrop({ ...CROP_BOX, center: [2, 2, 2] });
          h.c.setProjection(proj);
          h.c.setViewLock('bird');
          const a = h.c.navigator.camera!;
          const d0 = orbitOf(h.c)!.distance;
          h.c.setViewLock('none');
          const b = h.c.navigator.camera!;
          const tag = `${proj} ${kind} ${crop}`;
          a.position.forEach((v, i) => expect(Math.abs(v - b.position[i]!), tag).toBeLessThanOrEqual(1e-6));
          expect(Math.abs(a.yaw - b.yaw), tag).toBeLessThanOrEqual(1e-6);
          expect(Math.abs(a.pitch - b.pitch), tag).toBeLessThanOrEqual(1e-6);
          if (a.orthoMpp === undefined) expect(b.orthoMpp, tag).toBeUndefined();
          else expect(Math.abs(b.orthoMpp! / a.orthoMpp - 1), tag).toBeLessThanOrEqual(1e-9);
          const d1 = orbitOf(h.c)?.distance;
          if (d1 !== undefined) expect(Math.abs(d1 - d0), tag).toBeLessThanOrEqual(1e-9);
        }
  });
});

describe('UT-8628 サイド・バードの #placeLock: サイトの箱が無い間は入っても視点を置かず、注視点がオービットでない状態の全体を表示はクロップの箱の中心、無ければ見せる範囲の中心を注視点にする', () => {
  it('a. 箱が無い間に入る b. クロップ無しの全体を表示 c. クロップ中の全体を表示', () => {
    for (const crop of [false, true]) {
      const locks: string[] = [];
      const h = controllerHarness(undefined, { extra: { viewLockChanged: (l) => locks.push(l) } });
      h.c.setDatasets([0]);
      h.c.navigator.set(START);
      const cam = h.c.navigator.camera;
      // a. サイトの箱がまだ無い: 固定の種類は替わるが視点は置かない。
      expect(h.c.setViewLock('bird')).toBe(true);
      expect(h.c.viewLock).toBe('bird');
      expect(h.c.navigator.state?.kind).toBe('firstPerson');
      expect(h.c.navigator.camera).toBe(cam);
      h.c.addPrepared(0, h.prepared(0, 8));
      if (crop) h.c.setCrop({ ...CROP_BOX, center: [2, 2, 2] });
      expect(h.c.navigator.state?.kind).toBe('firstPerson');
      // b・c. 状態が一人称のまま全体を表示: 注視点はクロップの箱の中心、無ければ見せる範囲の中心。
      h.c.fitSite();
      const o = orbitOf(h.c)!;
      expect(o.target, String(crop)).toEqual(crop ? [2, 2, 2] : [4, 4, 4]);
      expect([o.pitch, 'pitchMax' in o], String(crop)).toEqual([-45, false]);
      expect(locks).toEqual(['bird']);
    }
  });
});

describe('UT-276 全体を表示は今の向きのまま見せる範囲の 8 頂点を収め、カメラの種類を変えない(詳細設計 §5.6.1)', () => {
  const SITE8 = { min: [0, 0, 0], max: [8, 8, 8] } as const;
  it('a. 一人称 b. オービット c. 平行投影の一人称 d. 平行投影のオービット', () => {
    const a = cropHarness();
    a.c.fitSite();
    expect(a.c.navigator.state?.kind).toBe('firstPerson');
    closeCam(a.c.navigator.camera, fitBoxView(boxCorners(SITE8), START, 2, null).camera);

    const b = cropHarness();
    b.c.setCamera('orbit', false);
    b.c.fitSite();
    const o = orbitOf(b.c)!;
    expect(o.target).toEqual([4, 4, 4]);
    expect([o.yaw, o.pitch]).toEqual([START.yaw, START.pitch].map((v) => expect.closeTo(v, 9)));
    expect(o.distance).toBeCloseTo(fitBoxDistance(boxCorners(SITE8), START, 2, 60), 9);

    const c = cropHarness();
    c.c.setProjection('ortho');
    c.c.fitSite();
    expect(c.c.navigator.state?.kind).toBe('firstPerson');
    const oc = c.c.navigator.camera!;
    expect(oc.orthoMpp).toBeCloseTo(fitBoxView(boxCorners(SITE8), START, 2, 100).orthoMpp!, 9);
    expect([oc.yaw, oc.pitch]).toEqual([START.yaw, START.pitch]);

    const d = cropHarness();
    d.c.setProjection('ortho');
    d.c.setCamera('orbit', false);
    d.c.fitSite();
    const od = orbitOf(d.c)!;
    expect(od.target).toEqual([4, 4, 4]);
    expect(d.c.navigator.camera!.orthoMpp).toBeCloseTo(fitBoxView(boxCorners(SITE8), START, 2, 100).orthoMpp!, 9);
  });

  it('e. 全体を表示の後に箱が広がると今の向きのまま広がった箱を収め直す f. サイトを替えると最初の視点の規則に戻る', () => {
    const h = controllerHarness();
    h.c.setDatasets([0, 1]);
    h.c.addPrepared(0, h.prepared(0, 8));
    h.c.navigator.set(START);
    h.c.fitSite();
    h.c.addPrepared(1, h.prepared(0, 80));
    expect(h.c.userMoved).toBe(false);
    closeCam(h.c.navigator.camera, fitBoxView(boxCorners({ min: [0, 0, 0], max: [80, 80, 80] }), START, 2, null).camera);

    h.c.setDatasets([0, 1]);
    h.c.addPrepared(0, h.prepared(0, 8));
    h.c.addPrepared(1, h.prepared(0, 80));
    expect(h.c.navigator.camera).toEqual(fitView({ min: [0, 0, 0], max: [80, 80, 80] }, 2).camera);
  });
});

describe('UT-7465 dblclick の列・包み・useHideSession・placeViewAt', () => {
  const withDbl = (name: string, result: boolean, log: string[]): PointerClaim => ({ ...claimOf(name, false, log), dblclick: () => (log.push(`${name}.dblclick`), result) });
  it('a. combineClaims は先から問い、最初に真を返した持ち手で止める', () => {
    const log: string[] = [];
    const c = combineClaims([withDbl('A', false, log), withDbl('B', true, log), withDbl('C', true, log)]);
    expect(c.dblclick!(1, 2)).toBe(true);
    expect(log).toEqual(['A.dblclick', 'B.dblclick']);
    expect(combineClaims([claimOf('X', false, [])]).dblclick!(0, 0)).toBe(false);
  });
  it('b・c. useHideSession は持ち手を先頭へ入れ、包みは dblclick をそのまま渡し、セッションの間はクロップの持ち手を退かせる', () => {
    const h = cropHarness();
    let active = true;
    const log: string[] = [];
    const hide = { ...withDbl('hide', true, log), active: () => active, placing: () => false, cursor: () => '' };
    const off = h.c.useHideSession(hide);
    const list = h.c.pointerClaims;
    expect(list[0]!.dblclick!(3, 4)).toBe(true);
    expect(log).toContain('hide.dblclick');
    // クロップの持ち手の位置(先頭の次)は、セッションの間 down で偽を返す包みに替わる
    const quiet = list[1]!;
    expect(list).not.toContain(h.c.crop);
    const cropDown = vi.spyOn(h.c.crop, 'down');
    expect(quiet.down(0, 0, 0, LEFT)).toBe(false);
    expect(cropDown).not.toHaveBeenCalled();
    expect(quiet.dblclick!(0, 0)).toBe(false);
    active = false;
    quiet.down(0, 0, 0, LEFT);
    expect(cropDown).toHaveBeenCalledTimes(1);
    off();
    expect(h.c.pointerClaims).toContain(h.c.crop);
  });
  it('d. placeViewAt は視点を置いて fitSphere と同じ後処理をする', () => {
    const h = cropHarness();
    const target: [number, number, number] = [4, 4, 4];
    const cam = { position: [0, -5, 9] as [number, number, number], yaw: 90, pitch: -45, fov: 60 };
    const re = vi.spyOn(h.c, 'reselectNow');
    expect(h.c.userMoved).toBe(false);
    h.c.placeViewAt(cam, target);
    closeCam(h.c.navigator.camera, cam);
    expect(h.c.userMoved).toBe(true);
    expect(re).toHaveBeenCalledTimes(1);
    const g = cropHarness();
    const re2 = vi.spyOn(g.c, 'reselectNow');
    g.c.fitSphere(target, 1);
    expect(re2).toHaveBeenCalledTimes(re.mock.calls.length);
    expect(g.c.userMoved).toBe(true);
  });
});

describe('UT-7494 panoClaim はスペースクリアのセッションの持ち手を 3D モデルのギズモの持ち手より先に問う列で、どちらかを載せている間だけ渡し、ナビゲータの列には入れない(詳細設計 §21.4.4・§62.18)', () => {
  /** 実物の口(SiteModel3d)から型を取った 3D モデルの層の偽。gizmoClaim だけを記録する。 */
  const model3dOf = (gizmo: PointerClaim): SiteModel3d => ({
    before: claimOf('before', false, []),
    after: claimOf('after', false, []),
    gizmoClaim: gizmo,
    panoClick: () => undefined,
    pickable: { pick: () => null },
    bounds: () => null,
    beforeRender: () => undefined,
    viewChanged: () => undefined,
    cursor: () => '',
  });
  const hideOf = (claim: PointerClaim): SiteHideSession => ({ ...claim, active: () => true, placing: () => false, cursor: () => '' });
  it('a. どちらも無ければ null、セッションだけでも渡し、外すと null に戻る', () => {
    const h = cropHarness();
    expect(h.c.panoClaim).toBeNull();
    const off = h.c.useHideSession(hideOf(claimOf('hide', true, [])));
    const claim = h.c.panoClaim;
    expect(claim).not.toBeNull();
    expect(h.c.pointerClaims).not.toContain(claim);
    off();
    expect(h.c.panoClaim).toBeNull();
  });
  it('b. 押下はセッション → 3D モデルのギズモの順に問い、取った持ち手へ移動・離す・取り消しを渡す', () => {
    for (const [hideTakes, modelTakes, expected] of [
      [true, true, ['hide.down', 'hide.move', 'hide.up']],
      [false, true, ['hide.down', 'gizmo.down', 'gizmo.move', 'gizmo.up']],
      [false, false, ['hide.down', 'gizmo.down']],
    ] as const) {
      const log: string[] = [];
      const h = cropHarness();
      // 載せる順はアプリ(viewport.ts)と同じく 3D モデルが先、セッションが後。
      h.c.useModel3d(model3dOf(claimOf('gizmo', modelTakes, log)));
      h.c.useHideSession(hideOf(claimOf('hide', hideTakes, log)));
      const claim = h.c.panoClaim!;
      if (claim.down(1, 2, 0, LEFT)) {
        claim.move(3, 4);
        claim.up(3, 4, 1);
      }
      expect(log).toEqual(expected);
    }
  });
  it('c. ホバーは両方へ、キー・dblclick は先から問い、セッションを外すと 3D モデルのギズモだけが残る', () => {
    const log: string[] = [];
    const h = cropHarness();
    h.c.useModel3d(model3dOf(claimOf('gizmo', false, log)));
    const hide = { ...claimOf('hide', false, log), key: (code: string) => (log.push(`hide.key ${code}`), code === 'Delete'), dblclick: () => (log.push('hide.dblclick'), true) };
    const off = h.c.useHideSession(hideOf(hide));
    const claim = h.c.panoClaim!;
    claim.hover(5, 6);
    expect(log).toEqual(['hide.hover', 'gizmo.hover']);
    log.length = 0;
    expect(claim.key('Delete')).toBe(true);
    expect(log).toEqual(['hide.key Delete']);
    expect(claim.dblclick!(5, 6)).toBe(true);
    off();
    log.length = 0;
    const rest = h.c.panoClaim!;
    expect(rest).not.toBeNull();
    rest.down(1, 2, 0, LEFT);
    expect(log).toEqual(['gizmo.down']);
  });
});

/** 計測を載せた harness(UT-8853・UT-8854)。 */
function measuredHarness() {
  const writer = { render: () => undefined, labelAt: () => null };
  const events = { add: vi.fn(), update: vi.fn(), select: vi.fn(), confirmRemove: vi.fn(), tool: vi.fn(), section: vi.fn(), cursor: vi.fn() };
  const h = controllerHarness(undefined, { extra: { measure: { writer, events, nameFor: () => 'n', newId: () => 'i' } } });
  h.c.setDatasets([0]);
  h.c.addPrepared(0, h.prepared(0, 8));
  return { ...h, events, m: h.c.measure! };
}

describe('UT-8853 パノラマの表示の間の計測の拾う源は今のパノラマの奥行きの画像の面と 3D モデルのメッシュで、隠した点群を拾わず、面が無ければ当たり無し(詳細設計 §13.15.1)', () => {
  it('a 点群の表示は点群 b パノラマの表示は面 c 面が無い d メッシュが手前 e 戻ると点群', () => {
    const h = measuredHarness();
    const m = h.m;
    const cloudHit = { point: [4, 5, 1] as const, depth: 3, source: 'cloud' as const };
    vi.spyOn(h.c.cloudPickable, 'pick').mockReturnValue(cloudHit);
    let surface: { point: readonly [number, number, number]; normal: readonly [number, number, number] } | null = { point: [6, 7, 0], normal: [0, 0, 1] };
    h.c.setPanoSurface(() => surface);
    // a: 点群の表示は点群の当たり。
    expect(m.pickAt(120, 60)).toEqual(cloudHit);
    // b: パノラマの表示は奥行きの画像の面(pano の当たり)。
    h.c.setPanoMode(true);
    const hit = m.pickAt(120, 60)!;
    expect(hit.source).toBe('pano');
    expect(hit.point).toEqual([6, 7, 0]);
    // c: 面が無ければ当たり無し(点群へ落ちない)。
    surface = null;
    expect(m.pickAt(120, 60)).toBeNull();
    // d: 3D モデルのメッシュが手前ならメッシュ。
    surface = { point: [6, 7, 0], normal: [0, 0, 1] };
    const mesh = { point: [2, 3, 2] as const, depth: hit.depth - 1, source: 'mesh' as const, normal: [1, 0, 0] as const };
    const idle: PointerClaim = { down: () => false, move: () => undefined, up: () => undefined, cancel: () => undefined, hover: () => undefined, click: () => undefined, key: () => false, lookDelayPx: () => 0 };
    const off = h.c.useModel3d({ before: idle, after: idle, panoClick: () => undefined, pickable: { pick: () => mesh }, bounds: () => null, beforeRender: () => undefined, viewChanged: () => undefined, cursor: () => '' });
    expect(m.pickAt(120, 60)).toEqual(mesh);
    off();
    // e: 点群の表示へ戻ると点群。
    h.c.setPanoMode(false);
    expect(m.pickAt(120, 60)).toEqual(cloudHit);
  });
});

describe('UT-8854 パノラマの表示へ入っても計測の道具と置いている途中の点を保ち、点のドラッグだけを押した時の点へ戻して取りやめる(詳細設計 §13.15.1)', () => {
  it('a 道具を選んだまま入る b 置いている途中で入る c ドラッグ中に入る', () => {
    const h = measuredHarness();
    const m = h.m;
    let at: readonly [number, number, number] = [1, 1, 1];
    vi.spyOn(h.c.cloudPickable, 'pick').mockImplementation(() => ({ point: at, depth: 3, source: 'cloud' }));
    // a
    m.setTool('polyline');
    h.events.tool.mockClear();
    h.c.setPanoMode(true);
    expect(m.snapshot().mode).toBe('armed');
    expect(m.snapshot().kind).toBe('polyline');
    expect(m.active).toBe(true);
    expect(h.events.tool).not.toHaveBeenCalled();
    h.c.setPanoMode(false);
    // b
    m.click(10, 10, 0);
    expect(m.snapshot().mode).toBe('placing');
    h.c.setPanoMode(true);
    expect(m.snapshot().mode).toBe('placing');
    expect(m.snapshot().placing!.points).toEqual([[1, 1, 1]]);
    h.c.setPanoMode(false);
    // c: 置いている途中の点を掴んで動かし、入るとドラッグを取りやめて押した時の点へ戻す(置いている計測は残る)。
    const s = m.screenOf([[1, 1, 1]])[0]!;
    expect(m.down(s.x, s.y, 1000)).toBe(true);
    at = [2, 2, 2];
    m.move(s.x + 20, s.y);
    expect(m.snapshot().mode).toBe('dragging');
    expect(m.snapshot().placing!.points).toEqual([[2, 2, 2]]);
    h.c.setPanoMode(true);
    expect(m.snapshot().mode).toBe('placing');
    expect(m.snapshot().placing!.points).toEqual([[1, 1, 1]]);
    expect(h.events.add).not.toHaveBeenCalled();
    h.c.setPanoMode(false);
    // 道具を外すと active は偽。
    m.setTool(null);
    expect(m.active).toBe(false);
  });
});

describe('UT-9694 usePanoMask はパノラマのマスクの持ち手をパノラマの表示の持ち手の列の先頭に入れ、外す関数で列から消す(詳細設計 §73.23.2)', () => {
  const hideOf = (claim: PointerClaim): SiteHideSession => ({ ...claim, active: () => false, placing: () => false, cursor: () => '' });
  it('先頭に入り(スペースクリアより先)、panoMask で読め、ナビゲータの列には入れない。外すと消える', () => {
    const log: string[] = [];
    const h = cropHarness();
    h.c.useHideSession(hideOf(claimOf('hide', true, log)));
    expect(h.c.panoMask).toBeNull();
    const input = { ...claimOf('mask', true, log), active: () => true };
    const off = h.c.usePanoMask(input);
    expect(h.c.panoMask).toBe(input);
    expect(h.c.pointerClaims).not.toContain(input);
    expect(h.c.panoClaim!.down(1, 2, 0, LEFT)).toBe(true);
    expect(log).toEqual(['mask.down']);
    off();
    expect(h.c.panoMask).toBeNull();
    log.length = 0;
    h.c.panoClaim!.down(1, 2, 0, LEFT);
    expect(log).toEqual(['hide.down']);
    const only = cropHarness();
    const off2 = only.c.usePanoMask(input);
    expect(only.c.panoClaim).not.toBeNull();
    off2();
    expect(only.c.panoClaim).toBeNull();
  });
});
