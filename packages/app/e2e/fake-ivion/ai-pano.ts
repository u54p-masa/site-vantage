// AI のラベル付けの見本のサイト(詳細設計 §15.11)。点群と同じ色の物を描いた正距円筒の .nvr と、画像の一覧の位置と向きを持つ。
// 場面(データセット座標。サイト座標は AI_SHIFT を足した位置): パノラマの中心 AI_CAMERA から +x へ 3 m の壁(灰)に、物(緑)の四角を描く。
// 正距円筒は、画素の中心の方向を向き(局所 → サイト)で回し、中心から場面へ光線を飛ばした色で描く。点群の色も同じ色なので、
// 偽の推論の部品が緑を物として返すと、写しの幾何が合っていれば物の点だけにラベルが付く(実際の推論なしで幾何を確かめる)。
// 偽 IVION は製品のコードを読み込まないので、正距円筒の式(src/shared/pano-geometry.ts の equirectDirection と rotateByQuat)と
// .nvr の配置(src/main/ai/nvr.ts。BE の core の NvrArchive と同じ)はここに写す。
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as jpegEncoder from '@jsquash/jpeg/encode.js';
import { type DatasetDef, type SiteDef, translate } from './catalog.ts';
import { MaterializedCloud, type Rgb, type Vec3 } from './cloud.ts';

/**
 * 画像の一覧の行に足す位置と向き。kke の実物の images の行(2026-11-04)と同じ名前と形: scs_location は [x, y, z](サイト座標のカメラの中心)、
 * scs_orientation は [w, x, y, z](サイト座標の局所 → サイトの回転)。
 */
export interface PanoPose {
  readonly scs_location: readonly [number, number, number];
  readonly scs_orientation: readonly [number, number, number, number];
  /** 撮影位置の真下の床(本物の images の行の項目。パノラマの印を床に置く)。 */
  readonly scs_floor_location?: readonly [number, number, number];
}

/** サイトに置くパノラマ写真 1 枚(SiteDef の panoramas。無いサイトは偽 IVION の既定の 2 枚ずつ)。 */
export interface PanoDef {
  readonly datasetKey: string;
  /** pano/<number>.nvr。 */
  readonly number: number;
  readonly bytes: Buffer;
  readonly pose: PanoPose;
}

export const AI_SITE_ID = 120;
export const AI_SITE_NAME = 'AI 棟';
export const AI_DATASET_ID = 71;
/** データセット → サイトの平行移動。 */
export const AI_SHIFT: Vec3 = [100, 200, 10];
/** パノラマの中心(データセット座標)。 */
export const AI_CAMERA: Vec3 = [5, 5, 1.5];
/** 向き: z 軸まわりに 40°(局所 → サイト)。 */
const YAW_DEG = 40;

/** 色(8 ビット)。物の色はラベルの色の並び(src/renderer/ai/label-colors.ts)のどれとも離した緑にする。 */
export const AI_COLORS = { wall: [128, 128, 128], object: [40, 190, 70], background: [40, 40, 72] } as const satisfies Record<string, Rgb>;

const WALL_X = 8;
const WALL = { y: [3, 7], z: [0.5, 2.5] } as const;
/** 物の四角(壁の上。y・z の範囲)。 */
export const AI_OBJECT = { y: [4.6, 5.4], z: [1.1, 1.9] } as const;
const WALL_STEP = 0.015;
const OBJECT_STEP = 0.01;

/** 正距円筒の大きさとタイルの一辺(plate-pano.ts も使う)。 */
export const EQ_W = 4096;
export const EQ_H = 2048;
export const TILE = 512;

const inObject = (y: number, z: number): boolean => y >= AI_OBJECT.y[0] && y <= AI_OBJECT.y[1] && z >= AI_OBJECT.z[0] && z <= AI_OBJECT.z[1];

/** 点の並び(先に物、続けて物の外の壁)。 */
function scenePoints(): { readonly points: Vec3[]; readonly colors: Rgb[]; readonly objectCount: number } {
  const points: Vec3[] = [];
  const colors: Rgb[] = [];
  const steps = (lo: number, hi: number, step: number): number[] => Array.from({ length: Math.floor((hi - lo) / step + 1e-9) + 1 }, (_, i) => lo + i * step);
  const to16 = (c: Rgb): Rgb => [c[0] * 256, c[1] * 256, c[2] * 256];
  for (const y of steps(AI_OBJECT.y[0], AI_OBJECT.y[1], OBJECT_STEP)) for (const z of steps(AI_OBJECT.z[0], AI_OBJECT.z[1], OBJECT_STEP)) {
    points.push([WALL_X, y, z]);
    colors.push(to16(AI_COLORS.object));
  }
  const objectCount = points.length;
  for (const y of steps(WALL.y[0], WALL.y[1], WALL_STEP)) for (const z of steps(WALL.z[0], WALL.z[1], WALL_STEP)) {
    if (inObject(y, z)) continue;
    points.push([WALL_X, y, z]);
    colors.push(to16(AI_COLORS.wall));
  }
  return { points, colors, objectCount };
}

const SCENE = scenePoints();
/** 物の点の数(ラベルの点数の上限の目安)。 */
export const AI_OBJECT_POINTS = SCENE.objectCount;

const DEG = Math.PI / 180;
const QUAT: readonly [number, number, number, number] = [Math.cos((YAW_DEG / 2) * DEG), 0, 0, Math.sin((YAW_DEG / 2) * DEG)];

/** 四元数 [w, x, y, z] の回転を v に当てる(局所 → サイト)。 */
export function rotate(q: readonly [number, number, number, number], v: Vec3): Vec3 {
  const [w, qx, qy, qz] = q;
  const [vx, vy, vz] = v;
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  return [vx + w * tx + (qy * tz - qz * ty), vy + w * ty + (qz * tx - qx * tz), vz + w * tz + (qx * ty - qy * tx)];
}

/** 正距円筒の位置 → 単位方向(経度 = 180° − x / W × 360°、緯度 = 90° − y / H × 180°)。 */
export function equirectDirection(x: number, y: number): Vec3 {
  const lon = (180 - (x / EQ_W) * 360) * DEG;
  const lat = (90 - (y / EQ_H) * 180) * DEG;
  const c = Math.cos(lat);
  return [c * Math.cos(lon), c * Math.sin(lon), Math.sin(lat)];
}

/** 中心から方向 d(サイトとデータセットは平行移動だけなので同じ)へ光線を飛ばした色。 */
function shade(d: Vec3): Rgb {
  if (d[0] <= 1e-9) return AI_COLORS.background;
  const t = (WALL_X - AI_CAMERA[0]) / d[0];
  const y = AI_CAMERA[1] + t * d[1];
  const z = AI_CAMERA[2] + t * d[2];
  if (y < WALL.y[0] || y > WALL.y[1] || z < WALL.z[0] || z > WALL.z[1]) return AI_COLORS.background;
  return inObject(y, z) ? AI_COLORS.object : AI_COLORS.wall;
}

/** 4,096 × 2,048 の正距円筒(RGB)。 */
export function renderEquirect(): Uint8Array {
  const rgb = new Uint8Array(EQ_W * EQ_H * 3);
  for (let y = 0; y < EQ_H; y++) {
    for (let x = 0; x < EQ_W; x++) {
      const c = shade(rotate(QUAT, equirectDirection(x + 0.5, y + 0.5)));
      rgb.set(c, (y * EQ_W + x) * 3);
    }
  }
  return rgb;
}

let encoderReady: Promise<void> | null = null;

export function initEncoder(): Promise<void> {
  const wasm = resolve(dirname(fileURLToPath(import.meta.url)), '../../node_modules/@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm');
  encoderReady ??= (jpegEncoder.init as unknown as (m: WebAssembly.Module) => Promise<unknown>)(new WebAssembly.Module(readFileSync(wasm))).then(() => undefined);
  return encoderReady;
}

export async function encodeTile(src: Uint8Array, col: number, row: number): Promise<Uint8Array> {
  const data = new Uint8ClampedArray(TILE * TILE * 4);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const s = ((row * TILE + y) * EQ_W + col * TILE + x) * 3;
      const d = (y * TILE + x) * 4;
      data[d] = src[s]!;
      data[d + 1] = src[s + 1]!;
      data[d + 2] = src[s + 2]!;
      data[d + 3] = 255;
    }
  }
  return new Uint8Array(await jpegEncoder.default({ data, width: TILE, height: TILE, colorSpace: 'srgb' } as ImageData, { quality: 95, baseline: true }));
}

/** 横 width・縦 width / 2 の正距円筒 src(RGB)の、一辺 tile のタイル (col, row) を JPEG にする(段ごとの大きさの違う .nvr を作る。pano-map-site.ts)。 */
export async function encodeTileSized(src: Uint8Array, width: number, tile: number, col: number, row: number): Promise<Uint8Array> {
  const data = new Uint8ClampedArray(tile * tile * 4);
  for (let y = 0; y < tile; y++) {
    for (let x = 0; x < tile; x++) {
      const s = ((row * tile + y) * width + col * tile + x) * 3;
      const d = (y * tile + x) * 4;
      data[d] = src[s]!;
      data[d + 1] = src[s + 1]!;
      data[d + 2] = src[s + 2]!;
      data[d + 3] = 255;
    }
  }
  return new Uint8Array(await jpegEncoder.default({ data, width: tile, height: tile, colorSpace: 'srgb' } as ImageData, { quality: 95, baseline: true }));
}

/** エントリを並べて .nvr にする(NVR\x01・本体・サイズ表(big-endian)・フッタ 42(本体の SHA-256・件数・版・RVN))。 */
export function packNvr(entries: readonly Uint8Array[]): Buffer {
  const table = Buffer.alloc(entries.length * 4);
  const hash = createHash('sha256');
  entries.forEach((e, i) => {
    table.writeUInt32BE(e.byteLength, i * 4);
    hash.update(e);
  });
  const footer = Buffer.alloc(42);
  hash.digest().copy(footer, 0);
  footer.writeUInt32BE(entries.length, 32);
  footer.set([0, 1, 0], 36);
  footer.set([0x52, 0x56, 0x4e], 39);
  return Buffer.concat([Buffer.from([0x4e, 0x56, 0x52, 0x01]), ...entries, table, footer]);
}

/** 正距円筒の型(160 エントリ)の .nvr。段 0 を 512 px のタイル 8 × 4(横 4,096)にし、他の段と深度は中身の無い 1 バイトにする(段 0 で足りるので読まれない)。 */
export async function aiPanoNvr(): Promise<Buffer> {
  await initEncoder();
  const image = renderEquirect();
  const entries: Uint8Array[] = [];
  for (let m = 0; m < 32; m++) entries.push(await encodeTile(image, m % 8, Math.floor(m / 8)));
  while (entries.length < 160) entries.push(new Uint8Array([0]));
  return packNvr(entries);
}

/** パノラマの位置と向き(サイト座標)。 */
export const AI_POSE: PanoPose = {
  scs_location: [AI_CAMERA[0] + AI_SHIFT[0], AI_CAMERA[1] + AI_SHIFT[1], AI_CAMERA[2] + AI_SHIFT[2]],
  scs_orientation: [QUAT[0], QUAT[1], QUAT[2], QUAT[3]],
};

/** 見本のサイト(FakeIvion の extraSites に渡す)。.nvr を作るので非同期。 */
export async function aiLabelSite(): Promise<SiteDef> {
  const box = { min: [0, 0, 0] as Vec3, max: [10, 10, 10] as Vec3 };
  let cloud: MaterializedCloud | null = null;
  const dataset: DatasetDef = {
    key: 'AI1',
    id: AI_DATASET_ID,
    name: 'ai-wall',
    box,
    transform: translate(AI_SHIFT[0], AI_SHIFT[1], AI_SHIFT[2]),
    cloud: () =>
      (cloud ??= new MaterializedCloud({
        name: 'ai-wall',
        box,
        seed: 'ai-wall',
        rgbMax: [65280, 65280, 65280],
        nodes: [{ name: 'r', count: SCENE.points.length, color: (i) => SCENE.colors[i]!, position: (i) => SCENE.points[i]! }],
      })),
  };
  return { id: AI_SITE_ID, name: AI_SITE_NAME, datasets: [dataset], panoramas: [{ datasetKey: 'AI1', number: 1, bytes: await aiPanoNvr(), pose: AI_POSE }] };
}
