// 干渉チェックの状態と契機(詳細設計 §61.6。単体試験仕様 test-unit/model-collision.yml)。偽の行・層・実行で試す。
import { signal } from '@angular/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CollisionPreview } from '../../../src/renderer/model-collision/collision-judge.ts';
import type { MeshJudgeBox, MeshSurfacePort } from '../../../src/renderer/model-collision/collision-mesh-judge.ts';
import type { CollisionOutcome, CollisionResult, CollisionRunInput } from '../../../src/renderer/model-collision/collision-run.ts';
import { AUTO_RUN_DELAY_MS, ModelCollisionService, type CollisionLayerPort } from '../../../src/renderer/services/model-collision.service.ts';
import type { OperationMode, SceneRow } from '../../../src/renderer/services/model3d-scene.service.ts';

const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

function makeRow(over: Partial<SceneRow> = {}, pos = { x: 5, y: 6, z: 7 }): SceneRow {
  return {
    id: 'm',
    visible: true,
    load: 'ready',
    working: { title: 'm', description: '', position: pos, quaternion: { x: 0, y: 0, z: 0, w: 1 }, attributes: [], held: false },
    ...over,
  } as unknown as SceneRow;
}

const CLUSTERS = [
  { id: 1, centroid: [1, 0, 0] as [number, number, number], count: 2, points: new Float32Array([1, 0, 0, 1, 0, 0]) },
  { id: 2, centroid: [0, 0, 3] as [number, number, number], count: 1, points: new Float32Array([0, 0, 3]) },
];
const RESULT: CollisionResult = { hits: 3, shown: new Float32Array(9), origin: [5, 6, 7], sampled: false, mesh: false, clusters: CLUSTERS, size: [1, 1, 1], nodes: 1, points: 10, unreadable: 0, elapsedMs: 5 };

function harness(opts: { box?: boolean; ready?: boolean; mode?: OperationMode; outcome?: () => Promise<CollisionOutcome>; surface?: (id: string, scale: readonly [number, number, number]) => MeshSurfacePort | null } = {}) {
  const selected = signal<SceneRow | null>(makeRow());
  const mode = signal<OperationMode>(opts.mode ?? 'collision');
  const calls: string[] = [];
  const inputs: CollisionRunInput[] = [];
  const signals: AbortSignal[] = [];
  let count = 0;
  let preview: CollisionPreview | null = null;
  const layer: CollisionLayerPort = {
    localBox: () => (opts.box === false ? null : { min: { x: -0.5, y: -0.5, z: -0.5 }, max: { x: 0.5, y: 0.5, z: 0.5 } }),
    setCollisionPoints: (o, p) => {
      count = p === null ? 0 : p.length / 3;
      calls.push(`points:${o === null ? 'null' : o.join(',')}`);
    },
    setCollisionPointRadius: (r) => void calls.push(`radius:${r}`),
    setCollisionFlashing: (on) => void calls.push(`flash:${on}`),
    setCollisionPreview: (p) => {
      preview = p;
      calls.push(`preview:${p === null ? 'null' : 'on'}`);
    },
    setCheckHidden: (id) => void calls.push(`hidden:${id}`),
    collisionPointCount: () => count,
    collisionPointsShown: () => count > 0,
    setCollisionHighlight: (o, p, r) => void calls.push(`highlight:${o === null || p === null ? 'null' : `${o.join(',')}|${p.length / 3}|${r}`}`),
  };
  const svc = new ModelCollisionService({
    selected: () => selected(),
    mode: () => mode(),
    layer: () => layer,
    sources: () => [],
    ready: () => opts.ready ?? true,
    ...(opts.surface === undefined ? {} : { surface: opts.surface }),
    run: (input, sg) => {
      inputs.push(input);
      signals.push(sg);
      return opts.outcome?.() ?? Promise.resolve({ ok: true, result: RESULT });
    },
  });
  return { svc, selected, mode, calls, inputs, signals, preview: () => preview };
}

describe('UT-6809 blocked の理由と、塞がれた run', () => {
  it('理由の順', async () => {
    const h = harness();
    h.selected.set(null);
    expect(h.svc.blocked()).toBe('hidden');
    h.selected.set(makeRow({ visible: false }));
    expect(h.svc.blocked()).toBe('hidden');
    h.selected.set(makeRow({ load: 'loading' }));
    expect(h.svc.blocked()).toBe('loading');
    await h.svc.run();
    expect(h.inputs).toHaveLength(0);
    expect(harness({ box: false }).svc.blocked()).toBe('noShape');
    const p = harness({ ready: false });
    expect(p.svc.blocked()).toBe('preparing');
    await p.svc.run();
    expect(p.inputs).toHaveLength(0);
    expect(harness().svc.blocked()).toBeNull();
  });
});

describe('UT-6810 run・cancel・球半径・点滅・モデルを非表示', () => {
  it('a・b 成功して層へ写す', async () => {
    const h = harness();
    const p = h.svc.run();
    expect(h.svc.state()).toBe('running');
    expect(h.svc.running()).toBe(true);
    await p;
    expect(h.inputs[0]!.judge.origin).toEqual([5, 6, 7]);
    expect(h.svc.state()).toBe('done');
    expect(h.svc.result()).toBe(RESULT);
    // 実行中はガイドを外し、結果は球半径 → 点 → 点滅の順で層へ写し、完了後にプレビューを当て直す(OFF なので null)。
    expect(h.calls).toEqual(['preview:null', 'radius:0.02', 'points:5,6,7', 'flash:true', 'preview:null']);
    expect(h.svc.drawn()).toBe(3);
    h.calls.length = 0;
    h.svc.setSphereRadius('0.05');
    expect(h.svc.conditions().sphereRadius).toBe(0.05);
    expect(h.svc.result()).toBe(RESULT);
    expect(h.calls).toEqual(['radius:0.05']);
    h.svc.setSphereRadius('0');
    expect(h.svc.conditions().sphereRadius).toBe(0.05);
    h.svc.setFlashing(false);
    expect(h.calls).toContain('flash:false');
    expect(h.svc.result()).toBe(RESULT);
    h.calls.length = 0;
    h.svc.setHideModel(true);
    expect(h.calls).toEqual(['hidden:m']);
    h.svc.setHideModel(false);
    expect(h.calls).toEqual(['hidden:m', 'hidden:null']);
  });
  it('c 失敗', async () => {
    const h = harness({ outcome: async () => ({ ok: false, reason: 'hierarchy' }) });
    await h.svc.run();
    expect(h.svc.state()).toBe('failed');
    expect(h.svc.failure()).toBe('hierarchy');
  });
  it('d 中止して遅れた結果を捨てる', async () => {
    let resolve!: (o: CollisionOutcome) => void;
    const h = harness({ outcome: () => new Promise((r) => (resolve = r)) });
    const p = h.svc.run();
    h.svc.cancel();
    expect(h.signals[0]!.aborted).toBe(true);
    expect(h.svc.state()).toBe('idle');
    resolve({ ok: true, result: RESULT });
    await p;
    await flush();
    expect(h.svc.state()).toBe('idle');
    expect(h.svc.result()).toBeNull();
  });
  it('e モードの外では「モデルを非表示」を層へ当てない', () => {
    const h = harness({ mode: 'move' });
    h.svc.setHideModel(true);
    expect(h.svc.hideModel()).toBe(true);
    expect(h.calls).toEqual(['hidden:null']);
  });
});

describe('UT-6811 結果を捨てる契機', () => {
  const done = async () => {
    const h = harness();
    await h.svc.run();
    h.svc.setHideModel(true);
    h.calls.length = 0;
    return h;
  };
  const discarded = (h: Awaited<ReturnType<typeof done>>, hidden?: string | null): void => {
    expect(h.svc.state()).toBe('idle');
    expect(h.svc.result()).toBeNull();
    expect(h.calls[0]).toBe('points:null');
    // 「モデルを非表示」は結果を消しても戻さない(mmview2 と同じ)。場面の変化では選んでいる行へ当て直す。
    if (hidden !== undefined) expect(h.calls).toContain(`hidden:${hidden}`);
  };
  it('a 変形・c 非表示・d 選び直し', async () => {
    let h = await done();
    h.selected.set(makeRow({}, { x: 9, y: 6, z: 7 }));
    h.svc.sceneChanged();
    discarded(h, 'm');
    expect(h.svc.hideModel()).toBe(true);
    h = await done();
    h.selected.set(makeRow({ visible: false }));
    h.svc.sceneChanged();
    discarded(h, 'm');
    h = await done();
    h.selected.set(makeRow({ id: 'other' } as Partial<SceneRow>));
    h.svc.sceneChanged();
    discarded(h, 'other');
  });
  it('b 変わらなければ保つ', async () => {
    const h = await done();
    h.selected.set(makeRow());
    h.svc.sceneChanged();
    expect(h.svc.result()).toBe(RESULT);
  });
  it('e 条件・g サイト・h 結果クリア', async () => {
    let h = await done();
    h.svc.setGroundMargin('0.2');
    expect(h.svc.conditions().groundMargin).toBe(0.2);
    discarded(h);
    h = await done();
    h.svc.siteChanged();
    discarded(h, null);
    expect(h.svc.hideModel()).toBe(false);
    h = await done();
    h.svc.clear();
    discarded(h);
    expect(h.svc.hideModel()).toBe(true);
  });
  it('f 受けない数値', async () => {
    const h = await done();
    h.svc.setBoxMargin('x');
    expect(h.svc.conditions().boxMargin).toBe(0);
    expect(h.svc.result()).toBe(RESULT);
  });
  it('i モードを離れると「モデルを非表示」を戻し、自動実行でなければ結果も消す', async () => {
    const h = await done();
    h.mode.set('move');
    h.svc.sceneChanged();
    expect(h.svc.hideModel()).toBe(false);
    expect(h.svc.result()).toBeNull();
    expect(h.calls).toEqual(['points:null', 'hidden:null', 'preview:null']);
  });
});

describe('UT-6815 自動実行とマージンプレビュー', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  it('a ON で判定し、変形・条件の変更で間引いて判定し直し、OFF で控えを取り下げる', async () => {
    const h = harness();
    h.svc.setAutoRun(true);
    expect(h.svc.pending()).toBe(true);
    expect(h.inputs).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(AUTO_RUN_DELAY_MS);
    expect(h.svc.pending()).toBe(false);
    expect(h.inputs).toHaveLength(1);
    expect(h.svc.state()).toBe('done');
    h.selected.set(makeRow({}, { x: 9, y: 6, z: 7 }));
    h.svc.sceneChanged();
    expect(h.svc.result()).toBeNull();
    expect(h.svc.pending()).toBe(true);
    h.svc.setBoxMargin('0.1');
    await vi.advanceTimersByTimeAsync(AUTO_RUN_DELAY_MS - 1);
    expect(h.inputs).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.inputs).toHaveLength(2);
    expect(h.inputs[1]!.judge.box.max[0]).toBeCloseTo(0.6);
    // 結果があるあいだは、無関係の変化で判定し直さない。
    h.svc.sceneChanged();
    expect(h.svc.pending()).toBe(false);
    h.svc.setExcludeBottom(true);
    expect(h.svc.pending()).toBe(true);
    h.svc.setAutoRun(false);
    expect(h.svc.pending()).toBe(false);
    await vi.advanceTimersByTimeAsync(AUTO_RUN_DELAY_MS);
    expect(h.inputs).toHaveLength(2);
  });
  it('b 塞がれているときは控えず、自動実行のまま「モデルを非表示」を戻してモードを離れても結果を残す', async () => {
    const h = harness({ ready: false });
    h.svc.setAutoRun(true);
    expect(h.svc.pending()).toBe(false);
    const g = harness();
    g.svc.setAutoRun(true);
    await vi.advanceTimersByTimeAsync(AUTO_RUN_DELAY_MS);
    g.svc.setHideModel(true);
    g.mode.set('move');
    g.svc.sceneChanged();
    expect(g.svc.hideModel()).toBe(false);
    expect(g.svc.result()).toBe(RESULT);
  });
  it('c マージンプレビューはモードにいて ON のときだけ層へ当て、判定中は外す', async () => {
    let resolve!: (o: CollisionOutcome) => void;
    const h = harness({ outcome: () => new Promise((r) => (resolve = r)) });
    h.svc.setPreviewEnabled(true);
    expect(h.preview()).not.toBeNull();
    expect(h.preview()!.ground!.z).toBeCloseTo(-0.45);
    expect(h.preview()!.before).toBeNull();
    h.svc.setBoxMargin('0.1');
    expect(h.preview()!.before).not.toBeNull();
    expect(h.preview()!.after!.max[0]).toBeCloseTo(0.6);
    const p = h.svc.run();
    expect(h.preview()).toBeNull();
    resolve({ ok: true, result: RESULT });
    await p;
    expect(h.preview()).not.toBeNull();
    h.mode.set('move');
    h.svc.sceneChanged();
    expect(h.preview()).toBeNull();
    h.mode.set('collision');
    h.svc.sceneChanged();
    expect(h.preview()).not.toBeNull();
    h.svc.setPreviewEnabled(false);
    expect(h.preview()).toBeNull();
  });
});

describe('UT-6824 方式の切り替え(簡易 / 高精度)と高精度の実行', () => {
  const surface: MeshSurfacePort = { near: () => true };
  it('a 既定は簡易で、高精度へ替えると結果を捨て、実行は MeshJudgeBox と表面を渡し、尺度は行の尺度', async () => {
    const scales: (readonly [number, number, number])[] = [];
    const h = harness({ surface: (_id, s) => (scales.push(s), surface) });
    expect(h.svc.conditions().meshMode).toBe(false);
    await h.svc.run();
    expect(h.inputs[0]!.surface).toBeNull();
    expect((h.inputs[0]!.judge as Partial<MeshJudgeBox>).kind).toBeUndefined();
    expect(h.svc.result()).toBe(RESULT);
    h.svc.setMeshMode(true);
    expect(h.svc.result()).toBeNull();
    expect(h.svc.conditions().meshMode).toBe(true);
    h.svc.setBoxMargin('0.02');
    await h.svc.run();
    const judge = h.inputs[1]!.judge as MeshJudgeBox;
    expect(judge.kind).toBe('mesh');
    expect(judge.threshold).toBeCloseTo(0.02);
    expect(judge.box.max[0]).toBeCloseTo(0.52);
    expect(h.inputs[1]!.surface).toBe(surface);
    expect(scales).toEqual([[1, 1, 1]]);
    // 同じ値は何もしない
    const before = h.svc.result();
    h.svc.setMeshMode(true);
    expect(h.svc.result()).toBe(before);
  });
  it('b 表面が無い(口が無い・三角形が無い)と失敗 mesh にして実行を呼ばない', async () => {
    const h = harness({ surface: () => null });
    h.svc.setMeshMode(true);
    await h.svc.run();
    expect(h.inputs).toHaveLength(0);
    expect(h.svc.state()).toBe('failed');
    expect(h.svc.failure()).toBe('mesh');
    const g = harness();
    g.svc.setMeshMode(true);
    await g.svc.run();
    expect(g.svc.failure()).toBe('mesh');
  });
  it('c 高精度のマージンプレビューはマージンの箱を描かず、接地面のガイドだけを描く', () => {
    const h = harness({ surface: () => surface });
    h.svc.setBoxMargin('0.1');
    h.svc.setPreviewEnabled(true);
    expect(h.preview()!.after).not.toBeNull();
    h.svc.setMeshMode(true);
    expect(h.preview()!.before).toBeNull();
    expect(h.preview()!.after).toBeNull();
    expect(h.preview()!.ground!.z).toBeCloseTo(-0.45);
  });
});

describe('UT-6825 クラスターの強調と視点の移動', () => {
  it('a 重ねたクラスターの点を origin と球半径の 1.5 倍で層へ渡し、外すと消し、結果を捨てると消す', async () => {
    const h = harness();
    await h.svc.run();
    h.calls.length = 0;
    h.svc.hoverCluster(1);
    expect(h.svc.hoveredCluster()).toBe(1);
    expect(h.calls).toEqual(['highlight:5,6,7|2|0.03']);
    h.svc.hoverCluster(9);
    expect(h.svc.hoveredCluster()).toBeNull();
    h.svc.hoverCluster(2);
    h.calls.length = 0;
    h.svc.clear();
    expect(h.svc.hoveredCluster()).toBeNull();
    expect(h.calls).toContain('highlight:null');
  });
  it('b ⌖ は重心のサイト座標へ、モデルの大きさから決めた半径で fitSphere を呼ぶ。口が無い・結果が無いなら偽', async () => {
    const h = harness();
    const fits: [number[], number][] = [];
    expect(h.svc.focusCluster(1)).toBe(false);
    await h.svc.run();
    expect(h.svc.focusCluster(1)).toBe(false);
    h.svc.attachView({ fitSphere: (c, r) => void fits.push([[...c], r]) });
    expect(h.svc.focusCluster(2)).toBe(true);
    expect(h.svc.focusCluster(7)).toBe(false);
    // 箱 [−0.5, 0.5]³ の外接球の半径 √3/2 → 見る距離 2.5 m → 半径 1.25
    expect(fits).toEqual([[[5, 6, 10], 1.25]]);
    h.svc.attachView(null);
    expect(h.svc.focusCluster(1)).toBe(false);
  });
});
