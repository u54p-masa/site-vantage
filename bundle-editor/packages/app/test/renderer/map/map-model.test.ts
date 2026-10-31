// renderer/map/map-model.ts(詳細設計 §4.24・§5.16。test-unit/app-renderer.yml の UT-495〜UT-497・UT-511・UT-W131、test-unit/app-sitemap.yml の UT-744・UT-745)。
import { describe, expect, it } from 'vitest';
import { FAN_RADIUS_PX, MapModel, applyAffine, fanOf, hitMarker, initialOccupancy, mapPlacement, mapSource, occupancyOnGiveUp } from '../../../src/renderer/map/map-model.ts';
import { treeBounds } from '../../../src/renderer/map/site-map-plan.ts';
import { parseQuadtree, type SiteMapInfo } from '../../../src/shared/site-map.ts';
import type { BundleSummary, SummaryDataset, SummaryPanorama } from '../../../src/shared/summary.ts';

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

describe('UT-496 地図のマーカーの当たりは表示中の階の hidden でない地点のうち 8 px 以内で最も近いもの、扇の開きは水平の画角', () => {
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
    floors: floors.map((name, i) => ({ id: String(i), name, zMin: i * 3, zMax: i * 3 + 3, polygon: [], siteMap: null })),
    warnings: [],
  };
}

describe('UT-497 地図は渡された表示中の階をそのまま使って階を選ぶ口を持たず、表示中の階が変わったら fit し、同じ階の中の移動では今の地点が外へ出たときだけ中央へ動かす', () => {
  it('UT-497 a〜f', () => {
    const P1 = pano('P1', 0, [0, 0, 0]);
    const P2 = pano('P2', 0, [10, 0, 0]);
    const P3 = pano('P3', 2, [0, 10, 6]);
    const P4 = pano('P4', 2, [5, 30, 6]);
    const P5 = pano('P5', 2, [500, 500, 6]);
    const m = new MapModel();
    m.setSummary(summaryOf(['1F', '2F', '3F'], [P1, P2, P3, P4, P5]));
    m.setViewport(200, 100);
    // 1. タブ(階の一覧と階を選ぶ口)を持たない
    for (const name of ['tabs', 'selectFloor', 'onCurrent']) expect(name in m).toBe(false);
    const inside = () => m.screenMarkers().filter((s) => s.onFloor).every((s) => s.x >= 0 && s.x <= 200 && s.y >= 0 && s.y <= 100);
    // a. 表示中の階 0 → fit で 1F が全部入る
    m.setDisplayFloor(0);
    m.fit();
    expect(m.floor).toBe(0);
    expect(inside()).toBe(true);
    // b. 2 を渡して fit
    m.setDisplayFloor(2);
    m.fit();
    expect(m.floor).toBe(2);
    expect(inside()).toBe(true);
    // c. 画面の中の 3F の地点へ移っても中心と scale を変えない
    const before = [m.centerX, m.centerY, m.scale];
    m.setDisplayFloor(2);
    expect(m.ensureVisible(P4.footprint[0], P4.footprint[1])).toBe(false);
    expect([m.centerX, m.centerY, m.scale]).toEqual(before);
    // d. 画面の外の 3F の地点へ移ると中央へ動かす
    m.scale = 10;
    expect(m.ensureVisible(P5.footprint[0], P5.footprint[1])).toBe(true);
    close(m.toScreen(500, 500), [100, 50]);
    // e. 同じ 2 をもう 1 度渡しても中心と scale は変わらない
    const now = [m.centerX, m.centerY, m.scale];
    m.setDisplayFloor(2);
    expect([m.centerX, m.centerY, m.scale]).toEqual(now);
    // f. 階が空の要約で null: 全地点を 1 つの階として扱う
    const none = new MapModel();
    none.setSummary(summaryOf([], [pano('Q', null, [0, 0, 0]), pano('R', null, [1, 1, 9])]));
    none.setDisplayFloor(null);
    expect(none.screenMarkers().map((s) => s.onFloor)).toEqual([true, true]);
    expect(none.isOnFloor(pano('Q', null, [0, 0, 0]))).toBe(true);
  });
});

describe('UT-W131 地図の表示の範囲は要約が無ければ持たず、地図の画像は表示中の階のもの(表示中の階が null なら全部)を含め、画面の内外は縁ちょうどを内とする', () => {
  it('UT-W131 a〜f', () => {
    // a. site_transform の回転・並進が欠けた配列(9・3 要素に満たない)は恒等として当てる
    const short = mapPlacement(4, 0.5, [10, 20, 0], [], []);
    close(applyAffine(short, 0, 0), [10, 22]);
    close(applyAffine(short, 6, 4), [13, 20]);
    // b. 要約が無いモデル
    const empty = new MapModel();
    empty.setViewport(200, 100);
    empty.setDisplayFloor(0);
    expect(empty.screenMarkers()).toEqual([]);
    expect(empty.floorBounds()).toBeNull();
    empty.fit();
    expect([empty.scale, empty.centerX, empty.centerY]).toEqual([1, 0, 0]);
    // c. 階の無い要約で表示中の階 null(今の地点の有無は MapModel に渡らないので範囲は変わらない)
    const flat = new MapModel();
    flat.setSummary(summaryOf([], [pano('Q', null, [0, 0, 0])]));
    flat.setDisplayFloor(null);
    expect(flat.floorBounds()).toEqual({ minX: 0, minY: 0, maxX: 0, maxY: 0 });
    // d. 選んだ階の画像だけを範囲に含める(地点は hidden で範囲に入らない)
    const hiddenPano = { ...pano('H', 0, [500, 500, 0]), hidden: true };
    const m = new MapModel();
    m.setSummary(summaryOf(['1F', '2F'], [hiddenPano]));
    const at = (x: number, y: number) => ({ a: 1, b: 0, c: 0, d: -1, e: x, f: y });
    m.addImage({ dataset: 0, floor: 0, width: 10, height: 4, placement: at(0, 4) });
    m.addImage({ dataset: 0, floor: 1, width: 2, height: 2, placement: at(100, 100) });
    m.setDisplayFloor(0);
    expect(m.floorBounds()).toEqual({ minX: 0, minY: 0, maxX: 10, maxY: 4 });
    m.setDisplayFloor(1);
    expect(m.floorBounds()).toEqual({ minX: 100, minY: 98, maxX: 102, maxY: 100 });
    // e. 階の無い要約では全部の画像を含める
    const all = new MapModel();
    all.setSummary(summaryOf([], []));
    all.setDisplayFloor(null);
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
    m.setDisplayFloor(0);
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

const T_INFO: SiteMapInfo = { offset: [0, 0], orientation: 0, pixelSize: 0.01, depth: 2, quadtree: '610', tileSize: 8, tileSizePx: 256, floorId: '1', nodeCount: 4 };

describe('UT-744 2D 地図の素材は、表示中の階が諦めていないサイト地図を持てばサイト地図、そうでなければその階に置く占有図で、占有図は使えない階の分だけ求める', () => {
  it('UT-744 a〜e', () => {
    const ds = (position: number, mapFloor: number | null, hasMap: boolean): SummaryDataset => ({
      position,
      folder: `d${position}`,
      displayName: `D${position}`,
      panoramaFormat: 'equirect',
      rotation: I,
      translation: [0, 0, 0],
      points: null,
      hasMap,
      mapFloor,
    });
    const base = summaryOf(['F1', 'F2', 'F3'], []);
    const summary: BundleSummary = {
      ...base,
      floors: base.floors.map((f, i) => ({ ...f, siteMap: i < 2 ? T_INFO : null })),
      datasets: [ds(0, 0, true), ds(1, 2, true), ds(2, 1, false), ds(3, 0, true)],
    };
    // a・b
    expect(new Set(initialOccupancy(summary))).toEqual(new Set([1]));
    expect(new Set(occupancyOnGiveUp(summary, 0))).toEqual(new Set([0, 3]));
    // c
    const none = () => false;
    const gave = (f: number) => (g: number) => g === f;
    expect([mapSource(summary, 0, none), mapSource(summary, 2, none), mapSource(summary, 1, none), mapSource(summary, 0, gave(0)), mapSource(summary, 1, gave(1))]).toEqual([
      { kind: 'site' },
      { kind: 'occupancy', datasets: [1] },
      { kind: 'site' },
      { kind: 'occupancy', datasets: [0, 3] },
      { kind: 'none' },
    ]);
    // d. 階の無い要約
    const flat: BundleSummary = { ...summary, floors: [], datasets: summary.datasets.map((d) => ({ ...d, mapFloor: null })) };
    expect(mapSource(flat, null, none)).toEqual({ kind: 'occupancy', datasets: [0, 1, 3] });
    // e. サイト地図を出す階の範囲は木の範囲と出す地点から
    const m = new MapModel();
    m.setSummary(summaryOf(['F1', 'F2'], [pano('A', 0, [10, 0, 0]), pano('B', 1, [20, 0, 3])]));
    m.setDisplayFloor(0);
    m.setSiteMapBounds(treeBounds(T_INFO, parseQuadtree('610', 2)!));
    m.addImage({ dataset: 0, floor: 0, width: 2, height: 2, placement: { a: 1, b: 0, c: 0, d: -1, e: 100, f: 100 } });
    const b = m.floorBounds()!;
    close([b.minX, b.minY, b.maxX, b.maxY], [-4, -4, 10, 4]);
    expect(m.usesSiteMap).toBe(true);
  });
});

describe('UT-745 2D 地図の扇は、扇の位置の高さの階が表示中の階のときだけ出す(表示中の階が null なら出す)', () => {
  it('UT-745 a〜e', () => {
    const m = new MapModel();
    m.setSummary(summaryOf(['F1', 'F2'], []));
    m.setDisplayFloor(0);
    expect([0, 2.999, 3, -5].map((z) => m.fanVisible(z))).toEqual([true, true, false, true]);
    const flat = new MapModel();
    flat.setSummary(summaryOf([], []));
    flat.setDisplayFloor(null);
    expect(flat.fanVisible(3)).toBe(true);
  });
});
