// サイトを収める視点の計算(詳細設計 §1.5・§5.6)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { add, scale, viewDirection } from '../../../src/renderer/view/cloud-camera.ts';
import { DEFAULT_FAR_M, FIT_NEAR_M, affineMatrix, distanceToBox, farPlane, fitPointsView, fitView, moveSpeed, panDepth, siteBox, unionBoxes } from '../../../src/renderer/view/site-fit.ts';

describe('site-fit', () => {
  const box = { min: [0, 0, 0], max: [10, 10, 10] } as const;

  it('UT-251 site_transform は回転も含めて r と t の位置が入れ替わらない', () => {
    const m = affineMatrix([0, -1, 0, 100, 1, 0, 0, 200, 0, 0, 1, 300]);
    const p = new Vector3(1, 0, 0).applyMatrix4(m);
    expect([p.x, p.y, p.z]).toEqual([100, 201, 300]);
  });

  it('UT-254 視点は箱の中心を向き、仰角 −45° で、外接球を画角の狭いほうへ収める', () => {
    const cube = { min: [-1, -1, -1], max: [1, 1, 1] } as const;
    const r = Math.sqrt(3);
    const wide = fitView(cube, 2, 90);
    expect(wide.distance).toBeCloseTo(r / Math.sin(Math.PI / 4));
    const tall = fitView(cube, 0.5, 90);
    expect(tall.distance).toBeCloseTo(r / Math.sin(Math.atan(0.5)));
    for (const f of [wide, tall]) {
      expect(f.camera.pitch).toBe(-45);
      const hit = add(f.camera.position, scale(viewDirection(f.camera), f.distance));
      for (const v of hit) expect(v).toBeCloseTo(0);
    }
  });

  it('UT-255 サイトの箱は行列で移した箱の和', () => {
    const a = { min: [0, 0, 0], max: [1, 1, 1] } as const;
    const m = affineMatrix([0, -1, 0, 100, 1, 0, 0, 0, 0, 0, 1, 0]);
    const moved = siteBox({ min: [0, 0, 0], max: [1, 2, 3] }, m);
    expect(moved).toEqual({ min: [98, 0, 0], max: [100, 1, 3] });
    expect(unionBoxes([a, moved])).toEqual({ min: [0, 0, 0], max: [100, 1, 3] });
  });

  it('UT-256 遠平面はカメラから箱の最も遠い点までの 1.01 倍(下限 1.1 m)で、近平面は 0.1 m', () => {
    const unit = { min: [0, 0, 0], max: [1, 1, 1] } as const;
    expect(farPlane([-3, 0, 0], unit)).toBeCloseTo(Math.sqrt(16 + 1 + 1) * 1.01);
    // √0.75 × 1.01 は下限より小さい。
    expect(farPlane([0.5, 0.5, 0.5], unit)).toBeCloseTo(FIT_NEAR_M + 1);
    expect(farPlane([10, -3, 2], unit)).toBeCloseTo(Math.sqrt(100 + 16 + 4) * 1.01);
    // 箱の最も遠い角が描画の範囲に入る。
    expect(farPlane([-3, 0, 0], unit)).toBeGreaterThanOrEqual(Math.hypot(4, 1, 1) - 1e-9);
    expect(FIT_NEAR_M).toBe(0.1);
  });

  it('UT-W64 site-fit の箱が無いときと大きさ 0', () => {
    // a. 箱が 0 個: unionBoxes は null で、farPlane は呼ばれず既定の遠平面になる(farPlane の引数の型は箱を必須にしている)。
    expect(unionBoxes([])).toBeNull();
    const controller = readFileSync(join(process.cwd(), 'src/renderer/view/site-view-controller.ts'), 'utf8');
    expect(controller).toContain('box === null || cam === null ? DEFAULT_FAR_M : farPlane(cam.position, box)');
    expect(Number.isFinite(DEFAULT_FAR_M)).toBe(true);
    // b. 大きさ 0 の箱。
    const point = { min: [5, 5, 5], max: [5, 5, 5] } as const;
    const f = fitView(point, 1.5);
    for (const v of [...f.camera.position, f.camera.yaw, f.camera.pitch, f.camera.fov, f.distance]) expect(Number.isFinite(v)).toBe(true);
    expect(Number.isFinite(farPlane([5, 5, 5], point))).toBe(true);
    expect(farPlane([5, 5, 5], point)).toBeGreaterThan(FIT_NEAR_M);
  });

  it('外接球が狭いほうの画角に収まる距離に置き、中心を向き、仰角 −45°', () => {
    const f = fitView(box, 2, 60);
    const r = Math.hypot(10, 10, 10) / 2;
    expect(f.distance).toBeCloseTo(r / Math.sin(Math.PI / 6));
    expect(fitView(box, 0.5, 60).distance).toBeGreaterThan(f.distance);
    expect(f.camera.pitch).toBe(-45);
    const dir = new Vector3(5, 5, 5).sub(new Vector3(...f.camera.position)).normalize();
    expect(dir.z).toBeCloseTo(-Math.SQRT1_2);
  });

  it('外接箱は行列で移した角の和', () => {
    const m = affineMatrix([0, -1, 0, 100, 1, 0, 0, 0, 0, 0, 1, 0]);
    expect(siteBox({ min: [0, 0, 0], max: [1, 2, 3] }, m)).toEqual({ min: [98, 0, 0], max: [100, 1, 3] });
    expect(unionBoxes([])).toBeNull();
    expect(unionBoxes([box, { min: [-1, 0, 0], max: [1, 20, 1] }])).toEqual({ min: [-1, 0, 0], max: [10, 20, 10] });
  });

  it('倍率・奥行き・遠平面', () => {
    expect(distanceToBox([5, 5, 5], box)).toBe(0);
    expect(distanceToBox([13, 14, 5], box)).toBe(5);
    expect(panDepth([5, 5, 5], box)).toBe(5);
    expect(panDepth([20, 0, 0], box)).toBe(10);
    expect(moveSpeed([5, 5, 5], box)).toBe(1);
    expect(moveSpeed([110, 0, 0], box)).toBe(5);
    expect(farPlane([10, 0, 0], { min: [0, 0, 0], max: [10, 0, 0] })).toBeCloseTo(10.1);
  });
});

describe('点の列へ視点を当てる', () => {
  it('UT-1141 点の列へ視点を当てる関数は今の向きのまま外接球を画角の狭い方へ収め、半径の下限は 1 m', () => {
    const cam = { position: [50, 50, 50] as const, yaw: 90, pitch: 0, fov: 90 };
    const check = (points: [number, number, number][], aspect: number, center: [number, number, number], distance: number) => {
      const r = fitPointsView(cam, points, aspect)!;
      expect([r.yaw, r.pitch, r.fov]).toEqual([90, 0, 90]);
      const expected = add(center, scale(viewDirection(cam), -distance));
      r.position.forEach((c, i) => expect(c).toBeCloseTo(expected[i]!, 9));
    };
    check([[0, 0, 0], [6, 8, 0]], 2, [3, 4, 0], 5 / Math.sin(Math.PI / 4));
    check([[10, 20, 30]], 2, [10, 20, 30], 1 / Math.sin(Math.PI / 4));
    check([[10, 20, 30]], 0.5, [10, 20, 30], 1 / Math.sin(Math.atan(0.5)));
    expect(fitPointsView(cam, [], 1)).toBeNull();
  });
});
