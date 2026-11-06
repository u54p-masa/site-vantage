// 干渉チェックの状態と契機(詳細設計 §61.6。単体試験仕様 test-unit/model-collision.yml)。偽の行・層・実行で試す。
import { signal } from '@angular/core';
import { describe, expect, it } from 'vitest';
import type { CollisionOutcome, CollisionResult, CollisionRunInput } from '../../../src/renderer/model-collision/collision-run.ts';
import { ModelCollisionService, type CollisionLayerPort } from '../../../src/renderer/services/model-collision.service.ts';
import type { SceneRow } from '../../../src/renderer/services/model3d-scene.service.ts';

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

const RESULT: CollisionResult = { hits: 3, shown: new Float32Array(9), origin: [5, 6, 7], sampled: false, size: [1, 1, 1], nodes: 1, points: 10, unreadable: 0, elapsedMs: 5 };

function harness(opts: { box?: boolean; ready?: boolean; outcome?: () => Promise<CollisionOutcome> } = {}) {
  const selected = signal<SceneRow | null>(makeRow());
  const calls: string[] = [];
  const inputs: CollisionRunInput[] = [];
  const signals: AbortSignal[] = [];
  let shown = true;
  let count = 0;
  const layer: CollisionLayerPort = {
    localBox: () => (opts.box === false ? null : { min: { x: -0.5, y: -0.5, z: -0.5 }, max: { x: 0.5, y: 0.5, z: 0.5 } }),
    setCollisionPoints: (o, p) => {
      count = p === null ? 0 : p.length / 3;
      calls.push(`points:${o === null ? 'null' : o.join(',')}`);
    },
    setCollisionPointsVisible: (v) => {
      shown = v;
      calls.push(`visible:${v}`);
    },
    setCheckHidden: (id) => void calls.push(`hidden:${id}`),
    collisionPointCount: () => count,
    collisionPointsShown: () => shown && count > 0,
  };
  const svc = new ModelCollisionService({
    selected: () => selected(),
    layer: () => layer,
    sources: () => [],
    ready: () => opts.ready ?? true,
    run: (input, sg) => {
      inputs.push(input);
      signals.push(sg);
      return opts.outcome?.() ?? Promise.resolve({ ok: true, result: RESULT });
    },
  });
  return { svc, selected, calls, inputs, signals };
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

describe('UT-6810 run・cancel・表示の切り替え', () => {
  it('a・b 成功して層へ写す', async () => {
    const h = harness();
    const p = h.svc.run();
    expect(h.svc.state()).toBe('running');
    await p;
    expect(h.inputs[0]!.judge.origin).toEqual([5, 6, 7]);
    expect(h.svc.state()).toBe('done');
    expect(h.svc.result()).toBe(RESULT);
    expect(h.calls).toEqual(['points:5,6,7', 'visible:true', 'hidden:null']);
    expect(h.svc.drawn()).toBe(3);
    h.calls.length = 0;
    h.svc.setShowPoints(false);
    expect(h.calls).toContain('visible:false');
    expect(h.svc.drawn()).toBe(0);
    h.svc.setHideModel(true);
    expect(h.calls).toContain('hidden:m');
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
});

describe('UT-6811 結果を捨てる契機', () => {
  const done = async () => {
    const h = harness();
    await h.svc.run();
    h.svc.setHideModel(true);
    h.calls.length = 0;
    return h;
  };
  const discarded = (h: Awaited<ReturnType<typeof done>>): void => {
    expect(h.svc.state()).toBe('idle');
    expect(h.svc.result()).toBeNull();
    expect(h.svc.hideModel()).toBe(false);
    expect(h.calls).toEqual(['points:null', 'hidden:null']);
  };
  it('a 変形・c 非表示・d 選び直し', async () => {
    let h = await done();
    h.selected.set(makeRow({}, { x: 9, y: 6, z: 7 }));
    h.svc.sceneChanged();
    discarded(h);
    h = await done();
    h.selected.set(makeRow({ visible: false }));
    h.svc.sceneChanged();
    discarded(h);
    h = await done();
    h.selected.set(makeRow({ id: 'other' } as Partial<SceneRow>));
    h.svc.sceneChanged();
    discarded(h);
  });
  it('b 変わらなければ保つ', async () => {
    const h = await done();
    h.selected.set(makeRow());
    h.svc.sceneChanged();
    expect(h.svc.result()).toBe(RESULT);
  });
  it('e 条件・g サイト・h 結果を消す', async () => {
    let h = await done();
    h.svc.setGroundMargin('0.2');
    expect(h.svc.conditions().groundMargin).toBe(0.2);
    discarded(h);
    h = await done();
    h.svc.siteChanged();
    discarded(h);
    h = await done();
    h.svc.clear();
    discarded(h);
  });
  it('f 受けない数値', async () => {
    const h = await done();
    h.svc.setBoxMargin('x');
    expect(h.svc.conditions().boxMargin).toBe(0);
    expect(h.svc.result()).toBe(RESULT);
  });
});
