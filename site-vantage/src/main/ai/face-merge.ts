// 面の物の正距円筒への戻しと結合(詳細設計 §15.6.5、機能設計 §14.8)。
// 面ごとの物のマスク(1,008 × 1,008 の 1 ビットの格子)を正距円筒(4,096 × 2,048)の行の区間の列へ戻し、隣り合う面の物どうしを
// 重なり(共通の足跡の中の IoU 0.3 以上)か接触(縁で切れた物が 2 px 以内)で結んで union-find でまとめる。
// 返すのは全部の物の和の格子・縁の格子(和の境から 2 px 以内)・まとめた物の数。和は結びに関わらず同じで、結びは物の数にだけ効く。
import { addRun, bitBounds, createBitGrid, getBit, wrapBitGrid, type BitGrid } from '../../shared/bit-grid.ts';
import { EQUIRECT_HEIGHT, EQUIRECT_WIDTH, equirectPosition, FACE_COUNT, FACE_SIZE, wideFaceContains, wideFaceDirection, wideFacePosition } from '../../shared/pano-geometry.ts';
import { equirectTables, pixelDirection } from './equirect.ts';

/** 結びの重なりの IoU の下限。 */
export const MERGE_IOU = 0.3;
/** 接触とみなす距離(チェビシェフ距離の画素)。 */
export const CONTACT_PX = 2;
/** 縁で切れた物とみなす、面の縁からの距離(画素)。 */
export const CUT_EDGE_PX = 2;
/** 縁の格子の幅(和の境からの画素)。 */
export const EDGE_BAND_PX = 2;

const W = EQUIRECT_WIDTH;
const H = EQUIRECT_HEIGHT;
const S = FACE_SIZE;

/** 行ごとの区間の列([x0, x1, …]、x0 の昇順・重ならない)。添字は行 y。 */
export type RowSpans = readonly (readonly number[])[];

/** 結ぶ対(視野の重なる面の組。向かい合う 前と後・左と右・上と下 を除く 12 組)。 */
export const MERGE_PAIRS: readonly (readonly [number, number])[] = (() => {
  const out: [number, number][] = [];
  for (let f = 0; f < FACE_COUNT; f++) {
    for (let g = f + 1; g < FACE_COUNT; g++) if (Math.floor(f / 2) !== Math.floor(g / 2)) out.push([f, g]);
  }
  return out;
})();

// ---- 区間の演算 ----

/** 2 つの区間の列の共通部分。 */
export function intersectRuns(a: readonly number[], b: readonly number[]): number[] {
  const out: number[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const lo = Math.max(a[i] as number, b[j] as number);
    const hi = Math.min(a[i + 1] as number, b[j + 1] as number);
    if (lo < hi) out.push(lo, hi);
    if ((a[i + 1] as number) < (b[j + 1] as number)) i += 2;
    else j += 2;
  }
  return out;
}

export function runsLength(a: readonly number[]): number {
  let n = 0;
  for (let i = 0; i < a.length; i += 2) n += (a[i + 1] as number) - (a[i] as number);
  return n;
}

/** 区間の列を x0 の昇順に並べ、重なり・接するものをつなぐ。 */
function normalizeRuns(a: number[]): number[] {
  if (a.length <= 2) return a;
  const pairs: [number, number][] = [];
  for (let i = 0; i < a.length; i += 2) pairs.push([a[i] as number, a[i + 1] as number]);
  pairs.sort((p, q) => p[0] - q[0]);
  const out: number[] = [];
  for (const [x0, x1] of pairs) {
    const last = out.length - 1;
    if (last > 0 && x0 <= (out[last] as number)) out[last] = Math.max(out[last] as number, x1);
    else out.push(x0, x1);
  }
  return out;
}

/** [x0, x1)(x0 は負・x1 は W を超えてよい)を輪の横で [0, W) へ畳んで足す。 */
function pushWrapped(target: number[], x0: number, x1: number): void {
  if (x1 - x0 >= W) {
    target.push(0, W);
    return;
  }
  const s = ((x0 % W) + W) % W;
  const e = s + (x1 - x0);
  if (e <= W) target.push(s, e);
  else target.push(s, W, 0, e - W);
}

// ---- 面の足跡 ----

export interface Footprints {
  /** 面ごとの、視野に入る正距円筒の画素の行の区間。 */
  readonly faces: readonly RowSpans[];
  /** MERGE_PAIRS の順の、2 つの面の足跡の共通部分。 */
  readonly common: readonly RowSpans[];
}

let footprints: Footprints | null = null;

/** 面の足跡(幾何が一定なので worker の生存中は 1 回だけ求める)。 */
export function faceFootprints(): Footprints {
  if (footprints !== null) return footprints;
  const t = equirectTables();
  const faces: number[][][] = Array.from({ length: FACE_COUNT }, () => Array.from({ length: H }, () => []));
  const start = new Int32Array(FACE_COUNT);
  for (let y = 0; y < H; y++) {
    start.fill(-1);
    const c = t.cosLat[y] as number;
    const z = t.sinLat[y] as number;
    for (let x = 0; x <= W; x++) {
      const dx = x < W ? c * (t.cosLon[x] as number) : 0;
      const dy = x < W ? c * (t.sinLon[x] as number) : 0;
      for (let f = 0; f < FACE_COUNT; f++) {
        const inside = x < W && wideFaceContains(f, dx, dy, z);
        if (inside && start[f] === -1) start[f] = x;
        else if (!inside && (start[f] as number) >= 0) {
          (faces[f]![y] as number[]).push(start[f] as number, x);
          start[f] = -1;
        }
      }
    }
  }
  const common = MERGE_PAIRS.map(([f, g]) => Array.from({ length: H }, (_, y) => intersectRuns(faces[f]![y]!, faces[g]![y]!)));
  footprints = { faces, common };
  return footprints;
}

// ---- 物の戻し ----

/** 正距円筒へ戻した物。rows は行 y → 区間の列。 */
export interface MergeObject {
  readonly face: number;
  /** 面の縁から 2 px 以内に画素を持つ。 */
  readonly cut: boolean;
  readonly rows: ReadonlyMap<number, readonly number[]>;
}

/** この緯度(度)を超える周の標本があれば経度の全周を走査する(極の近くでは経度が標本の間で大きく跳ぶため)。 */
const POLAR_LAT_DEG = 80;
/** 外接矩形の周の標本の間隔(面の画素)。 */
const PERIMETER_STEP = 0.25;

/** 面の上の外接矩形 [a0, a1] × [b0, b1](画素、含む)を正距円筒へ写した走査の範囲(行の範囲と、経度の区間の列)。 */
export function scanRange(face: number, a0: number, b0: number, a1: number, b1: number): { readonly y0: number; readonly y1: number; readonly xs: readonly number[] } {
  const lo = [a0, b0];
  const hi = [a1 + 1, b1 + 1];
  const xs: number[] = [];
  let yMin = Number.POSITIVE_INFINITY;
  let yMax = Number.NEGATIVE_INFINITY;
  let polar = false;
  const visit = (a: number, b: number): void => {
    const [x, y] = equirectPosition(W, H, wideFaceDirection(S, face, a, b));
    xs.push(x);
    if (y < yMin) yMin = y;
    if (y > yMax) yMax = y;
    if (Math.abs(90 - (y / H) * 180) > POLAR_LAT_DEG) polar = true;
  };
  for (let a = lo[0] as number; a <= (hi[0] as number); a += PERIMETER_STEP) {
    visit(a, lo[1] as number);
    visit(a, hi[1] as number);
  }
  for (let b = lo[1] as number; b <= (hi[1] as number); b += PERIMETER_STEP) {
    visit(lo[0] as number, b);
    visit(hi[0] as number, b);
  }
  // 極の方向が矩形の内にあれば、その極までの行と経度の全周。
  for (const [pole, edge] of [
    [[0, 0, 1], 0],
    [[0, 0, -1], H],
  ] as const) {
    const p = wideFacePosition(S, face, pole);
    if (p !== null && p[0] >= (lo[0] as number) && p[0] <= (hi[0] as number) && p[1] >= (lo[1] as number) && p[1] <= (hi[1] as number)) {
      polar = true;
      if (edge === 0) yMin = 0;
      else yMax = H;
    }
  }
  const y0 = Math.max(0, Math.floor(yMin) - 1);
  const y1 = Math.min(H - 1, Math.ceil(yMax) + 1);
  if (polar) return { y0, y1, xs: [0, W] };
  // 標本の経度を並べ、最も大きい隙間の外側を経度の範囲にする(2 px の余裕を持たせる)。
  xs.sort((p, q) => p - q);
  let gap = (xs[0] as number) + W - (xs[xs.length - 1] as number);
  let from = xs[0] as number;
  let to = xs[xs.length - 1] as number;
  for (let i = 1; i < xs.length; i++) {
    const g = (xs[i] as number) - (xs[i - 1] as number);
    if (g > gap) {
      gap = g;
      from = xs[i] as number;
      to = (xs[i - 1] as number) + W;
    }
  }
  const out: number[] = [];
  pushWrapped(out, Math.floor(from) - 2, Math.ceil(to) + 3);
  return { y0, y1, xs: normalizeRuns(out) };
}

/** 面 face の物のマスク(1 ビットの格子 FACE_SIZE²)を正距円筒へ戻す。立った画素が無ければ null。 */
export function backProject(face: number, mask: BitGrid): MergeObject | null {
  const bounds = bitBounds(mask);
  if (bounds === null) return null;
  const [a0, b0, a1, b1] = bounds;
  const cut = a0 < CUT_EDGE_PX || a1 >= S - CUT_EDGE_PX || b0 < CUT_EDGE_PX || b1 >= S - CUT_EDGE_PX;
  const range = scanRange(face, a0, b0, a1, b1);
  const footprint = faceFootprints().faces[face] as RowSpans;
  const t = equirectTables();
  const rows = new Map<number, number[]>();
  for (let y = range.y0; y <= range.y1; y++) {
    const spans = intersectRuns(footprint[y] as readonly number[], range.xs);
    const out: number[] = [];
    let start = -1;
    for (let i = 0; i < spans.length; i += 2) {
      for (let x = spans[i] as number; x < (spans[i + 1] as number); x++) {
        const p = wideFacePosition(S, face, pixelDirection(t, x, y));
        const on = p !== null && getBit(mask, Math.min(S - 1, Math.floor(p[0])), Math.min(S - 1, Math.floor(p[1])));
        if (on && start < 0) start = x;
        else if (!on && start >= 0) {
          out.push(start, x);
          start = -1;
        }
      }
      if (start >= 0) {
        out.push(start, spans[i + 1] as number);
        start = -1;
      }
    }
    if (out.length > 0) rows.set(y, normalizeRuns(out));
  }
  return rows.size === 0 ? null : { face, cut, rows };
}

// ---- 結び ----

/** 2 つの物の、共通の足跡 common の中に限った IoU。共通の中の和が 0 なら null。 */
export function commonIou(a: MergeObject, b: MergeObject, common: RowSpans): number | null {
  let inter = 0;
  let union = 0;
  const ys = new Set([...a.rows.keys(), ...b.rows.keys()]);
  for (const y of ys) {
    const c = common[y] as readonly number[];
    if (c.length === 0) continue;
    const ac = intersectRuns(a.rows.get(y) ?? [], c);
    const bc = intersectRuns(b.rows.get(y) ?? [], c);
    const i = runsLength(intersectRuns(ac, bc));
    inter += i;
    union += runsLength(ac) + runsLength(bc) - i;
  }
  return union === 0 ? null : inter / union;
}

/** 物を r 画素(チェビシェフ距離)広げた行の区間。横は輪、上下の端は wrapEquirectPixel のとおり (x + W/2, 折り返した y)。 */
export function dilateObject(obj: MergeObject, r: number): Map<number, number[]> {
  const acc = new Map<number, number[]>();
  for (const [y, runs] of obj.rows) {
    for (let dy = -r; dy <= r; dy++) {
      let ty = y + dy;
      let shift = 0;
      if (ty < 0) {
        ty = -1 - ty;
        shift = W / 2;
      } else if (ty >= H) {
        ty = 2 * H - 1 - ty;
        shift = W / 2;
      }
      let list = acc.get(ty);
      if (list === undefined) acc.set(ty, (list = []));
      for (let i = 0; i < runs.length; i += 2) pushWrapped(list, (runs[i] as number) - r + shift, (runs[i + 1] as number) + r + shift);
    }
  }
  for (const [y, list] of acc) acc.set(y, normalizeRuns(list));
  return acc;
}

/** a を 2 px 広げたものと b が交わるか。 */
export function touches(a: MergeObject, b: MergeObject): boolean {
  for (const [y, runs] of dilateObject(a, CONTACT_PX)) {
    const other = b.rows.get(y);
    if (other !== undefined && intersectRuns(runs, other).length > 0) return true;
  }
  return false;
}

/** 2 つの物を結ぶか(面の組が MERGE_PAIRS の第 pair 組のとき)。 */
export function linked(a: MergeObject, b: MergeObject, common: RowSpans): boolean {
  const iou = commonIou(a, b, common);
  if (iou !== null && iou >= MERGE_IOU) return true;
  return (a.cut || b.cut) && touches(a, b);
}

/** 結びを union-find でたどった集合の数。 */
export function countMerged(objects: readonly MergeObject[]): number {
  const parent = objects.map((_, i) => i);
  const find = (i: number): number => {
    let r = i;
    while (parent[r] !== r) r = parent[r] as number;
    let k = i;
    while (parent[k] !== r) {
      const next = parent[k] as number;
      parent[k] = r;
      k = next;
    }
    return r;
  };
  const { common } = faceFootprints();
  MERGE_PAIRS.forEach(([f, g], pair) => {
    const fs = objects.map((o, i) => [o, i] as const).filter(([o]) => o.face === f);
    const gs = objects.map((o, i) => [o, i] as const).filter(([o]) => o.face === g);
    for (const [a, i] of fs) {
      for (const [b, j] of gs) {
        if (find(i) !== find(j) && linked(a, b, common[pair] as RowSpans)) parent[find(i)] = find(j);
      }
    }
  });
  return new Set(objects.map((_, i) => find(i))).size;
}

// ---- 和と縁 ----

/** 全部の物の画素の和(行 y → 区間の列)。 */
export function unionRows(objects: readonly MergeObject[]): Map<number, number[]> {
  const acc = new Map<number, number[]>();
  for (const obj of objects) {
    for (const [y, runs] of obj.rows) {
      const list = acc.get(y);
      if (list === undefined) acc.set(y, [...runs]);
      else list.push(...runs);
    }
  }
  for (const [y, list] of acc) acc.set(y, normalizeRuns(list));
  return acc;
}

/** [0, W) の中の補集合。 */
function complementRuns(a: readonly number[]): number[] {
  const out: number[] = [];
  let x = 0;
  for (let i = 0; i < a.length; i += 2) {
    if ((a[i] as number) > x) out.push(x, a[i] as number);
    x = a[i + 1] as number;
  }
  if (x < W) out.push(x, W);
  return out;
}

/** 輪の横で r 画素広げる。 */
function dilateRow(a: readonly number[], r: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < a.length; i += 2) pushWrapped(out, (a[i] as number) - r, (a[i + 1] as number) + r);
  return normalizeRuns(out);
}

/** 輪の横で shift 画素ずらす。 */
function shiftRow(a: readonly number[], shift: number): number[] {
  if (shift === 0) return [...a];
  const out: number[] = [];
  for (let i = 0; i < a.length; i += 2) pushWrapped(out, (a[i] as number) + shift, (a[i + 1] as number) + shift);
  return normalizeRuns(out);
}

/** 行 y + dy の元の行と横のずれ(上下の端の外は wrapEquirectPixel のとおり (x + W/2, 折り返した y))。 */
function sourceRow(y: number, dy: number): readonly [number, number] {
  const sy = y + dy;
  if (sy < 0) return [-1 - sy, W / 2];
  if (sy >= H) return [2 * H - 1 - sy, W / 2];
  return [sy, 0];
}

/**
 * 縁の画素(5 × 5 の近傍に和の内と外が共にある画素)の行の区間。和の 5 × 5 の膨張から 5 × 5 の収縮を引いたもの。
 * 和の行から 2 行以内の行だけを区間の演算で求める(横は輪、縦の端の外は極の向こう)。
 */
export function edgeRows(union: ReadonlyMap<number, readonly number[]>): Map<number, number[]> {
  const r = EDGE_BAND_PX;
  const candidates = new Set<number>();
  for (const y of union.keys()) for (let dy = -r; dy <= r; dy++) candidates.add(sourceRow(y, dy)[0]);
  const dil = new Map<number, number[]>();
  const ero = new Map<number, number[]>();
  const hDil = (y: number): number[] => {
    let v = dil.get(y);
    if (v === undefined) dil.set(y, (v = dilateRow(union.get(y) ?? [], r)));
    return v;
  };
  const hEro = (y: number): number[] => {
    let v = ero.get(y);
    if (v === undefined) ero.set(y, (v = complementRuns(dilateRow(complementRuns(union.get(y) ?? []), r))));
    return v;
  };
  const out = new Map<number, number[]>();
  for (const y of candidates) {
    let d: number[] = [];
    let e: number[] | null = null;
    for (let dy = -r; dy <= r; dy++) {
      const [sy, shift] = sourceRow(y, dy);
      d.push(...shiftRow(hDil(sy), shift));
      const ey = shiftRow(hEro(sy), shift);
      e = e === null ? ey : intersectRuns(e, ey);
    }
    d = normalizeRuns(d);
    const edge = intersectRuns(d, complementRuns(e ?? []));
    if (edge.length > 0) out.set(y, edge);
  }
  return out;
}

function gridOf(rows: ReadonlyMap<number, readonly number[]>): BitGrid {
  const grid = createBitGrid(W, H);
  for (const [y, runs] of rows) for (let i = 0; i < runs.length; i += 2) addRun(grid, y, runs[i] as number, runs[i + 1] as number);
  return grid;
}

/** 面ごとの物のマスク(FACE_SIZE² / 8 バイト)。 */
export interface FaceMasks {
  readonly face: number;
  readonly masks: readonly Uint8Array[];
}

export interface Merged {
  readonly union: BitGrid;
  readonly edge: BitGrid;
  readonly objects: number;
}

/** 戻した物から和・縁・物の数を作る。 */
export function mergeObjects(objects: readonly MergeObject[]): Merged {
  const union = unionRows(objects);
  return { union: gridOf(union), edge: gridOf(edgeRows(union)), objects: countMerged(objects) };
}

/** 面ごとのマスクを戻して結ぶ。マスクの長さが合わなければ null。 */
export function mergeFaces(faces: readonly FaceMasks[]): Merged | null {
  const objects: MergeObject[] = [];
  for (const { face, masks } of faces) {
    if (!Number.isInteger(face) || face < 0 || face >= FACE_COUNT) return null;
    for (const bits of masks) {
      const grid = wrapBitGrid(S, S, bits);
      if (grid === null) return null;
      const obj = backProject(face, grid);
      if (obj !== null) objects.push(obj);
    }
  }
  return mergeObjects(objects);
}
