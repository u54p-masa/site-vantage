// SiteViewController の配線(詳細設計 §1.5・§5.6・§5.7)。WebGL を持たない three の Scene の上で試す。
import { PerspectiveCamera, Scene } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type AffineMatrix12, type AppSettings, type SiteVantageBridge } from '../../../src/shared/bridge-api.ts';
import { ok, type Result } from '../../../src/shared/result.ts';
import { SettingsService } from '../../../src/renderer/services/settings.service.ts';
import { OPENED, SITE, flush as flushService, siteHarness } from '../services/service-fakes.ts';
import type { CloudStats, NodeLoader } from '../../../src/renderer/view/cloud-view.ts';
import { RESELECT_INTERVAL_MS } from '../../../src/renderer/view/constants.ts';
import type { DecodedNode } from '../../../src/renderer/view/node-decode.ts';
import { NodeTree } from '../../../src/renderer/view/node-tree.ts';
import type { HierarchyChunk } from '../../../src/renderer/view/potree-hierarchy.ts';
import { fitView, unionBoxes } from '../../../src/renderer/view/site-fit.ts';
import { SiteViewController, type PoiPointerEvent, type ViewEnginePort } from '../../../src/renderer/view/site-view-controller.ts';
import { POI_RENDER_ORDER, PoiLayer } from '../../../src/renderer/view/poi-layer.ts';
import { Points } from 'three';
import { FrameScheduler, createViewCamera } from '../../../src/renderer/view/view-engine.ts';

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

function controllerHarness(chunk: HierarchyChunk = { nodes: rows(1), proxies: [] }, over: { contextLost?: () => boolean; height?: number; width?: number } = {}) {
  let now = 1000;
  const timers: { at: number; fn: () => void }[] = [];
  const scheduled: (() => void)[] = [];
  const pendingFrames: ((t: number) => void)[] = [];
  const frames = new FrameScheduler({ request: (cb) => pendingFrames.push(cb), cancel: () => undefined }, () => undefined);
  const lost: (() => void)[] = [];
  const restored: (() => void)[] = [];
  const engine: ViewEnginePort = {
    scene: new Scene(),
    camera: createViewCamera(),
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
  return { c, engine, nodes, scheduled, prepared, fatal, lost, restored, stats, advance: (ms: number) => (now += ms), runTo, runFrame, setLowered: (v: boolean) => (lowered = v) };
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
    // d. 全体を表示で 3 つの箱へ当てる。
    h.c.fitSite();
    expect(h.c.navigator.camera).toEqual(fitted(box(0, 8), box(0, 80), box(0, 800)));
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
      const settingsUpdate = vi.fn<SiteVantageBridge['settingsUpdate']>(async (patch) => ok<AppSettings>({ ...DEFAULT_SETTINGS, ...patch } as AppSettings));
      const settings = new SettingsService({ settingsGet: vi.fn(), settingsUpdate });
      settings.settings.set({ ...DEFAULT_SETTINGS, pointBudget });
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
    expect(a.settingsUpdate).toHaveBeenCalledWith({ pointBudget: 4_000_000 });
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
    expect(h.c.navigator.camera).toEqual(fitView(content, 2).camera);
    expect(prepared.rootBox).toEqual({ min: [0, 0, 0], max: [8, 8, 8] });
  });

  it('contentBox が無ければ rootBox', () => {
    const h = controllerHarness();
    h.c.setDatasets([0]);
    h.c.addPrepared(0, h.prepared(0, 8));
    expect(h.c.view.bounds()).toEqual({ min: [0, 0, 0], max: [8, 8, 8] });
    h.c.fitSite();
    expect(h.c.navigator.camera).toEqual(fitView({ min: [0, 0, 0], max: [8, 8, 8] }, 2).camera);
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

describe('UT-683 印は showPois が真で視点が決まった後だけ出し、ホバーとクリックを当たり判定へつなぐ', () => {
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
