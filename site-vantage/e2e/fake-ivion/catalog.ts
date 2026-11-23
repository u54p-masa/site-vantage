// サイトとデータセットの内容。FT は機能試験仕様 §2.3、ST は総合試験仕様 §2.4 の表。作るのは最初の要求の時点で、作ったものはプロセスの中で使い回す。
import type { PanoDef } from './ai-pano.ts';
import { type Box, type Cloud, MaterializedCloud, type NodeSpec, ProceduralCloud, type Rgb, type Vec3 } from './cloud.ts';
import { ALPHA_POIS, type PoiCatalog } from './poi.ts';
import { VISIBILITY_FULL, VISIBILITY_NONE, VISIBILITY_PARTIAL } from './potree-encode.ts';
import { FAR_PLACEMENT, IDENTITY, boxScene, coneScene, junkScene, placeScene, roofScene, shapeCloud, type Matrix12, type Placement, type ShapeScene } from './shapes.ts';

export type SiteTransform = Readonly<Record<'r11' | 'r12' | 'r13' | 'tx' | 'r21' | 'r22' | 'r23' | 'ty' | 'r31' | 'r32' | 'r33' | 'tz', number>>;

export const translate = (tx: number, ty = 0, tz = 0): SiteTransform => ({ r11: 1, r12: 0, r13: 0, tx, r21: 0, r22: 1, r23: 0, ty, r31: 0, r32: 0, r33: 1, tz });
const rotateZ = (degrees: number, tx: number, ty: number, tz: number): SiteTransform => {
  const c = Math.cos((degrees * Math.PI) / 180);
  const s = Math.sin((degrees * Math.PI) / 180);
  return { r11: c, r12: -s, r13: 0, tx, r21: s, r22: c, r23: 0, ty, r31: 0, r32: 0, r33: 1, tz };
};

export interface DatasetDef {
  /** 試験が呼ぶ名前(D1 など)。カタログの中で一意。 */
  readonly key: string;
  readonly id: number;
  readonly name: string;
  readonly title?: string;
  readonly pointCloudType?: string;
  /** null は項目なし。省略時は 1000 + id。 */
  readonly referenceSystemId?: number | null;
  readonly transform?: SiteTransform;
  /** datasets の bounding_box_min / max。 */
  readonly box: Box;
  readonly cloud: () => Cloud;
  /** グリッドマップの本物の画像と置き方(パノラマの表示と 2D フロアマップの見本。無ければ乱数の PNG だけで、置き方の .yaml は 404)。 */
  readonly gridmapImage?: { readonly png: Buffer; readonly yaml: string };
}

export interface SiteDef {
  readonly id: number;
  readonly name: string;
  readonly description?: string;
  readonly datasets: readonly DatasetDef[];
  /** POI・種別・グループの行(無ければ 3 つとも空の配列)。 */
  readonly pois?: PoiCatalog;
  /** パノラマ写真(位置と向きつき。ai-pano.ts)。無ければ表示できるデータセットごとに既定の 2 枚。 */
  readonly panoramas?: readonly PanoDef[];
  /** カラーの地図(IVION の tiled_maps の行と、bundle の接頭辞の下の maps-<k>.nvr。機能設計 §20.5.5。無ければ tiled_maps は空の配列)。 */
  readonly tiledMaps?: readonly TiledMapDef[];
  /** affine_ref_sys の一覧の行(地理基準。無ければ投影の無い SITE の行だけを返す。応答の形は IVION の SDK から読んだもの。詳細設計 §13.22.2)。 */
  readonly geoRef?: readonly Record<string, unknown>[];
}

/** transform/proj4 が返す定義(srid → proj4text)。JGD2011 の平面直角座標系 IX(EPSG:6677)。 */
export const PROJ4_DEFS: Readonly<Record<number, string>> = {
  6677: '+proj=tmerc +lat_0=36 +lon_0=139.833333333333 +k=0.9999 +x_0=0 +y_0=0 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs +type=crs',
};

/**
 * 計測の棟の地理基準: サイトの行(30° 回し、平面直角座標系 IX の (−5000, −35000) へ移し、高さを 40 m 上げる)と、EPSG:6677 を持つ根の行。
 * サイト座標 (x, y, z) は投影の座標 (cos30·x − sin30·y − 5000, sin30·x + cos30·y − 35000, z + 40) になる。
 */
export const MEASURE_GEO_ROWS: readonly Record<string, unknown>[] = [
  { id: 10901, name: 'Measure 棟', parent_id: 10902, type: 'SITE', spatial_reference: null, spatial_reference_string: null, rx: Math.cos(Math.PI / 6), ry: Math.sin(Math.PI / 6), tx: -5000, ty: -35000, tz: 40 },
  { id: 10902, name: 'JGD2011 / Japan Plane Rectangular CS IX', parent_id: null, type: 'OTHER', spatial_reference: 'EPSG:6677', spatial_reference_string: 'PROJCS["JGD2011 / Japan Plane Rectangular CS IX"]', rx: 1, ry: 0, tx: 0, ty: 0, tz: 0 },
];

/** カラーの地図 1 階(本物の kke の行と同じ項目を返す)。 */
export interface TiledMapDef {
  readonly id: number;
  readonly floorId: number;
  /** bundle_<UUID> の区間(datasets_web/ の下)。 */
  readonly bundle: string;
  /** bundle の下のパス(maps/building_1/maps-1.nvr)。 */
  readonly file: string;
  readonly nvr: Buffer;
  readonly sizeM: number;
  readonly tilePx: number;
  readonly depth: number;
  readonly quadtree: string;
  /** 根の中心(サイト座標)と高さ。 */
  readonly center: readonly [number, number, number];
  /** 向き(度。z 軸まわり)。 */
  readonly yawDeg: number;
}

export type Catalog = readonly SiteDef[];

const RED_16: Rgb = [65280, 0, 0];
const GREEN_8: Rgb = [0, 255, 0];
const GREEN_16: Rgb = [0, 65280, 0];
const BLUE_16: Rgb = [0, 0, 65280];
const YELLOW_16: Rgb = [65280, 65280, 0];
const MAGENTA_16: Rgb = [65280, 0, 65280];
const CYAN_16: Rgb = [0, 65280, 65280];
const ORANGE_16: Rgb = [65280, 32768, 0];
const LIGHT_BLUE_16: Rgb = [32768, 53248, 65280];
const ANY_MAX: Rgb = [65280, 65280, 65280];

/** データセットの色(16 ビット。表示では 256 で割る)。偽 IVION の確かめが、クロップの取っ手の色と重ならないことを見る(総合試験仕様 §2.4)。 */
export const DATASET_COLORS: Readonly<Record<string, Rgb>> = { RED_16, GREEN_8, GREEN_16, BLUE_16, YELLOW_16, MAGENTA_16, CYAN_16, ORANGE_16, LIGHT_BLUE_16 };

const cube = (size: number): Box => ({ min: [0, 0, 0], max: [size, size, size] });

const lazy = (build: () => Cloud): (() => Cloud) => {
  let made: Cloud | null = null;
  return () => (made ??= build());
};

/** 根と子 8 個。 */
function rootAndChildren(color: Rgb, count: number): NodeSpec[] {
  return ['r', ...[0, 1, 2, 3, 4, 5, 6, 7].map((c) => `r${c}`)].map((name) => ({ name, count, color }));
}

/** 段 maxLevel までの完全な八分木。 */
function completeTree(maxLevel: number, color: Rgb, count: number): NodeSpec[] {
  const nodes: NodeSpec[] = [];
  let level = ['r'];
  for (let l = 0; l <= maxLevel; l++) {
    for (const name of level) nodes.push({ name, count, color });
    level = level.flatMap((name) => [0, 1, 2, 3, 4, 5, 6, 7].map((c) => `${name}${c}`));
  }
  return nodes;
}

interface ShapeOptions {
  readonly name: string;
  readonly box?: Box;
  readonly seed?: string;
  readonly color?: Rgb;
  readonly rgbMax?: Rgb;
  readonly encoding?: string;
  readonly omitAttribute?: 'position' | 'rgb';
}

/** D1 と同じ形(16 m、根と子 8 個、各 1,000 点)。 */
function d1Shape(o: ShapeOptions): () => Cloud {
  const color = o.color ?? RED_16;
  return lazy(() => new MaterializedCloud({
    name: o.name,
    box: o.box ?? cube(16),
    seed: o.seed ?? o.name,
    rgbMax: o.rgbMax ?? color,
    nodes: rootAndChildren(color, 1000),
    ...(o.encoding === undefined ? {} : { encoding: o.encoding }),
    ...(o.omitAttribute === undefined ? {} : { omitAttribute: o.omitAttribute }),
  }));
}

/** 機能試験のカタログ(仕様 §2.3)。応答は名前の順にしない。 */
export function functionalCatalog(): Catalog {
  const box = cube(16);
  const alpha: SiteDef = {
    id: 101,
    name: 'Alpha 現場',
    description: '試験の現場',
    pois: ALPHA_POIS,
    datasets: [
      { key: 'D5', id: 5, name: 'plain', box, cloud: d1Shape({ name: 'plain', encoding: 'DEFAULT' }) },
      { key: 'D2', id: 2, name: 'green', box, transform: translate(40), cloud: d1Shape({ name: 'green', color: GREEN_8 }) },
      { key: 'D1', id: 1, name: 'red', title: '赤の棟', box, cloud: d1Shape({ name: 'red' }) },
      { key: 'D4', id: 4, name: 'noref', referenceSystemId: null, box, cloud: d1Shape({ name: 'noref' }) },
      { key: 'D3', id: 3, name: 'e57', pointCloudType: 'E57', box, cloud: d1Shape({ name: 'e57' }) },
    ],
  };
  const beta: SiteDef = { id: 102, name: 'Beta 倉庫', datasets: [{ key: 'D7', id: 7, name: 'blue', box, cloud: d1Shape({ name: 'blue', color: BLUE_16 }) }] };
  const visibility: SiteDef = {
    id: 103,
    name: 'Visibility 棟',
    datasets: [
      {
        key: 'D8',
        id: 8,
        name: 'vis',
        box,
        cloud: lazy(() => new MaterializedCloud({
          name: 'vis',
          box,
          seed: 'vis',
          rgbMax: ANY_MAX,
          nodes: [
            { name: 'r', count: 1000, color: YELLOW_16, visibility: VISIBILITY_FULL },
            { name: 'r0', count: 1000, color: MAGENTA_16, visibility: VISIBILITY_NONE },
            { name: 'r1', count: 1000, color: (i) => (i < 500 ? YELLOW_16 : MAGENTA_16), visibility: VISIBILITY_PARTIAL, hidden: (i) => i >= 500 },
          ],
        })),
      },
      {
        key: 'D9',
        id: 9,
        name: 'novis',
        box,
        cloud: lazy(() => new MaterializedCloud({ name: 'novis', box, seed: 'novis', rgbMax: CYAN_16, nodes: [{ name: 'r', count: 1000, color: CYAN_16 }] })),
      },
    ],
  };
  const proxy: SiteDef = {
    id: 104,
    name: 'Proxy 棟',
    datasets: [{ key: 'D10', id: 10, name: 'proxy', box, cloud: lazy(() => new MaterializedCloud({ name: 'proxy', box, seed: 'proxy', rgbMax: RED_16, nodes: rootAndChildren(RED_16, 1000), proxies: ['r0'] })) }],
  };
  const deep: SiteDef = {
    id: 106,
    name: 'Deep 棟',
    datasets: [{ key: 'D11', id: 11, name: 'deep', box, cloud: lazy(() => new MaterializedCloud({ name: 'deep', box, seed: 'deep', rgbMax: RED_16, nodes: completeTree(4, RED_16, 100) })) }],
  };
  // D14 と D12 は同じ種で点の配置をそろえる。
  const near: SiteDef = { id: 108, name: 'Near 基準', datasets: [{ key: 'D14', id: 14, name: 'near', box, cloud: d1Shape({ name: 'near', seed: 'near-far' }) }] };
  const far: SiteDef = { id: 105, name: '遠方 Far', datasets: [{ key: 'D12', id: 12, name: 'far', box, transform: translate(1_000_000), cloud: d1Shape({ name: 'far', seed: 'near-far' }) }] };
  const largeBox = cube(1000);
  const large: SiteDef = {
    id: 107,
    name: 'Large 敷地',
    datasets: [{ key: 'D13', id: 13, name: 'large', box: largeBox, cloud: lazy(() => new MaterializedCloud({ name: 'large', box: largeBox, seed: 'large', rgbMax: RED_16, nodes: rootAndChildren(RED_16, 5000) })) }],
  };
  return [far, visibility, alpha, large, beta, deep, proxy, near];
}

/** 計測の見本の既知の点(データセット座標)。サイト座標はこれに MEASURE_SHIFT を足した位置。 */
export const MEASURE_POINTS = {
  A: [2, 2, 1],
  B: [12, 2, 1],
  C: [12, 10, 1],
  D: [2, 10, 1],
  E: [7, 6, 6],
} as const satisfies Record<string, Vec3>;
export const MEASURE_SHIFT = [1000, 2000, 50] as const;

/** 計測の見本のカタログ: 既知の 5 点だけを持つデータセット 1 つ(平行移動つき)。距離 AB 10 m、面積 ABCD 80 m²、角 ABC 90°、高さ AE 5 m。 */
export function measureCatalog(): Catalog {
  const box = cube(16);
  const points = Object.values(MEASURE_POINTS);
  return [
    {
      id: 109,
      name: 'Measure 棟',
      geoRef: MEASURE_GEO_ROWS,
      datasets: [
        {
          key: 'M1',
          id: 61,
          name: 'measure',
          box,
          transform: translate(MEASURE_SHIFT[0], MEASURE_SHIFT[1], MEASURE_SHIFT[2]),
          cloud: lazy(() => new MaterializedCloud({ name: 'measure', box, seed: 'measure', rgbMax: RED_16, nodes: [{ name: 'r', count: points.length, color: RED_16, position: (i) => points[i]! }] })),
        },
      ],
    },
  ];
}

/**
 * S-K の目印(総合試験仕様 §2.4・§2.4.1)の色を選ぶときに避ける色(8 ビット)。クロップの箱の辺とホバーの黄・軸の赤・緑・青・角の四角の白と縁(機能設計 §9.5)は
 * 各チャネル ±16 の内、背景(ライト #fff・ダーク #0d1117)は ±32 の内を避ける。偽 IVION は製品のコードを読まないので値を写す(確かめが製品の定数と突き合わせる)。
 */
const SK_AVOID: readonly { readonly rgb: readonly [number, number, number]; readonly margin: number }[] = [
  ...([[242, 201, 76], [255, 77, 77], [77, 214, 77], [77, 139, 255], [255, 255, 255], [51, 51, 51]] as const).map((rgb) => ({ rgb, margin: 16 })),
  ...([[255, 255, 255], [13, 17, 23]] as const).map((rgb) => ({ rgb, margin: 32 })),
];

/** S-K の目印 1 つ。中心はサイト座標(= データセット座標。変換は単位行列)、色は 8 ビット。 */
export interface SkMarker {
  readonly center: Vec3;
  readonly rgb: readonly [number, number, number];
}

/** S-K の目印の一辺(m)と、1 つに詰める点の格子(10 × 10 × 10 = 1,000 点)。 */
export const SK_MARKER_SIZE = 0.2;
const SK_LATTICE = 10;

/**
 * S-K の目印 243 個: x・y が 0〜16 m、z が 0〜4 m の 2 m 間隔の格子点(x が最も速く変わる順)。色は各チャネル 32 の倍数(0〜224)の組から
 * SK_AVOID を除き、1 つおきに取った先頭 243 色(どの 2 色も、どれかのチャネルが 32 以上違う)。
 */
export function skMarkers(): SkMarker[] {
  const colors: [number, number, number][] = [];
  for (let r = 0; r < 256; r += 32)
    for (let g = 0; g < 256; g += 32)
      for (let b = 0; b < 256; b += 32) {
        const near = SK_AVOID.some((a) => Math.abs(a.rgb[0] - r) <= a.margin && Math.abs(a.rgb[1] - g) <= a.margin && Math.abs(a.rgb[2] - b) <= a.margin);
        if (!near) colors.push([r, g, b]);
      }
  const picked = colors.filter((_, i) => i % 2 === 0);
  const out: SkMarker[] = [];
  for (let z = 0; z <= 4; z += 2) for (let y = 0; y <= 16; y += 2) for (let x = 0; x <= 16; x += 2) out.push({ center: [x, y, z], rgb: picked[out.length]! });
  return out;
}

/** S-K の K1: 目印ごとに一辺 0.2 m の立方体の格子に 1,000 点を詰めた 1 ノードの点群。データの箱は点を置いた範囲。 */
function skDataset(): DatasetDef {
  const markers = skMarkers();
  const half = SK_MARKER_SIZE / 2;
  const box: Box = { min: [-half, -half, -half], max: [16 + half, 16 + half, 4 + half] };
  const per = SK_LATTICE ** 3;
  const step = SK_MARKER_SIZE / (SK_LATTICE - 1);
  const position = (i: number): Vec3 => {
    const c = markers[Math.floor(i / per)]!.center;
    const k = i % per;
    return [c[0] - half + (k % SK_LATTICE) * step, c[1] - half + (Math.floor(k / SK_LATTICE) % SK_LATTICE) * step, c[2] - half + Math.floor(k / SK_LATTICE ** 2) * step];
  };
  const color = (i: number): Rgb => {
    const [r, g, b] = markers[Math.floor(i / per)]!.rgb;
    return [r * 256, g * 256, b * 256];
  };
  return { key: 'K1', id: 61, name: 'sk-markers', box, cloud: lazy(() => new MaterializedCloud({ name: 'sk-markers', box, seed: 'sk', rgbMax: ANY_MAX, nodes: [{ name: 'r', count: markers.length * per, color, position }] })) };
}

/** 3,000,000 点 / 段 4 までの木(proxy あり)。ST-26 のため octree.bin の見かけを 1 GiB 超にする。 */
function saCloud(name: string, box: Box, color: Rgb): () => Cloud {
  return lazy(() => new ProceduralCloud({ name, box, seed: name, points: 3_000_000, maxLevel: 4, step: 3, color, rgbMax: ANY_MAX, minOctreeBytes: 1.1 * 2 ** 30, cornerMarkers: true }));
}

/** 原点から 1,000 km の位置の格子模様の平面(サイト座標)を、データセットの変換の逆で置く。 */
function latticeDataset(key: string, id: number, name: string, color: Rgb, transform: SiteTransform): DatasetDef {
  const toLocal = (sx: number, sy: number, sz: number): Vec3 => {
    const dx = sx - transform.tx;
    const dy = sy - transform.ty;
    const dz = sz - transform.tz;
    return [transform.r11 * dx + transform.r21 * dy + transform.r31 * dz, transform.r12 * dx + transform.r22 * dy + transform.r32 * dz, transform.r13 * dx + transform.r23 * dy + transform.r33 * dz];
  };
  const side = 200;
  const pitch = 0.5;
  const points: Vec3[] = [];
  for (let x = 0; x < side; x++) for (let y = 0; y < side; y++) if ((Math.floor(x / 10) + Math.floor(y / 10)) % 2 === 0) points.push(toLocal(1_000_000 + x * pitch, y * pitch, 0));
  const min = [0, 1, 2].map((a) => Math.min(...points.map((p) => p[a]!)) - 1) as unknown as Vec3;
  const max = [0, 1, 2].map((a) => Math.max(...points.map((p) => p[a]!)) + 1) as unknown as Vec3;
  const box: Box = { min, max };
  return { key, id, name, box, transform, cloud: lazy(() => new MaterializedCloud({ name, box, seed: name, rgbMax: color, nodes: [{ name: 'r', count: points.length, color, position: (i) => points[i]! }] })) };
}

/** 総合試験のカタログ(仕様 §2.4)。 */
export function systemCatalog(): Catalog {
  const at = (x: number): Box => ({ min: [x, 0, 0], max: [x + 50, 50, 50] });
  const siteA: SiteDef = {
    id: 201,
    name: 'S-A',
    datasets: [
      { key: 'D1', id: 21, name: 'sa-red', box: at(0), cloud: saCloud('sa-red', at(0), RED_16) },
      { key: 'D2', id: 22, name: 'sa-green', box: at(100), cloud: saCloud('sa-green', at(100), GREEN_16) },
      { key: 'D3', id: 23, name: 'sa-blue', box: at(200), cloud: saCloud('sa-blue', at(200), BLUE_16) },
    ],
  };
  const bBox = at(400);
  const siteB: SiteDef = { id: 202, name: 'S-B', datasets: [{ key: 'D4', id: 24, name: 'sb-yellow', box: bBox, cloud: lazy(() => new ProceduralCloud({ name: 'sb-yellow', box: bBox, seed: 'sb', points: 1_000_000, maxLevel: 4, color: YELLOW_16, rgbMax: YELLOW_16 })) }] };
  const siteC: SiteDef = {
    id: 203,
    name: 'S-C',
    datasets: [latticeDataset('D5', 25, 'sc-orange', ORANGE_16, rotateZ(30, 1_000_000, 10, 0)), latticeDataset('D6', 26, 'sc-lightblue', LIGHT_BLUE_16, rotateZ(-45, 999_950, -20, 0))],
  };
  const box = cube(16);
  const siteV: SiteDef = {
    id: 204,
    name: 'S-V',
    datasets: [
      { key: 'V1', id: 31, name: 'v1', box, cloud: lazy(() => new MaterializedCloud({ name: 'v1', box, seed: 'v1', rgbMax: RED_16, nodes: rootAndChildren(RED_16, 1000) })) },
      {
        key: 'V2',
        id: 32,
        name: 'v2',
        box,
        cloud: lazy(() => new MaterializedCloud({ name: 'v2', box, seed: 'v2', rgbMax: GREEN_16, nodes: rootAndChildren(GREEN_16, 1000).map((n) => ({ ...n, visibility: VISIBILITY_FULL })) })),
      },
      {
        key: 'V3',
        id: 33,
        name: 'v3',
        box,
        cloud: lazy(() => new MaterializedCloud({
          name: 'v3',
          box,
          seed: 'v3',
          rgbMax: ANY_MAX,
          nodes: [
            { name: 'r', count: 1000, color: BLUE_16, visibility: VISIBILITY_FULL },
            { name: 'r0', count: 1000, color: (i) => (i % 2 === 0 ? BLUE_16 : MAGENTA_16), visibility: VISIBILITY_PARTIAL, hidden: (i) => i % 2 !== 0 },
            { name: 'r1', count: 1000, color: MAGENTA_16, visibility: VISIBILITY_NONE },
            { name: 'r10', count: 1000, color: BLUE_16, visibility: VISIBILITY_FULL },
          ],
        })),
      },
    ],
  };
  const siteX: SiteDef = {
    id: 205,
    name: 'S-X',
    datasets: [
      { key: 'X1', id: 41, name: 'x1', pointCloudType: 'E57', box, cloud: d1Shape({ name: 'x1' }) },
      { key: 'X2', id: 42, name: 'x2', referenceSystemId: null, box, cloud: d1Shape({ name: 'x2' }) },
      { key: 'X3', id: 43, name: 'x3', box, cloud: d1Shape({ name: 'x3', encoding: 'DEFAULT' }) },
      { key: 'X4', id: 44, name: 'x4', box, cloud: d1Shape({ name: 'x4', omitAttribute: 'rgb' }) },
      { key: 'X5', id: 45, name: 'x5', box, cloud: d1Shape({ name: 'x5', omitAttribute: 'position' }) },
      { key: 'X6', id: 46, name: 'x6', box, cloud: d1Shape({ name: 'x6' }) },
    ],
  };
  const largeBox = cube(4000);
  const siteL: SiteDef = { id: 206, name: 'S-L', datasets: [{ key: 'L1', id: 51, name: 'l1', box: largeBox, cloud: lazy(() => new ProceduralCloud({ name: 'l1', box: largeBox, seed: 'l1', points: 200_000_000, maxLevel: 6, color: RED_16, rgbMax: RED_16 })) }] };
  const siteK: SiteDef = { id: 207, name: 'S-K', datasets: [skDataset()] };
  return [siteX, siteL, siteA, siteV, siteB, siteC, siteK];
}

const toTransform = (m: Matrix12): SiteTransform => ({ r11: m[0], r12: m[1], r13: m[2], tx: m[3], r21: m[4], r22: m[5], r23: m[6], ty: m[7], r31: m[8], r32: m[9], r33: m[10], tz: m[11] });

/** 体積が既知の形の 1 データセット(詳細設計 §11.13)。点群は最初の要求の時点で作る。 */
function shapeDataset(key: string, id: number, scene: ShapeScene, place: Placement = IDENTITY): DatasetDef {
  const placed = place === IDENTITY ? scene : placeScene(scene, place);
  const made = lazy(() => shapeCloud(placed, place, { proxies: ['r0', 'r4', 'r12'] }).cloud);
  // datasets の bounding_box は実データに沿う箱(作る前に要るので、点から求める)。
  let lo = [Infinity, Infinity, Infinity];
  let hi = [-Infinity, -Infinity, -Infinity];
  const m = place.matrix;
  for (let i = 0; i < placed.points.length; i += 3) {
    const dx = placed.points[i]! - m[3];
    const dy = placed.points[i + 1]! - m[7];
    const dz = placed.points[i + 2]! - m[11];
    const d = [m[0] * dx + m[4] * dy + m[8] * dz, m[1] * dx + m[5] * dy + m[9] * dz, m[2] * dx + m[6] * dy + m[10] * dz];
    lo = lo.map((v, a) => Math.min(v, d[a]!));
    hi = hi.map((v, a) => Math.max(v, d[a]!));
  }
  return { key, id, name: scene.key, box: { min: lo as unknown as Vec3, max: hi as unknown as Vec3 }, transform: toTransform(place.matrix), cloud: made };
}

/** 体積の計測の試験のカタログ(要件 §4.5 の形)。サイトの頂点はサイト座標で shapes.ts の各場面の polygon にある。 */
export function volumeCatalog(): Catalog {
  return [
    { id: 301, name: 'Volume 箱', datasets: [shapeDataset('VB', 61, boxScene(0))] },
    { id: 302, name: 'Volume 傾き', datasets: [shapeDataset('VB30', 62, boxScene(30))] },
    { id: 303, name: 'Volume 円錐', datasets: [shapeDataset('VC', 63, coneScene(1))] },
    { id: 304, name: 'Volume 穴', datasets: [shapeDataset('VP', 64, coneScene(-1))] },
    { id: 305, name: 'Volume 屋根', datasets: [shapeDataset('VR', 65, roofScene())] },
    { id: 306, name: 'Volume 非表示', datasets: [shapeDataset('VJ', 66, junkScene())] },
    { id: 307, name: 'Volume 遠方', datasets: [shapeDataset('VF', 67, boxScene(30), FAR_PLACEMENT)] },
  ];
}

/** 密なデータセットの定義(denseSite)。 */
export interface DenseDatasetDef {
  readonly key: string;
  readonly id: number;
  readonly name: string;
  readonly box: Box;
  readonly color: Rgb;
  readonly points: number;
}

/**
 * 段の浅い密なサイト(段 1 までの 9 ノードに点を均等に置く)。全体表示や寄った視点で上限に迫る点数を選ばせ、
 * 点の上限の効き目を見る(FT-62・ST-28)。既存のカタログの一覧を変えないよう、FakeIvion の extraSites で足す。
 */
export function denseSite(o: { readonly id: number; readonly name: string; readonly datasets: readonly DenseDatasetDef[] }): SiteDef {
  return {
    id: o.id,
    name: o.name,
    datasets: o.datasets.map((d) => ({ key: d.key, id: d.id, name: d.name, box: d.box, cloud: lazy(() => new ProceduralCloud({ name: d.name, box: d.box, seed: d.name, points: d.points, maxLevel: 1, color: d.color, rgbMax: d.color })) })),
  };
}

/** 赤・緑・青(16 ビット)。denseSite の色に使う。 */
export const DENSE_COLORS = { red: RED_16, green: GREEN_16, blue: BLUE_16 } as const;
