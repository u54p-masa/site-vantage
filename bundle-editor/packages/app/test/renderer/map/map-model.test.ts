// renderer/map/map-model.ts(詳細設計 §4.24。test-unit/app-renderer.yml の UT-495〜UT-497・UT-511・UT-W131)。
import { describe, expect, it } from 'vitest';
import { FAN_RADIUS_PX, MapModel, applyAffine, fanOf, hitMarker, mapPlacement } from '../../../src/renderer/map/map-model.ts';
import type { BundleSummary, SummaryPanorama } from '../../../src/shared/summary.ts';

const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const close = (a: readonly number[], b: readonly number[]) => b.forEach((v, i) => expect(Math.abs(a[i]! - v)).toBeLessThanOrEqual(1e-9));

describe('UT-495 地図の画素の左上の角 (i, j) をデータセット座標 (ox + i·res, oy + (H − j)·res) に置き、origin の回転と site_transform の xy を当てる', () => {
  it('UT-495 a〜d', () => {
    const a = mapPlacement(4, 0.5, [10, 20, 0], I, [0, 0, 0]);
    close(applyAffine(a, 0, 0), [10, 22]);
    close(applyAffine(a, 6, 4), [13, 20]);
    close(applyAffine(a, 0.5, 0.5), [10.25, 21.75]);
    const b = mapPlacement(4, 0.5, [10, 20, Math.PI / 2], I, [0, 0, 0]);
    close(applyAffine(b, 0, 0), [8, 20]);
    close(applyAffine(b, 6, 4), [10, 23]);
    const rot = [0, -1, 0, 1, 0, 0, 0, 0, 1];
    const c = mapPlacement(4, 0.5, [10, 20, Math.PI / 2], rot, [1, 2, 3]);
    close(applyAffine(c, 0, 0), [-19, 10]);
    const d = mapPlacement(4, 0.5, [10, 20, Math.PI / 2], [0, -1, 5, 1, 0, 5, 1, 0, 1], [1, 2, 7]);
    close(applyAffine(d, 0, 0), [-19, 10]);
  });
});

describe('UT-496 地図のマーカーの当たりは選んだ階の hidden でない地点のうち 8 px 以内で最も近いもの、扇の開きは水平の画角', () => {
  it('UT-496 a・b', () => {
    const markers = [
      { key: 'M1', x: 100, y: 100, hidden: false, onFloor: true },
      { key: 'M2', x: 105, y: 100, hidden: false, onFloor: true },
      { key: 'M3', x: 101, y: 100, hidden: true, onFloor: true },
      { key: 'M4', x: 100, y: 101, hidden: false, onFloor: false },
    ];
    expect([[100, 108], [100, 108.01], [103, 100], [100.5, 101]].map(([x, y]) => hitMarker(markers, x!, y!))).toEqual(['M1', null, 'M2', 'M1']);
    expect(Math.abs(fanOf(0, 90, 1).spread - 90)).toBeLessThanOrEqual(1e-9);
    const f = fanOf(30, 60, 2);
    expect(Math.abs(f.spread - (2 * Math.atan(2 * Math.tan(Math.PI / 6)) * 180) / Math.PI)).toBeLessThanOrEqual(1e-9);
    expect(f.heading).toBe(30);
    expect(f.radius).toBe(FAN_RADIUS_PX);
  });
});

function pano(key: string, floor: number | null, fp: [number, number, number]): SummaryPanorama {
  return { key, dataset: 0, index: 0, name: key, position: fp, quaternion: [1, 0, 0, 0], footprint: fp, hidden: false, hasNvr: true, floor };
}

function summaryOf(floors: string[], panoramas: SummaryPanorama[]): BundleSummary {
  return {
    bundle: { path: '/s.bundle', fileName: 's.bundle', size: 1, serial: '1', siteName: '' },
    datasets: [],
    panoramas,
    floors: floors.map((name, i) => ({ id: String(i), name, zMin: i * 3, zMax: i * 3 + 3, polygon: [] })),
    warnings: [],
  };
}

describe('UT-497 階のタブは scs_z_min の昇順で、利用者が選んだ階は今の地点の階が変わるまで保ち、階が無ければタブを出さない', () => {
  it('UT-497 a〜e', () => {
    const P1 = pano('P1', 0, [0, 0, 0]);
    const P2 = pano('P2', 0, [10, 0, 0]);
    const P3 = pano('P3', 1, [0, 10, 3]);
    const m = new MapModel();
    m.setSummary(summaryOf(['1F', '2F', '3F'], [P1, P2, P3]));
    m.setViewport(200, 100);
    m.onCurrent(P1);
    m.fit();
    expect(m.tabs().map((t) => t.name)).toEqual(['1F', '2F', '3F']);
    const inside = () => m.screenMarkers().filter((s) => s.onFloor).every((s) => s.x >= 0 && s.x <= 200 && s.y >= 0 && s.y <= 100);
    expect(inside()).toBe(true);
    m.selectFloor(2);
    expect(m.floor).toBe(2);
    m.onCurrent(P2);
    expect(m.floor).toBe(2);
    expect(m.onCurrent(P3)).toBe(true);
    m.fit();
    expect(m.floor).toBe(1);
    expect(inside()).toBe(true);
    const none = new MapModel();
    none.setSummary(summaryOf([], [pano('Q', null, [0, 0, 0])]));
    expect(none.tabs()).toEqual([]);
    expect(none.isOnFloor(pano('Q', null, [0, 0, 0]))).toBe(true);
    m.ensureVisible(1000, 1000);
    const [sx, sy] = m.toScreen(1000, 1000);
    close([sx, sy], [100, 50]);
  });
});

describe('UT-W131 地図の表示の範囲は要約が無ければ持たず、地図の画像は選んだ階のもの(階が無ければ全部)を含め、画面の内外は縁ちょうどを内とする', () => {
  it('UT-W131 a〜f', () => {
    // a. site_transform の回転・並進が欠けた配列(9・3 要素に満たない)は恒等として当てる
    const short = mapPlacement(4, 0.5, [10, 20, 0], [], []);
    close(applyAffine(short, 0, 0), [10, 22]);
    close(applyAffine(short, 6, 4), [13, 20]);
    // b. 要約が無いモデル
    const empty = new MapModel();
    empty.setViewport(200, 100);
    expect(empty.tabs()).toEqual([]);
    expect(empty.screenMarkers()).toEqual([]);
    expect(empty.floorBounds()).toBeNull();
    expect(empty.onCurrent(pano('P', 0, [0, 0, 0]))).toBe(false);
    empty.fit();
    expect([empty.scale, empty.centerX, empty.centerY]).toEqual([1, 0, 0]);
    // c. 今の地点が無い・階の無い要約では階を移さない
    const flat = new MapModel();
    flat.setSummary(summaryOf([], [pano('Q', null, [0, 0, 0])]));
    expect([flat.onCurrent(null), flat.onCurrent(pano('Q', null, [0, 0, 0]))]).toEqual([false, false]);
    // d. 選んだ階の画像だけを範囲に含める(地点は hidden で範囲に入らない)
    const hiddenPano = { ...pano('H', 0, [500, 500, 0]), hidden: true };
    const m = new MapModel();
    m.setSummary(summaryOf(['1F', '2F'], [hiddenPano]));
    const at = (x: number, y: number) => ({ a: 1, b: 0, c: 0, d: -1, e: x, f: y });
    m.addImage({ dataset: 0, floor: 0, width: 10, height: 4, placement: at(0, 4) });
    m.addImage({ dataset: 0, floor: 1, width: 2, height: 2, placement: at(100, 100) });
    expect(m.floorBounds()).toEqual({ minX: 0, minY: 0, maxX: 10, maxY: 4 });
    m.selectFloor(1);
    expect(m.floorBounds()).toEqual({ minX: 100, minY: 98, maxX: 102, maxY: 100 });
    // e. 階の無い要約では全部の画像を含める
    const all = new MapModel();
    all.setSummary(summaryOf([], []));
    all.addImage({ dataset: 0, floor: null, width: 10, height: 4, placement: at(0, 4) });
    all.addImage({ dataset: 1, floor: null, width: 2, height: 2, placement: at(100, 100) });
    expect(all.floorBounds()).toEqual({ minX: 0, minY: 0, maxX: 102, maxY: 100 });
    // f. 画面の大きさが決まる前は動かさない。縁ちょうどは内、縁を 0.5 px 超えたら中央へ動かす
    const v = new MapModel();
    expect(v.ensureVisible(1000, 1000)).toBe(false);
    v.setViewport(200, 100);
    // scale 1・中心 (0, 0): サイト x = sx − 100、y = 50 − sy
    const edges: [number, number][] = [[-100, 0], [100, 0], [0, 50], [0, -50]];
    expect(edges.map(([x, y]) => v.ensureVisible(x, y))).toEqual([false, false, false, false]);
    expect([v.centerX, v.centerY]).toEqual([0, 0]);
    const outside: [number, number][] = [[-100.5, 0], [100.5, 0], [0, 50.5], [0, -50.5]];
    const moved = outside.map(([x, y]) => {
      v.centerX = 0;
      v.centerY = 0;
      return v.ensureVisible(x, y) && v.centerX === x && v.centerY === y;
    });
    expect(moved).toEqual([true, true, true, true]);
  });
});

describe('UT-511 地図のマーカー・当たり・表示の範囲は hidden の地点と nvr の無い地点を外す', () => {
  it('UT-511 a〜c', () => {
    // 1F に 3 地点: A(出す)・H(hidden)・N(nvr 無し)。2F に B(出す)
    const A = pano('A', 0, [0, 0, 0]);
    const H = { ...pano('H', 0, [50, 0, 0]), hidden: true };
    const N = { ...pano('N', 0, [0, 40, 0]), hasNvr: false };
    const B = pano('B', 1, [100, 100, 3]);
    const m = new MapModel();
    m.setSummary(summaryOf(['1F', '2F'], [A, H, N, B]));
    m.setViewport(200, 100);
    m.onCurrent(A);
    // a. 画面のマーカーの鍵の集合は出す地点だけ(H・N を含まない)
    expect(m.screenMarkers().map((s) => s.key)).toEqual(['A', 'B']);
    // b. 範囲は 1F の出す地点 A だけから決まる(H・N の位置を含めない)
    expect(m.floorBounds()).toEqual({ minX: 0, minY: 0, maxX: 0, maxY: 0 });
    // c. N の真上を押しても当たらない(当たりの入力は screenMarkers)
    m.fit();
    const [nx, ny] = m.toScreen(0, 40);
    const [ax, ay] = m.toScreen(0, 0);
    expect([hitMarker(m.screenMarkers(), nx, ny), hitMarker(m.screenMarkers(), ax, ay)]).toEqual([null, 'A']);
  });
});
