// renderer/edit/mask-list.ts(詳細設計 §4.26・§5.23。test-unit/app-edit.yml の UT-613・UT-614)。
import { describe, expect, it } from 'vitest';
import type { Mask2d, Vec3, Volume } from '@bundle-editor/core/geometry';
import { mask2dCenter, maskListItems, panoMarks, volumeCamera, type CountResult } from '../../../src/renderer/edit/mask-list.ts';
import type { ProjectValue } from '../../../src/renderer/edit/mask-ops.ts';
import { volumeShapeKey } from '../../../src/shared/edit-keys.ts';
import type { BundleSummary } from '../../../src/shared/summary.ts';
import { A, B, M, near, t, v0 } from './fixtures.ts';

const pano = (index: number) => ({ key: `0/${String(index).padStart(5, '0')}`, dataset: 0, index, name: String(index).padStart(5, '0') });
const SUMMARY = { datasets: [{ position: 0, folder: 'ds-a', displayName: 'DS A' }], panoramas: [pano(0), pano(1), pano(2)] } as unknown as Pick<
  BundleSummary,
  'datasets' | 'panoramas'
>;
const [P, Q, R] = ['0/00000', '0/00001', '0/00002'];

describe('UT-613 一覧の項目はボリュームの後に 2D マスクを並べ、効く範囲と左の一覧の「● N」は今の鍵の数え上げの結果から作る', () => {
  const value: ProjectValue = { ...v0(), volumes: [A, { ...B, panorama: 'none' }], masks2d: [M] };
  const keyOf = (v: Volume) => volumeShapeKey(v, value.export.occlusion);
  const counts = new Map<string, CountResult>([
    [keyOf(A), { done: 4, total: 4, found: new Set([P!, Q!]) }],
    [keyOf(B), { done: 1, total: 4, found: new Set([P!]) }],
  ]);

  it('UT-613 1〜4', () => {
    const items = maskListItems(value, counts, SUMMARY, 'available', t);
    expect(items.map((i) => i.id)).toEqual(['A', 'B', 'M']);
    expect(items[2]!.name).toBe('2D マスク 1');
    expect(items.map((i) => i.range)).toEqual(['写る 2 枚', '数え中 1 / 4(当てない)', 'DS A / 00000']);
    const empty = new Map(counts);
    empty.set(keyOf(A), { done: 4, total: 4, found: new Set() });
    expect(maskListItems(value, empty, SUMMARY, 'available', t)[0]!.range).toBe('写らない');
    const marks = panoMarks(value, counts, SUMMARY, 'available');
    expect([marks.get(P!), marks.get(Q!), marks.has(R!)]).toEqual([2, 1, false]);
    const renamed = { ...value, volumes: [{ ...A, name: '別の名前' }, value.volumes[1]!] };
    expect(maskListItems(renamed, counts, SUMMARY, 'available', t).map((i) => i.range)).toEqual(items.map((i) => i.range));
  });
});

describe('UT-614 一覧から移るとき、ボリュームは水平の向きを保って全体を画面の 6 割に収め、2D マスクは中心の方向を向く', () => {
  /** カメラの位置・向きから点の NDC(縦は縦の半幅、横は横の半幅で割る)。 */
  function ndc(position: Vec3, dir: Vec3, q: Vec3, fovY: number, aspect: number): [number, number] {
    const right: Vec3 = [dir[1], -dir[0], 0];
    const rn = Math.hypot(...right);
    const r: Vec3 = [right[0] / rn, right[1] / rn, 0];
    const up: Vec3 = [r[1] * dir[2] - r[2] * dir[1], r[2] * dir[0] - r[0] * dir[2], r[0] * dir[1] - r[1] * dir[0]];
    const v: Vec3 = [q[0] - position[0], q[1] - position[1], q[2] - position[2]];
    const z = v[0] * dir[0] + v[1] * dir[1] + v[2] * dir[2];
    const x = v[0] * r[0] + v[1] * r[1];
    const y = v[0] * up[0] + v[1] * up[1] + v[2] * up[2];
    const ty = Math.tan((fovY * Math.PI) / 360);
    return [x / z / (ty * aspect), y / z / ty];
  }

  it('UT-614 1. 水平の向き +y を保ち、注視点は外接箱の中心で、8 隅は縦横それぞれ半幅の 0.6 倍以内', () => {
    const dir: Vec3 = [0, 1, 0];
    for (const zTop of [2, 20]) {
      const v: Volume = { ...A, zTop };
      const fit = volumeCamera(v, dir, 60, 1.5);
      expect(fit.target.map((n) => Math.round(n * 1e9) / 1e9)).toEqual([0, 0, zTop / 2]);
      const along = [fit.target[0] - fit.position[0], fit.target[1] - fit.position[1], fit.target[2] - fit.position[2]];
      expect(near(along[0]!, 0) && near(along[2]!, 0) && along[1]! > 0).toBe(true);
      for (let c = 0; c < 8; c++) {
        const q: Vec3 = [c & 4 ? 2 : -2, c & 2 ? 1 : -1, c & 1 ? zTop : 0];
        const [x, y] = ndc(fit.position, dir, q, 60, 1.5);
        expect(Math.abs(x)).toBeLessThanOrEqual(0.6 + 1e-9);
        expect(Math.abs(y)).toBeLessThanOrEqual(0.6 + 1e-9);
      }
    }
  });

  it('UT-614 2. 外接球の見かけの半径は縦の半画角の 6 割(比 0.6 ± 1e-6)で、距離を 1% 変えると外れる', () => {
    const tanHalfY = Math.tan((60 * Math.PI) / 360);
    /** 外接球の見かけの半径を縦の半画角の tan で割った比。 */
    const ratio = (r: number, distance: number) => Math.tan(Math.asin(r / distance)) / tanHalfY;
    for (const zTop of [2, 20]) {
      const fit = volumeCamera({ ...A, zTop }, [0, 1, 0], 60, 1.5);
      // 外接箱は x −2〜2・y −1〜1・z 0〜zTop。r はその対角の半分を手で求める。
      const r = Math.hypot(4, 2, zTop) / 2;
      const distance = Math.hypot(fit.target[0] - fit.position[0], fit.target[1] - fit.position[1], fit.target[2] - fit.position[2]);
      expect(Math.abs(ratio(r, distance) - 0.6)).toBeLessThanOrEqual(1e-6);
      expect(Math.abs(ratio(r, distance * 1.01) - 0.6)).toBeGreaterThan(1e-6);
      expect(Math.abs(ratio(r, distance * 0.99) - 0.6)).toBeGreaterThan(1e-6);
    }
  });

  it('UT-614 3. 2D マスクの中心の方向', () => {
    expect(mask2dCenter(M)).toEqual([15, 35]);
    const across: Mask2d = { ...M, shape: { type: 'rect', latMin: 10, latMax: 20, lonMin: 170, lonMax: -170 } };
    const [lat, lon] = mask2dCenter(across);
    expect(lat).toBe(15);
    expect(Math.abs(Math.abs(lon) - 180)).toBeLessThanOrEqual(1e-9);
  });
});
