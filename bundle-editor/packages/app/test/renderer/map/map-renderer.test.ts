// renderer/map/map-renderer.ts のクロップの外形(詳細設計 §4.24。test-unit/app-cloud-crop.yml の UT-828)と、
// 円の色・番号の置き方と描く順(詳細設計 §4.37・§5.33。test-unit/app-dataset-style.yml の UT-839)と、
// ボリュームの重ね方(詳細設計 §4.58。test-unit/app-vertical-volume.yml の UT-1207)と、
// 階ごとの描き方 floorLayers(詳細設計 §4.62。test-unit/app-floor-names.yml の UT-1322)と、
// 回した地図の扇と円(詳細設計 §4.64。test-unit/app-map-rotate.yml の UT-1707)。
// 呼び出しを記録する偽の 2D context と、すぐ呼ぶアニメーションフレームの口で MapRenderer を直接描かせる。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapModel, applyAffine } from '../../../src/renderer/map/map-model.ts';
import { MapRenderer, type MapDrawState } from '../../../src/renderer/map/map-renderer.ts';
import { CROP_COLOR, cropOutline } from '../../../src/renderer/view/crop-box.ts';
import { MAP_MARKER_RADIUS_HOT_PX, MAP_MARKER_RADIUS_PX, mapLabelPosition } from '../../../src/renderer/view/number-labels.ts';
import type { BundleSummary, SummaryPanorama } from '../../../src/shared/summary.ts';
import { EDIT_COLORS } from '../../../src/renderer/edit/edit-look.ts';
import { mapVolumeFigures } from '../../../src/renderer/map/map-volumes.ts';
import { horizontal, V1 } from '../edit/vertical-fixtures.ts';

/** 偽の 2D context: 描く呼び出し(stroke・fill・drawImage)をその時の strokeStyle・fillStyle と経路とともに記録する。 */
function fakeContext() {
  const log: { op: string; style: string; path: [number, number][]; text?: string; align?: string; baseline?: string; lineWidth?: number }[] = [];
  let path: [number, number][] = [];
  /** arc を呼んだ時点の log の長さ(描く順を見る)。 */
  const arcs: number[] = [];
  /** arc の引数(中心・半径・開始と終了の角)。 */
  const arcArgs: { x: number; y: number; r: number; start: number; end: number }[] = [];
  const ctx = {
    strokeStyle: '',
    fillStyle: '',
    lineWidth: 1,
    font: '',
    lineJoin: 'miter',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    globalCompositeOperation: 'source-over',
    imageSmoothingEnabled: true,
    setTransform: () => undefined,
    fillRect: () => undefined,
    drawImage: (image: { readonly id?: string }) => void log.push({ op: 'drawImage', style: ctx.globalCompositeOperation, path: [], text: image.id ?? '' }),
    beginPath: () => void (path = []),
    moveTo: (x: number, y: number) => void path.push([x, y]),
    lineTo: (x: number, y: number) => void path.push([x, y]),
    arc: (x: number, y: number, r: number, start: number, end: number) => {
      arcs.push(log.length);
      arcArgs.push({ x, y, r, start, end });
      path.push([x, y]);
    },
    closePath: () => undefined,
    stroke: () => void log.push({ op: 'stroke', style: String(ctx.strokeStyle), path, lineWidth: ctx.lineWidth }),
    fill: () => void log.push({ op: 'fill', style: String(ctx.fillStyle), path }),
    strokeText: (text: string, x: number, y: number) => void log.push({ op: 'strokeText', style: String(ctx.strokeStyle), path: [[x, y]], text }),
    fillText: (text: string, x: number, y: number) =>
      void log.push({ op: 'fillText', style: String(ctx.fillStyle), path: [[x, y]], text, align: ctx.textAlign, baseline: ctx.textBaseline }),
  };
  return { ctx, log, arcs, arcArgs };
}

const pano = (key: string, fp: [number, number, number]): SummaryPanorama => ({ key, dataset: 0, index: 0, name: key, position: fp, quaternion: [1, 0, 0, 0], footprint: fp, hidden: false, hasNvr: true, floor: fp[2] >= 3 ? 1 : 0 });
const SUMMARY: BundleSummary = {
  bundle: { path: '/s.bundle', fileName: 's.bundle', size: 1, serial: '1', siteName: '', kind: 'bundle' },
  datasets: [{ position: 0, folder: 'd', displayName: 'd', panoramaFormat: 'equirect', rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [0, 0, 0], points: 3, hasMap: false, mapFloor: null }],
  panoramas: [pano('P0', [0, 0, 0]), pano('P1', [3, 3, 4])],
  floors: [
    { id: 'f1', name: 'F1', building: null, zMin: 0, zMax: 3, polygon: [[-5, -5], [5, -5], [5, 5], [-5, 5]], siteMap: null },
    { id: 'f2', name: 'F2', building: null, zMin: 3, zMax: 6, polygon: [[-5, -5], [5, -5], [5, 5], [-5, 5]], siteMap: null },
  ],
  warnings: [],
};

beforeEach(() => {
  vi.stubGlobal('window', { devicePixelRatio: 1 });
  vi.stubGlobal('requestAnimationFrame', (cb: (t: number) => void) => {
    cb(0);
    return 1;
  });
});
afterEach(() => vi.unstubAllGlobals());

function draw(state: Partial<MapDrawState>, summary: BundleSummary = SUMMARY, floor = 1, setup: (model: MapModel) => void = () => undefined) {
  const { ctx, log, arcs, arcArgs } = fakeContext();
  const canvas = { clientWidth: 200, clientHeight: 200, width: 200, height: 200, getContext: () => ctx };
  const model = new MapModel();
  model.setSummary(summary);
  model.setViewport(200, 200);
  model.setDisplayFloors([floor]);
  model.fit();
  setup(model);
  const full: MapDrawState = {
    bitmaps: new Map(),
    floorLayers: [{ floor, siteTiles: null }],
    panoramas: summary.panoramas,
    polygons: [summary.floors[floor]!.polygon],
    current: null,
    hover: null,
    fan: { x: 3, y: 3, yaw: 0, fovY: 75, aspect: 1 },
    crop: null,
    colors: new Map(),
    numbered: new Set(),
    volumes: [],
    background: '#16171a',
    ...state,
  };
  new MapRenderer(canvas as unknown as HTMLCanvasElement).request(model, () => full);
  return { log, model, arcs, arcArgs };
}

describe('UT-828 2D 地図は点群表示で箱があれば外形を CROP_COLOR の線で、地図と階の輪郭の後・マーカーと扇の前に描き、表示中の階で絞らない', () => {
  it('UT-828 1. a 描く順と外形', () => {
    const outline = cropOutline({ center: [0, 0, 1.5], size: [4, 2, 3], rotation: [1, 0, 0, 0] });
    const { log, model } = draw({ crop: outline });
    const kinds: string[] = log.map((l) => (l.style === CROP_COLOR ? 'crop' : l.op === 'stroke' && l.path.length === 4 && l.style.startsWith('rgba(200') ? 'floor' : l.style.startsWith('rgba(79') ? 'fan' : 'marker'));
    const first = (k: string) => kinds.indexOf(k);
    expect(first('floor')).toBeLessThan(first('crop'));
    expect(first('crop')).toBeLessThan(first('marker'));
    expect(kinds.lastIndexOf('marker')).toBeLessThan(first('fan'));
    const crop = log.filter((l) => l.style === CROP_COLOR);
    expect(crop).toHaveLength(1);
    expect(crop[0]!.path).toEqual(outline.map(([x, y]) => applyAffine(model.viewTransform(), x, y)));
  });

  it('UT-828 2. b・c 外形を描かない', () => {
    // 点群表示で箱なし・パノラマ表示(MapPanel は点群表示でないとき crop を null にして渡す)。
    expect(draw({ crop: null }).log.some((l) => l.style === CROP_COLOR)).toBe(false);
  });
});

describe('UT-839 地図では番号を円の半径 + 4 px 右に左端・上下の中央で置き、円(普通 → カーソル → 今の地点)→ 扇 → 番号の順に描く', () => {
  it('UT-839 1. a 置き方', () => {
    expect([mapLabelPosition(100, 50, MAP_MARKER_RADIUS_PX), mapLabelPosition(100, 50, MAP_MARKER_RADIUS_HOT_PX), mapLabelPosition(100, 50, MAP_MARKER_RADIUS_HOT_PX)]).toEqual([
      [108, 50],
      [110, 50],
      [110, 50],
    ]);
  });

  it('UT-839 2〜4. b 円の色・描く順・番号', () => {
    const K0 = '#56b4e9';
    const at = (key: string, dataset: number, index: number, fp: [number, number, number], floor: number): SummaryPanorama => ({
      ...pano(key, fp),
      dataset,
      index,
      name: key.split('/')[1]!,
      floor,
    });
    const points = [at('0/00001', 0, 1, [0, 0, 0], 0), at('0/00002', 0, 2, [2, 0, 0], 0), at('1/00001', 1, 1, [-2, 2, 0], 0), at('1/00002', 1, 2, [3, 3, 4], 1)];
    const summary: BundleSummary = { ...SUMMARY, panoramas: points };
    const { log, model } = draw(
      { current: '1/00001', hover: '0/00002', colors: new Map([[0, K0], [1, '#123456']]), numbered: new Set([0, 1]), fan: { x: -2, y: 2, yaw: 0, fovY: 75, aspect: 1 } },
      summary,
      0,
    );
    const screen = (p: SummaryPanorama) => model.toScreen(p.footprint[0], p.footprint[1]);
    // 円の塗り(arc 1 つの経路の fill)。
    const circles = log.filter((l) => l.op === 'fill' && l.path.length === 1);
    expect(circles.map((l) => [l.path[0], l.style])).toEqual([
      [screen(points[0]!), K0],
      [screen(points[1]!), K0],
      [screen(points[2]!), '#123456'],
    ]);
    // 扇(今の地点の画面の位置を頂点にする path)は最後の円の後・最初の strokeText の前。
    const fan = log.findIndex((l) => l.op === 'fill' && l.path.length > 1 && l.path[0]![0] === screen(points[2]!)[0] && l.path[0]![1] === screen(points[2]!)[1]);
    expect(fan).toBeGreaterThan(log.lastIndexOf(circles.at(-1)!));
    expect(fan).toBeLessThan(log.findIndex((l) => l.op === 'strokeText'));
    // 番号。
    const texts = log.filter((l) => l.op === 'fillText');
    const label = (p: SummaryPanorama, r: number) => mapLabelPosition(...screen(p), r);
    expect(texts.map((l) => [l.text, l.path[0], l.style, l.align, l.baseline])).toEqual([
      ['00001', label(points[0]!, 4), K0, 'left', 'middle'],
      ['00001', label(points[2]!, 6), '#123456', 'left', 'middle'],
      ['00002', label(points[1]!, 6), K0, 'left', 'middle'],
    ]);
  });
});

describe('UT-1207 MapRenderer はボリュームを階の輪郭とクロップの後、円の前に描き、細い帯は太さ 2 px の線、選択中は強調色', () => {
  const css = (c: number): string => `#${c.toString(16).padStart(6, '0')}`;
  const H2 = horizontal('H2', { type: 'rect', center: [0, 0], width: 2, depth: 2, rotationDeg: 0 }, 0, 1);
  const volumes = mapVolumeFigures([H2, V1], null, 'V1');
  const run = (pxPerM: number) =>
    draw({ volumes, crop: cropOutline({ center: [0, 0, 1.5], size: [4, 2, 3], rotation: [1, 0, 0, 0] }) }, SUMMARY, 0, (model) => {
      model.scale = pxPerM;
    });

  it('UT-1207 1・2. a(1 m = 10 px)の描く順と色', () => {
    const { log, arcs } = run(10);
    const isVolume = (l: { style: string }): boolean => l.style === css(EDIT_COLORS.accent) || l.style === css(EDIT_COLORS.other);
    const first = log.findIndex(isVolume);
    const last = log.length - 1 - [...log].reverse().findIndex(isVolume);
    expect(first).toBeGreaterThan(log.findIndex((l) => l.style === CROP_COLOR));
    expect(first).toBeGreaterThan(log.findIndex((l) => l.style.startsWith('rgba(200')));
    expect(arcs.length).toBeGreaterThan(0);
    expect(last).toBeLessThan(Math.min(...arcs));
    expect(log.filter(isVolume).map((l) => [l.op, l.style])).toEqual([
      ['stroke', css(EDIT_COLORS.other)],
      ['fill', css(EDIT_COLORS.accent)],
    ]);
  });

  it('UT-1207 3. b(1 m = 2 px)の帯は太さ 2 px の線', () => {
    const { log } = run(2);
    const band = log.filter((l) => l.style === css(EDIT_COLORS.accent));
    expect(band.map((l) => [l.op, l.lineWidth])).toEqual([['stroke', 2]]);
  });
});

describe('UT-1322 MapRenderer は floorLayers の順にタイルを source-over、null の項目はその階の画像を lighten で描き、輪郭は全部の階の画像の後に描く', () => {
  const placement = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  const bitmap = (id: string) => ({ id, width: 1, height: 1 }) as unknown as ImageBitmap;
  const tile = (id: string) => ({ placement, tileSizePx: 1, bitmap: bitmap(id), u: 0, v: 0, size: 1 });
  const triangle: readonly (readonly [number, number])[] = [[0, 0], [1, 0], [0, 1]];
  const three: BundleSummary = {
    ...SUMMARY,
    floors: [0, 1, 2].map((i) => ({ id: String(i), name: '1F', building: null, zMin: i * 3, zMax: i * 3 + 3, polygon: triangle, siteMap: null })),
  };

  it('UT-1322 a 3 階', () => {
    const images = [{ dataset: 1, floor: 1, width: 1, height: 1, placement }, { dataset: 2, floor: 2, width: 1, height: 1, placement }];
    const { log, arcs } = draw(
      {
        bitmaps: new Map([[1, bitmap('ib')], [2, bitmap('ic')]]),
        floorLayers: [{ floor: 0, siteTiles: [tile('t0')] }, { floor: 1, siteTiles: null }, { floor: 2, siteTiles: [tile('t2')] }],
        polygons: [triangle, triangle, triangle],
      },
      three,
      0,
      (model) => {
        model.setDisplayFloors([0, 1, 2]);
        model.setSiteMapBounds(new Map([[0, { minX: 0, minY: 0, maxX: 1, maxY: 1 }], [2, { minX: 0, minY: 0, maxX: 1, maxY: 1 }]]));
        for (const image of images) model.addImage(image);
      },
    );
    const drawn = log.filter((l) => l.op === 'drawImage');
    expect(drawn.map((l) => [l.text, l.style])).toEqual([['t0', 'source-over'], ['ib', 'lighten'], ['t2', 'source-over']]);
    const lastImage = log.lastIndexOf(drawn.at(-1)!);
    const outlines = log.flatMap((l, i) => (l.op === 'stroke' && l.style.startsWith('rgba(200') ? [i] : []));
    expect(outlines).toHaveLength(3);
    for (const i of outlines) {
      expect(i).toBeGreaterThan(lastImage);
      for (const arc of arcs) expect(i).toBeLessThan(arc);
    }
  });

  it('UT-1322 b 階の無い bundle', () => {
    const images = [{ dataset: 1, floor: null, width: 1, height: 1, placement }, { dataset: 2, floor: null, width: 1, height: 1, placement }];
    const { log } = draw({ bitmaps: new Map([[1, bitmap('i1')], [2, bitmap('i2')]]), floorLayers: [{ floor: null, siteTiles: null }], polygons: [] }, SUMMARY, 0, (model) => {
      model.setDisplayFloors(null);
      for (const image of images) model.addImage(image);
    });
    expect(log.filter((l) => l.op === 'drawImage').map((l) => [l.text, l.style])).toEqual([['i1', 'lighten'], ['i2', 'lighten']]);
  });
});

describe('UT-1707 MapRenderer は回した角度を扇の向きに足し、円の位置は回った位置で半径は変えない', () => {
  const OUTLINE: [number, number][] = [[3, 3], [4, 3], [4, 4]];
  const render = (deg: number) =>
    draw({ fan: { x: 3, y: 3, yaw: 30, fovY: 90, aspect: 1 }, volumes: [{ id: 'V', kind: 'outline', points: OUTLINE, selected: false }] }, SUMMARY, 1, (m) => {
      m.centerX = 1;
      m.centerY = 2;
      m.scale = 10;
      m.setRotation(deg);
    });
  const toDeg = (rad: number) => (rad * 180) / Math.PI;

  it.each([
    [0, -30],
    [90, 60],
  ])('UT-1707 1. %i° の扇の中心の角は %i°', (deg, center) => {
    const fan = render(deg).arcArgs.filter((a) => a.r === 40);
    expect(fan).toHaveLength(1);
    expect(Math.abs(toDeg(fan[0]!.start) - (center - 45))).toBeLessThanOrEqual(1e-9);
    expect(Math.abs(toDeg(fan[0]!.end) - (center + 45))).toBeLessThanOrEqual(1e-9);
  });

  it('UT-1707 2・3. 円の中心とボリュームの頂点は toScreen の位置で、円の半径は角度で変わらない', () => {
    const flat = render(0);
    const turned = render(90);
    const circle = (a: typeof flat.arcArgs) => a.filter((x) => x.r === MAP_MARKER_RADIUS_PX);
    expect(circle(turned.arcArgs).map((a) => a.r)).toEqual(circle(flat.arcArgs).map((a) => a.r));
    const [sx, sy] = turned.model.toScreen(3, 3);
    expect(circle(turned.arcArgs)).toHaveLength(1);
    expect(Math.abs(circle(turned.arcArgs)[0]!.x - sx)).toBeLessThanOrEqual(1e-9);
    expect(Math.abs(circle(turned.arcArgs)[0]!.y - sy)).toBeLessThanOrEqual(1e-9);
    const stroke = turned.log.find((l) => l.op === 'stroke' && l.style === `#${EDIT_COLORS.other.toString(16).padStart(6, '0')}`)!;
    OUTLINE.forEach(([x, y], i) => {
      const [ex, ey] = turned.model.toScreen(x, y);
      expect(Math.abs(stroke.path[i]![0] - ex)).toBeLessThanOrEqual(1e-9);
      expect(Math.abs(stroke.path[i]![1] - ey)).toBeLessThanOrEqual(1e-9);
    });
  });
});
