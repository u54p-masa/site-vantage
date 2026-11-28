// 体積が既知の形の点群(詳細設計 §11.13・要件 §4.5)。単体試験と偽 IVION のサイトの両方が使う。製品のコードを読み込まない。
// 点は地面(z = 0)と形の表面に 0.05 m の間隔の格子点で置き、雑音を加えない。格子点は格子の線から間隔の半分ずらす(点が格子の境に乗ると振り分けが丸めで揺れるため)。
// 各点を種で決まる段へ振り、その段で点を含むノードに入れる。一部のノードを proxy の塊に置く。
import { MaterializedCloud, nodeBox, type Box, type NodeSpec, type Rgb, type Vec3 } from './cloud.ts';
import { VISIBILITY_FULL, VISIBILITY_NONE, VISIBILITY_PARTIAL, seededRandom } from './potree-encode.ts';

/** 点の間隔(m。要件 §4.5)。 */
export const SHAPE_SPACING = 0.05;
/** 箱(20 m × 20 m × 高さ 2 m)と円錐(半径 10 m・高さ 3 m)。 */
export const BOX_HALF = 10;
export const BOX_HEIGHT = 2;
export const CONE_RADIUS = 10;
export const CONE_HEIGHT = 3;
export const BOX_VOLUME = (2 * BOX_HALF) ** 2 * BOX_HEIGHT;
export const CONE_VOLUME = (Math.PI * CONE_RADIUS ** 2 * CONE_HEIGHT) / 3;
/** 頂点を置く位置(形の外側。要件 §4.5 は 1 m 以上)と地面の広さ(頂点の円の外まで)。 */
export const POLYGON_HALF = 12;
const GROUND_HALF = 12.6;
/** 高さの上限の確かめの屋根(箱の上 z = 6 の 16 m 角の板)と、使う上限(底面から 4 m)。 */
export const ROOF_Z = 6;
export const ROOF_HALF = 8;
export const ROOF_CEILING = 4;
/** 補いの確かめで抜く円板(箱の上面の中)。 */
export const HOLE_CENTER: readonly [number, number] = [3, -2];
export const HOLE_RADIUS = 2;

export type Vec2 = readonly [number, number];
/** site_transform の行優先の 12 項目。 */
export type Matrix12 = readonly [number, number, number, number, number, number, number, number, number, number, number, number];

export interface ShapeScene {
  readonly key: string;
  /** サイト座標の x, y, z の並び。 */
  readonly points: Float64Array;
  /** 1 は IVION で非表示の点(山の上に浮くゴミ)。 */
  readonly hidden: Uint8Array | null;
  /** 置く段を決めた点(−1 は種で決める)。 */
  readonly levels: Int8Array | null;
  /** サイト座標の頂点。 */
  readonly polygon: readonly Vec2[];
  /** 解析解(盛りか掘り)。 */
  readonly expected: { readonly fill: number; readonly cut: number };
}

class Points {
  readonly #xyz: number[] = [];
  readonly #hidden: number[] = [];
  readonly #levels: number[] = [];

  add(x: number, y: number, z: number, hidden = false, level = -1): void {
    this.#xyz.push(x, y, z);
    this.#hidden.push(hidden ? 1 : 0);
    this.#levels.push(level);
  }

  scene(key: string, polygon: readonly Vec2[], expected: ShapeScene['expected']): ShapeScene {
    const anyHidden = this.#hidden.some((h) => h !== 0);
    const anyLevel = this.#levels.some((l) => l >= 0);
    return { key, points: Float64Array.from(this.#xyz), hidden: anyHidden ? Uint8Array.from(this.#hidden) : null, levels: anyLevel ? Int8Array.from(this.#levels) : null, polygon, expected };
  }
}

/** [−half, half) の格子点(間隔の半分ずらした位置)。 */
function lattice(half: number, fn: (x: number, y: number) => void): void {
  const n = Math.round(half / SHAPE_SPACING);
  for (let i = -n; i < n; i++) for (let j = -n; j < n; j++) fn((i + 0.5) * SHAPE_SPACING, (j + 0.5) * SHAPE_SPACING);
}

const rotate = (u: number, v: number, deg: number): Vec2 => {
  const c = Math.cos((deg * Math.PI) / 180);
  const s = Math.sin((deg * Math.PI) / 180);
  return [c * u - s * v, s * u + c * v];
};

/** 頂点を形の外側に置いた正方形(箱の向きに合わせる)。 */
function square(half: number, deg: number): Vec2[] {
  return [
    rotate(-half, -half, deg),
    rotate(half, -half, deg),
    rotate(half, half, deg),
    rotate(-half, half, deg),
  ];
}

interface BoxOptions {
  readonly deg?: number;
  /** 上面から抜く円板(補いの確かめ)。 */
  readonly hole?: boolean;
  /** 箱の上の屋根(高さの上限の確かめ)。 */
  readonly roof?: boolean;
}

/** 箱(上面と 4 つの側面)と地面。箱の外の地面だけを置く。 */
function boxPoints(o: BoxOptions): Points {
  const deg = o.deg ?? 0;
  const p = new Points();
  const s = SHAPE_SPACING;
  const inner = BOX_HALF - s / 2;
  const add = (u: number, v: number, z: number): void => {
    const [x, y] = rotate(u, v, deg);
    p.add(x, y, z);
  };
  // 地面: 箱の向きの格子(箱の外だけ)。
  lattice(GROUND_HALF, (u, v) => {
    if (Math.abs(u) < BOX_HALF && Math.abs(v) < BOX_HALF) return;
    add(u, v, 0);
  });
  // 上面。
  lattice(BOX_HALF, (u, v) => {
    if (o.hole === true && Math.hypot(u - HOLE_CENTER[0], v - HOLE_CENTER[1]) < HOLE_RADIUS) return;
    add(u, v, BOX_HEIGHT);
  });
  // 側面: 上面の最も外の列の位置に、高さの方向に間隔で置く。
  const n = Math.round(BOX_HALF / s);
  const levels = Math.round(BOX_HEIGHT / s);
  for (let k = -n; k < n; k++) {
    const t = (k + 0.5) * s;
    for (let h = 0; h < levels; h++) {
      const z = (h + 0.5) * s;
      add(inner, t, z);
      add(-inner, t, z);
      add(t, inner, z);
      add(t, -inner, z);
    }
  }
  if (o.roof === true) {
    lattice(ROOF_HALF, (u, v) => add(u, v, ROOF_Z));
  }
  return p;
}

/**
 * 山の上に浮くゴミを非表示の点として足す。段 2 に置くゴミ(根の箱の上の高さ)は全不可視のノードに入り、
 * 段 1 に置くゴミは本物の点と同じノードに入って部分可視になる。
 */
function addJunk(p: Points): void {
  const random = seededRandom('junk');
  for (let i = 0; i < 4000; i++) p.add((random() - 0.5) * 18, (random() - 0.5) * 18, 10 + random() * 4, true, 2);
  for (let i = 0; i < 4000; i++) p.add((random() - 0.5) * 18, (random() - 0.5) * 18, 3.2 + random() * 3.5, true, 1);
}

/** 箱(格子に揃えた向き、または deg 傾けた向き)。 */
export function boxScene(deg = 0): ShapeScene {
  return boxPoints({ deg }).scene(deg === 0 ? 'box' : `box${deg}`, square(POLYGON_HALF, deg), { fill: BOX_VOLUME, cut: 0 });
}

/** 上面から円板を抜いた箱(補いの確かめ)。抜いた所は周りの上面で補われ、体積は箱と同じ。 */
export function holeScene(): ShapeScene {
  return boxPoints({ hole: true }).scene('fillgap', square(POLYGON_HALF, 0), { fill: BOX_VOLUME, cut: 0 });
}

/** 箱の上に屋根を置いたもの。上限(底面から ROOF_CEILING m)を指定すると箱だけの体積になる。 */
export function roofScene(): ShapeScene {
  return boxPoints({ roof: true }).scene('roof', square(POLYGON_HALF, 0), { fill: BOX_VOLUME, cut: 0 });
}

/** 上限を指定しないときの屋根の場面の盛り(屋根の下は屋根の高さを上面にする)。 */
export const ROOF_UNCAPPED_VOLUME = BOX_VOLUME + (2 * ROOF_HALF) ** 2 * (ROOF_Z - BOX_HEIGHT);

function conePoints(sign: 1 | -1): Points {
  const p = new Points();
  lattice(GROUND_HALF, (x, y) => {
    const r = Math.hypot(x, y);
    p.add(x, y, r < CONE_RADIUS ? sign * CONE_HEIGHT * (1 - r / CONE_RADIUS) : 0);
  });
  return p;
}

/** 円錐(sign 1)と逆さの円錐の穴(sign −1)。 */
export function coneScene(sign: 1 | -1 = 1): ShapeScene {
  return conePoints(sign).scene(sign === 1 ? 'cone' : 'pit', square(POLYGON_HALF, 0), sign === 1 ? { fill: CONE_VOLUME, cut: 0 } : { fill: 0, cut: CONE_VOLUME });
}

/** 円錐の上に非表示の点を浮かせたもの(マスクを当てなければ体積が大きく狂う)。 */
export function junkScene(): ShapeScene {
  const p = conePoints(1);
  addJunk(p);
  return p.scene('junk', square(POLYGON_HALF, 0), { fill: CONE_VOLUME, cut: 0 });
}

/** 置き方: 単位行列、または z 軸まわりの回転と大きな平行移動(サイト座標が原点から 1e6 m 級)。 */
export interface Placement {
  readonly key: string;
  /** データセット → サイト。 */
  readonly matrix: Matrix12;
}

export const IDENTITY: Placement = { key: 'identity', matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0] };

/** 回転 deg と平行移動。 */
export function placement(key: string, deg: number, t: Vec3): Placement {
  const c = Math.cos((deg * Math.PI) / 180);
  const s = Math.sin((deg * Math.PI) / 180);
  return { key, matrix: [c, -s, 0, t[0], s, c, 0, t[1], 0, 0, 1, t[2]] };
}

export const FAR_PLACEMENT = placement('far', 37, [1_234_567.25, 2_345_678.5, 120]);

/** サイト座標の場面を置き方で移した写し(点と頂点をサイト座標で平行移動する。回転はデータセット座標の側に入る)。 */
export function placeScene(scene: ShapeScene, place: Placement): ShapeScene {
  const [, , , tx, , , , ty, , , , tz] = place.matrix;
  const points = scene.points.slice();
  for (let i = 0; i < points.length; i += 3) {
    points[i] = points[i]! + tx;
    points[i + 1] = points[i + 1]! + ty;
    points[i + 2] = points[i + 2]! + tz;
  }
  return { ...scene, points, polygon: scene.polygon.map(([x, y]): Vec2 => [x + tx, y + ty]) };
}

export interface ShapeCloudOptions {
  /** 最も深い段(根が 0)。 */
  readonly maxLevel?: number;
  /** proxy の塊に置くノード。 */
  readonly proxies?: readonly string[];
  readonly seed?: string;
  readonly color?: Rgb;
}

export interface ShapeCloud {
  readonly cloud: MaterializedCloud;
  /** データセット座標の根の箱(立方体)。 */
  readonly rootBox: Box;
  /** datasets の bounding_box(実データに沿う)。 */
  readonly contentBox: Box;
  readonly matrix: Matrix12;
  /** ノードごとの点の数(非表示を含む)。 */
  readonly nodes: ReadonlyMap<string, number>;
}

/** サイト座標の点をデータセット座標へ戻す(site = R d + t の逆。R は回転)。 */
function toDataset(m: Matrix12, x: number, y: number, z: number): Vec3 {
  const dx = x - m[3];
  const dy = y - m[7];
  const dz = z - m[11];
  return [m[0] * dx + m[4] * dy + m[8] * dz, m[1] * dx + m[5] * dy + m[9] * dz, m[2] * dx + m[6] * dy + m[10] * dz];
}

/** 点を含む段 level のノードの名前。 */
function nodeName(root: Box, p: Vec3, level: number): string {
  let name = 'r';
  const min = [...root.min];
  const max = [...root.max];
  for (let l = 0; l < level; l++) {
    let child = 0;
    for (let axis = 0; axis < 3; axis++) {
      const mid = (min[axis]! + max[axis]!) / 2;
      if (p[axis]! >= mid) {
        child |= 1 << (2 - axis);
        min[axis] = mid;
      } else {
        max[axis] = mid;
      }
    }
    name += String(child);
  }
  return name;
}

const SHAPE_COLOR: Rgb = [52224, 39168, 26112];

/** 場面(サイト座標)を置き方 place の行列のデータセットの Potree 2 の点群に組む。 */
export function shapeCloud(scene: ShapeScene, place: Placement, o: ShapeCloudOptions = {}): ShapeCloud {
  const maxLevel = o.maxLevel ?? 3;
  const seed = o.seed ?? `${scene.key}:${place.key}`;
  const color = o.color ?? SHAPE_COLOR;
  const count = scene.points.length / 3;
  const local: Vec3[] = [];
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i++) {
    const d = toDataset(place.matrix, scene.points[i * 3]!, scene.points[i * 3 + 1]!, scene.points[i * 3 + 2]!);
    local.push(d);
    for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a]!, d[a]!);
      hi[a] = Math.max(hi[a]!, d[a]!);
    }
  }
  const contentBox: Box = { min: lo as unknown as Vec3, max: hi as unknown as Vec3 };
  const size = Math.max(hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!) + 2;
  const center = [0, 1, 2].map((a) => (lo[a]! + hi[a]!) / 2);
  const rootBox: Box = { min: center.map((c) => c - size / 2) as unknown as Vec3, max: center.map((c) => c + size / 2) as unknown as Vec3 };
  // 段の重み 1 : 2 : 4 : 8 …(深い段ほど点が多い)。
  const random = seededRandom(seed);
  const weights = Array.from({ length: maxLevel + 1 }, (_, l) => 2 ** l);
  const total = weights.reduce((s, w) => s + w, 0);
  const pick = (): number => {
    let r = random() * total;
    for (let l = 0; l <= maxLevel; l++) {
      r -= weights[l]!;
      if (r < 0) return l;
    }
    return maxLevel;
  };
  const groups = new Map<string, number[]>();
  for (let i = 0; i < count; i++) {
    const forced = scene.levels?.[i] ?? -1;
    const level = forced >= 0 ? Math.min(forced, maxLevel) : pick();
    const name = nodeName(rootBox, local[i]!, level);
    const list = groups.get(name);
    if (list === undefined) groups.set(name, [i]);
    else list.push(i);
  }
  // 祖先を足す(点の無いノードも木に置く)。
  for (const name of [...groups.keys()]) for (let k = 1; k < name.length; k++) if (!groups.has(name.slice(0, k))) groups.set(name.slice(0, k), []);
  const hidden = scene.hidden;
  const nodes: NodeSpec[] = [...groups.entries()]
    .sort(([a], [b]) => a.length - b.length || (a < b ? -1 : 1))
    .map(([name, idx]) => {
      const spec: NodeSpec = { name, count: idx.length, color, position: (i) => local[idx[i]!]! };
      if (hidden === null) return spec;
      const h = idx.filter((i) => hidden[i] !== 0).length;
      const visibility = idx.length > 0 && h === idx.length ? VISIBILITY_NONE : h > 0 ? VISIBILITY_PARTIAL : VISIBILITY_FULL;
      return { ...spec, visibility, hidden: (i: number) => hidden[idx[i]!] !== 0 };
    });
  const proxies = (o.proxies ?? []).filter((p) => groups.has(p));
  const cloud = new MaterializedCloud({ name: scene.key, box: rootBox, seed, rgbMax: color, nodes, proxies });
  return { cloud, rootBox, contentBox, matrix: place.matrix, nodes: new Map([...groups].map(([k, v]) => [k, v.length])) };
}

/** 試験の判定: ノードの箱の中に点がある(段と箱の組み立ての確かめ)。 */
export function nodeContains(root: Box, name: string, p: Vec3): boolean {
  const b = nodeBox(root, name);
  return [0, 1, 2].every((a) => p[a]! >= b.min[a]! && p[a]! <= b.max[a]!);
}
