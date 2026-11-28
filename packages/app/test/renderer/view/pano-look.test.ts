// pano-look.ts の見回しの式と近い・隣のパノラマ・足元の高さ(詳細設計 §21.4.1。単体試験仕様 test-unit/pano-map.yml)。
import { describe, expect, it } from 'vitest';
import type { FloorView } from '../../../src/shared/bridge-api.ts';
import { PANO_EYE_HEIGHT_M, PANO_FOV_MAX, PANO_FOV_MIN, PANO_NEIGHBOUR_M, PANO_PITCH_LIMIT, clampLook, dragLook, enterLook, footprint, horizontalDistance, lookToward, nearestPano, neighbours, panoCamera, wheelLook } from '../../../src/renderer/view/pano-look.ts';

const floor = (f: number, top: number | null, name = 'F'): FloorView => ({ name, building: null, floor: f, top, id: null, region: null });
const P = (imageId: number, x: number, y: number, z = 1.5) => ({ imageId, position: [x, y, z] as const });

describe('UT-2930 clampLook は yaw を [0, 360) へ、pitch を ±85° へ、画角を 30〜100° へ丸める', () => {
  it('はみ出しと境', () => {
    expect(clampLook({ yaw: -30, pitch: 100, fov: 10 })).toEqual({ yaw: 330, pitch: PANO_PITCH_LIMIT, fov: PANO_FOV_MIN });
    expect(clampLook({ yaw: 720, pitch: -90, fov: 150 })).toEqual({ yaw: 0, pitch: -85, fov: PANO_FOV_MAX });
    expect(clampLook({ yaw: 45, pitch: 85, fov: 30 })).toEqual({ yaw: 45, pitch: 85, fov: 30 });
  });
});

describe('UT-2931 enterLook は点群の視点の向きと画角を引き継ぎ、視点が無ければ yaw 0・pitch 0・画角 75', () => {
  it('引き継ぎ・丸め・無し', () => {
    expect(enterLook({ position: [0, 0, 0], yaw: 123, pitch: -20, fov: 60 })).toEqual({ yaw: 123, pitch: -20, fov: 60 });
    expect(enterLook({ position: [0, 0, 0], yaw: 10, pitch: 89, fov: 120 })).toEqual({ yaw: 10, pitch: 85, fov: 100 });
    expect(enterLook(null)).toEqual({ yaw: 0, pitch: 0, fov: 75 });
  });
});

describe('UT-2932 lookToward は撮影位置から目標を向く', () => {
  it('+y・下 45°・真上・同じ位置', () => {
    const a = lookToward([0, 0, 0], [0, 5, 0], 60);
    expect(a.yaw).toBeCloseTo(90);
    expect(a.pitch).toBeCloseTo(0);
    expect(a.fov).toBe(60);
    const b = lookToward([1, 1, 2], [2, 1, 1], 60);
    expect(b.yaw).toBeCloseTo(0);
    expect(b.pitch).toBeCloseTo(-45);
    expect(lookToward([0, 0, 0], [0, 0, 3], 60)).toEqual({ yaw: 0, pitch: 85, fov: 60 });
    expect(lookToward([0, 0, 0], [0, 0, 0], 60)).toEqual({ yaw: 0, pitch: 0, fov: 60 });
  });
});

describe('UT-2933 dragLook は 1 px あたり 画角 / 高さ の度だけ写真をつかんで動かす', () => {
  it('右へ 100 px で yaw が増え、下へで pitch が増え、上下は丸める', () => {
    const l = { yaw: 10, pitch: 0, fov: 60 };
    expect(dragLook(l, 100, 0, 600)).toEqual({ yaw: 20, pitch: 0, fov: 60 });
    expect(dragLook(l, 0, 50, 600)).toEqual({ yaw: 10, pitch: 5, fov: 60 });
    expect(dragLook(l, -200, 0, 600).yaw).toBe(350);
    expect(dragLook(l, 0, 10_000, 600).pitch).toBe(85);
    // 高さ 0 は 1 px として扱う(6 px × 60° = 360°)。
    expect(dragLook(l, 6, 0, 0).yaw).toBe(10);
  });
});

describe('UT-2934 wheelLook は deltaY × 0.05° 画角を変えて丸める', () => {
  it('100 で 5° 広げ、−100 で狭め、範囲で止める', () => {
    expect(wheelLook({ yaw: 0, pitch: 0, fov: 60 }, 100).fov).toBeCloseTo(65);
    expect(wheelLook({ yaw: 0, pitch: 0, fov: 60 }, -100).fov).toBeCloseTo(55);
    expect(wheelLook({ yaw: 0, pitch: 0, fov: 98 }, 1000).fov).toBe(100);
    expect(wheelLook({ yaw: 0, pitch: 0, fov: 32 }, -1000).fov).toBe(30);
  });
});

describe('UT-2935 panoCamera は撮影位置と丸めた向きの一人称の視点', () => {
  it('位置は写しで向きは丸める', () => {
    const p = { position: [1, 2, 3] as const };
    expect(panoCamera(p, { yaw: -90, pitch: 0, fov: 200 })).toEqual({ position: [1, 2, 3], yaw: 270, pitch: 0, fov: 100 });
  });
});

describe('UT-2936 nearestPano は水平の距離で最も近いもの(並べば画像 ID の小さいほう)', () => {
  it('高さを見ない・同じ距離・除く・空', () => {
    const panos = [P(5, 0, 0, 100), P(3, 4, 0), P(2, -4, 0), P(9, 10, 10)];
    expect(nearestPano(panos, [0.1, 0, 0])?.imageId).toBe(5);
    expect(nearestPano(panos, [0, 0, 0], 5)?.imageId).toBe(2);
    expect(nearestPano([], [0, 0, 0])).toBeNull();
    expect(horizontalDistance([0, 0, 0], [3, 4, 9])).toBe(5);
  });
});

describe('UT-2937 neighbours は今のパノラマから水平に 10 m 以内の他のパノラマ', () => {
  it('10 m ちょうどを含み、今のものと 10 m を超えるものを除く', () => {
    expect(PANO_NEIGHBOUR_M).toBe(10);
    const cur = P(1, 0, 0);
    const panos = [cur, P(2, 10, 0, 50), P(3, 10.01, 0), P(4, 3, 4)];
    expect(neighbours(panos, cur).map((p) => p.imageId)).toEqual([2, 4]);
    expect(neighbours(panos, cur, 5).map((p) => p.imageId)).toEqual([4]);
  });
});

describe('UT-2938 footprint は撮影位置の階の床に置き、階が無い・床が上なら 1.6 m 下', () => {
  it('階の床・階無し・床が撮影位置より上', () => {
    const floors = [floor(0, 3), floor(3, 6)];
    expect(footprint({ position: [1, 2, 1.5] }, floors)).toEqual([1, 2, 0]);
    expect(footprint({ position: [1, 2, 4.7] }, floors)).toEqual([1, 2, 3]);
    expect(footprint({ position: [1, 2, 1.5] }, [])[2]).toBeCloseTo(1.5 - PANO_EYE_HEIGHT_M);
    expect(footprint({ position: [1, 2, -2] }, floors)[2]).toBeCloseTo(-3.6);
  });
});
