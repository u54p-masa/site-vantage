// shared/test-probe.ts(詳細設計 §3.4)。レンダラの側の試験の口は view の口から値を読み、メインはその戻りを確かめて使う。
import { Scene } from 'three';
import { describe, expect, it } from 'vitest';
import type { CropBox } from '../../src/shared/crop.ts';
import { RENDERER_BUDGET_EXPRESSION, RENDERER_PROBE_GLOBAL, createRendererProbe, installRendererProbe, parseRendererBudget, type RendererBudgetSource, type RendererCropSource } from '../../src/shared/test-probe.ts';
import type { PlacedCropHandle } from '../../src/renderer/view/crop-box.ts';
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

describe('UT-853 レンダラの試験の口は今の箱と画面に写した取っ手の位置を返す', () => {
  const box: CropBox = { center: [1, 2, 3], size: [4, 4, 2], yaw: 0 };
  it('a. 3D 表示が無ければ null、箱が無ければ箱が null で取っ手が空', () => {
    expect(createRendererProbe(() => null).crop()).toBeNull();
    const source: RendererCropSource = { box: null, handles: () => [], viewSize: () => ({ width: 200, height: 150 }) };
    expect(createRendererProbe(() => null, () => source).crop()).toEqual({ box: null, handles: [] });
  });
  it('b. 種類・識別・px を取り違えずに返す', () => {
    const point = (handle: PlacedCropHandle['handle'], x: number, y: number): PlacedCropHandle => ({ handle, point: { site: [0, 0, 0], px: [x, y], depth: 1 } });
    const seg = (x0: number, y0: number, x1: number, y1: number) => ({ a: [0, 0, 0] as const, b: [0, 0, 0] as const, pa: [x0, y0] as const, pb: [x1, y1] as const });
    const source: RendererCropSource = {
      box,
      handles: () => [
        point({ kind: 'corner', corner: 5 }, 10, 20),
        point({ kind: 'face', axis: 1, sign: -1 }, 30, 40),
        { handle: { kind: 'arc' }, segments: [seg(0, 0, 10, 0), seg(10, 0, 20, 10), seg(20, 10, 30, 30)] },
        { handle: { kind: 'axis', axis: 2 }, segments: [seg(100, 100, 100, 200)] },
        { handle: { kind: 'axis', axis: 0 }, segments: [] },
        point({ kind: 'face', axis: 0, sign: 1 }, -0.5, 40),
        point({ kind: 'face', axis: 0, sign: -1 }, 200, 150),
        point({ kind: 'face', axis: 2, sign: 1 }, 50, 150.5),
      ],
      viewSize: () => ({ width: 200, height: 150 }),
    };
    expect(createRendererProbe(() => null, () => source).crop()).toEqual({
      box,
      handles: [
        { kind: 'corner', id: 'corner:+-+', x: 10, y: 20, onScreen: true },
        { kind: 'face', id: 'face:y-', x: 30, y: 40, onScreen: true },
        { kind: 'arc', id: 'arc', x: 15, y: 5, onScreen: true },
        { kind: 'axis', id: 'axis:z', x: 100, y: 175, onScreen: false },
        { kind: 'face', id: 'face:x+', x: -0.5, y: 40, onScreen: false },
        { kind: 'face', id: 'face:x-', x: 200, y: 150, onScreen: true },
        { kind: 'face', id: 'face:z+', x: 50, y: 150.5, onScreen: false },
      ],
    });
  });
});
