// マスクの適用の合成データ(詳細設計 §5.7)。makeMaskNvr・sceneDepth・makeMaskPotree・makeMaskBundle・makeMaskProject。
// 方向の式・光線の交差は本体の projection.ts・geometry.ts を使わず、ここで素朴に書く(本体と同じ誤りを共有して往復の試験が通るのを避けるため)。
// 画像タイルは sharp で本物の jpeg・webp にする。sharp は makeMaskNvr を呼んだ時に初めて読み込む
// (synth/index.ts を読むだけの試験に sharp を載せない。UT-W75 が sharp の読み込みを数えるため)。
import { encode } from 'fast-png';
import { makeBundle, type SynthBundle, type SynthDatasetSpec, type SynthPanoramaSpec } from './bundle.ts';
import { makeDepthPng, packSynthNvr, type SynthNvrFormat } from './nvr.ts';
import type { MakePlyOptions } from './ply.ts';
import type { SynthZipEntry } from './zip.ts';
import { makePotree, type SynthAttributeName, type SynthPoint, type SynthPotree, type SynthTreeNode } from './potree.ts';

export type MaskVec3 = readonly [number, number, number];
export type MaskRgb = readonly [number, number, number];

/** 型ごとの画像・深度のエントリ数(本体の layout.ts を使わない)。 */
const IMAGE_COUNT = { equirect: 128, cubemap: 192 } as const;
const ENTRY_COUNT = { equirect: 160, cubemap: 240 } as const;
/** 段 0 のタイルの既定の大きさ(正距円筒 8 px 角で最上段 W = 512、キューブ 8 × 4 で最上段の面 N = 128)。 */
export const MASK_BASE_TILE = { equirect: [8, 8], cubemap: [8, 4] } as const;
/** 深度タイルの既定の大きさ(正距円筒 8 × 8 で深度 64 × 32 = 最上段との比 8、キューブ 16 × 8 で面 32 = 比 4)。 */
export const MASK_DEPTH_TILE = { equirect: [8, 8], cubemap: [16, 8] } as const;

/** k の位置(段・面・行・列)。深度は段が null。正距円筒は面が null。 */
export interface MaskSlot {
  readonly depth: boolean;
  readonly level: number | null;
  readonly face: number | null;
  readonly row: number;
  readonly col: number;
}

/** 本体の layout.ts を使わずに k から位置を求める(詳細設計 §2.3 の表)。 */
export function maskSlotOf(format: SynthNvrFormat, k: number): MaskSlot {
  const imageCount = IMAGE_COUNT[format];
  const depth = k >= imageCount;
  if (format === 'equirect') {
    const m = depth ? k - imageCount : k % 32;
    return { depth, level: depth ? null : Math.floor(k / 32), face: null, row: Math.floor(m / 8), col: m % 8 };
  }
  const m = depth ? k - imageCount : k % 48;
  const i = m % 8;
  return { depth, level: depth ? null : Math.floor(k / 48), face: Math.floor(m / 8), row: Math.floor(i / 2), col: i % 2 };
}

/** 番号の色(面と段と行と列から決まる色。タイルごとに違う)。 */
export function tileColor(format: SynthNvrFormat, k: number): MaskRgb {
  const s = maskSlotOf(format, k);
  const level = s.level ?? 0;
  if (format === 'equirect') return [40 + level * 50, 20 + s.row * 55, 10 + s.col * 30];
  const face = s.face ?? 0;
  return [40 + level * 50, 20 + face * 40 + s.row * 8, 10 + s.col * 100 + s.row * 30];
}

// ---- 方向(本体を使わない素朴な式。機能設計 §3.9) ----

const DEG = Math.PI / 180;

/** 正距円筒の位置 → 単位方向(経度 = 180° − x / W × 360°、緯度 = 90° − y / H × 180°)。 */
export function naiveEquirectDirection(width: number, height: number, x: number, y: number): MaskVec3 {
  const lon = (180 - (x / width) * 360) * DEG;
  const lat = (90 - (y / height) * 180) * DEG;
  return [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)];
}

/** キューブの面の位置 → 単位方向(面 0 前 +x・1 後 −x・2 左 +y・3 右 −y・4 上 +z・5 下 −z)。 */
export function naiveCubeDirection(size: number, face: number, a: number, b: number): MaskVec3 {
  const u = (2 * a) / size - 1;
  const v = (2 * b) / size - 1;
  const table: Record<number, MaskVec3> = {
    0: [1, -u, -v],
    1: [-1, u, -v],
    2: [u, 1, -v],
    3: [-u, -1, -v],
    4: [v, -u, 1],
    5: [-v, -u, -1],
  };
  const d = table[face] as MaskVec3;
  const n = Math.hypot(...d);
  return [d[0] / n, d[1] / n, d[2] / n];
}

// ---- 深度(sceneDepth) ----

/** cam_head の局所座標に置く物。plane は軸に垂直な平面(axis = value)、box は軸に沿った箱。 */
export type SceneObject =
  | { readonly type: 'plane'; readonly axis: 'x' | 'y' | 'z'; readonly value: number }
  | { readonly type: 'box'; readonly min: MaskVec3; readonly max: MaskVec3 };

/** 原点から単位方向 d の光線が物に当たる距離(当たらなければ null)。箱の中からは出口の距離。 */
export function rayDistance(scene: readonly SceneObject[], d: MaskVec3): number | null {
  let best: number | null = null;
  for (const o of scene) {
    let t: number | null = null;
    if (o.type === 'plane') {
      const axis = o.axis === 'x' ? 0 : o.axis === 'y' ? 1 : 2;
      const c = d[axis] as number;
      if (c !== 0 && o.value / c > 0) t = o.value / c;
    } else {
      let near = -Infinity;
      let far = Infinity;
      for (let i = 0; i < 3; i++) {
        const c = d[i] as number;
        const lo = o.min[i] as number;
        const hi = o.max[i] as number;
        if (c === 0) {
          if (lo > 0 || hi < 0) {
            near = Infinity;
            break;
          }
          continue;
        }
        const t1 = lo / c;
        const t2 = hi / c;
        near = Math.max(near, Math.min(t1, t2));
        far = Math.min(far, Math.max(t1, t2));
      }
      if (near <= far && far > 0) t = near > 0 ? near : far;
    }
    if (t !== null && (best === null || t < best)) best = t;
  }
  return best;
}

export interface SceneDepthOptions {
  readonly format: SynthNvrFormat;
  /** 既定は空(どこも深度 0 = 距離なし)。 */
  readonly scene?: readonly SceneObject[];
  /** 深度タイルの大きさ(既定は MASK_DEPTH_TILE。最上段との比は正距円筒 8・キューブ 4)。 */
  readonly depthTile?: readonly [number, number];
  /** k の深度タイルだけ大きさを変える(大きさの食い違いの変種。中身は 0)。 */
  readonly tileSize?: (k: number) => readonly [number, number] | undefined;
  /** 方向がこの領域なら深度 0 にする(深度 0 の領域の変種)。 */
  readonly zeroWhere?: (d: MaskVec3) => boolean;
  /** インデックスカラーで書く(値の種類が 256 以下のタイルだけ。true は全タイル)。 */
  readonly indexed?: boolean | ((k: number) => boolean);
}

export interface SceneDepth {
  readonly format: SynthNvrFormat;
  /** 深度の画像の大きさ(正距円筒は W × H、キューブは面の一辺を両方に)。 */
  readonly width: number;
  readonly height: number;
  readonly tileWidth: number;
  readonly tileHeight: number;
  /** 深度タイル k の png。 */
  tile(k: number): Buffer;
  /** 深度タイル k の値(mm。行優先)。 */
  values(k: number): Uint32Array;
}

/** 2 × 2 などの小さな png をインデックスカラーで作る(ビット深度 1・2・4・8。パレットの要素が 4 なら tRNS を書く)。 */
export function makeIndexedPng(
  indices: readonly number[],
  palette: readonly (readonly number[])[],
  options: { readonly width?: number; readonly height?: number; readonly bitDepth?: 1 | 2 | 4 | 8 } = {},
): Buffer {
  const width = options.width ?? 2;
  const height = options.height ?? 2;
  const bitDepth = options.bitDepth ?? 8;
  const rowBytes = Math.ceil((width * bitDepth) / 8);
  const data = new Uint8Array(rowBytes * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = indices[y * width + x] ?? 0;
      const bit = x * bitDepth;
      const at = y * rowBytes + Math.floor(bit / 8);
      data[at] = (data[at] ?? 0) | (index << (8 - bitDepth - (bit % 8)));
    }
  }
  return Buffer.from(encode({ width, height, data, depth: bitDepth, channels: 1, palette: palette.map((c) => [...c]) }));
}

/** mm の値を png にする(indexed で値が 256 種以下ならインデックスカラー)。 */
function depthPng(values: Uint32Array, width: number, height: number, indexed: boolean): Buffer {
  if (indexed) {
    const distinct = [...new Set(values)];
    if (distinct.length <= 256) {
      const palette = distinct.map((v) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff]);
      const lookup = new Map(distinct.map((v, i) => [v, i]));
      return makeIndexedPng([...values].map((v) => lookup.get(v) ?? 0), palette, { width, height, bitDepth: 8 });
    }
  }
  return makeDepthPng([...values], { width, height });
}

/**
 * cam_head の局所座標に置いた平面と箱から、深度タイルの画素ごとに視線の向きの距離(mm)を光線で求めて png にする。
 * 画素の方向は深度の画像(キューブは面)の上の画素の中心から求める。当たらない画素は 0。
 */
export function sceneDepth(options: SceneDepthOptions): SceneDepth {
  const { format } = options;
  const scene = options.scene ?? [];
  const [tileWidth, tileHeight] = options.depthTile ?? MASK_DEPTH_TILE[format];
  const width = (format === 'equirect' ? 8 : 2) * tileWidth;
  const height = format === 'equirect' ? 4 * tileHeight : width;
  const cache = new Map<number, Uint32Array>();
  const values = (k: number): Uint32Array => {
    const cached = cache.get(k);
    if (cached !== undefined) return cached;
    const slot = maskSlotOf(format, k);
    const override = options.tileSize?.(k);
    const [tw, th] = override ?? [tileWidth, tileHeight];
    const out = new Uint32Array(tw * th);
    if (override === undefined) {
      for (let j = 0; j < th; j++) {
        for (let i = 0; i < tw; i++) {
          const x = slot.col * tw + i + 0.5;
          const y = slot.row * th + j + 0.5;
          const d = format === 'equirect' ? naiveEquirectDirection(width, height, x, y) : naiveCubeDirection(width, slot.face ?? 0, x, y);
          if (options.zeroWhere?.(d)) continue;
          const t = rayDistance(scene, d);
          out[j * tw + i] = t === null ? 0 : Math.min(0xffffff, Math.round(t * 1000));
        }
      }
    }
    cache.set(k, out);
    return out;
  };
  return {
    format,
    width,
    height,
    tileWidth,
    tileHeight,
    values,
    tile(k) {
      const [tw, th] = options.tileSize?.(k) ?? [tileWidth, tileHeight];
      const indexed = typeof options.indexed === 'function' ? options.indexed(k) : options.indexed === true;
      return depthPng(values(k), tw, th, indexed);
    },
  };
}

// ---- nvr(makeMaskNvr) ----

export type MaskTileContent = 'index' | 'solid' | 'grid';

export interface MakeMaskNvrOptions {
  readonly format: SynthNvrFormat;
  /** 画像タイルの形式(既定 jpeg)。 */
  readonly imageFormat?: 'jpeg' | 'webp';
  /** jpeg のプログレッシブ(既定 false)。 */
  readonly progressive?: boolean;
  /** jpeg の色の間引き(既定 4:2:0)。 */
  readonly chromaSubsampling?: '4:2:0' | '4:4:4';
  /** タイルの中身: index は番号の色(tileColor)、solid は solidColor の単色、grid は 1 画素ごとの白黒の格子(既定 index)。 */
  readonly content?: MaskTileContent;
  readonly solidColor?: MaskRgb;
  /** k の画像タイルだけ大きさを変える(段の大きさの食い違いの変種)。 */
  readonly tileSize?: (k: number) => readonly [number, number] | undefined;
  /** 深度(既定は空の sceneDepth = 全部 0)。 */
  readonly depth?: SceneDepth;
  /** k のエントリを差し替える(壊れた画像タイル・png のタイルなど)。 */
  readonly entry?: (k: number) => Buffer | undefined;
  /** 版の 3 バイト(既定は正距円筒 00 00 01・キューブ 01 00 01)。 */
  readonly version?: Buffer;
}

export interface MaskNvr {
  readonly bytes: Buffer;
  readonly format: SynthNvrFormat;
  readonly entries: readonly Buffer[];
  readonly version: Buffer;
  readonly depth: SceneDepth;
  /** 画像タイル k の大きさ(差し替えたエントリは元の予定の大きさ)。 */
  tileSize(k: number): readonly [number, number];
  /** 画像タイル k を符号化する前の RGB の画素(幅 × 高さ × 3)。 */
  sourcePixels(k: number): Buffer;
}

/** 画像タイルの RGB の画素を作る。 */
function tilePixels(options: MakeMaskNvrOptions, k: number, width: number, height: number): Buffer {
  const content = options.content ?? 'index';
  const color = content === 'solid' ? (options.solidColor ?? [128, 64, 32]) : tileColor(options.format, k);
  const out = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 3;
      const c: MaskRgb = content === 'grid' ? ((x + y) % 2 === 0 ? [255, 255, 255] : [0, 0, 0]) : color;
      out[o] = c[0];
      out[o + 1] = c[1];
      out[o + 2] = c[2];
    }
  }
  return out;
}

/**
 * 小さな正距円筒・キューブの nvr で、画像タイルを sharp で本物の jpeg・webp に符号化したもの(詳細設計 §5.7)。
 * 大きさは最小にする(正距円筒は段 0 のタイル 8 px 角で最上段 W = 512、キューブは段 0 のタイル 8 × 4 で最上段の面 128)。
 */
export async function makeMaskNvr(options: MakeMaskNvrOptions): Promise<MaskNvr> {
  const { format } = options;
  const depth = options.depth ?? sceneDepth({ format });
  const version = options.version ?? (format === 'equirect' ? Buffer.from([0, 0, 1]) : Buffer.from([1, 0, 1]));
  const [baseW, baseH] = MASK_BASE_TILE[format];
  const sizeOf = (k: number): readonly [number, number] => {
    const override = options.tileSize?.(k);
    if (override !== undefined) return override;
    const scale = 2 ** (maskSlotOf(format, k).level ?? 0);
    return [baseW * scale, baseH * scale];
  };
  const { default: sharp } = await import('sharp');
  const entries: Buffer[] = [];
  for (let k = 0; k < ENTRY_COUNT[format]; k++) {
    const replaced = options.entry?.(k);
    if (replaced !== undefined) {
      entries.push(replaced);
      continue;
    }
    if (k >= IMAGE_COUNT[format]) {
      entries.push(depth.tile(k));
      continue;
    }
    const [w, h] = sizeOf(k);
    const image = sharp(tilePixels(options, k, w, h), { raw: { width: w, height: h, channels: 3 } });
    entries.push(
      options.imageFormat === 'webp'
        ? await image.webp({ quality: 90, lossless: false }).toBuffer()
        : await image
            .jpeg({ quality: 92, progressive: options.progressive ?? false, chromaSubsampling: options.chromaSubsampling ?? '4:2:0' })
            .toBuffer(),
    );
  }
  return {
    bytes: packSynthNvr(entries, version),
    format,
    entries,
    version,
    depth,
    tileSize: sizeOf,
    sourcePixels: (k) => {
      const [w, h] = sizeOf(k);
      return tilePixels(options, k, w, h);
    },
  };
}

// ---- 八分木(makeMaskPotree) ----

/** 点。position はデータセット座標(scale の倍数で丸めずに表せる値にする)、color は八分木に書く値(色の倍率を掛けた後)。 */
export interface MaskPoint {
  readonly position: MaskVec3;
  readonly color?: MaskRgb;
  readonly others?: Readonly<Record<string, Buffer>>;
}

export interface MaskBox {
  readonly min: MaskVec3;
  readonly max: MaskVec3;
}

export interface MakeMaskPotreeOptions {
  /** 点(子の番号のビットと箱の対応に従って、深さ depth のノードへ振り分ける。既定は MASK_GRID_POINTS)。 */
  readonly points?: readonly MaskPoint[];
  /** ノードを名指しで置く点(points の振り分けより優先。名指ししたノードの点はこれだけ)。 */
  readonly nodes?: Readonly<Record<string, readonly MaskPoint[]>>;
  /** 点が無くても置く実ノード(点 0)。祖先も点 0 で置く。 */
  readonly extraNodes?: readonly string[];
  /** 振り分けの深さ(既定 2 = 根・子 2 段の木の葉)。 */
  readonly depth?: 0 | 1 | 2;
  /** 既定は min (−5, −5, −5)・max (11, 11, 11)。null は boundingBox を書かない、'short' は min の数を 2 個にする。 */
  readonly boundingBox?: MaskBox | null | 'short';
  /** 既定 0.125。 */
  readonly scale?: number;
  /** 既定 (−5, −5, −5)。 */
  readonly offset?: MaskVec3;
  /** 既定 position・rgb。 */
  readonly attributes?: readonly SynthAttributeName[];
  /** rgb の max(既定 [255, 255, 255] = 色の倍率 1)。null は max を書かない。 */
  readonly rgbMax?: readonly number[] | null;
  /** octree.bin の上のノードの並び('reverse' は記録の順の逆)。 */
  readonly octreeOrder?: readonly string[] | 'reverse';
  /** 範囲が octree.bin を超えるノード(makePotree の outOfRange)。 */
  readonly outOfRange?: string;
}

export interface MaskPotree extends SynthPotree {
  readonly boundingBox: MaskBox;
  readonly scale: number;
  readonly offset: MaskVec3;
  /** ノードの箱(データセット座標。§2.4 の子の番号のビット: 2 が x・1 が y・0 が z の上半分)。 */
  nodeBox(name: string): MaskBox;
}

/** 既定の点: x・y・z ∈ {−4, 0, 4, 8} の 64 点。色は 8 ビットで (40 + 4i) を 3 成分に入れる(rgbMax に合わせて倍率を掛ける)。 */
export const MASK_GRID_POINTS: readonly MaskPoint[] = (() => {
  const values = [-4, 0, 4, 8];
  const out: MaskPoint[] = [];
  for (const x of values) for (const y of values) for (const z of values) out.push({ position: [x, y, z] });
  return out;
})();

/** 箱を子の番号で半分にする。 */
export function childBox(box: MaskBox, bit: number): MaskBox {
  const mid = [0, 1, 2].map((i) => ((box.min[i] as number) + (box.max[i] as number)) / 2);
  const upper = [(bit & 4) !== 0, (bit & 2) !== 0, (bit & 1) !== 0];
  const min = [0, 1, 2].map((i) => (upper[i] ? (mid[i] as number) : (box.min[i] as number))) as unknown as MaskVec3;
  const max = [0, 1, 2].map((i) => (upper[i] ? (box.max[i] as number) : (mid[i] as number))) as unknown as MaskVec3;
  return { min, max };
}

/**
 * 点をデータセット座標で指定して、boundingBox と根・子 2 段の木に配った八分木(詳細設計 §5.7)。
 * 点のあるノードの祖先は点 0 の実ノードとして置く。
 */
export function makeMaskPotree(options: MakeMaskPotreeOptions = {}): MaskPotree {
  const box: MaskBox =
    options.boundingBox === undefined || options.boundingBox === null || options.boundingBox === 'short'
      ? { min: [-5, -5, -5], max: [11, 11, 11] }
      : options.boundingBox;
  const scale = options.scale ?? 0.125;
  const offset = options.offset ?? [-5, -5, -5];
  const attributes = options.attributes ?? ['position', 'rgb'];
  const rgbMax = options.rgbMax === undefined ? [255, 255, 255] : options.rgbMax;
  const colorScale = rgbMax !== null && Math.max(...rgbMax) <= 255 ? 1 : 256;
  const depth = options.depth ?? 2;

  const nodeBox = (name: string): MaskBox => {
    let b = box;
    for (const c of name.slice(1)) b = childBox(b, Number(c));
    return b;
  };
  const nodeOf = (p: MaskVec3): string => {
    let name = 'r';
    let b = box;
    for (let level = 0; level < depth; level++) {
      const mid = [0, 1, 2].map((i) => ((b.min[i] as number) + (b.max[i] as number)) / 2);
      const bit = (p[0] >= (mid[0] as number) ? 4 : 0) | (p[1] >= (mid[1] as number) ? 2 : 0) | (p[2] >= (mid[2] as number) ? 1 : 0);
      name += String(bit);
      b = childBox(b, bit);
    }
    return name;
  };
  const toSynth = (p: MaskPoint, i: number): SynthPoint => {
    const position = [0, 1, 2].map((a) => Math.round(((p.position[a] as number) - (offset[a] as number)) / scale)) as unknown as [
      number,
      number,
      number,
    ];
    const c8 = 40 + ((i * 4) % 200);
    const color = p.color ?? ([c8 * colorScale, c8 * colorScale, c8 * colorScale] as const);
    const others: Record<string, Buffer> = { ...(p.others ?? {}) };
    for (const a of attributes) if (a !== 'position' && a !== 'rgb' && others[a] === undefined) others[a] = Buffer.from([i & 0xff, (i >> 8) & 0xff]);
    return { position, color, others };
  };

  const byNode = new Map<string, SynthPoint[]>();
  const named = options.nodes ?? {};
  if (options.nodes === undefined || options.points !== undefined) {
    (options.points ?? MASK_GRID_POINTS).forEach((p, i) => {
      const name = nodeOf(p.position);
      if (Object.hasOwn(named, name)) return;
      byNode.set(name, [...(byNode.get(name) ?? []), toSynth(p, i)]);
    });
  }
  for (const [name, points] of Object.entries(named)) byNode.set(name, points.map(toSynth));
  for (const name of options.extraNodes ?? []) if (!byNode.has(name)) byNode.set(name, []);
  // 祖先を足す。
  for (const name of [...byNode.keys()]) {
    for (let n = name.length - 1; n >= 1; n--) {
      const ancestor = name.slice(0, n);
      if (!byNode.has(ancestor)) byNode.set(ancestor, []);
    }
  }
  if (!byNode.has('r')) byNode.set('r', []);

  const build = (name: string): SynthTreeNode => {
    const children = [...byNode.keys()]
      .filter((n) => n.length === name.length + 1 && n.startsWith(name))
      .sort()
      .map(build);
    return { name, points: byNode.get(name) ?? [], ...(children.length > 0 ? { children } : {}) };
  };
  const tree = build('r');

  const bboxOption =
    options.boundingBox === null ? null : options.boundingBox === 'short' ? { min: [box.min[0], box.min[1]], max: [...box.max] } : { min: [...box.min], max: [...box.max] };
  let octreeOrder: readonly string[] | undefined;
  if (options.octreeOrder === 'reverse') {
    const order: string[] = [];
    const queue: SynthTreeNode[] = [tree];
    while (queue.length > 0) {
      const n = queue.shift() as SynthTreeNode;
      order.push(n.name);
      queue.push(...(n.children ?? []));
    }
    octreeOrder = order.reverse();
  } else {
    octreeOrder = options.octreeOrder;
  }
  const potree = makePotree({
    tree,
    attributes,
    scale: [scale, scale, scale],
    offset: [offset[0], offset[1], offset[2]],
    boundingBox: bboxOption,
    ...(rgbMax === null ? {} : { rgbMax }),
    ...(octreeOrder === undefined ? {} : { octreeOrder }),
    ...(options.outOfRange === undefined ? {} : { outOfRange: options.outOfRange }),
  });
  return { ...potree, node: potree.node, boundingBox: box, scale, offset, nodeBox };
}

// ---- bundle(makeMaskBundle) ----

/** site_transform の JSON(z 軸まわりの回転 deg と並進)。 */
export function rotationZTransform(deg: number, translation: MaskVec3 = [0, 0, 0]): Record<string, number> {
  const c = Math.round(Math.cos(deg * DEG) * 1e12) / 1e12;
  const s = Math.round(Math.sin(deg * DEG) * 1e12) / 1e12;
  return { r11: c, r12: -s, r13: 0, r21: s, r22: c, r23: 0, r31: 0, r32: 0, r33: 1, tx: translation[0], ty: translation[1], tz: translation[2] };
}

/** z 軸まわり deg 度の四元数 [w, x, y, z]。 */
export function quatZ(deg: number): readonly [number, number, number, number] {
  return [Math.cos((deg * DEG) / 2), 0, 0, Math.sin((deg * DEG) / 2)];
}

export interface MaskPanoramaSpec {
  /** 元の桁の文字列("00000")。 */
  readonly name: string;
  readonly position?: MaskVec3;
  readonly quaternion?: readonly [number, number, number, number];
  readonly hidden?: boolean;
  /** false は nvr を置かない。オブジェクトは makeMaskNvr の指定の上書き(format は データセットの型)。 */
  readonly nvr?: false | Partial<Omit<MakeMaskNvrOptions, 'format'>>;
  /** false なら info/<n>-info.json を置かない(info.list には載る)。 */
  readonly info?: boolean;
}

export interface MaskDatasetSpec {
  readonly folder: string;
  readonly format: SynthNvrFormat;
  readonly siteTransform: Readonly<Record<string, number>>;
  readonly panoramas: readonly MaskPanoramaSpec[];
  /** null は点群を置かない。 */
  readonly potree: MakeMaskPotreeOptions | null;
  /** null は PLY を置かない。 */
  readonly ply: MakePlyOptions | null;
  /** このデータセットのパノラマの深度の物(既定は MakeMaskBundleOptions.scene)。 */
  readonly scene?: readonly SceneObject[];
}

/** 合成 bundle K の既定のデータセット(test-unit/mask-plan.yml の冒頭)。 */
export function maskBundleKDatasets(): MaskDatasetSpec[] {
  return [
    {
      folder: 'd0',
      format: 'equirect',
      siteTransform: rotationZTransform(90, [10, 0, 0]),
      panoramas: [
        { name: '00000', position: [0, 0, 1.5], quaternion: [1, 0, 0, 0] },
        { name: '00001', position: [4, 0, 1.5], quaternion: quatZ(45) },
        { name: '00002', position: [0, 4, 1.5], quaternion: quatZ(90), hidden: true },
      ],
      potree: { rgbMax: [255, 255, 255] },
      ply: {},
    },
    {
      folder: 'd1',
      format: 'cubemap',
      siteTransform: rotationZTransform(180, [0, 10, 0]),
      panoramas: [
        { name: '00000', position: [0, 0, 1.5], quaternion: quatZ(-30) },
        { name: '00001', position: [4, 4, 1.5], quaternion: [1, 0, 0, 0] },
      ],
      potree: { rgbMax: [65535, 65535, 65535] },
      ply: null,
    },
  ];
}

export interface MakeMaskBundleOptions {
  /** 既定のデータセット(maskBundleKDatasets)を変える。 */
  readonly datasets?: (defaults: MaskDatasetSpec[]) => readonly MaskDatasetSpec[];
  /** 深度の物(既定は局所の平面 x = 50 と x = −50)。 */
  readonly scene?: readonly SceneObject[];
  readonly name?: string;
  readonly serial?: string;
  /** NVD の形で組む(datasets は 1 件。bundle_*.json・alignment.json・panorama_visibility.json を置かず、型は equirectangular。§2.34)。 */
  readonly nvd?: { readonly uuid: string; readonly extraEntries?: readonly SynthZipEntry[] };
}

export interface MaskBundle extends SynthBundle {
  readonly specs: readonly MaskDatasetSpec[];
  /** データセットのフォルダ名 → 八分木(無ければ null)。 */
  readonly potrees: ReadonlyMap<string, MaskPotree | null>;
  /** "<フォルダ>/<パノラマ>" → nvr。 */
  readonly maskNvrs: ReadonlyMap<string, MaskNvr>;
}

/** 既定の深度の物(どのパノラマからも横の遠くに壁があり、上下と横の残りは深度 0)。 */
export const MASK_DEFAULT_SCENE: readonly SceneObject[] = [
  { type: 'plane', axis: 'x', value: 50 },
  { type: 'plane', axis: 'x', value: -50 },
];

/**
 * 上の部品で、site_transform が回転を持つ 2 データセット、四元数が回転を持つパノラマ、PLY を組んだ bundle(合成 bundle K。詳細設計 §5.7)。
 * 変種(nvr の無いパノラマ・PLY の無いデータセットなど)は datasets で既定を変えて作る。
 */
export async function makeMaskBundle(options: MakeMaskBundleOptions = {}): Promise<MaskBundle> {
  const specs = options.datasets ? options.datasets(maskBundleKDatasets()) : maskBundleKDatasets();
  const potrees = new Map<string, MaskPotree | null>();
  const maskNvrs = new Map<string, MaskNvr>();
  const datasets: SynthDatasetSpec[] = [];
  for (const d of specs) {
    const scene = d.scene ?? options.scene ?? MASK_DEFAULT_SCENE;
    const depth = sceneDepth({ format: d.format, scene });
    const panoramas: SynthPanoramaSpec[] = [];
    for (const p of d.panoramas) {
      let nvr: Buffer | null = null;
      if (p.nvr !== false) {
        const made = await makeMaskNvr({ format: d.format, depth, ...(p.nvr ?? {}) });
        maskNvrs.set(`${d.folder}/${p.name}`, made);
        nvr = made.bytes;
      }
      panoramas.push({
        name: p.name,
        nvr,
        ...(p.position === undefined ? {} : { position: p.position }),
        ...(p.quaternion === undefined ? {} : { quaternion: p.quaternion }),
        ...(p.hidden === undefined ? {} : { hidden: p.hidden }),
        ...(p.info === undefined ? {} : { info: p.info }),
      });
    }
    const potree = d.potree === null ? null : makeMaskPotree(d.potree);
    potrees.set(d.folder, potree);
    datasets.push({
      folder: d.folder,
      panoramaFormat: options.nvd !== undefined ? 'equirectangular' : d.format === 'cubemap' ? 'cubemap' : null,
      siteTransform: options.nvd !== undefined ? 'absent' : d.siteTransform,
      panoramas,
      cloud: null,
      ply: d.ply,
      ...(options.nvd === undefined ? {} : { visibility: 'absent' as const, datasetUuid: options.nvd.uuid }),
      extraEntries: [
        ...(potree === null
          ? []
          : [
              { name: 'cloud/metadata.json', data: potree.metadataText },
              { name: 'cloud/hierarchy.bin', data: potree.hierarchy },
              { name: 'cloud/octree.bin', data: potree.octree },
            ]),
        ...(options.nvd?.extraEntries ?? []),
      ],
    });
  }
  const bundle = makeBundle({ type: 'M6', name: options.name ?? 'K', serial: options.serial ?? '777', datasets, ...(options.nvd === undefined ? {} : { bundleJson: 'absent' as const }) });
  return { ...bundle, specs, potrees, maskNvrs };
}

// ---- プロジェクト(makeMaskProject) ----

export interface MaskVolumeOptions {
  readonly name?: string;
  /**
   * 点群への処理。文字列は版 1 の形(blurColor は前の形。読み替えの試験用)で、makeMaskProject が版 2 で組むときは書き出し設定の値を写して
   * 版 2 の形にする(toV2Volume)。オブジェクトは版 2 の形をそのまま置く。
   */
  readonly pointCloud?: 'cut' | 'blur' | 'mosaic' | 'fill' | 'blurColor' | Readonly<Record<string, unknown>>;
  /** パノラマへの処理。文字列は版 1 の形(pointCloud と同じ扱い)、オブジェクトは版 2 の形。 */
  readonly panorama?: 'blur' | 'none' | Readonly<Record<string, unknown>>;
}

/** 柱 [x0, x1] × [y0, y1] z zBottom〜zTop の polygon のボリューム(既定は cut・blur、名前は id と同じ)。 */
export function prismVolume(
  id: string,
  x: readonly [number, number],
  y: readonly [number, number],
  z: readonly [number, number],
  options: MaskVolumeOptions = {},
): Record<string, unknown> {
  return {
    id,
    name: options.name ?? id,
    shape: { type: 'polygon', points: [[x[0], y[0]], [x[1], y[0]], [x[1], y[1]], [x[0], y[1]]] },
    zBottom: z[0],
    zTop: z[1],
    pointCloud: options.pointCloud ?? 'cut',
    panorama: options.panorama ?? 'blur',
  };
}

/** 多角形の底面のボリューム。 */
export function polygonVolume(
  id: string,
  points: readonly (readonly [number, number])[],
  z: readonly [number, number],
  options: MaskVolumeOptions = {},
): Record<string, unknown> {
  return {
    id,
    name: options.name ?? id,
    shape: { type: 'polygon', points },
    zBottom: z[0],
    zTop: z[1],
    pointCloud: options.pointCloud ?? 'cut',
    panorama: options.panorama ?? 'blur',
  };
}

/** 2D マスクの rect(緯度・経度は度)。 */
export function rectMask2d(
  id: string,
  target: { readonly dataset: string; readonly index: number },
  lat: readonly [number, number],
  lon: readonly [number, number],
): Record<string, unknown> {
  return { id, target, shape: { type: 'rect', latMin: lat[0], latMax: lat[1], lonMin: lon[0], lonMax: lon[1] } };
}

/** 2D マスクの polygon([lat, lon] の頂点)。 */
export function polygonMask2d(
  id: string,
  target: { readonly dataset: string; readonly index: number },
  points: readonly (readonly [number, number])[],
): Record<string, unknown> {
  return { id, target, shape: { type: 'polygon', points } };
}

/** 自己交差する底面(蝶ネクタイ)。 */
export const BOWTIE_POINTS: readonly (readonly [number, number])[] = [
  [0, 0],
  [1, 1],
  [1, 0],
  [0, 1],
];

/** 極を囲む 2D マスクの多角形([lat, lon])。 */
export const POLE_POINTS: readonly (readonly [number, number])[] = [
  [60, 0],
  [60, 120],
  [60, -120],
];

export interface MakeMaskProjectOptions {
  /** 形式の版(既定 3)。1 なら値をそのまま版 1、2 なら 2D マスクを処理なしのまま版 2 として組む(読み替えの試験用)。 */
  readonly version?: 1 | 2 | 3;
  /** 元 bundle の識別(fileName・size・serial)。 */
  readonly source: { readonly fileName: string; readonly size: number; readonly serial: string };
  readonly volumes?: readonly Record<string, unknown>[];
  readonly masks2d?: readonly Record<string, unknown>[];
  readonly export?: Readonly<Record<string, unknown>>;
}

/**
 * 版 1 の文字列の処理を持つボリュームを、書き出し設定 exportValue の値を写した版 2 の形にする(本体の読み替えを使わない素朴な写し)。
 * パノラマの blur は export.panorama の method(無ければ gaussian)と、書いてある strengthDeg・fillColor だけを写す(省いた値は本体が既定で埋める)。
 * 点群は同じ方式で、書いてある export.pointCloud.strengthCm と export.panorama.fillColor だけを写す。オブジェクトの処理はそのまま。
 */
export function toV2Volume(volume: Readonly<Record<string, unknown>>, exportValue: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  const panoramaExport = (exportValue['panorama'] ?? {}) as Record<string, unknown>;
  const cloudExport = (exportValue['pointCloud'] ?? {}) as Record<string, unknown>;
  const defined = (entries: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(entries).filter(([, v]) => v !== undefined));
  const out: Record<string, unknown> = { ...volume };
  if (typeof volume['panorama'] === 'string') {
    out['panorama'] = defined({
      method: volume['panorama'] === 'none' ? 'none' : (panoramaExport['method'] ?? 'gaussian'),
      strengthDeg: panoramaExport['strengthDeg'],
      fillColor: panoramaExport['fillColor'],
    });
  }
  if (typeof volume['pointCloud'] === 'string') {
    out['pointCloud'] = defined({ method: volume['pointCloud'], strengthCm: cloudExport['strengthCm'], fillColor: panoramaExport['fillColor'] });
  }
  return out;
}

/**
 * 処理を持たない 2D マスクに、書き出し設定 exportValue の値を写した版 3 の形にする(本体の読み替えを使わない素朴な写し。書いてある strengthDeg・fillColor だけを写す)。
 * panorama を持つマスクはそのまま。
 */
export function toV3Mask2d(mask: Readonly<Record<string, unknown>>, exportValue: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  if (mask['panorama'] !== undefined) return { ...mask };
  const panoramaExport = (exportValue['panorama'] ?? {}) as Record<string, unknown>;
  const panorama = Object.fromEntries(
    Object.entries({ method: panoramaExport['method'] ?? 'gaussian', strengthDeg: panoramaExport['strengthDeg'], fillColor: panoramaExport['fillColor'] }).filter(([, v]) => v !== undefined),
  );
  return { ...mask, panorama };
}

/**
 * プロジェクトファイルの値(ボリューム・2D マスク・設定)を組む。版 2・3 では文字列の処理のボリュームを toV2Volume で写し、
 * 版 3(既定)では処理を持たない 2D マスクを toV3Mask2d で写す。
 */
export function makeMaskProject(options: MakeMaskProjectOptions): Record<string, unknown> {
  const version = options.version ?? 3;
  const exportValue = { ...(options.export ?? {}) };
  const volumes = [...(options.volumes ?? [])];
  return {
    version,
    source: { ...options.source },
    volumes: version === 1 ? volumes : volumes.map((v) => toV2Volume(v, exportValue)),
    masks2d: version === 3 ? (options.masks2d ?? []).map((m) => toV3Mask2d(m, exportValue)) : [...(options.masks2d ?? [])],
    export: exportValue,
  };
}

/** プロジェクトファイルの書き方(2 字下げ・LF・末尾に改行 1 つ)の文字列。 */
export function maskProjectText(project: Record<string, unknown>): string {
  return `${JSON.stringify(project, null, 2)}\n`;
}

// ---- 書き出しの試験の「マスク一式」(test-unit/mask-export.yml の冒頭) ----

/**
 * 合成 bundle K に当てる「マスク一式」: V1(柱・cut・blur。d0 のパノラマ 0 の真下で d0 のデータセット座標 (0, 0, 0) の点を含む)・
 * V2(柱・fill・none。塗りつぶしの色を average にすると平均色で塗る。d1 のデータセット座標 (4, 4, 0)・(4, 4, 4) の色の違う 2 点を含む。平均色がどちらの点の色とも違う)・M1(2D 矩形。対象 d1 のパノラマ 1)。
 * サイト座標は d0 が (10 − y, x, z)、d1 が (−x, 10 − y, z)。
 */
export function maskSetK(): { readonly V1: Record<string, unknown>; readonly V2: Record<string, unknown>; readonly M1: Record<string, unknown> } {
  return {
    V1: prismVolume('V1', [9.5, 10.5], [-0.5, 0.5], [-0.5, 0.5], { name: '柱1', pointCloud: 'cut', panorama: 'blur' }),
    V2: prismVolume('V2', [-4.5, -3.5], [5.5, 6.5], [-0.5, 4.5], { name: '柱2', pointCloud: 'fill', panorama: 'none' }),
    M1: rectMask2d('M1', { dataset: 'd1', index: 1 }, [-10, 10], [-10, 10]),
  };
}

// ---- パノラマのマスクの試験(test-unit/mask-pano.yml の UT-251〜UT-265・UT-W75〜UT-W78) ----

/** 既定値で埋めたパノラマへの処理(PanoramaProcess と同じ形)。 */
export interface SynthPanoramaProcess {
  readonly method: 'gaussian' | 'mosaic' | 'fill' | 'none';
  readonly strengthDeg: number;
  readonly fillColor: string;
}

/** 既定値で埋めた点群への処理(CloudProcessValues と同じ形)。 */
export interface SynthCloudProcess {
  readonly method: 'cut' | 'blur' | 'mosaic' | 'fill';
  readonly strengthCm: number;
  readonly fillColor: string;
}

/** 計画が作るボリューム(PlannedVolume)と同じ形の値を、軸に沿った柱 [x0,x1] × [y0,y1] z z0〜z1 から素朴に組む。 */
export function plannedBoxVolume(
  id: string,
  x: readonly [number, number],
  y: readonly [number, number],
  z: readonly [number, number],
  processes: { readonly panorama?: SynthPanoramaProcess; readonly pointCloud?: SynthCloudProcess } = {},
): {
  readonly id: string;
  readonly name: string;
  readonly pointCloud: SynthCloudProcess;
  readonly panorama: SynthPanoramaProcess;
  readonly polygon: readonly (readonly [number, number])[];
  readonly zBottom: number;
  readonly zTop: number;
  readonly box: { readonly min: MaskVec3; readonly max: MaskVec3 };
  readonly sphere: { readonly center: MaskVec3; readonly radius: number };
} {
  const min: MaskVec3 = [x[0], y[0], z[0]];
  const max: MaskVec3 = [x[1], y[1], z[1]];
  const center: MaskVec3 = [(x[0] + x[1]) / 2, (y[0] + y[1]) / 2, (z[0] + z[1]) / 2];
  return {
    id,
    name: id,
    pointCloud: processes.pointCloud ?? { method: 'cut', strengthCm: 5, fillColor: '#808080' },
    panorama: processes.panorama ?? { method: 'gaussian', strengthDeg: 1.0, fillColor: '#808080' },
    polygon: [
      [x[0], y[0]],
      [x[1], y[0]],
      [x[1], y[1]],
      [x[0], y[1]],
    ],
    zBottom: z[0],
    zTop: z[1],
    box: { min, max },
    sphere: { center, radius: Math.hypot(max[0] - center[0], max[1] - center[1], max[2] - center[2]) },
  };
}

/** 計画が作る 2D 矩形(PlannedMask2d の rect)と同じ形の値。 */
export function plannedRectMask(
  id: string,
  lat: readonly [number, number],
  lon: readonly [number, number],
  panorama: MaskPanoProcess = { method: 'gaussian', strengthDeg: 1.0, fillColor: '#808080' },
): { readonly id: string; readonly type: 'rect'; readonly latMin: number; readonly latMax: number; readonly lonMin: number; readonly lonMax: number; readonly panorama: MaskPanoProcess } {
  return { id, type: 'rect', latMin: lat[0], latMax: lat[1], lonMin: lon[0], lonMax: lon[1], panorama };
}

/** 既定値で埋めたパノラマへの処理(PanoramaProcess と同じ形)。 */
export interface MaskPanoProcess {
  readonly method: 'gaussian' | 'mosaic' | 'fill' | 'none';
  readonly strengthDeg: number;
  readonly fillColor: string;
}

export interface MaskPanoJobOptions {
  readonly format?: SynthNvrFormat;
  readonly volumes?: readonly ReturnType<typeof plannedBoxVolume>[];
  readonly masks2d?: readonly ReturnType<typeof plannedRectMask>[];
  readonly method?: 'gaussian' | 'mosaic' | 'fill';
  /** 塗りつぶしの色(小文字の #rrggbb か average。既定 #808080)。 */
  readonly fillColor?: string;
  /** 既定は方式ごと(gaussian 1.0・mosaic 1.0・fill null)。 */
  readonly strengthDeg?: number | null;
  readonly marginPx?: number;
  readonly toleranceM?: number;
  readonly sitePosition?: MaskVec3;
  readonly siteQuaternion?: readonly [number, number, number, number];
  /**
   * 真ならボリュームのパノラマへの処理をそのまま使う。偽(既定)なら、ボリュームのパノラマへの処理を method・strengthDeg・fillColor で
   * 置き換える(全マスクを 1 つの処理で当てる試験のため。fill の強さは 1.0)。
   */
  readonly keepVolumeProcess?: boolean;
  /** 真なら 2D マスクのパノラマへの処理をそのまま使う。偽(既定)なら method・strengthDeg・fillColor で置き換える(fill の強さは 1.0)。 */
  readonly keepMaskProcess?: boolean;
}

/**
 * nvrMask の仕事の値(PanoMaskJob と同じ形)。既定は姿勢 (0,0,0)・[1,0,0,0]、gaussian 1.0°・marginPx 2・toleranceM 0.1。
 * 2D マスクは keepMaskProcess が偽なら method・strengthDeg・fillColor に置き換え、ボリュームは keepVolumeProcess が偽なら同じ値に置き換える。
 */
export function maskPanoJob(options: MaskPanoJobOptions = {}) {
  const method = options.method ?? 'gaussian';
  const strengthDeg = options.strengthDeg !== undefined ? options.strengthDeg : method === 'gaussian' ? 1.0 : method === 'mosaic' ? 1.0 : null;
  return {
    entry: 'd0/pano/00000.nvr',
    format: options.format ?? 'equirect',
    sitePosition: options.sitePosition ?? ([0, 0, 0] as MaskVec3),
    siteQuaternion: options.siteQuaternion ?? ([1, 0, 0, 0] as const),
    volumes: (options.volumes ?? []).map((v) =>
      options.keepVolumeProcess === true ? v : { ...v, panorama: { method, strengthDeg: strengthDeg ?? 1.0, fillColor: options.fillColor ?? '#808080' } },
    ),
    masks2d: (options.masks2d ?? []).map((m) =>
      options.keepMaskProcess === true ? m : { ...m, panorama: { method, strengthDeg: strengthDeg ?? 1.0, fillColor: options.fillColor ?? '#808080' } },
    ),
    settings: {
      panorama: { method, strengthDeg, fillColor: options.fillColor ?? '#808080' },
      pointCloud: { strengthCm: 5, fillColor: '#808080' },
      occlusion: { marginPx: options.marginPx ?? 2, toleranceM: options.toleranceM ?? 0.1 },
    },
  };
}

/** 原点から単位方向 d の光線が軸に沿った箱(境界を含む)に t ≥ 0 で当たるか(本体の rayEntry を使わない素朴な式)。 */
export function naiveRayHitsBox(d: MaskVec3, min: MaskVec3, max: MaskVec3, origin: MaskVec3 = [0, 0, 0]): boolean {
  let near = 0;
  let far = Infinity;
  for (let i = 0; i < 3; i++) {
    const c = d[i] as number;
    const lo = (min[i] as number) - (origin[i] as number);
    const hi = (max[i] as number) - (origin[i] as number);
    if (c === 0) {
      if (lo > 0 || hi < 0) return false;
      continue;
    }
    const t1 = lo / c;
    const t2 = hi / c;
    near = Math.max(near, Math.min(t1, t2));
    far = Math.min(far, Math.max(t1, t2));
  }
  return near <= far;
}

/** 正距円筒の段の外の画素を段の中へ引く(UT-214 の引き方。本体の projection.ts を使わない)。 */
export function naiveWrapEquirect(width: number, height: number, x: number, y: number): readonly [number, number] {
  let px = x;
  let py = y;
  if (py < 0) {
    py = -1 - py;
    px += width / 2;
  } else if (py >= height) {
    py = 2 * height - 1 - py;
    px += width / 2;
  }
  return [((px % width) + width) % width, py];
}

/** 段の画素の集合("face:x:y" の文字列)。 */
export type PixelSet = Set<string>;

/** タイルごとの対象(pano-mask.ts の TileTargets と同じ形の部分)。 */
export interface SynthTileTargets {
  readonly index: number;
  readonly level: number;
  readonly face: number | null;
  readonly left: number;
  readonly top: number;
  readonly geometry: { readonly tileWidth: number; readonly tileHeight: number };
  readonly before: Uint8Array;
  readonly after: Uint8Array;
}

/** タイルごとの対象を段ごとの画素の集合にまとめる(広げる前・1 px 広げた後と、変えるタイルの番号)。 */
export class LevelTargets {
  readonly before = new Map<number, PixelSet>();
  readonly after = new Map<number, PixelSet>();
  readonly changed: number[] = [];
  readonly tiles = new Map<number, SynthTileTargets>();

  readonly onTile = (tile: SynthTileTargets): void => {
    this.tiles.set(tile.index, tile);
    const tw = tile.geometry.tileWidth;
    const th = tile.geometry.tileHeight;
    const before = this.#level(this.before, tile.level);
    const after = this.#level(this.after, tile.level);
    let any = false;
    for (let y = 0; y < th; y++) {
      for (let x = 0; x < tw; x++) {
        const key = `${tile.face ?? 0}:${tile.left + x}:${tile.top + y}`;
        if (tile.before[y * tw + x] !== 0) before.add(key);
        if (tile.after[y * tw + x] !== 0) {
          after.add(key);
          any = true;
        }
      }
    }
    if (any) this.changed.push(tile.index);
  };

  #level(map: Map<number, PixelSet>, level: number): PixelSet {
    let set = map.get(level);
    if (set === undefined) {
      set = new Set();
      map.set(level, set);
    }
    return set;
  }

  /** 段 level の広げる前の対象(無ければ空)。 */
  beforeOf(level: number): PixelSet {
    return this.before.get(level) ?? new Set();
  }

  afterOf(level: number): PixelSet {
    return this.after.get(level) ?? new Set();
  }
}

/** 正距円筒の段(W = 64 × 2^level)で、画素の中心の視線が箱に当たる画素の集合(素朴な式)。 */
export function equirectBoxHits(level: number, min: MaskVec3, max: MaskVec3): PixelSet {
  const width = 64 * 2 ** level;
  const height = width / 2;
  const out: PixelSet = new Set();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (naiveRayHitsBox(naiveEquirectDirection(width, height, x + 0.5, y + 0.5), min, max)) out.add(`0:${x}:${y}`);
    }
  }
  return out;
}

/** 矩形の範囲の画素の集合。 */
export function pixelRect(face: number, x0: number, x1: number, y0: number, y1: number): PixelSet {
  const out: PixelSet = new Set();
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) out.add(`${face}:${x}:${y}`);
  return out;
}

/**
 * 変えたものとバイト列の違いを突き合わせる試験の合成 bundle K の変種。単色のタイルはぼかしても、1 点だけのノードは keptOne で残しても
 * 元と同じバイト列に戻りうるので、画像タイルを格子にし、マスク一式の V1 が切る点 (0, 0, 0) のノード r07 に V1 の外の点 (2, 2, 2) を足す。
 */
export const MASK_K_GRID: MakeMaskBundleOptions = {
  datasets: (d) =>
    d.map((ds) => ({
      ...ds,
      panoramas: ds.panoramas.map((p) => ({ ...p, nvr: { ...(p.nvr === false ? {} : p.nvr), content: 'grid' as const } })),
      potree: ds.folder === 'd0' && ds.potree !== null ? { ...ds.potree, points: [...MASK_GRID_POINTS, { position: [2, 2, 2] as const }] } : ds.potree,
    })),
};
