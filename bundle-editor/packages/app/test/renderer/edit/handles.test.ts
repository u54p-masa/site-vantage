// renderer/edit/handles.ts(詳細設計 §4.26・機能設計 §2.19。test-unit/app-edit.yml の UT-610・UT-611)。
import { describe, expect, it } from 'vitest';
import { rectPolygon, type Volume } from '@bundle-editor/core/geometry';
import { dragHeight, dragVolume, pickHandle, type Handle, type ScreenHandle } from '../../../src/renderer/edit/handles.ts';
import { A, near } from './fixtures.ts';

const rect = (v: Volume) => v.shape as Extract<Volume['shape'], { type: 'rect' }>;
const at = (handle: Handle, x: number, y: number, maskId = 'A'): ScreenHandle => ({ maskId, handle, x, y });

describe('UT-610 ハンドルの当たりは選択中のマスクだけ、中心の投影から 12 px 以内で、頂点 → 中点 → 角 → 辺 → 回転 → 高さ → 本体の順に勝つ', () => {
  it('UT-610 1・2', () => {
    const vertex: Handle = { kind: 'vertex', index: 0 };
    const midpoint: Handle = { kind: 'midpoint', index: 0 };
    const corner: Handle = { kind: 'corner', index: 0 };
    const edge: Handle = { kind: 'edge', index: 0 };
    const rotate: Handle = { kind: 'rotate' };
    const height: Handle = { kind: 'height', which: 'top' };
    expect(pickHandle([at(vertex, 100, 100)], [100, 100], 'A', 'A')).toEqual(vertex);
    expect(pickHandle([at(corner, 200, 200), at(midpoint, 200, 200)], [200, 200], 'A', null)).toEqual(midpoint);
    const stack = [at(corner, 5, 5), at(edge, 5, 5), at(rotate, 5, 5), at(height, 5, 5)];
    expect(pickHandle(stack, [5, 5], 'A', null)).toEqual(corner);
    expect(pickHandle(stack.slice(1), [5, 5], 'A', null)).toEqual(edge);
    expect(pickHandle(stack.slice(2), [5, 5], 'A', null)).toEqual(rotate);
    expect(pickHandle(stack.slice(3), [5, 5], 'A', null)).toEqual(height);
    expect(pickHandle([at(vertex, 0, 0)], [12, 0], 'A', null)).toEqual(vertex);
    expect(pickHandle([at(vertex, 0, 0)], [12.01, 0], 'A', null)).toBeNull();
    expect(pickHandle([at(vertex, 0, 0, 'B')], [0, 0], 'A', null)).toBeNull();
  });
});

describe('UT-611 ハンドルのドラッグ: 角は対角を、辺は向かいの辺を固定し、回転は中心まわり、本体は平行移動、高さは鉛直線の最も近い点で、下限で止まる', () => {
  const drag = (volume: Volume, handle: Handle, start: [number, number], current: [number, number], shift = false) => dragVolume({ volume, handle, start, current, shift });

  it('UT-611 1. 角・辺・回転・本体', () => {
    const a = rect(drag(A, { kind: 'corner', index: 2 }, [2, 1], [3, 2]));
    expect([a.center, a.width, a.depth]).toEqual([[0.5, 0.5], 5, 3]);
    const b = rect(drag(A, { kind: 'edge', index: 1 }, [2, 0], [3, 0.7]));
    expect([b.center, b.width, b.depth]).toEqual([[0.5, 0], 5, 2]);
    const r = (Math.PI * 37.4) / 180;
    const end: [number, number] = [2 * Math.cos(r), 2 * Math.sin(r)];
    expect(rect(drag(A, { kind: 'rotate' }, [2, 0], end)).rotationDeg).toBe(37);
    expect(rect(drag(A, { kind: 'rotate' }, [2, 0], end, true)).rotationDeg).toBe(30);
    expect(rect(drag(A, { kind: 'body' }, [0.5, 0], [1.5, -1])).center).toEqual([1, -1]);
  });

  it('UT-611 2. 角は幅 0.05 で止まり、対角は動かない', () => {
    const e = rect(drag(A, { kind: 'corner', index: 2 }, [2, 1], [-1.99, 0]));
    expect(e.width).toBe(0.05);
    const corners = rectPolygon(e.center, e.width, e.depth, e.rotationDeg);
    expect(near(corners[0]![0], -2) && near(corners[0]![1], -1)).toBe(true);
  });

  it('UT-611 3. 高さは鉛直線の最も近い点、30° 回した後の角でも対角は動かない', () => {
    const f = dragHeight(A, 'top', [0, 0], [10, 0, 2.5], [-1, 0, 0]);
    expect(f?.zTop).toBe(2.5);
    expect(f?.zBottom).toBe(0);
    const turned: Volume = { ...A, shape: { ...rect(A), rotationDeg: 30 } };
    const before = rectPolygon(rect(turned).center, 4, 2, 30);
    const g = rect(drag(turned, { kind: 'corner', index: 2 }, [before[2]![0], before[2]![1]], [before[2]![0] + 0.5, before[2]![1] + 0.3]));
    expect(g.rotationDeg).toBe(30);
    const after = rectPolygon(g.center, g.width, g.depth, g.rotationDeg);
    expect(Math.abs(after[0]![0] - before[0]![0])).toBeLessThanOrEqual(0.001);
    expect(Math.abs(after[0]![1] - before[0]![1])).toBeLessThanOrEqual(0.001);
  });
});
