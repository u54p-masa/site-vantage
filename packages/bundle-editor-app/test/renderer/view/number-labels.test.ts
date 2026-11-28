// renderer/view/number-labels.ts(詳細設計 §4.37。test-unit/app-dataset-style.yml の UT-836〜UT-838)。
import { Matrix4, OrthographicCamera, PerspectiveCamera, type Camera } from 'three';
import { describe, expect, it } from 'vitest';
import { drawNumberLabels, projectLabel } from '../../../src/renderer/view/number-labels.ts';
import type { Vec3 } from '../../../src/shared/pano-geometry.ts';

const W = 800;
const H = 600;
const near = (got: readonly [number, number] | null, want: readonly [number, number] | null): void => {
  if (want === null) {
    expect(got).toBeNull();
    return;
  }
  expect(got).not.toBeNull();
  expect(Math.abs(got![0] - want[0])).toBeLessThanOrEqual(1e-9);
  expect(Math.abs(got![1] - want[1])).toBeLessThanOrEqual(1e-9);
};
/** 行優先で書いた 4 × 4 の行列。 */
const rows = (...v: number[]): Matrix4 => new Matrix4().set(...(v as Parameters<Matrix4['set']>));
const IDENTITY = rows(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);

describe('UT-836 projectLabel は同次座標の w が正で、正規化した x・y・z がどれも [−1, 1] の内のときだけ画面の位置の 14 px 上を返し、境界ちょうどは内に数える', () => {
  it('UT-836 1. a 単位行列', () => {
    near(projectLabel(IDENTITY, [0, 0, 0], W, H), [400, 286]);
    near(projectLabel(IDENTITY, [1, -1, 1], W, H), [800, 586]);
    near(projectLabel(IDENTITY, [-1, 1, -1], W, H), [0, -14]);
  });
  it('UT-836 2・3. b〜e', () => {
    for (const p of [[1.0001, 0, 0], [0, -1.0001, 0], [0, 0, 1.0001], [0, 0, -1.0001]] as Vec3[]) expect(projectLabel(IDENTITY, p, W, H)).toBeNull();
    expect(projectLabel(rows(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1), [0.5, 0.5, 0.5], W, H)).toBeNull();
    expect(projectLabel(rows(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0), [0, 0, 0], W, H)).toBeNull();
    near(projectLabel(rows(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1e-6), [0, 0, 0], W, H), [400, 286]);
  });
});

describe('UT-837 projectLabel はパースペクティブではカメラの後ろと近い面・遠い面の外を、オルソでは前後の範囲の外を、同じ式で外す', () => {
  const vp = (camera: Camera): Matrix4 => {
    camera.updateMatrixWorld();
    return new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  };
  it('UT-837 1. a パースペクティブ', () => {
    const m = vp(new PerspectiveCamera(90, 4 / 3, 0.1, 100));
    const want: ([number, number] | null)[] = [[400, 286], [400, 286], null, null, null];
    ([[0, 0, -10], [0, 0, -50], [0, 0, 10], [0, 0, -0.05], [0, 0, -200]] as Vec3[]).forEach((p, i) => near(projectLabel(m, p, W, H), want[i]!));
  });
  it('UT-837 2. b オルソ', () => {
    const m = vp(new OrthographicCamera(-10, 10, 7.5, -7.5, -100, 100));
    const want: ([number, number] | null)[] = [[400, 286], [400, 286], [800, 286], null, null, null];
    ([[0, 0, -5], [0, 0, 50], [10, 0, -5], [10.01, 0, -5], [0, 0, 150], [0, 0, -150]] as Vec3[]).forEach((p, i) => near(projectLabel(m, p, W, H), want[i]!));
  });
});

/** 設定した属性と呼んだ関数を順に記録する 2D の文脈の偽物。 */
function recordingContext() {
  const log: (readonly [string, ...unknown[]])[] = [];
  const target: Record<string, unknown> = {};
  const ctx = new Proxy(target, {
    set(_t, prop, value) {
      log.push(['set', String(prop), value]);
      target[String(prop)] = value;
      return true;
    },
    get(_t, prop) {
      if (prop in target) return target[String(prop)];
      return (...args: unknown[]) => void log.push([String(prop), ...args]);
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, log };
}

describe('UT-838 drawNumberLabels は字体と線の設定を 1 回だけ当て、ラベルごとに縁取りの strokeText の後にデータセットの色の fillText を、渡した順に描く', () => {
  it('UT-838 1〜3. a', () => {
    const { ctx, log } = recordingContext();
    drawNumberLabels(ctx, [
      { text: '00003', color: '#56b4e9', x: 10, y: 20 },
      { text: '00010', color: '#123456', x: 30, y: 40 },
    ]);
    const sets = (prop: string) => log.filter((l) => l[0] === 'set' && l[1] === prop).map((l) => l[2]);
    expect(sets('font')).toHaveLength(1);
    expect(sets('font')[0]).toMatch(/bold/);
    expect(sets('font')[0]).toMatch(/12px/);
    expect(sets('font')[0]).toMatch(/sans-serif/);
    expect([sets('lineWidth'), sets('lineJoin'), sets('strokeStyle')]).toEqual([[6], ['round'], ['rgba(0, 0, 0, 0.7)']]);
    const text = log.filter((l) => l[0] === 'strokeText' || l[0] === 'fillText' || (l[0] === 'set' && l[1] === 'fillStyle'));
    expect(text).toEqual([
      ['strokeText', '00003', 10, 20],
      ['set', 'fillStyle', '#56b4e9'],
      ['fillText', '00003', 10, 20],
      ['strokeText', '00010', 30, 40],
      ['set', 'fillStyle', '#123456'],
      ['fillText', '00010', 30, 40],
    ]);
    expect(log.filter((l) => l[0] === 'save' || l[0] === 'restore')).toEqual([]);
  });
  it('UT-838 3. b 空', () => {
    const { ctx, log } = recordingContext();
    drawNumberLabels(ctx, []);
    expect(log.filter((l) => l[0] === 'strokeText' || l[0] === 'fillText')).toEqual([]);
  });
});
