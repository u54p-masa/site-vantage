// パノラマの表示と 2D フロアマップの見本のサイト(詳細設計 §21.7)。12 m × 8 m × 3 m の部屋(データセット座標)の 4 面の壁を別の色で塗り、
// 床を灰にした点群と、同じ部屋を撮った 3 枚の正距円筒の .nvr、本物の PNG のグリッドマップと置き方の .yaml、階 2 つの site_model を持つ。
// 壁の色: +x(x = 12)赤・−x(x = 0)緑・+y(y = 8)青・−y(y = 0)黄。天井は無い(上は背景の色)。パノラマごとに撮影の向き(z 軸まわりの yaw)を変え、
// 写真の向きの当て方が合っていれば、どのパノラマでも +x を向くと画面の中央が赤になる。偽 IVION は製品のコードを読み込まないので、式は ai-pano.ts のものを使う。
import { deflateSync } from 'node:zlib';
import { type DatasetDef, type SiteDef, type TiledMapDef, translate } from './catalog.ts';
import { EQ_H, EQ_W, type PanoDef, encodeTile, encodeTileSized, equirectDirection, initEncoder, packNvr, rotate } from './ai-pano.ts';
import { MaterializedCloud, type Rgb, type Vec3 } from './cloud.ts';

export const MAP_SITE_ID = 140;
export const MAP_SITE_NAME = '地図棟';
export const MAP_DATASET_ID = 81;
/** データセット → サイトの平行移動。 */
export const MAP_SHIFT: Vec3 = [50, 60, 0];
/** 部屋の大きさ(m)。 */
export const ROOM = { x: 12, y: 8, z: 3 } as const;
/** 壁と床と背景の色(8 ビット)。 */
export const MAP_COLORS = { px: [220, 40, 40], nx: [40, 200, 60], py: [40, 80, 220], ny: [230, 210, 40], floor: [128, 128, 128], background: [30, 30, 40], partition: [200, 120, 220] } as const satisfies Record<string, Rgb>;

/** パノラマの撮影位置(データセット座標)と撮影の向き(度)。 */
export const MAP_PANOS: readonly { readonly number: number; readonly camera: Vec3; readonly yawDeg: number }[] = [
  { number: 1, camera: [3, 4, 1.5], yawDeg: 0 },
  { number: 2, camera: [6, 4, 1.5], yawDeg: 30 },
  { number: 3, camera: [9, 4, 1.5], yawDeg: -45 },
];

/** グリッドマップ: 0.05 m / 画素、データセット座標の [−1, 13] × [−1, 9]。 */
export const MAP_GRID = { resolution: 0.05, origin: [-1, -1, 0] as const, width: 280, height: 200 } as const;

const DEG = Math.PI / 180;
const quatOf = (yawDeg: number): readonly [number, number, number, number] => [Math.cos((yawDeg / 2) * DEG), 0, 0, Math.sin((yawDeg / 2) * DEG)];

/** 中心 c(データセット座標)から方向 d へ飛ばした光線が最初に当たる面の色(見本の spec が画面の色の期待に使う)。 */
export function shade(c: Vec3, d: Vec3): Rgb {
  let best = Infinity;
  let color: Rgb = MAP_COLORS.background;
  const hit = (t: number, rgb: Rgb, inside: (p: Vec3) => boolean): void => {
    if (!(t > 1e-9) || t >= best) return;
    const p: Vec3 = [c[0] + t * d[0], c[1] + t * d[1], c[2] + t * d[2]];
    if (!inside(p)) return;
    best = t;
    color = rgb;
  };
  const inWallX = (p: Vec3): boolean => p[1] >= 0 && p[1] <= ROOM.y && p[2] >= 0 && p[2] <= ROOM.z;
  const inWallY = (p: Vec3): boolean => p[0] >= 0 && p[0] <= ROOM.x && p[2] >= 0 && p[2] <= ROOM.z;
  if (d[0] !== 0) {
    hit((ROOM.x - c[0]) / d[0], MAP_COLORS.px, inWallX);
    hit((0 - c[0]) / d[0], MAP_COLORS.nx, inWallX);
  }
  if (d[1] !== 0) {
    hit((ROOM.y - c[1]) / d[1], MAP_COLORS.py, inWallY);
    hit((0 - c[1]) / d[1], MAP_COLORS.ny, inWallY);
  }
  if (d[2] !== 0) hit((0 - c[2]) / d[2], MAP_COLORS.floor, (p) => p[0] >= 0 && p[0] <= ROOM.x && p[1] >= 0 && p[1] <= ROOM.y);
  return color;
}

/** 4,096 × 2,048 の正距円筒(RGB。パノラマの局所の向き)。 */
function renderPano(camera: Vec3, yawDeg: number): Uint8Array {
  const q = quatOf(yawDeg);
  const rgb = new Uint8Array(EQ_W * EQ_H * 3);
  for (let y = 0; y < EQ_H; y++) {
    for (let x = 0; x < EQ_W; x++) rgb.set(shade(camera, rotate(q, equirectDirection(x + 0.5, y + 0.5))), (y * EQ_W + x) * 3);
  }
  return rgb;
}

/** 正距円筒 src(横 EQ_W)を 1 / k に縮める(k × k の画素の平均)。 */
function shrink(src: Uint8Array, k: number): Uint8Array {
  const w = EQ_W / k;
  const h = EQ_H / k;
  const out = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      for (let c = 0; c < 3; c++) {
        let sum = 0;
        for (let dy = 0; dy < k; dy++) for (let dx = 0; dx < k; dx++) sum += src[((y * k + dy) * EQ_W + x * k + dx) * 3 + c]!;
        out[(y * w + x) * 3 + c] = Math.round(sum / (k * k));
      }
  return out;
}

/** 奥行きの段の正距円筒の大きさ(kke の実物と同じ 1,024 × 512、128 px のタイル 8 × 4。機能設計 §20.5.12)。 */
export const DEPTH_W = 1024;
export const DEPTH_H = 512;

/**
 * 撮影位置 c(データセット座標)から向き d の、部屋の面(壁・床・天井 z = ROOM.z)と仕切り(x = partitionX の全面)までの最も近い距離(m)。
 */
export function roomDistance(c: Vec3, d: Vec3, partitionX?: number): number {
  let best = Infinity;
  const hit = (t: number): void => {
    if (t > 1e-6 && t < best) best = t;
  };
  for (const [axis, lo, hi] of [[0, 0, ROOM.x], [1, 0, ROOM.y], [2, 0, ROOM.z]] as const) {
    if (d[axis] !== 0) {
      hit((lo - c[axis]) / d[axis]);
      hit((hi - c[axis]) / d[axis]);
    }
  }
  if (partitionX !== undefined && d[0] !== 0) hit((partitionX - c[0]) / d[0]);
  return best;
}

/** 奥行きの段のタイル k(8 × 4 の並び)の PNG(8 bit の RGB。距離の mm を R + 256 × G。kke の実物と同じ形)。 */
function depthTile(camera: Vec3, yawDeg: number, k: number, partitionX?: number): Buffer {
  const q = quatOf(yawDeg);
  const tw = DEPTH_W / 8;
  const ox = (k % 8) * tw;
  const oy = Math.floor(k / 8) * tw;
  const scale = EQ_W / DEPTH_W;
  return rgbPng(tw, tw, (i, j) => {
    const dir = rotate(q, equirectDirection((ox + i + 0.5) * scale, (oy + j + 0.5) * scale));
    const mm = Math.min(65535, Math.round(roomDistance(camera, dir, partitionX) * 1000));
    return [mm & 0xff, mm >> 8, 0];
  });
}

/**
 * 正距円筒の型の .nvr。エントリ 128〜159 に奥行きの段を置く。写真は既定で段 0 だけ中身を持つ(ai-pano.ts と同じ。段 0 が横 4,096)。
 * levels が真なら kke の実物と同じ段の形にする: 段 0〜2 を一辺 128・256・512 px のタイル 8 × 4(横 1,024・2,048・4,096)、段 3 は段 2 と同じタイル(詳細設計 §43.8)。
 * levels が 'doubling' なら、段 0〜3 を一辺 64・128・256・512 px のタイル 8 × 4(横 512〜4,096)にする。段ごとにタイルが 2 倍になる形で、
 * core のマスクの書き出しが読める(詳細設計 §73.11)。
 */
async function panoNvr(camera: Vec3, yawDeg: number, partitionX?: number, levels: boolean | 'doubling' = false): Promise<Buffer> {
  await initEncoder();
  const image = renderPano(camera, yawDeg);
  const entries: Uint8Array[] = [];
  if (levels === 'doubling') {
    for (const k of [8, 4, 2, 1]) {
      const src = k === 1 ? image : shrink(image, k);
      for (let m = 0; m < 32; m++) entries.push(await encodeTileSized(src, EQ_W / k, 512 / k, m % 8, Math.floor(m / 8)));
    }
  } else if (!levels) {
    for (let m = 0; m < 32; m++) entries.push(await encodeTile(image, m % 8, Math.floor(m / 8)));
    while (entries.length < 128) entries.push(new Uint8Array([0]));
  } else {
    for (const k of [4, 2, 1]) {
      const src = k === 1 ? image : shrink(image, k);
      for (let m = 0; m < 32; m++) entries.push(await encodeTileSized(src, EQ_W / k, 512 / k, m % 8, Math.floor(m / 8)));
    }
    entries.push(...entries.slice(64, 96));
  }
  for (let k = 0; k < 32; k++) entries.push(depthTile(camera, yawDeg, k, partitionX));
  return packNvr(entries);
}

/**
 * 部屋の点(壁と床。横の間隔 step m)。wall は壁の点の縦の並び(既定は z = 0 から step おき)と色(既定は面ごとの MAP_COLORS)を替える
 * (重なりの整理の見本の 2 つ目の点群。overlapRoomCloud)。
 */
function roomPoints(step: number, partitionX?: number, wall: { readonly zStep?: number; readonly zStart?: number; readonly color?: Rgb } = {}): { readonly points: Vec3[]; readonly colors: Rgb[] } {
  const points: Vec3[] = [];
  const colors: Rgb[] = [];
  const to16 = (c: Rgb): Rgb => [c[0] * 256, c[1] * 256, c[2] * 256];
  const range = (hi: number, by = step): number[] => Array.from({ length: Math.floor(hi / by + 1e-9) + 1 }, (_, i) => i * by);
  const zStart = wall.zStart ?? 0;
  const zs = range(ROOM.z - zStart, wall.zStep ?? step).map((z) => z + zStart);
  const paint = (c: Rgb): Rgb => to16(wall.color ?? c);
  for (const a of range(ROOM.y)) for (const z of zs) {
    points.push([ROOM.x, a, z], [0, a, z]);
    colors.push(paint(MAP_COLORS.px), paint(MAP_COLORS.nx));
  }
  for (const a of range(ROOM.x)) for (const z of zs) {
    points.push([a, ROOM.y, z], [a, 0, z]);
    colors.push(paint(MAP_COLORS.py), paint(MAP_COLORS.ny));
  }
  for (const x of range(ROOM.x)) for (const y of range(ROOM.y)) {
    points.push([x, y, 0]);
    colors.push(to16(MAP_COLORS.floor));
  }
  // 仕切り(x = partitionX の全面。印の遮蔽の見本。機能設計 §20.5.12)。
  if (partitionX !== undefined) for (const a of range(ROOM.y)) for (const z of range(ROOM.z)) {
    points.push([partitionX, a, z]);
    colors.push(to16(MAP_COLORS.partition));
  }
  return { points, colors };
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes: Buffer): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.byteLength, 0);
  head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

/** RGB の PNG(色の型 2。pixel は [r, g, b])。 */
export function rgbPng(width: number, height: number, pixel: (i: number, j: number) => readonly [number, number, number]): Buffer {
  const stride = width * 3 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let j = 0; j < height; j++) {
    raw[j * stride] = 0;
    for (let i = 0; i < width; i++) raw.set(pixel(i, j), j * stride + 1 + i * 3);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** RGBA の PNG(pixel は [r, g, b, a])。 */
export function rgbaPng(width: number, height: number, pixel: (i: number, j: number) => readonly [number, number, number, number]): Buffer {
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let j = 0; j < height; j++) {
    raw[j * stride] = 0;
    for (let i = 0; i < width; i++) raw.set(pixel(i, j), j * stride + 1 + i * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** カラーの地図(1F だけ): 根の中心は部屋の中心、根の一辺 16 m、256 px のタイル、深さ 2 の満ちた四分木(21 ノード)。 */
export const MAP_TILED = { id: 1501, floorId: 14001, bundle: 'bundle_0f0e0d0c-map-room', file: 'maps/building_1/maps-1.nvr', sizeM: 16, tilePx: 256, depth: 2, quadtree: 'fffff', yawDeg: 0 } as const;
/** カラーの地図の床の色(部屋の中)。 */
export const MAP_TILE_FLOOR: readonly [number, number, number] = [200, 180, 150];

/** 部屋の中を床の色、壁の 0.15 m を壁の色、外を透明にしたタイル(データセット座標で決める)。 */
function tiledPixel(x: number, y: number): readonly [number, number, number, number] {
  const w = 0.15;
  if (x < -w || x > ROOM.x + w || y < -w || y > ROOM.y + w) return [0, 0, 0, 0];
  if (Math.abs(x - ROOM.x) <= w) return [...MAP_COLORS.px, 255];
  if (Math.abs(x) <= w) return [...MAP_COLORS.nx, 255];
  if (Math.abs(y - ROOM.y) <= w) return [...MAP_COLORS.py, 255];
  if (Math.abs(y) <= w) return [...MAP_COLORS.ny, 255];
  return [...MAP_TILE_FLOOR, 255];
}

/** カラーの地図の .nvr(エントリ k は幅優先の順のノード k のタイル)。 */
function tiledNvr(): Buffer {
  const t = MAP_TILED;
  const cx = MAP_SHIFT[0] + ROOM.x / 2;
  const cy = MAP_SHIFT[1] + ROOM.y / 2;
  const nodes: { level: number; col: number; row: number }[] = [{ level: 0, col: 0, row: 0 }];
  for (let k = 0; k < nodes.length; k++) {
    const n = nodes[k]!;
    if (n.level >= t.depth) continue;
    for (let s = 0; s < 4; s++) nodes.push({ level: n.level + 1, col: n.col * 2 + (s % 2), row: n.row * 2 + Math.floor(s / 2) });
  }
  const entries = nodes.map((n) => {
    const side = t.sizeM / 2 ** n.level;
    const x0 = cx - t.sizeM / 2 + n.col * side;
    const y0 = cy + t.sizeM / 2 - n.row * side;
    const px = side / t.tilePx;
    return rgbaPng(t.tilePx, t.tilePx, (i, j) => tiledPixel(x0 + (i + 0.5) * px - MAP_SHIFT[0], y0 - (j + 0.5) * px - MAP_SHIFT[1]));
  });
  return packNvr(entries);
}

/** 8 ビットの濃淡の PNG。 */
export function grayPng(width: number, height: number, pixel: (i: number, j: number) => number): Buffer {
  const raw = Buffer.alloc((width + 1) * height);
  for (let j = 0; j < height; j++) {
    raw[j * (width + 1)] = 0;
    for (let i = 0; i < width; i++) raw[j * (width + 1) + 1 + i] = pixel(i, j);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** 壁を黒、部屋の中を白、外を灰にしたグリッドマップ(画素 (i, j) の中心のデータセット座標で決める)。 */
function gridmapPng(): Buffer {
  const { resolution: r, origin, width, height } = MAP_GRID;
  return grayPng(width, height, (i, j) => {
    const x = origin[0] + (i + 0.5) * r;
    const y = origin[1] + (height - j - 0.5) * r;
    const nearWall = (Math.abs(x) < 0.1 || Math.abs(x - ROOM.x) < 0.1) && y > -0.1 && y < ROOM.y + 0.1 ? true : (Math.abs(y) < 0.1 || Math.abs(y - ROOM.y) < 0.1) && x > -0.1 && x < ROOM.x + 0.1;
    if (nearWall) return 0;
    return x > 0 && x < ROOM.x && y > 0 && y < ROOM.y ? 255 : 205;
  });
}

/** 撮影位置(サイト座標)。 */
export const mapPanoSite = (number: number): Vec3 => {
  const p = MAP_PANOS.find((x) => x.number === number)!;
  return [p.camera[0] + MAP_SHIFT[0], p.camera[1] + MAP_SHIFT[1], p.camera[2] + MAP_SHIFT[2]];
};

/** site_model の本文(階 2 つ。1F が部屋を含む)。setSiteModel で置く。 */
export function mapSiteModel(): unknown {
  const corners = [
    [MAP_SHIFT[0], MAP_SHIFT[1]],
    [MAP_SHIFT[0] + ROOM.x, MAP_SHIFT[1]],
    [MAP_SHIFT[0] + ROOM.x, MAP_SHIFT[1] + ROOM.y],
    [MAP_SHIFT[0], MAP_SHIFT[1] + ROOM.y],
  ];
  return [{ id: 1401, name: 'Building', children: [{ id: 14001, name: '1F', scs_z_min: MAP_SHIFT[2] - 0.5, scs_z_max: MAP_SHIFT[2] + 3.5, scs_polygon: corners }, { id: 14002, name: '2F', scs_z_min: MAP_SHIFT[2] + 3.5, scs_z_max: MAP_SHIFT[2] + 7, scs_polygon: corners }] }];
}

/** 重なりの整理の見本の 2 つ目の点群のデータセットの名前(詳細設計 §74.6)。 */
export const OVERLAP_ROOM_NAME = 'map-room-b';
/**
 * 2 つ目の点群の壁の点の縦の並び(m)と色。1 つ目(0.1 m おき)より粗いので、壁の四角柱 1 本の点は 1 つ目が 31、2 つ目が 10 で、1 つ目が勝つ。
 * 1 つ目の点と同じ所に重ねないよう 0.05 m 上から並べ、どの壁も白で塗る(E2E は白の画素の数で、負けの点が描かれないことを見る)。
 */
export const OVERLAP_ROOM_WALL = { zStep: 0.3, zStart: 0.05, color: [255, 255, 255] } as const satisfies { readonly zStep: number; readonly zStart: number; readonly color: Rgb };

/**
 * 重なりの整理の見本の 2 つ目の点群(同じ部屋。横は 0.1 m おき、壁の縦は OVERLAP_ROOM_WALL。データセット座標)。
 * 床は 1 つ目と同じ点で、四角柱 1 本に 1 点ずつなので 3 点に届かず、勝ちが無い。
 */
export function overlapRoomCloud(): MaterializedCloud {
  const box = { min: [0, 0, 0] as Vec3, max: [ROOM.x, ROOM.y, ROOM.z] as Vec3 };
  const scene = roomPoints(0.1, undefined, OVERLAP_ROOM_WALL);
  return new MaterializedCloud({
    name: OVERLAP_ROOM_NAME,
    box,
    seed: OVERLAP_ROOM_NAME,
    rgbMax: [65280, 65280, 65280],
    nodes: [{ name: 'r', count: scene.points.length, color: (i) => scene.colors[i]!, position: (i) => scene.points[i]! }],
  });
}

/** 見本のサイト(FakeIvion の extraSites に渡す)。.nvr を作るので非同期。levels が真なら .nvr の写真の段を kke と同じ形に、'doubling' なら段ごとに 2 倍の形にする(panoNvr)。 */
/** shift はサイト座標へのずらし(既定 MAP_SHIFT)。原点から遠いサイト(本物の kke のように数万 m)の再現に使う(機能設計 §58.6)。点群・パノラマ・カラーの地図の中心をずらす(site_model は mapSiteModel のまま)。 */
export async function panoMapSite(opts: { readonly partitionX?: number; readonly levels?: boolean | 'doubling'; readonly shift?: Vec3 } = {}): Promise<SiteDef> {
  const shift = opts.shift ?? MAP_SHIFT;
  const box = { min: [0, 0, 0] as Vec3, max: [ROOM.x, ROOM.y, ROOM.z] as Vec3 };
  const scene = roomPoints(0.1, opts.partitionX);
  let cloud: MaterializedCloud | null = null;
  const yaml = `image: map.2cm.png\nresolution: ${MAP_GRID.resolution}\norigin: [${MAP_GRID.origin.join(', ')}]\nnegate: 0\noccupied_thresh: 0.65\nfree_thresh: 0.196\n`;
  const dataset: DatasetDef = {
    key: 'MAP1',
    id: MAP_DATASET_ID,
    name: 'map-room',
    box,
    transform: translate(shift[0], shift[1], shift[2]),
    gridmapImage: { png: gridmapPng(), yaml },
    cloud: () =>
      (cloud ??= new MaterializedCloud({
        name: 'map-room',
        box,
        seed: 'map-room',
        rgbMax: [65280, 65280, 65280],
        nodes: [{ name: 'r', count: scene.points.length, color: (i) => scene.colors[i]!, position: (i) => scene.points[i]! }],
      })),
  };
  const panoramas: PanoDef[] = [];
  for (const p of MAP_PANOS) {
    const q = quatOf(p.yawDeg);
    const site: Vec3 = [p.camera[0] + shift[0], p.camera[1] + shift[1], p.camera[2] + shift[2]];
    panoramas.push({ datasetKey: 'MAP1', number: p.number, bytes: await panoNvr(p.camera, p.yawDeg, opts.partitionX, opts.levels ?? false), pose: { scs_location: [site[0], site[1], site[2]], scs_orientation: [q[0], q[1], q[2], q[3]], scs_floor_location: [site[0], site[1], shift[2]] } });
  }
  const tiled: TiledMapDef = { ...MAP_TILED, nvr: tiledNvr(), center: [shift[0] + ROOM.x / 2, shift[1] + ROOM.y / 2, shift[2]] };
  return { id: MAP_SITE_ID, name: MAP_SITE_NAME, datasets: [dataset], panoramas, tiledMaps: [tiled] };
}
