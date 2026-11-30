// 画面の px ↔ パノラマの緯度・経度(詳細設計 §73.19.4。単体試験仕様 test-unit/mask-7.yml の UT-9656)。
import { describe, expect, it } from 'vitest';
import { latLonOf, rotateByQuat, type Quat } from '../../../src/shared/be-core.ts';
import { screenRayDir, type CloudCamera } from '../../../src/renderer/view/cloud-camera.ts';
import { latLonToScreen, screenToLatLon } from '../../../src/renderer/view/pano-mask-project.ts';

const norm = (q: Quat): Quat => {
  const n = Math.hypot(...q);
  return [q[0] / n, q[1] / n, q[2] / n, q[3] / n];
};
const IDENT: Quat = [1, 0, 0, 0];
const TILT = { quaternion: norm([0.8, 0.2, -0.3, 0.45]) } as const;
const cam = (yaw: number, pitch: number): CloudCamera => ({ position: [1, 2, 3], yaw, pitch, fov: 70 });

describe('UT-9656 screenToLatLon・latLonToScreen', () => {
  it('a. 画面の真ん中は、カメラの向きを局所へ回した緯度・経度', () => {
    const c = cam(30, 20);
    const [lat, lon] = screenToLatLon(c, TILT, 400, 300, 800, 600);
    const q = TILT.quaternion;
    const local = rotateByQuat([q[0], -q[1], -q[2], -q[3]], screenRayDir(c, 400, 300, 800, 600));
    const [elat, elon] = latLonOf(local);
    expect(lat).toBeCloseTo(elat, 9);
    expect(lon).toBeCloseTo(elon, 9);
    // 向きなしなら yaw 30°・pitch 20°
    const [l0, o0] = screenToLatLon(c, { quaternion: IDENT }, 400, 300, 800, 600);
    expect(l0).toBeCloseTo(20, 9);
    expect(o0).toBeCloseTo(30, 9);
  });
  it('b. 往復が 1e-6° で戻る(向き付きの四元数)', () => {
    for (const [x, y] of [[100, 80], [700, 500], [400, 300], [10, 590]] as const) {
      const c = cam(200, -10);
      const [lat, lon] = screenToLatLon(c, TILT, x, y, 800, 600);
      const back = latLonToScreen(c, TILT, [lat, lon], 800, 600);
      expect(back).not.toBeNull();
      const [bx, by] = back!;
      expect(Math.abs(bx - x)).toBeLessThan(1e-6);
      expect(Math.abs(by - y)).toBeLessThan(1e-6);
      const [lat2, lon2] = screenToLatLon(c, TILT, bx, by, 800, 600);
      expect(Math.abs(lat2 - lat)).toBeLessThan(1e-6);
      expect(Math.abs(lon2 - lon)).toBeLessThan(1e-6);
    }
  });
  it('c. カメラの後ろは null', () => {
    const c = cam(0, 0);
    const [lat, lon] = screenToLatLon(c, { quaternion: IDENT }, 400, 300, 800, 600);
    expect(latLonToScreen(c, { quaternion: IDENT }, [-lat, lon + 180], 800, 600)).toBeNull();
  });
});
