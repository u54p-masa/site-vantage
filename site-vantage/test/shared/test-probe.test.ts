// shared/test-probe.ts(詳細設計 §3.4)。レンダラの側の試験の口は view の口から値を読み、メインはその戻りを確かめて使う。
import { Scene } from 'three';
import { describe, expect, it } from 'vitest';
import { type MeasureProbeSource, RENDERER_BUDGET_EXPRESSION, RENDERER_PROBE_GLOBAL, createRendererProbe, installRendererProbe, parseRendererBudget, type RendererBudgetSource } from '../../src/shared/test-probe.ts';
import type { Measurement } from '../../src/shared/measure.ts';
import { measureValues } from '../../src/renderer/view/measure-math.ts';
import type { SectionResult } from '../../src/renderer/view/measure-section.ts';
import { type PickHit, pickNearest } from '../../src/renderer/view/pick.ts';
import { CloudView, type NodeLoader } from '../../src/renderer/view/cloud-view.ts';

describe('UT-373 レンダラの口は 3D 表示ができるまで null で、できたら読み込み途中の予約を返す', () => {
  it('view が無ければ null、あれば inFlightBytes を読む', () => {
    let view: { -readonly [K in keyof RendererBudgetSource]: RendererBudgetSource[K] } | null = null;
    const probe = createRendererProbe(() => view);
    expect(probe.memoryBudget()).toBeNull();
    view = { inFlightBytes: 42, retainedBytes: 0, evictedNodes: 0, deferredRequests: 0 };
    expect(probe.memoryBudget()?.inFlightBytes).toBe(42);
    view.inFlightBytes = 0;
    expect(probe.memoryBudget()?.inFlightBytes).toBe(0);
  });

  it('決まった名前で置き、メインの式はその名前を読む', () => {
    const target = {};
    const probe = createRendererProbe(() => null);
    installRendererProbe(target, probe);
    expect((target as Record<string, unknown>)[RENDERER_PROBE_GLOBAL]).toBe(probe);
    expect(RENDERER_BUDGET_EXPRESSION).toBe(`globalThis.${RENDERER_PROBE_GLOBAL}?.memoryBudget() ?? null`);
  });

  it('戻りの形を確かめる', () => {
    const good = { inFlightBytes: 1, retainedBytes: 2, evictedNodes: null, deferredRequests: 0, extra: 'x' };
    expect(parseRendererBudget(good)).toEqual({ inFlightBytes: 1, retainedBytes: 2, evictedNodes: null, deferredRequests: 0 });
    for (const bad of [null, undefined, 1, 'x', {}, { ...good, inFlightBytes: null }, { ...good, retainedBytes: -1 }, { ...good, evictedNodes: Infinity }, { ...good, deferredRequests: '0' }]) {
      expect(parseRendererBudget(bad), JSON.stringify(bad)).toBeNull();
    }
  });
});

describe('UT-377 レンダラの口は CloudView の保持・捨てたノード・待った回数を null にせず返す', () => {
  it('実物の CloudView を読み、4 項目とも数を返す', () => {
    const loader: NodeLoader = { loadNode: () => new Promise(() => undefined), loadProxy: () => new Promise(() => undefined) };
    const view = new CloudView(new Scene(), loader, { stats: () => undefined, changed: () => undefined });
    const budget = createRendererProbe(() => view).memoryBudget();
    expect(budget).toEqual({ inFlightBytes: 0, retainedBytes: 0, evictedNodes: 0, deferredRequests: 0 });
    expect(parseRendererBudget(budget)).toEqual(budget);
  });

  it('各項目を取り違えずに写す', () => {
    const view: RendererBudgetSource = { inFlightBytes: 1, retainedBytes: 2, evictedNodes: 3, deferredRequests: 4 };
    expect(createRendererProbe(() => view).memoryBudget()).toEqual({ inFlightBytes: 1, retainedBytes: 2, evictedNodes: 3, deferredRequests: 4 });
  });
});

describe('計測の口(詳細設計 §13.10)', () => {
  it('UT-1186 試験の口は計測の列と値・点の画面の px・道具の状態・指定した px のピック・断面の数を返す', () => {
    let source: MeasureProbeSource | null = null;
    const probe = createRendererProbe(() => null, () => source);
    expect(probe.measure()).toBeNull();
    expect(probe.measurePick(1, 1)).toBeNull();
    const d: Measurement = { id: 'd', kind: 'distance', name: '距離 1', visible: true, points: [[0, 0, 0], [3, 4, 0]], createdAt: 1 };
    const result: SectionResult = { t: new Float64Array(500_000), z: new Float64Array(500_000), colors: new Uint8Array(0), total: 600_000, truncated: true, length: 5, zA: 0, zB: 0 };
    const hit: PickHit = { point: [1, 2, 3], depth: 4, source: 'cloud' };
    const pickable = { pick: (q: { x: number }) => (q.x === 10 ? hit : null) };
    source = {
      measurements: () => [d],
      selectedId: () => 'd',
      values: measureValues,
      controller: {
        snapshot: () => ({ mode: 'armed', kind: 'distance', placing: null }),
        screenOf: (points) => points.map((p) => ({ x: p[0] * 10, y: p[1] * 10 })),
        pickAt: (x, y) => pickNearest([pickable as never], { x, y } as never),
        section: { id: 's', status: 'done', result, stale: true },
      },
    };
    const state = probe.measure()!;
    expect(state.items).toEqual([{ id: 'd', kind: 'distance', name: '距離 1', visible: true, points: d.points, value: measureValues(d), screen: [{ x: 0, y: 0 }, { x: 30, y: 40 }] }]);
    expect(state.selectedId).toBe('d');
    expect(state.tool).toEqual({ mode: 'armed', kind: 'distance', placing: null });
    expect(state.section).toEqual({ id: 's', status: 'done', total: 600_000, drawn: 500_000, stale: true, truncated: true });
    expect(probe.measurePick(10, 0)).toEqual({ point: [1, 2, 3], depth: 4 });
    expect(probe.measurePick(11, 0)).toBeNull();
    // 走査中の断面と置いている途中の点。
    source = { ...source, controller: { ...source.controller, snapshot: () => ({ mode: 'placing', kind: 'area', placing: d }), section: { id: 's', status: 'scanning', scanned: 1, total: 2 } } };
    expect(probe.measure()!.tool.placing).toEqual(d.points);
    expect(probe.measure()!.section).toEqual({ id: 's', status: 'scanning', total: null, drawn: null, stale: false, truncated: false });
    source = { ...source, controller: { ...source.controller, section: null } };
    expect(probe.measure()!.section).toBeNull();
  });
});
