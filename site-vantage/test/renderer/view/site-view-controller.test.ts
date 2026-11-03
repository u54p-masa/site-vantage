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
import { SiteViewController, type SiteViewDeps, type ViewEnginePort, combineClaims } from '../../../src/renderer/view/site-view-controller.ts';
import type { PointerClaim } from '../../../src/renderer/view/cloud-navigator.ts';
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

function controllerHarness(chunk: HierarchyChunk = { nodes: rows(1), proxies: [] }, over: { contextLost?: () => boolean; height?: number; width?: number; extra?: Partial<SiteViewDeps> } = {}) {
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

/** 実物の口から型を取った偽の持ち手。 */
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
      const taken = c.down(0, 0);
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
    m.setTool('distance');
    h.c.setHidden(new Set());
    expect(m.state.mode).toBe('armed');
    h.c.setHidden(new Set([1]));
    expect(m.state.mode).toBe('idle');
    m.setTool('distance');
    h.c.setInputEnabled(false);
    expect(m.state.mode).toBe('idle');
    h.c.setInputEnabled(true);
    m.setTool('area');
    h.c.setDatasets([0]);
    expect(m.state.mode).toBe('idle');
    expect(tool).toEqual(['distance', null, 'distance', null, 'area', null]);
    h.c.addPrepared(0, h.prepared(0, 8));
    const before = h.c.navigator.camera!;
    h.c.fitPoints([[100, 100, 0]]);
    const after = h.c.navigator.camera!;
    expect([after.yaw, after.pitch]).toEqual([before.yaw, before.pitch]);
    expect(h.c.userMoved).toBe(true);
    h.runFrame();
  });
});
