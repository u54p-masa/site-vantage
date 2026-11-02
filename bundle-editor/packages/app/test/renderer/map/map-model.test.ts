// renderer/map/map-model.ts(詳細設計 §4.24・§5.16。test-unit/app-renderer.yml の UT-495〜UT-497・UT-511・UT-W131、test-unit/app-sitemap.yml の UT-744・UT-745、回転は詳細設計 §4.64・test-unit/app-map-rotate.yml の UT-1700〜UT-1705)。
import { describe, expect, it } from 'vitest';
import { FAN_RADIUS_PX, MapModel, applyAffine, fanOf, hitMarker, initialOccupancy, initialTopView, topViewOnGiveUp, mapPlacement, mapSource, occupancyOnGiveUp, rotationDelta } from '../../../src/renderer/map/map-model.ts';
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
    bundle: { path: '/s.bundle', fileName: 's.bundle', size: 1, serial: '1', siteName: '', kind: 'bundle' },
    datasets: [],
    panoramas,
    floors: floors.map((name, i) => ({ id: String(i), name, building: null, zMin: i * 3, zMax: i * 3 + 3, polygon: [], siteMap: null })),
    warnings: [],
  };
}

describe('UT-497 地図は渡された表示中の階の配列をそのまま使って階を選ぶ口を持たず、fit でその全部を収め、同じ階の中の移動では今の地点が外へ出たときだけ中央へ動かす', () => {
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
    m.setDisplayFloors([0]);
    m.fit();
    expect(m.displayFloors).toEqual([0]);
    expect(inside()).toBe(true);
    // b. 2 を渡して fit
    m.setDisplayFloors([2]);
    m.fit();
    expect(m.displayFloors).toEqual([2]);
    expect(inside()).toBe(true);
    // c. 画面の中の 3F の地点へ移っても中心と scale を変えない
    const before = [m.centerX, m.centerY, m.scale];
    m.setDisplayFloors([2]);
    expect(m.ensureVisible(P4.footprint[0], P4.footprint[1])).toBe(false);
    expect([m.centerX, m.centerY, m.scale]).toEqual(before);
    // d. 画面の外の 3F の地点へ移ると中央へ動かす
    m.scale = 10;
    expect(m.ensureVisible(P5.footprint[0], P5.footprint[1])).toBe(true);
    close(m.toScreen(500, 500), [100, 50]);
    // e. 同じ 2 をもう 1 度渡しても中心と scale は変わらない
    const now = [m.centerX, m.centerY, m.scale];
    m.setDisplayFloors([2]);
    expect([m.centerX, m.centerY, m.scale]).toEqual(now);
    // f. 階が空の要約で null: 全地点を 1 つの階として扱う
    const none = new MapModel();
    none.setSummary(summaryOf([], [pano('Q', null, [0, 0, 0]), pano('R', null, [1, 1, 9])]));
    none.setDisplayFloors(null);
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
    empty.setDisplayFloors([0]);
    expect(empty.screenMarkers()).toEqual([]);
    expect(empty.floorBounds()).toBeNull();
    empty.fit();
    expect([empty.scale, empty.centerX, empty.centerY]).toEqual([1, 0, 0]);
    // c. 階の無い要約で表示中の階 null(今の地点の有無は MapModel に渡らないので範囲は変わらない)
    const flat = new MapModel();
    flat.setSummary(summaryOf([], [pano('Q', null, [0, 0, 0])]));
    flat.setDisplayFloors(null);
    expect(flat.floorBounds()).toEqual({ minX: 0, minY: 0, maxX: 0, maxY: 0 });
    // d. 選んだ階の画像だけを範囲に含める(地点は hidden で範囲に入らない)
    const hiddenPano = { ...pano('H', 0, [500, 500, 0]), hidden: true };
    const m = new MapModel();
    m.setSummary(summaryOf(['1F', '2F'], [hiddenPano]));
    const at = (x: number, y: number) => ({ a: 1, b: 0, c: 0, d: -1, e: x, f: y });
    m.addImage({ dataset: 0, floor: 0, width: 10, height: 4, placement: at(0, 4) });
    m.addImage({ dataset: 0, floor: 1, width: 2, height: 2, placement: at(100, 100) });
    m.setDisplayFloors([0]);
    expect(m.floorBounds()).toEqual({ minX: 0, minY: 0, maxX: 10, maxY: 4 });
    m.setDisplayFloors([1]);
    expect(m.floorBounds()).toEqual({ minX: 100, minY: 98, maxX: 102, maxY: 100 });
    m.setDisplayFloors([0, 1]);
    expect(m.floorBounds()).toEqual({ minX: 0, minY: 0, maxX: 102, maxY: 100 });
    // e. 階の無い要約では全部の画像を含める
    const all = new MapModel();
    all.setSummary(summaryOf([], []));
    all.setDisplayFloors(null);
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
    m.setDisplayFloors([0]);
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

describe('UT-744 2D 地図の素材は 1 階ごとに、諦めていないサイト地図を持てばサイト地図、そうでなければその階に置く占有図で、占有図は使えない階の分だけ求める', () => {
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
    m.setDisplayFloors([0]);
    m.setSiteMapBounds(new Map([[0, treeBounds(T_INFO, parseQuadtree('610', 2)!)!]]));
    m.addImage({ dataset: 0, floor: 0, width: 2, height: 2, placement: { a: 1, b: 0, c: 0, d: -1, e: 100, f: 100 } });
    const b = m.floorBounds()!;
    close([b.minX, b.minY, b.maxX, b.maxY], [-4, -4, 10, 4]);
    expect(m.usesSiteMap(0)).toBe(true);
  });
});

describe('UT-745 2D 地図の扇は、扇の位置の高さの階が表示中の階のどれかのときだけ出す(表示中の階が null なら出す)', () => {
  it('UT-745 a〜g', () => {
    const m = new MapModel();
    m.setSummary(summaryOf(['F1', 'F2', 'F3'], []));
    m.setDisplayFloors([0]);
    expect([0, 2.999, 3, -5].map((z) => m.fanVisible(z))).toEqual([true, true, false, true]);
    // f・g. 表示中の階 [F1, F3]
    m.setDisplayFloors([0, 2]);
    expect([7, 4].map((z) => m.fanVisible(z))).toEqual([true, false]);
    const flat = new MapModel();
    flat.setSummary(summaryOf([], []));
    flat.setDisplayFloors(null);
    expect(flat.fanVisible(3)).toBe(true);
  });
});

describe('UT-1319 MapModel の範囲は表示中の階すべての出す地点・出す画像・サイト地図の範囲の和', () => {
  const at = (x: number, y: number) => ({ a: 1, b: 0, c: 0, d: -1, e: x, f: y });
  const model = () => {
    const hidden: SummaryPanorama = { ...pano('h', 1, [-20, 0, 0]), hidden: true };
    const m = new MapModel();
    m.setSummary(summaryOf(['1F', '1F', '2F'], [pano('p1', 0, [0, 0, 0]), pano('p2', 1, [10, 0, 0]), pano('p3', 2, [50, 50, 3]), hidden]));
    m.addImage({ dataset: 0, floor: 0, width: 2, height: 2, placement: at(-1, 1) });
    m.addImage({ dataset: 1, floor: 2, width: 20, height: 20, placement: at(40, 60) });
    return m;
  };
  it('UT-1319 a〜d', () => {
    const bounds = (floors: number[]) => {
      const m = model();
      m.setDisplayFloors(floors);
      // サイト地図の範囲は表示中の階の分だけを渡す(MapPanel の #applyFloors と同じ)。
      m.setSiteMapBounds(new Map(floors.includes(1) ? [[1, { minX: 5, minY: 5, maxX: 12, maxY: 7 }]] : []));
      return m.floorBounds();
    };
    expect(bounds([0, 1])).toEqual({ minX: -1, minY: -1, maxX: 12, maxY: 7 });
    expect(bounds([0])).toEqual({ minX: -1, minY: -1, maxX: 1, maxY: 1 });
    expect(bounds([1])).toEqual({ minX: 5, minY: 0, maxX: 12, maxY: 7 });
    expect(bounds([2])).toEqual({ minX: 40, minY: 40, maxX: 60, maxY: 60 });
  });
});

describe('UT-1320 MapModel の当たりと onFloor は表示中の階すべての中で決まり、最も近いものが当たる', () => {
  const screen = (floors: number[]) => {
    const m = new MapModel();
    m.setSummary(summaryOf(['1F', '1F', '2F'], [pano('p1', 0, [100, 100, 0]), pano('p2', 1, [104, 100, 0]), pano('p3', 2, [101, 100, 3])]));
    m.setViewport(400, 400);
    m.setDisplayFloors(floors);
    // scale 1 で、画面の x = サイトの x にする。
    m.centerX = 200;
    m.centerY = 100;
    m.scale = 1;
    return m;
  };
  it('UT-1320 a〜c', () => {
    const a = screen([0, 1]);
    const y = a.toScreen(100, 100)[1];
    expect(a.screenMarkers().map((s) => s.onFloor)).toEqual([true, true, false]);
    expect(hitMarker(a.screenMarkers(), 103, y)).toBe('p2');
    expect(hitMarker(a.screenMarkers(), 101, y)).toBe('p1');
    expect(hitMarker(screen([2]).screenMarkers(), 103, y)).toBe('p3');
    expect(hitMarker(screen([0]).screenMarkers(), 104, y)).toBe('p1');
  });
});

describe('UT-1321 素材は階ごとに決まり、usesSiteMap は範囲を持つ階、isImageShown は階が配列にあってサイト地図を出していない階の画像', () => {
  const none = (): boolean => false;
  const placement = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  const image = (dataset: number, floor: number | null) => ({ dataset, floor, width: 1, height: 1, placement });
  const [ia, ib, ic] = [image(0, 0), image(1, 1), image(2, 2)];
  const B = { minX: 0, minY: 0, maxX: 1, maxY: 1 };
  const base = summaryOf(['1F', '1F', '2F'], []);
  const summary: BundleSummary = { ...base, floors: base.floors.map((f, i) => ({ ...f, siteMap: i === 0 ? T_INFO : null })) };
  const model = (bounds: ReadonlyMap<number, typeof B>) => {
    const m = new MapModel();
    m.setSummary(summary);
    m.setDisplayFloors([0, 1]);
    m.setSiteMapBounds(bounds);
    return m;
  };
  it('UT-1321 a A1 の範囲だけ', () => {
    const m = model(new Map([[0, B]]));
    expect([m.usesSiteMap(0), m.usesSiteMap(1)]).toEqual([true, false]);
    expect([ia, ib, ic].map((x) => m.isImageShown(x))).toEqual([false, true, false]);
    expect([mapSource(summary, 0, none).kind, mapSource(summary, 1, none).kind]).toEqual(['site', 'none']);
  });
  it('UT-1321 b 諦めた後', () => {
    const m = model(new Map());
    expect(m.usesSiteMap(0)).toBe(false);
    expect([ia, ib, ic].map((x) => m.isImageShown(x))).toEqual([true, true, false]);
  });
  it('UT-1321 c 階の無い要約', () => {
    const m = new MapModel();
    m.setSummary(summaryOf([], []));
    m.setDisplayFloors(null);
    expect([ia, ib].map((x) => m.isImageShown(x))).toEqual([true, true]);
  });
  it('UT-1321 4. 素材は階ごとに別に選ばれる', () => {
    const withMap: BundleSummary = { ...summary, datasets: [{ position: 0, folder: 'd', displayName: 'd', panoramaFormat: 'equirect', rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [0, 0, 0], points: null, hasMap: true, mapFloor: 1 }] };
    expect([mapSource(withMap, 0, none), mapSource(withMap, 1, none)]).toEqual([{ kind: 'site' }, { kind: 'occupancy', datasets: [0] }]);
  });
});

const EVERY_15 = Array.from({ length: 24 }, (_, i) => i * 15);
/** 画面の大きさ・倍率・中心・角度を決めた MapModel。 */
function viewOf(width: number, height: number, scale: number, center: [number, number], deg: number): MapModel {
  const m = new MapModel();
  m.setViewport(width, height);
  m.scale = scale;
  m.centerX = center[0];
  m.centerY = center[1];
  m.setRotation(deg);
  return m;
}

describe('UT-1700 toScreen と toSite は角度ごとに往復し、0°・90°・180°・270° の位置が式どおりで、viewTransform が toScreen と同じ写像になる', () => {
  it('UT-1700 1. 4 つの角度の位置(時計回りが正)', () => {
    const at = (deg: number, x: number, y: number) => viewOf(200, 100, 2, [10, 20], deg).toScreen(x, y);
    close(at(0, 13, 20), [106, 50]);
    close(at(90, 13, 20), [100, 56]);
    close(at(180, 13, 20), [94, 50]);
    close(at(270, 13, 20), [100, 44]);
    close(at(0, 10, 24), [100, 42]);
    close(at(90, 10, 24), [108, 50]);
    close(at(180, 10, 24), [100, 58]);
    close(at(270, 10, 24), [92, 50]);
  });
  it('UT-1700 2・3. 全角度の往復と viewTransform', () => {
    for (const deg of EVERY_15) {
      const m = viewOf(200, 100, 2, [10, 20], deg);
      for (const [x, y] of [[10, 20], [13, 20], [-7.5, 44]] as const) {
        const [sx, sy] = m.toScreen(x, y);
        close(m.toSite(sx, sy), [x, y]);
        close(applyAffine(m.viewTransform(), x, y), [sx, sy]);
      }
      for (const [sx, sy] of [[0, 0], [200, 100], [37, 61]] as const) {
        const [x, y] = m.toSite(sx, sy);
        close(m.toScreen(x, y), [sx, sy]);
      }
    }
  });
});

describe('UT-1701 角度は 0 以上 360 未満に正規化され、setSummary で 0 に戻る', () => {
  it('UT-1701 a〜c', () => {
    const m = new MapModel();
    expect(m.rotationDeg).toBe(0);
    expect([0, 15, 360, 375, -15, -360, 720].map((d) => (m.setRotation(d), m.rotationDeg))).toEqual([0, 15, 0, 15, 345, 0, 0]);
    m.setRotation(0);
    m.rotateBy(-15);
    expect(m.rotationDeg).toBe(345);
    m.rotateBy(15);
    expect(m.rotationDeg).toBe(0);
    const s = summaryOf(['1F'], []);
    for (const next of [s, null]) {
      m.setRotation(30);
      m.setSummary(next);
      expect(m.rotationDeg).toBe(0);
      // 変換も 0° に戻っている。
      expect(m.viewTransform().b).toBe(0);
    }
  });
});

describe('UT-1702 回しても pan はカーソルに地図が付いて動き、zoomAt はカーソルの下の点を動かさない', () => {
  it('UT-1702 a・b 全角度', () => {
    for (const deg of EVERY_15) {
      const m = viewOf(200, 100, 2, [10, 20], deg);
      const [sx, sy] = m.toScreen(13, 21);
      m.pan(30, -20);
      close(m.toScreen(13, 21), [sx + 30, sy - 20]);
      const under = m.toSite(37, 61);
      m.zoomAt(37, 61, 2.5);
      expect(Math.abs(m.scale - 5)).toBeLessThanOrEqual(1e-12);
      close(m.toScreen(under[0], under[1]), [37, 61]);
    }
  });
});

describe('UT-1703 回した後のマーカーの当たりは回った位置で決まり、前の位置には当たらない', () => {
  it('UT-1703 0° と 90°', () => {
    const m = viewOf(200, 200, 1, [0, 0], 0);
    m.setSummary(summaryOf([], [pano('A', null, [50, 0, 0]), pano('B', null, [0, 50, 0])]));
    const hits = () => [[150, 100], [100, 50], [100, 150], [50, 100]].map(([x, y]) => hitMarker(m.screenMarkers(), x!, y!));
    expect(hits()).toEqual(['A', 'B', null, null]);
    m.setRotation(90);
    expect(hits()).toEqual(['B', null, 'A', null]);
  });
});

describe('UT-1704 fit は回した後の外接で全部を入れ、ensureVisible は回した画面で内外を決める', () => {
  const POINTS = [pano('p1', null, [0, 0, 0]), pano('p2', null, [100, 0, 0]), pano('p3', null, [100, 40, 0]), pano('p4', null, [0, 40, 0])];
  const fitted = (deg: number): MapModel => {
    const m = new MapModel();
    m.setViewport(200, 100);
    m.setSummary(summaryOf([], POINTS));
    m.setRotation(deg);
    m.fit();
    return m;
  };
  it('UT-1704 a 0° と 90° の倍率と中心', () => {
    const a = fitted(0);
    close([a.scale, a.centerX, a.centerY], [1.8, 50, 20]);
    const b = fitted(90);
    close([b.scale, b.centerX, b.centerY], [0.9, 50, 20]);
  });
  it('UT-1704 b 全角度で全地点が余白の内側に入り、縦か横の余白がちょうど 5%', () => {
    for (const deg of EVERY_15) {
      const m = fitted(deg);
      const pts = POINTS.map((p) => m.toScreen(p.footprint[0], p.footprint[1]));
      const margins = [Math.min(...pts.map((p) => p[0])) / 200, 1 - Math.max(...pts.map((p) => p[0])) / 200, Math.min(...pts.map((p) => p[1])) / 100, 1 - Math.max(...pts.map((p) => p[1])) / 100];
      for (const v of margins) expect(v).toBeGreaterThanOrEqual(0.05 - 1e-9);
      expect(Math.abs(Math.min(...margins) - 0.05)).toBeLessThanOrEqual(1e-9);
    }
  });
  it('UT-1704 c 45° の倍率', () => {
    expect(Math.abs(fitted(45).scale - (90 * Math.SQRT2) / 140)).toBeLessThanOrEqual(1e-9);
  });
  it('UT-1704 d ensureVisible', () => {
    const m = viewOf(200, 100, 1, [0, 0], 90);
    expect(m.ensureVisible(0, 90)).toBe(false);
    close([m.centerX, m.centerY], [0, 0]);
    expect(m.ensureVisible(90, 0)).toBe(true);
    close([m.centerX, m.centerY], [90, 0]);
  });
});

describe('UT-1705 rotationDelta は中心の周りの符号付きの角度で、時計回りが正、中心の近くでは 0', () => {
  it('UT-1705 a〜g', () => {
    const cases: [number, number, number, number][] = [
      [200, 100, 100, 200],
      [100, 200, 200, 100],
      [200, 100, 0, 100],
      [200, 100, 200, 100],
      [108, 100, 100, 200],
      [108.01, 100, 100, 200],
      [200, 100, 100, 108],
    ];
    close(cases.map(([a, b, c, d]) => rotationDelta(100, 100, a, b, c, d)), [90, -90, 180, 0, 0, 90, 0]);
  });
});

describe('UT-2030 initialTopView は素材が無く点群と地点を持ち、地図の階でサイト地図を使えないデータセットだけを返す', () => {
  const INFO: SiteMapInfo = { offset: [0, 0], orientation: 0, pixelSize: 0.01, depth: 1, quadtree: '0', tileSize: 8, tileSizePx: 256, floorId: '1', nodeCount: 1 };
  const d = (position: number, over: Partial<SummaryDataset>): SummaryDataset => ({ position, folder: `d${position}`, displayName: '', panoramaFormat: 'equirect', rotation: I, translation: [0, 0, 0], points: 1, hasMap: false, mapFloor: 1, ...over });
  const base = (extra: SummaryDataset[] = []): BundleSummary => {
    const s = summaryOf(['F0', 'F1'], []);
    const datasets = [d(0, { hasMap: true }), d(1, { points: null }), d(2, {}), d(3, { mapFloor: null }), d(4, {}), d(5, { mapFloor: 0 }), ...extra];
    return {
      ...s,
      datasets,
      floors: [{ ...s.floors[0]!, siteMap: INFO }, s.floors[1]!],
      // c(位置 2)だけ地点なし。
      panoramas: datasets.filter((x) => x.position !== 2).map((x) => ({ ...pano(`${x.position}/0`, x.mapFloor, [0, 0, 0]), dataset: x.position })),
    };
  };
  it('UT-2030 a〜f', () => {
    const s = base();
    expect(new Set(initialTopView(s))).toEqual(new Set([3, 4]));
    expect(initialOccupancy(s).filter((p) => initialTopView(s).includes(p))).toEqual([]);
  });
  it('UT-2031 topViewOnGiveUp は同じ前提で mapFloor がその階のデータセットを返す', () => {
    const s = base([d(6, { mapFloor: 0, hasMap: true }), d(7, { mapFloor: 0, points: null })]);
    expect(topViewOnGiveUp(s, 0)).toEqual([5]);
    expect(topViewOnGiveUp(s, 1)).toEqual([4]);
  });
});
