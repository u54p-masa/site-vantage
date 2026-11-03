// renderer/bim/bim-residual.ts の residualPaint・signedDistance・residualColor(詳細設計 §18.5.5)。部材と描いているノードの形の点を直接渡す。
import { describe, expect, it } from 'vitest';
import type { BimShape, Vec3Tuple } from '../../../src/shared/bim-api.ts';
import { type ResidualNode, overlayResidual, residualColor, residualPaint, signedDistance } from '../../../src/renderer/bim/bim-residual.ts';
import { member } from './bim-members.ts';

const IDENTITY16 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
/** 点をそのまま位置に持つノード(transform は単位、min は 0)。 */
const nodeOf = (points: Vec3Tuple[]): ResidualNode => ({
  transform: IDENTITY16,
  min: [0, 0, 0],
  box: { min: [-100, -100, -100], max: [100, 100, 100] },
  count: points.length,
  positions: new Float32Array(points.flat()),
});

const thickWall = member('wall', { start: [0, 0], end: [8, 0], thickness: 0.2, bottom: 0, top: 2.8, openings: [] });
const square: [number, number][] = [[0, 0], [4, 0], [4, 4], [0, 4]];
const floorM = member('floor', { outline: square, height: 2.8, thickness: 0.2 });
const ceilingM = member('ceiling', { outline: square, height: 2.8, thickness: 0.2 });
const rectM = member('column', { position: [0, 0], section: { shape: 'rect', width: 0.4, depth: 0.4, angle: 0 }, bottom: 0, top: 2.8 });
const pipeM = member('pipe', { axis: [[0, 0, 1], [4, 0, 1]], diameters: [0.1] });

describe('UT-2307 残差は面の外向きを正とする符号付きの距離で、帯は面から 5 cm 以内で外形の中', () => {
  it('a: 壁の片面から +0.01・−0.01・+0.049 に色、+0.051 と端の外の点は色を返さない', () => {
    const pts: Vec3Tuple[] = [[4, 0.11, 1], [4, 0.09, 1], [4, 0.149, 1], [4, 0.151, 1], [8.5, 0.11, 1]];
    const d = pts.map((p) => signedDistance(thickWall, p));
    expect(d[0]).toBeCloseTo(0.01, 6);
    expect(d[1]).toBeCloseTo(-0.01, 6);
    expect(d[2]).toBeCloseTo(0.049, 6);
    expect([d[3], d[4]]).toEqual([null, null]);
    const node = nodeOf(pts);
    const r = residualPaint(thickWall, [node]).get(node)!;
    expect([...r.points]).toEqual([0, 1, 2]);
  });
  it('b〜e: 床の上面・天井の下面・角柱の側面・配管の面の外向きが正で、配管の内は負', () => {
    expect(signedDistance(floorM, [2, 2, 2.82])).toBeCloseTo(0.02, 6);
    expect(signedDistance(ceilingM, [2, 2, 2.78])).toBeCloseTo(0.02, 6);
    expect(signedDistance(rectM, [0.21, 0, 1])).toBeCloseTo(0.01, 6);
    expect(signedDistance(pipeM, [2, 0, 1.06])).toBeCloseTo(0.01, 6);
    expect(signedDistance(pipeM, [2, 0, 1.04])).toBeCloseTo(-0.01, 6);
  });
  it('帯の外接箱と交わらないノードは表に入れない', () => {
    const far: ResidualNode = { ...nodeOf([[50, 50, 50]]), box: { min: [40, 40, 40], max: [60, 60, 60] } };
    expect(residualPaint(thickWall, [far]).size).toBe(0);
  });
});

describe('UT-2308 残差の色は −2 cm 以下が青・0 が白・+2 cm 以上が赤で、間を線形に補う', () => {
  it('床の上面からの距離 −0.03〜+0.03 の 7 点', () => {
    const ds = [-0.03, -0.02, -0.01, 0, 0.01, 0.02, 0.03];
    const node = nodeOf(ds.map((d) => [2, 2, 2.8 + d] as Vec3Tuple));
    const r = residualPaint(floorM, [node]).get(node)!;
    expect([...r.points]).toEqual([0, 1, 2, 3, 4, 5, 6]);
    const expected = [[0, 0, 255], [0, 0, 255], [127.5, 127.5, 255], [255, 255, 255], [255, 127.5, 127.5], [255, 0, 0], [255, 0, 0]];
    for (let i = 0; i < 7; i++) for (let k = 0; k < 3; k++) expect(Math.abs(r.colors[i * 3 + k]! - expected[i]![k]!)).toBeLessThanOrEqual(1);
    expect(residualColor(0)).toEqual([255, 255, 255]);
  });
  it('overlayResidual は帯の点だけを置き換え、元の配列を変えない', () => {
    const base = new Uint8Array([1, 2, 3, 4, 5, 6]);
    const out = overlayResidual(base, { points: new Uint32Array([1]), colors: new Uint8Array([9, 9, 9]) });
    expect([...out]).toEqual([1, 2, 3, 9, 9, 9]);
    expect([...base]).toEqual([1, 2, 3, 4, 5, 6]);
  });
});

describe('UT-W1233 residualPaint の種類ごとの面の選びの分岐', () => {
  it('a: 厚み 0.08 の壁の両面の中間の点はどちらか一方の面の距離で、2 回呼んで同じ', () => {
    const w = member('wall', { start: [0, 0], end: [8, 0], thickness: 0.08, bottom: 0, top: 2.8, openings: [] });
    const d1 = signedDistance(w, [4, 0, 1]);
    expect(d1).toBeCloseTo(-0.04, 9);
    expect(signedDistance(w, [4, 0, 1])).toBe(d1);
  });
  it('b: 角柱の 2 つの側面から等距離の角の近くの点は一方の面の距離で、2 回呼んで同じ', () => {
    const d1 = signedDistance(rectM, [0.19, 0.19, 1]);
    expect(d1).toBeCloseTo(-0.01, 9);
    expect(signedDistance(rectM, [0.19, 0.19, 1])).toBe(d1);
  });
  it('c: 床は上面、天井は下面からの距離で判定し、反対の面の近くは 5 cm を超えて色を返さない', () => {
    expect(signedDistance(floorM, [2, 2, 2.61])).toBeNull();
    expect(signedDistance(ceilingM, [2, 2, 2.99])).toBeNull();
    const shapes: BimShape[] = [floorM, ceilingM];
    for (const s of shapes) expect(residualPaint(s, [nodeOf([[2, 2, s.kind === 'floor' ? 2.61 : 2.99]])]).size).toBe(0);
  });
  it('丸柱は円柱の面、壁の開口の矩形の中は帯から除く', () => {
    const circle = member('column', { position: [0, 0], section: { shape: 'circle', diameter: 0.4 }, bottom: 0, top: 2.8 });
    expect(signedDistance(circle, [0.21, 0, 1])).toBeCloseTo(0.01, 6);
    expect(signedDistance(circle, [0.21, 0, 3])).toBeNull();
    const withDoor = member('wall', { start: [0, 0], end: [8, 0], thickness: 0.2, bottom: 0, top: 2.8, openings: [{ id: '00000000-0000-4000-8000-ffffffffffff', kind: 'door', u: 1, v: 0, width: 1, height: 2 }] });
    expect(signedDistance(withDoor, [1.5, 0.11, 1])).toBeNull();
    expect(signedDistance(rectM, [0.21, 0.3, 1])).toBeNull();
    expect(signedDistance(rectM, [0.3, 0.21, 1])).toBeNull();
    expect(signedDistance(rectM, [0, 0.21, 1])).toBeCloseTo(0.01, 6);
    expect(signedDistance(rectM, [0, 0, 3])).toBeNull();
    expect(signedDistance(floorM, [5, 5, 2.8])).toBeNull();
    expect(signedDistance(pipeM, [5, 0, 1.06])).toBeNull();
  });
});
