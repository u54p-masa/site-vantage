// 立面図の視点(詳細設計 §58.8)。
import { OrthographicCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { ElevationFacing } from '../../../src/shared/bridge-api.ts';
import { ORTHO_DEPTH_M } from '../../../src/renderer/view/cloud-camera.ts';
import {
  ELEVATION_HEIGHT,
  ELEVATION_WHEEL_RATE,
  SIGHT_PX,
  boxCorners,
  centerOn,
  facingDir,
  facingRight,
  fitView,
  initialView,
  panElevation,
  projectElevation,
  sightMarks,
  unprojectElevation,
  writeElevationCamera,
  zoomElevation,
  type ElevationView,
  dragElevationBox,
  elevationBoxHandles,
  elevationBoxRect,
  pickElevationBoxHandle,
} from '../../../src/renderer/view/elevation-camera.ts';

const FACINGS: readonly ElevationFacing[] = ['north', 'east', 'south', 'west'];

describe('UT-6508 facingDir と facingRight は北 = +y・東 = +x・南 = −y・西 = −x の視線と、その画面の右の向き', () => {
  it('4 つの向き', () => {
    expect(FACINGS.map(facingDir)).toEqual([
      [0, 1, 0],
      [1, 0, 0],
      [0, -1, 0],
      [-1, 0, 0],
    ]);
    expect(FACINGS.map(facingRight)).toEqual([
      [1, 0, 0],
      [0, -1, 0],
      [-1, 0, 0],
      [0, 1, 0],
    ]);
  });
});

describe('UT-6509 centerOn・initialView は位置を中心にし、見せる高さを点群の高さ × 1.2(10 m 以上、範囲が無ければ 20 m)にする', () => {
  it('位置 (3, 4, 5) の北と東、範囲の高さ 30 m と 2 m と null', () => {
    expect(centerOn([3, 4, 5], 'north', 7)).toEqual({ cu: 3, cz: 5, height: 7 });
    expect(centerOn([3, 4, 5], 'east', 7)).toEqual({ cu: -4, cz: 5, height: 7 });
    const tall = initialView([3, 4, 5], 'north', { min: [0, 0, -10], max: [1, 1, 20] });
    expect(tall.cu).toBe(3);
    expect(tall.cz).toBe(5);
    expect(tall.height).toBeCloseTo(36, 9);
    expect(initialView([3, 4, 5], 'east', { min: [0, 0, 0], max: [1, 1, 2] })).toEqual({ cu: -4, cz: 5, height: ELEVATION_HEIGHT.initialMin });
    expect(initialView([3, 4, 5], 'north', null)).toEqual({ cu: 3, cz: 5, height: 20 });
  });
});

describe('UT-6510 projectElevation と unprojectElevation は互いに逆で、中心が画面の中央、上が +z', () => {
  it('中心 (0, 1)・高さ 10 m・200 × 100 px の北の立面', () => {
    const v: ElevationView = { cu: 0, cz: 1, height: 10 };
    const a = projectElevation(v, 'north', 200, 100, [1, 9, 2]);
    expect(a.x).toBeCloseTo(110, 9);
    expect(a.y).toBeCloseTo(40, 9);
    const b = projectElevation(v, 'north', 200, 100, [0, 0, 1]);
    expect(b.x).toBeCloseTo(100, 9);
    expect(b.y).toBeCloseTo(50, 9);
    const ua = unprojectElevation(v, 'north', 200, 100, a.x, a.y);
    expect(ua.u).toBeCloseTo(1, 9);
    expect(ua.z).toBeCloseTo(2, 9);
    const ub = unprojectElevation(v, 'north', 200, 100, b.x, b.y);
    expect(ub.u).toBeCloseTo(0, 9);
    expect(ub.z).toBeCloseTo(1, 9);
  });
});

describe('UT-6511 panElevation はドラッグの px を見せる高さの比で動かし、zoomElevation はカーソルの下の点を動かさず高さを 0.5 m〜50 km に挟む', () => {
  it('高さ 10 m・100 px で (10, 20) のドラッグ、(150, 30) でホイール −500 と +1e6', () => {
    const v: ElevationView = { cu: 3, cz: 4, height: 10 };
    const p = panElevation(v, 10, 20, 100);
    expect(p.cu).toBeCloseTo(2, 9);
    expect(p.cz).toBeCloseTo(6, 9);
    expect(p.height).toBe(10);
    const w = 200;
    const h = 100;
    const under = unprojectElevation(v, 'north', w, h, 150, 30);
    const zin = zoomElevation(v, 150, 30, -500, w, h);
    expect(zin.height).toBeCloseTo(10 * Math.exp(-500 * ELEVATION_WHEEL_RATE), 9);
    const after = unprojectElevation(zin, 'north', w, h, 150, 30);
    expect(after.u).toBeCloseTo(under.u, 9);
    expect(after.z).toBeCloseTo(under.z, 9);
    const zout = zoomElevation(v, 150, 30, 1e6, w, h);
    expect(zout.height).toBe(ELEVATION_HEIGHT.max);
    const after2 = unprojectElevation(zout, 'north', w, h, 150, 30);
    expect(after2.u).toBeCloseTo(under.u, 9);
    expect(after2.z).toBeCloseTo(under.z, 9);
    // 下限側も挟む。
    expect(zoomElevation(v, 150, 30, -1e6, w, h).height).toBe(ELEVATION_HEIGHT.min);
  });
});

describe('UT-6512 fitView は 8 隅を写した範囲の中心と、z の幅と u の幅 ÷ aspect の大きいほう × 1.1 にする', () => {
  it('箱 (0,0,0)〜(20,10,4) の北(aspect 2)と東(aspect 2)', () => {
    const box = { min: [0, 0, 0], max: [20, 10, 4] } as const;
    const n = fitView(box, 'north', 2);
    expect(n.cu).toBeCloseTo(10, 9);
    expect(n.cz).toBeCloseTo(2, 9);
    expect(n.height).toBeCloseTo(11, 9);
    const e = fitView(box, 'east', 2);
    expect(e.cu).toBeCloseTo(-5, 9);
    expect(e.cz).toBeCloseTo(2, 9);
    expect(e.height).toBeCloseTo(5.5, 9);
    // 8 隅を渡しても同じ。
    expect(boxCorners(box)).toHaveLength(8);
    expect(fitView(boxCorners(box), 'east', 2)).toEqual(e);
  });
});

describe('UT-6513 sightMarks は位置の印と、視線と水平の画角の両端の 3 本の線(60 px)を立面へ写し、ほぼ垂直な向きの線を除く', () => {
  const v: ElevationView = { cu: 0, cz: 0, height: 10 };
  const W = 200;
  const H = 100;
  const position = [1, 0, 1] as const;
  it('東を向く水平のカメラ(yaw 0 で direction が +x)は 3 本とも右へ 60 px(y は同じ)', () => {
    const m = sightMarks({ position, yaw: 0, pitch: 0, fov: 60 }, 1.5, 'north', v, W, H);
    expect(m.at.x).toBeCloseTo(110, 9);
    expect(m.at.y).toBeCloseTo(40, 9);
    expect(m.rays.map((r) => r.kind)).toEqual(['center', 'edge', 'edge']);
    for (const r of m.rays) {
      expect(r.x).toBeCloseTo(m.at.x + SIGHT_PX, 9);
      expect(r.y).toBeCloseTo(m.at.y, 9);
    }
  });
  it('北を向く水平のカメラ(yaw 90)は中央の線が無く、両端の線 2 本が左右へ 60 px', () => {
    const m = sightMarks({ position, yaw: 90, pitch: 0, fov: 60 }, 1.5, 'north', v, W, H);
    expect(m.rays.map((r) => r.kind)).toEqual(['edge', 'edge']);
    const xs = m.rays.map((r) => r.x - m.at.x).sort((a, b) => a - b);
    expect(xs[0]).toBeCloseTo(-SIGHT_PX, 9);
    expect(xs[1]).toBeCloseTo(SIGHT_PX, 9);
    for (const r of m.rays) expect(r.y).toBeCloseTo(m.at.y, 9);
  });
  it('北を向き 30° 見下ろすカメラは中央の線が真下へ 60 px', () => {
    const m = sightMarks({ position, yaw: 90, pitch: -30, fov: 60 }, 1.5, 'north', v, W, H);
    const c = m.rays.find((r) => r.kind === 'center')!;
    expect(c.x).toBeCloseTo(m.at.x, 9);
    expect(c.y).toBeCloseTo(m.at.y + SIGHT_PX, 9);
    expect(m.rays).toHaveLength(3);
  });
});

describe('UT-6514 writeElevationCamera は中心の 10 km 後ろから視線の向きに見る平行投影にし、範囲を見せる高さ × aspect にする', () => {
  it('北・中心 (2, 3)・高さ 10・aspect 2', () => {
    const camera = new OrthographicCamera();
    writeElevationCamera(camera, { cu: 2, cz: 3, height: 10 }, 'north', 2);
    expect(camera.position.x).toBeCloseTo(2, 9);
    expect(camera.position.y).toBeCloseTo(-ORTHO_DEPTH_M, 9);
    expect(camera.position.z).toBeCloseTo(3, 9);
    expect(ORTHO_DEPTH_M).toBe(10_000);
    const dir = camera.getWorldDirection(new Vector3());
    expect(dir.x).toBeCloseTo(0, 9);
    expect(dir.y).toBeCloseTo(1, 9);
    expect(dir.z).toBeCloseTo(0, 9);
    const up = new Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    expect(up.z).toBeCloseTo(1, 9);
    expect([camera.left, camera.right, camera.top, camera.bottom]).toEqual([-10, 10, 5, -5]);
    expect([camera.near, camera.far]).toEqual([1, 20_000]);
  });
});

const BOX = { center: [0, 0, 1] as [number, number, number], size: [4, 2, 2] as [number, number, number], yaw: 0 };
const VIEW: ElevationView = { cu: 0, cz: 1, height: 10 };

describe('UT-6527 elevationBoxRect・elevationBoxHandles・pickElevationBoxHandle は箱の矩形と辺の取っ手を求めて当てる', () => {
  it('矩形・取っ手・当たり', () => {
    const r = elevationBoxRect(BOX, 'north', VIEW, 200, 100);
    expect(r.x0).toBeCloseTo(80, 9);
    expect(r.x1).toBeCloseTo(120, 9);
    expect(r.y0).toBeCloseTo(40, 9);
    expect(r.y1).toBeCloseTo(60, 9);
    expect(elevationBoxHandles(r).map((hd) => [hd.handle, Math.round(hd.x), Math.round(hd.y)])).toEqual([
      ['top', 100, 40],
      ['bottom', 100, 60],
      ['left', 80, 50],
      ['right', 120, 50],
    ]);
    expect([pickElevationBoxHandle(r, 100, 40), pickElevationBoxHandle(r, 100, 45), pickElevationBoxHandle(r, 100, 50), pickElevationBoxHandle(r, 10, 10)]).toEqual(['top', 'top', 'move', null]);
  });
});

describe('UT-6528 dragElevationBox は辺の取っ手で向かいの面を保って辺を変え、move で動かし、下限に挟む', () => {
  const near = (a: readonly number[], b: readonly number[]): void => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 9));
  it('北の立面', () => {
    const top = dragElevationBox(BOX, 'top', 'north', VIEW, 100, 0, -20);
    near(top.size, [4, 2, 4]);
    near(top.center, [0, 0, 2]);
    const right = dragElevationBox(BOX, 'right', 'north', VIEW, 100, 10, 0);
    near(right.size, [5, 2, 2]);
    near(right.center, [0.5, 0, 1]);
    near(dragElevationBox(BOX, 'move', 'north', VIEW, 100, 10, -10).center, [1, 0, 2]);
    expect(dragElevationBox(BOX, 'bottom', 'north', VIEW, 100, 0, -100).size[2]).toBeCloseTo(0.1, 9);
  });
  it('東の立面の right は y の辺', () => {
    const r = dragElevationBox(BOX, 'right', 'east', VIEW, 100, 10, 0);
    near(r.size, [4, 3, 2]);
    near(r.center, [0, -0.5, 1]);
  });
});
