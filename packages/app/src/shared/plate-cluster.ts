// プレートの写りのまとめ(詳細設計 §16.7、機能設計 §15.7)。結ぶ対の判定・写りの良さ・読む写りの選び・分け・代表・確度の上げ・位置と向きの平均。
// renderer のプレートの worker(plate-core.ts)と保存の合わせ(plate-merge.ts)が同じものを使う。長さは m、角は度。
import type { ClusterDirection, Confidence, CylinderShape, NearPano, PlaneShape, PlateShape, Reading, Unreadable, Vec3Tuple } from './plate-api.ts';
import type { DirectionKind } from './plate-group.ts';
import { add, cross, cylinderCoords, cylinderGridPoint, dot, length, normalize, orientAxis, planeCoords, scale, sub } from './plate-frame.ts';
import { similarity } from './plate-text.ts';

/** 読む写りの上限(読んだ中に高・中が無いとき 1 つずつ足して、合わせてここで止める)。 */
export const MAX_READS = 4;
/** 残す読みの数(代表を含む)。 */
export const KEEP_READINGS = 4;
/** 読めない記録に残す近いパノラマの数。 */
export const NEAR_PANOS = 3;
/** 写りの良さで見かけの画素を満点とする大きさ。 */
export const QUALITY_PX = 64;
/** 結ぶ対の法線の角の上限(平らな面)。 */
export const NORMAL_ANGLE_MAX_DEG = 45;
/** 結ぶ対の軸の角の上限(円筒。向きを問わない)。 */
export const AXIS_ANGLE_MAX_DEG = 20;
/** 結ぶ対の範囲の IoU の下限。 */
export const IOU_MIN = 0.2;
/** 分けで読みを結ぶ近さ。 */
export const SPLIT_LINK = 0.8;
/** 分けで 2 つの組を合わせる近さ(組の対が全部これ以上)。 */
export const SPLIT_MERGE = 0.5;
/** 向きの確度を高にする 3D の向きの角の上限。 */
export const DIRECTION_ANGLE_MAX_DEG = 30;

/** 比べの丸めの誤差(境の値を含める側に倒す)。 */
const EPS = 1e-9;
const cosDeg = (deg: number): number => Math.cos((deg * Math.PI) / 180);

const CONFIDENCE_RANK: Readonly<Record<Confidence, number>> = { high: 0, mid: 1, review: 2, unreadable: 3 };
const RAISE: Readonly<Record<Confidence, Confidence>> = { review: 'mid', mid: 'high', high: 'high', unreadable: 'unreadable' };

/** 写りの良さ cos(見る角) × min(1, 見かけの画素 / 64)。unreadable の写りは 0。 */
export function sightingQuality(viewAngleDeg: number, apparentPx: number, unreadable: Unreadable | null): number {
  if (unreadable !== null || !Number.isFinite(viewAngleDeg) || !Number.isFinite(apparentPx)) return 0;
  return Math.max(0, cosDeg(viewAngleDeg)) * Math.min(1, Math.max(0, apparentPx) / QUALITY_PX);
}

// ---- 結ぶ対(§16.7.1) ----

export interface LinkTarget {
  readonly groupId: string;
  readonly shape: PlateShape;
}

/** 面の上の矩形 [u0, u1] × [v0, v1]。 */
interface Rect {
  readonly u0: number;
  readonly u1: number;
  readonly v0: number;
  readonly v1: number;
}

const rectOf = (points: readonly (readonly [number, number])[]): Rect => ({
  u0: Math.min(...points.map((p) => p[0])),
  u1: Math.max(...points.map((p) => p[0])),
  v0: Math.min(...points.map((p) => p[1])),
  v1: Math.max(...points.map((p) => p[1])),
});

function iou(a: Rect, b: Rect): number {
  const iw = Math.min(a.u1, b.u1) - Math.max(a.u0, b.u0);
  const ih = Math.min(a.v1, b.v1) - Math.max(a.v0, b.v0);
  if (iw <= 0 || ih <= 0) return 0;
  const inter = iw * ih;
  const union = (a.u1 - a.u0) * (a.v1 - a.v0) + (b.u1 - b.u0) * (b.v1 - b.v0) - inter;
  return union > 0 ? inter / union : 0;
}

const inRect = (r: Rect, p: readonly [number, number]): boolean => p[0] >= r.u0 - EPS && p[0] <= r.u1 + EPS && p[1] >= r.v0 - EPS && p[1] <= r.v1 + EPS;

/** 平らな面の範囲(中心を原点とする e1・e2 の座標)。 */
const planeRect = (s: PlaneShape): Rect => ({ u0: -s.w / 2, u1: s.w / 2, v0: -s.h / 2, v1: s.h / 2 });

/** 平らな面の範囲の 4 隅(3D)。 */
function planeCorners(s: PlaneShape): Vec3Tuple[] {
  const out: Vec3Tuple[] = [];
  for (const su of [-1, 1]) for (const sv of [-1, 1]) out.push(add(s.center, add(scale(s.e1, (su * s.w) / 2), scale(s.e2, (sv * s.h) / 2))));
  return out;
}

/** 円筒の上の座標(軸の上の位置 t、周の長さ ρφ)。 */
function cylinderUv(s: CylinderShape, x: Vec3Tuple): readonly [number, number] {
  const [t, phi] = cylinderCoords(s, x);
  return [t, s.radius * phi];
}

const cylinderRect = (s: CylinderShape): Rect => ({ u0: s.tRange[0], u1: s.tRange[1], v0: s.radius * s.phiRange[0], v1: s.radius * s.phiRange[1] });

/** 円筒の範囲の縁と中の 9 点(3D。周が弧なので隅だけでなく辺の中点も写す)。 */
function cylinderSamples(s: CylinderShape): Vec3Tuple[] {
  const ts = [s.tRange[0], (s.tRange[0] + s.tRange[1]) / 2, s.tRange[1]];
  const ps = [s.phiRange[0], (s.phiRange[0] + s.phiRange[1]) / 2, s.phiRange[1]];
  const out: Vec3Tuple[] = [];
  for (const t of ts) for (const p of ps) out.push(cylinderGridPoint(s, t, s.radius * p));
  return out;
}

function planesOverlap(a: PlaneShape, b: PlaneShape): boolean {
  const ra = planeRect(a);
  if (iou(ra, rectOf(planeCorners(b).map((x) => planeCoords(a, x)))) >= IOU_MIN - EPS) return true;
  return inRect(ra, planeCoords(a, b.center)) || inRect(planeRect(b), planeCoords(b, a.center));
}

function cylindersOverlap(a: CylinderShape, b: CylinderShape): boolean {
  const ra = cylinderRect(a);
  if (iou(ra, rectOf(cylinderSamples(b).map((x) => cylinderUv(a, x)))) >= IOU_MIN - EPS) return true;
  return inRect(ra, cylinderUv(a, b.center)) || inRect(cylinderRect(b), cylinderUv(b, a.center));
}

/** 結べる対(§16.7.1): 同じグループ・中心の距離 ≤ まとめる距離・向き(法線 45° か軸 20°)・範囲の重なり(IoU 0.2 か中心が他方の範囲の中)。 */
export function linkable(a: LinkTarget, b: LinkTarget, maxDistance: number): boolean {
  if (a.groupId !== b.groupId) return false;
  if (length(sub(a.shape.center, b.shape.center)) > maxDistance + EPS) return false;
  const sa = a.shape;
  const sb = b.shape;
  if (sa.kind === 'plane' && sb.kind === 'plane') {
    return dot(sa.n, sb.n) >= cosDeg(NORMAL_ANGLE_MAX_DEG) - EPS && planesOverlap(sa, sb);
  }
  if (sa.kind === 'cylinder' && sb.kind === 'cylinder') {
    return Math.abs(dot(sa.axis, sb.axis)) >= cosDeg(AXIS_ANGLE_MAX_DEG) - EPS && cylindersOverlap(sa, sb);
  }
  return false;
}

// ---- まとめ(§16.7.1) ----

export interface ClusterItem {
  readonly sightingId: number;
  readonly imageId: number;
  readonly groupId: string;
  readonly shape: PlateShape;
  readonly quality: number;
}

class UnionFind {
  readonly #parent: number[];
  constructor(n: number) {
    this.#parent = Array.from({ length: n }, (_, i) => i);
  }
  find(i: number): number {
    let r = i;
    while (this.#parent[r] !== r) r = this.#parent[r]!;
    // 道を縮める。
    let c = i;
    while (this.#parent[c] !== r) {
      const next = this.#parent[c]!;
      this.#parent[c] = r;
      c = next;
    }
    return r;
  }
  union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.#parent[Math.max(ra, rb)] = Math.min(ra, rb);
  }
}

/** 良さの高い順、同じなら画像 ID の昇順、同じなら sightingId の昇順。 */
const byQuality = (a: ClusterItem, b: ClusterItem): number => b.quality - a.quality || a.imageId - b.imageId || a.sightingId - b.sightingId;

/** まとめごとの sightingId の列(中は良さの高い順・同じなら imageId の昇順)。格子は maxDistance の大きさ、隣の 27 の中だけで対を作り union-find。 */
export function clusterItems(items: readonly ClusterItem[], maxDistance: number): number[][] {
  const cell = maxDistance > 0 ? maxDistance : EPS;
  const cellOf = (c: Vec3Tuple): [number, number, number] => [Math.floor(c[0] / cell), Math.floor(c[1] / cell), Math.floor(c[2] / cell)];
  const grid = new Map<string, number[]>();
  const cells = items.map((it) => cellOf(it.shape.center));
  cells.forEach((c, i) => {
    const k = c.join(',');
    const list = grid.get(k);
    if (list) list.push(i);
    else grid.set(k, [i]);
  });
  const uf = new UnionFind(items.length);
  items.forEach((it, i) => {
    const [cx, cy, cz] = cells[i]!;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          for (const j of grid.get(`${cx + dx},${cy + dy},${cz + dz}`) ?? []) {
            if (j > i && uf.find(i) !== uf.find(j) && linkable(it, items[j]!, maxDistance)) uf.union(i, j);
          }
        }
      }
    }
  });
  const groups = new Map<number, ClusterItem[]>();
  items.forEach((it, i) => {
    const r = uf.find(i);
    const list = groups.get(r);
    if (list) list.push(it);
    else groups.set(r, [it]);
  });
  const sorted = [...groups.values()].map((g) => [...g].sort(byQuality));
  // まとめの並びは先頭の写りの順(決まった順にするため)。
  sorted.sort((a, b) => byQuality(a[0]!, b[0]!));
  return sorted.map((g) => g.map((it) => it.sightingId));
}

// ---- 読む写りの選び(§16.7.2) ----

/**
 * 読む写りの選び(§16.7.2): order は良さの高い順の写りの良さ、results は読んだ順の結果('failed' は両方の読み手の失敗)。次に読む order の添え字か、止めるなら null。
 * 良さが 0 の写りは読まない。両方の読み手が失敗した写りは数に入れずに次を読む。読んだ数が readCount に達して高・中があれば止め、無ければ合わせて 4 つまで足す。
 */
export function nextReadIndex(order: readonly { readonly quality: number }[], results: readonly (Reading | 'failed')[], readCount: number): number | null {
  const readable: number[] = [];
  order.forEach((o, i) => {
    if (o.quality > 0) readable.push(i);
  });
  const next = readable[results.length];
  if (next === undefined) return null;
  const read = results.filter((r): r is Reading => r !== 'failed');
  if (read.length >= MAX_READS) return null;
  const want = Math.min(MAX_READS, Math.max(1, Math.floor(readCount)));
  if (read.length < want) return next;
  return read.some((r) => r.confidence === 'high' || r.confidence === 'mid') ? null : next;
}

// ---- 分け(§16.7.2) ----

export interface SplitItem {
  readonly sightingId: number;
  readonly center: Vec3Tuple;
  readonly reading: Reading | null;
}

/** 分け(§16.7.2): 中以上の読みを近さ 0.8 で結び、組の対が全部 0.5 以上なら合わせ、残りの写りを最も近い組へ入れる。組ごとの sightingId の列(組が 1 つなら全部)。 */
export function splitByText(items: readonly SplitItem[]): number[][] {
  const strong = items.filter((it) => it.reading !== null && (it.reading.confidence === 'high' || it.reading.confidence === 'mid'));
  const uf = new UnionFind(strong.length);
  for (let i = 0; i < strong.length; i++) {
    for (let j = i + 1; j < strong.length; j++) {
      if (similarity(strong[i]!.reading!.normalized, strong[j]!.reading!.normalized) >= SPLIT_LINK - EPS) uf.union(i, j);
    }
  }
  const byRoot = new Map<number, SplitItem[]>();
  strong.forEach((it, i) => {
    const r = uf.find(i);
    const list = byRoot.get(r);
    if (list) list.push(it);
    else byRoot.set(r, [it]);
  });
  const groups = [...byRoot.values()];
  // 組の対の近さが全部 0.5 以上なら合わせる(合わせるたびに始めから見直す)。
  const allNear = (a: readonly SplitItem[], b: readonly SplitItem[]): boolean =>
    a.every((x) => b.every((y) => similarity(x.reading!.normalized, y.reading!.normalized) >= SPLIT_MERGE - EPS));
  let merged = true;
  while (merged && groups.length > 1) {
    merged = false;
    outer: for (let i = 0; i < groups.length; i++) {
      for (let j = i + 1; j < groups.length; j++) {
        if (allNear(groups[i]!, groups[j]!)) {
          groups[i] = [...groups[i]!, ...groups[j]!];
          groups.splice(j, 1);
          merged = true;
          break outer;
        }
      }
    }
  }
  if (groups.length < 2) return [items.map((it) => it.sightingId)];
  const member = new Map<number, number>();
  groups.forEach((g, gi) => g.forEach((it) => member.set(it.sightingId, gi)));
  const out: number[][] = groups.map(() => []);
  for (const it of items) {
    let gi = member.get(it.sightingId);
    if (gi === undefined) {
      // 読まなかった・要確認以下の写りは、中心の最も近い組の読みの写りへ入れる(同じ距離は前の組)。
      let best = Infinity;
      gi = 0;
      groups.forEach((g, k) => {
        for (const m of g) {
          const d = length(sub(m.center, it.center));
          if (d < best) {
            best = d;
            gi = k;
          }
        }
      });
    }
    out[gi]!.push(it.sightingId);
  }
  return out;
}

// ---- 代表・確度の上げ・位置と向き・残す読み(§16.7.2) ----

export interface DecideItem {
  readonly id: string;
  readonly imageId: number;
  readonly quality: number;
  readonly shape: PlateShape;
  readonly reading: Reading;
}

export interface Decision {
  /** DecideItem.id。 */
  readonly representative: string | null;
  /** 代表の確度に §16.7.2 の上げを当てたもの。 */
  readonly confidence: Confidence;
  /** fitted の写りの良さの重みの平均(法線は代表と内積が負なら反転)、幅と高さは代表のもの。 */
  readonly shape: PlateShape;
  /** fitted の写りが無く単純な平均にした。 */
  readonly planeUnknown: boolean;
  /** 代表の向き、向きの確度(§16.7.2)。 */
  readonly direction: ClusterDirection;
  /** 残す読みの id(代表と良さの順で 4 つまで)。 */
  readonly keep: readonly string[];
}

/** 写りの形が 1 つも無いときの形(面を求められなかった印を立てる)。 */
const NO_SHAPE: PlaneShape = { kind: 'plane', center: [0, 0, 0], n: [0, 0, 1], e1: [1, 0, 0], e2: [0, 1, 0], w: 0, h: 0, fitted: false };

const byDecideRank = (a: DecideItem, b: DecideItem): number =>
  CONFIDENCE_RANK[a.reading.confidence] - CONFIDENCE_RANK[b.reading.confidence] || b.quality - a.quality || a.imageId - b.imageId || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

const byKeepRank = (a: DecideItem, b: DecideItem): number => b.quality - a.quality || a.imageId - b.imageId || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

interface WeightedShape {
  readonly shape: PlateShape;
  readonly quality: number;
}

/** 重み付きの平均の中心と向き(平らな面は法線、円筒は軸と外向き)。向きは基準との内積が負なら反転して足す。 */
function averageShape(base: PlateShape, entries: readonly WeightedShape[], weighted: boolean): PlateShape {
  const total = entries.reduce((s, e) => s + e.quality, 0);
  const useQuality = weighted && total > 0;
  const weightOf = (e: WeightedShape): number => (useQuality ? e.quality : 1);
  const sumW = entries.reduce((s, e) => s + weightOf(e), 0);
  let center: Vec3Tuple = [0, 0, 0];
  for (const e of entries) center = add(center, scale(e.shape.center, weightOf(e) / sumW));
  const signed = (ref: Vec3Tuple, v: Vec3Tuple): Vec3Tuple => (dot(ref, v) < 0 ? scale(v, -1) : v);
  let nSum: Vec3Tuple = [0, 0, 0];
  for (const e of entries) nSum = add(nSum, scale(signed(base.n, e.shape.n), weightOf(e)));
  const n = normalize(nSum) ?? base.n;
  if (base.kind === 'plane') {
    const e2 = normalize(sub(base.e2, scale(n, dot(base.e2, n)))) ?? base.e2;
    return { ...base, center, n, e2, e1: cross(e2, n), fitted: weighted };
  }
  let aSum: Vec3Tuple = [0, 0, 0];
  for (const e of entries) if (e.shape.kind === 'cylinder') aSum = add(aSum, scale(signed(base.axis, e.shape.axis), weightOf(e)));
  const axis = orientAxis(normalize(aSum) ?? base.axis);
  const nOnAxis = normalize(sub(n, scale(axis, dot(n, axis)))) ?? base.n;
  return { ...base, center, axis, n: nOnAxis, fitted: weighted };
}

/** 向きと向きの確度(§16.7.2): 2 つ以上の写り(画像 ID で数える)の読みで同じ区分になり、one では 3D の向きの角が 30° 以内のときだけ高。 */
function decideDirection(direction: DirectionKind, rep: DecideItem | null, items: readonly DecideItem[]): ClusterDirection {
  if (direction === 'none') return { kind: 'none', class: 'absent', vector: null, confidence: null };
  if (rep === null) return { kind: direction, class: 'unknown', vector: null, confidence: null };
  const r = rep.reading;
  const agrees = (it: DecideItem): boolean => {
    const o = it.reading;
    if (o.directionClass !== r.directionClass) return false;
    if (r.directionClass !== 'one') return true;
    return r.direction3d !== null && o.direction3d !== null && dot(r.direction3d, o.direction3d) >= cosDeg(DIRECTION_ANGLE_MAX_DEG) - EPS;
  };
  const images = new Set(items.filter(agrees).map((it) => it.imageId));
  return { kind: direction, class: r.directionClass, vector: r.direction3d, confidence: images.size >= 2 ? 'high' : 'review' };
}

/** 代表・確度の上げ・位置と向き・残す読み(§16.7.2)。items が空なら代表 null で例外を投げずに確度 unreadable。shapes だけの写り(読まなかった写り)は extraShapes で位置の平均に入れる。 */
export function decideReadings(
  items: readonly DecideItem[],
  direction: DirectionKind,
  extraShapes: readonly { readonly shape: PlateShape; readonly quality: number }[] = [],
): Decision {
  const ranked = [...items].sort(byDecideRank);
  const rep = ranked[0] ?? null;

  let confidence: Confidence = rep?.reading.confidence ?? 'unreadable';
  if (rep !== null && rep.reading.key !== '') {
    // 同じ鍵の読みが別の写り(画像 ID で数える)に合わせて 2 つ以上あれば 1 段上げる。読めないは上げない。
    const images = new Set(items.filter((it) => it.reading.key === rep.reading.key).map((it) => it.imageId));
    if (images.size >= 2) confidence = RAISE[confidence];
  }

  const all: WeightedShape[] = [...items.map((it) => ({ shape: it.shape, quality: it.quality })), ...extraShapes];
  const base = rep?.shape ?? [...extraShapes].sort((a, b) => b.quality - a.quality)[0]?.shape ?? NO_SHAPE;
  const sameKind = all.filter((e) => e.shape.kind === base.kind);
  const fitted = sameKind.filter((e) => e.shape.fitted);
  const planeUnknown = fitted.length === 0;
  const shape = sameKind.length === 0 ? { ...base, fitted: false } : averageShape(base, planeUnknown ? sameKind : fitted, !planeUnknown);

  const keep = rep === null ? [] : [rep.id, ...[...items].filter((it) => it !== rep).sort(byKeepRank).slice(0, KEEP_READINGS - 1).map((it) => it.id)];

  return { representative: rep?.id ?? null, confidence, shape, planeUnknown, direction: decideDirection(direction, rep, items), keep };
}

/** プレートの中心に近い 3 枚の画像 ID と距離(距離の近い順、同じなら画像 ID の昇順)。 */
export function nearPanos(center: Vec3Tuple, panos: readonly { readonly imageId: number; readonly position: Vec3Tuple }[]): NearPano[] {
  return panos
    .map((p) => ({ imageId: p.imageId, distance: length(sub(p.position, center)) }))
    .sort((a, b) => a.distance - b.distance || a.imageId - b.imageId)
    .slice(0, NEAR_PANOS);
}
