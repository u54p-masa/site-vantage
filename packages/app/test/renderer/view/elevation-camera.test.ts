// 立面図の視点(詳細設計 §58.8)。
import { OrthographicCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { ElevationFacing } from '../../../src/shared/bridge-api.ts';
import { ORTHO_DEPTH_M } from '../../../src/renderer/view/cloud-camera.ts';
import { lockOrbit, lockRotate } from '../../../src/renderer/view/view-lock.ts';
import {
  ELEVATION_HEIGHT,
  ELEVATION_WHEEL_RATE,
  SIGHT_PX,
  boxCorners,
  fitHeightAbout,
  rotateElevation,
  sideView,
  zoomHeight,
  facingDir,
  facingRight,
  projectElevation,
  sightMarks,
  unprojectElevation,
  writeElevationCamera,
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

describe('UT-6509 sideView は中心を画面の中央と奥行きの中心にし、facingDir・facingRight は方位(度)も受ける', () => {
  it('北と東と 45°', () => {
    const n = sideView([3, 4, 5], 90, 7);
    expect(n.cu).toBeCloseTo(3, 9);
    expect(n.cz).toBe(5);
    expect(n.cd).toBeCloseTo(4, 9);
    expect(n.height).toBe(7);
    const e = sideView([3, 4, 5], 0, 7);
    expect(e.cu).toBeCloseTo(-4, 9);
    expect(e.cd).toBeCloseTo(3, 9);
    const d = facingDir(45);
    expect(d[0]).toBeCloseTo(Math.SQRT1_2, 9);
    expect(d[1]).toBeCloseTo(Math.SQRT1_2, 9);
    expect(facingRight(90)[0]).toBeCloseTo(1, 9);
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

describe('UT-6511 rotateElevation は §60 のサイド・バードの固定(lockRotate)と同じ量で方位を回し、zoomHeight は中心を動かさず見せる高さを 0.5 m〜50 km に挟む', () => {
  it('回り込みとズーム', () => {
    expect(rotateElevation(90, 100, 400)).toBeCloseTo(lockRotate(lockOrbit('side', [0, 0, 0], 90, 1, 60), 100, 400).yaw, 9);
    expect(rotateElevation(90, 100, 400)).toBeCloseTo(lockRotate(lockOrbit('bird', [0, 0, 0], 90, 1, 60), 100, 400).yaw, 9);
    expect(rotateElevation(90, 100, 400)).toBeCloseTo(0, 9);
    expect(rotateElevation(90, 0, 400)).toBe(90);
    expect(zoomHeight(10, -500)).toBeCloseTo(10 * Math.exp(-500 * ELEVATION_WHEEL_RATE), 9);
    expect(zoomHeight(10, 1e6)).toBe(ELEVATION_HEIGHT.max);
    expect(zoomHeight(10, -1e6)).toBe(ELEVATION_HEIGHT.min);
  });
});

describe('UT-6512 fitHeightAbout は中心を動かさず、2 × max(|z − cz|, |u − cu| ÷ aspect) × 1.1 で点を収める', () => {
  it('箱の中心と、ずれた中心', () => {
    const corners = boxCorners({ min: [0, 0, 0], max: [20, 10, 4] });
    expect(fitHeightAbout(corners, [10, 5, 2], 90, 2)).toBeCloseTo(11, 9);
    expect(fitHeightAbout(corners, [10, 5, 2], 0, 2)).toBeCloseTo(5.5, 9);
    expect(fitHeightAbout(corners, [0, 0, 2], 90, 2)).toBeCloseTo(22, 9);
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

describe('UT-6514 writeElevationCamera は中心の ORTHO_DEPTH_M(300 m)後ろから視線の向きに見る平行投影にし、範囲を見せる高さ × aspect にする', () => {
  it('北・中心 (2, 3)・高さ 10・aspect 2', () => {
    const camera = new OrthographicCamera();
    writeElevationCamera(camera, { cu: 2, cz: 3, height: 10 }, 'north', 2);
    expect(camera.position.x).toBeCloseTo(2, 9);
    expect(camera.position.y).toBeCloseTo(-ORTHO_DEPTH_M, 9);
    expect(camera.position.z).toBeCloseTo(3, 9);
    expect(ORTHO_DEPTH_M).toBe(300);
    const dir = camera.getWorldDirection(new Vector3());
    expect(dir.x).toBeCloseTo(0, 9);
    expect(dir.y).toBeCloseTo(1, 9);
    expect(dir.z).toBeCloseTo(0, 9);
    const up = new Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    expect(up.z).toBeCloseTo(1, 9);
    expect([camera.left, camera.right, camera.top, camera.bottom]).toEqual([-10, 10, 5, -5]);
    expect([camera.near, camera.far]).toEqual([0.1, 20_000]);
  });  it('奥行きの中心 cd が遠くても注視点を cd に置く(原点から遠いサイト)', () => {
    const camera = new OrthographicCamera();
    writeElevationCamera(camera, { cu: 2, cz: 3, height: 10, cd: 60_000 }, 'north', 2);
    expect(camera.position.y).toBeCloseTo(60_000 - ORTHO_DEPTH_M, 6);
    expect(camera.position.x).toBeCloseTo(2, 9);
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
