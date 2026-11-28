// 落とす(詳細設計 §65.10)。three も Angular も知らない。座標はすべて I(索引の原点 o からの相対・サイトの軸)。
// 1. 始点(xy と走査の始まりの高さ H) 2. 足元の格子を柱に束ねる 3. 柱ごとの支持の鍵 4. 鍵を高い順に掃き、接している柱が要る数に届く最も高い支持 5. 落下先
// 6. 置いて確かめる(採った支持の接地の除外範囲の点を数えずに、持ち上げ。§65.20)。
import type { Vec3 } from '../../shared/node-box.ts';
import { type ContactCollect, type ContactModel, type ContactResult, type ContactSettings, type GroundRef, type Quat, type ShapePort, counterpartsInRange, groundSkip, judgeContact } from './contact.ts';
import type { HeightMap } from './height-map.ts';
import { type OccupancyIndex, forEachPointInBox, insideOrientedBox } from './occupancy-index.ts';
import { PHYSICS_BISECT_STEPS, PHYSICS_SUPPORT_MIN_COLUMNS } from './physics-constants.ts';
import type { FaceKind } from './surface-normal.ts';

/** 落とすが読む設定(§65.2.1 の値。v は開いているサイトの値)。 */
export interface DropSettings extends ContactSettings {
  readonly voxel: number;
  readonly stepHeight: number;
  readonly supportRatio: number;
  readonly fallback: 'boxBottom' | 'floorZ';
  readonly stack: boolean;
  readonly direction: 'down' | 'up' | 'face';
}

/** 落とす手がかり(I)。 */
export interface DropStart {
  readonly point: Vec3;
  readonly face: FaceKind;
}

export interface DropInput {
  readonly index: OccupancyIndex;
  readonly shape: ShapePort;
  readonly quaternion: Quat;
  /** 今の位置(I)。 */
  readonly position: Vec3;
  /** 手がかり(無ければ今の位置から落とし直す)。 */
  readonly hint: DropStart | null;
  readonly map: HeightMap;
  readonly others: readonly ContactModel[];
  readonly settings: DropSettings;
  /** floorZ の落下先: xy(I)と H(I)を受け、床が H 以下で最も高い階の床(I)。階が無ければ null。 */
  readonly floorBelow?: (x: number, y: number, h: number) => number | null;
  /** 真なら今の xy を保つ(再配置。§13.19 の基準点の扱いを崩さない)。横向きの面では、壁に最も近い面が手がかりの点からクリアランスだけ離れるまでだけ法線の向きへ動かす。 */
  readonly keepXY?: boolean;
}

/** 落とし直し(§65.10 の 2〜5)が読む分。 */
export type SettleInput = Pick<DropInput, 'index' | 'map' | 'others' | 'settings' | 'floorBelow'>;

export type DropKind = 'support' | 'fallback' | 'outside' | 'unsupported';

export interface DropResult {
  readonly position: Vec3;
  readonly kind: DropKind;
  /** 支持の割合(窓に鍵を持つ下面の柱 ÷ 足元の下面の柱。support のときだけ。他は null)。 */
  readonly ratio: number | null;
  /** 置いた位置の当たり(接触点つき)。outside・unsupported では null。 */
  readonly contact: ContactResult | null;
  /** 置いたときの支持(support のときだけ。持ち上げても変えない。他の種類は null。§65.20.1)。 */
  readonly ground: GroundRef | null;
}

/**
 * 落とし直しの選び方。requireRatio が偽なら支持に要る割合を見ず(段差の乗り越え。§65.11)、minZ より下へは落とさない。
 * maxSupport があれば、鍵がそれを超える支持を選ばない(当たりが残る水平の移動の支持の上限。§65.21)。
 */
export interface SettleOptions {
  readonly requireRatio?: boolean;
  readonly minZ?: number;
  readonly maxSupport?: number;
}

export interface Settled {
  readonly z: number;
  readonly kind: 'support' | 'fallback';
  readonly ratio: number | null;
  /** support のとき採った支持の高さ(鍵 anchor。I の z)。fallback は null。下限 minZ で位置を上げても採った支持のまま(§65.20.1)。 */
  readonly support: number | null;
}

/** 始点(§65.10 の 1)。xy は位置の xy、h は H。 */
export function dropStart(input: DropInput): { readonly x: number; readonly y: number; readonly h: number } {
  const { hint, map, position, settings } = input;
  if (hint === null) return { x: position[0], y: position[1], h: position[2] + map.lowest + settings.stepHeight };
  if (input.keepXY === true) {
    const h = dropStart({ ...input, keepXY: false }).h;
    if (hint.face.kind !== 'side') return { x: position[0], y: position[1], h };
    // 計画が決めた xy を保ち、姿勢を当てた形の箱のうち法線の向きで壁に最も近い所が当たった点からクリアランスだけ離れるまでだけ法線の向きへ動かす(すでに離れていれば動かさない)。
    const [dx, dy] = hint.face.dir;
    const e = -input.shape.support({ position, quaternion: input.quaternion }, [-dx, -dy, 0]);
    const gap = position[0] * dx + position[1] * dy + e - (hint.point[0] * dx + hint.point[1] * dy);
    const shift = Math.max(0, settings.clearance - gap);
    return { x: position[0] + dx * shift, y: position[1] + dy * shift, h };
  }
  const [px, py, pz] = hint.point;
  switch (hint.face.kind) {
    case 'up':
      return { x: px, y: py, h: pz + settings.stepHeight };
    case 'down':
      return { x: px, y: py, h: pz - map.height - settings.clearance };
    case 'side': {
      const [dx, dy] = hint.face.dir;
      // 姿勢を当てた形の箱の壁に最も近い所が、当たった点から法線の向きへクリアランスだけ離れる位置(軸に平行な外接箱で測ると、回したモデルは余計に離れる)。
      const d = input.shape.support({ position, quaternion: input.quaternion }, [-dx, -dy, 0]) + settings.clearance;
      return { x: px + dx * d, y: py + dy * d, h: pz };
    }
  }
}

/** 支持の柱(足元の格子を一辺 max(格子の間隔, v) に束ねたもの。§65.10 の 2)。 */
export interface SupportColumn {
  /** 柱の番号(柱の格子の左下からの x・y の番号)。 */
  readonly i: number;
  readonly j: number;
  /** 柱の中心(位置からの相対の xy)。 */
  readonly x: number;
  readonly y: number;
  /** 柱の中の足元の格子の最も低い底の、最も低い格子からの高さ(0 以上)。柱の鍵 = 支持の高さ − off。 */
  readonly off: number;
  /** 足元の下面の格子を含むか(接している数に数える柱)。 */
  readonly base: boolean;
}

/** 支持の柱の並び。 */
export interface SupportColumns {
  /** 柱の一辺 = max(底面の格子の間隔, v)。 */
  readonly size: number;
  /** 柱の格子の左下の角(位置からの相対の xy。高さマップの格子と同じ)と柱の格子の数。 */
  readonly minX: number;
  readonly minY: number;
  readonly nx: number;
  readonly ny: number;
  /** 高さマップの格子の幅と奥行き(柱の格子の右端・上端はここで切る。足元の外の点を柱に入れない)。 */
  readonly width: number;
  readonly depth: number;
  readonly columns: readonly SupportColumn[];
  /** 足元の下面の柱の数。 */
  readonly baseCount: number;
}

/**
 * 足元の格子を一辺 max(格子の間隔, v) の重ならない柱に束ねる(§65.10 の 2。高さマップと同じ左下の角から切り、格子は中心の入る柱へ)。
 * 代表点は v のボクセルに 1 つなので、柱を v より細くすると支持の無い柱が増えて接している割合が薄まる。格子の間隔が v 以上なら柱は格子そのもの。
 */
export function supportColumns(map: HeightMap, settings: Pick<DropSettings, 'voxel' | 'stepHeight'>): SupportColumns {
  const size = Math.max(map.spacing, settings.voxel > 0 ? settings.voxel : 0);
  const width = map.nx * map.spacing;
  const depth = map.ny * map.spacing;
  const ncx = Math.max(1, Math.ceil(width / size - 1e-9));
  const ncy = Math.max(1, Math.ceil(depth / size - 1e-9));
  const groups = new Map<number, { off: number; base: boolean; readonly i: number; readonly j: number }>();
  for (let j = 0; j < map.ny; j++) {
    for (let i = 0; i < map.nx; i++) {
      const h = map.heights[i + map.nx * j]!;
      if (Number.isNaN(h)) continue;
      const ci = size === map.spacing ? i : Math.floor(((i + 0.5) * map.spacing) / size);
      const cj = size === map.spacing ? j : Math.floor(((j + 0.5) * map.spacing) / size);
      const key = ci + ncx * cj;
      const off = h - map.lowest;
      const base = h <= map.lowest + settings.stepHeight;
      const g = groups.get(key);
      if (g === undefined) groups.set(key, { off, base, i: ci, j: cj });
      else {
        g.off = Math.min(g.off, off);
        g.base ||= base;
      }
    }
  }
  const columns: SupportColumn[] = [];
  let baseCount = 0;
  for (const g of [...groups.values()].sort((a, b) => a.j - b.j || a.i - b.i)) {
    const x0 = g.i * size;
    const y0 = g.j * size;
    const x1 = Math.min((g.i + 1) * size, width);
    const y1 = Math.min((g.j + 1) * size, depth);
    columns.push({ i: g.i, j: g.j, x: map.minX + (x0 + x1) / 2, y: map.minY + (y0 + y1) / 2, off: g.off, base: g.base });
    if (g.base) baseCount++;
  }
  return { size, minX: map.minX, minY: map.minY, nx: ncx, ny: ncy, width, depth, columns, baseCount };
}

/**
 * 支持に要る柱の数(§65.10 の 4)。min(下面の柱の数, max(ceil(下面の柱の数 × 割合), PHYSICS_SUPPORT_MIN_COLUMNS))。
 * 足元の下面の柱が下限より少なければその数(1・2 点の浮いた点で支えない。足元が 1 柱ならその 1 柱で乗る)。
 */
export function requiredColumns(baseCount: number, supportRatio: number): number {
  if (baseCount <= 0) return 1;
  let t = Math.ceil(baseCount * supportRatio);
  // 割合 × 数の丸めで 1 つ多くならないように、t − 1 でも割合を満たすなら下げる(100 × 0.3 = 30.000000000000004 は 30 で足りる)。
  while (t > 1 && (t - 1) / baseCount >= supportRatio) t--;
  t = Math.max(1, t);
  return Math.min(baseCount, Math.max(t, PHYSICS_SUPPORT_MIN_COLUMNS));
}

/** 積み重ねの相手を外接箱で絞るときの丸めの幅(m)。外接箱の境にちょうど載る面を外さない。 */
const STACK_BOUNDS_EPS_M = 1e-6;
/** bitmap の重なりの境の許し(m。occupancy-index.ts の columnTop と同じ値)。 */
const BITMAP_BOUND_EPS = 1e-9;

/**
 * 柱ごとの支持の鍵(支持の高さ − 柱の off)と持ち主の柱を集める(§65.10 の 3)。柱の底は H + off で、それより下(未満)の支持だけを鍵にする。
 * 点群は足元の矩形・柱の底の最大までの箱を 1 回だけ走査する。支持の高さは columnTop と同じく points は z、bitmap は球の頂(中心 + h√3)。
 * 柱は点(bitmap は中心)の xy を足元の矩形へ寄せた位置で決め(左・下の境を含み右・上を含まない。最も外の線は端の柱)、寄せた量が h を超える点は捨てる。
 * points は単精度の代表点と比べるので境と柱の底を単精度へ丸め、bitmap は columnTop と同じく倍精度で xy の箱(中心 ± h)が足元に掛かるボクセルを拾う。
 * 積み重ねなら相手のモデルへ柱の中心から真下のレイを柱ごとに 1 本(答えの変わらない相手・柱には打たない)。
 * maxSupport(任意)があれば、鍵がそれを超えるもの(点・レイの答え − 柱の off)を鍵に入れない(ちょうどは入れる。§65.21.1)。
 */
export function supportKeys(input: SettleInput, cols: SupportColumns, x: number, y: number, hStart: number, maxSupport?: number): { readonly keys: Float64Array; readonly owner: Int32Array } {
  const { index, settings, others } = input;
  const keys: number[] = [];
  const owner: number[] = [];
  const columns = cols.columns;
  const cap = maxSupport ?? Infinity;
  if (columns.length === 0) return { keys: new Float64Array(0), owner: new Int32Array(0) };
  let topZ = -Infinity;
  for (const c of columns) topZ = Math.max(topZ, hStart + c.off);
  if (settings.targets.cloud) {
    const { size, nx, ny } = cols;
    const points = index.kind === 'points';
    // points は単精度の代表点と比べるので、柱の格子の線と柱の底を単精度へ丸める(隣り合う柱で同じ値を使うので重なりも隙間も無い)。
    const round = points ? Math.fround : (v: number): number => v;
    const ox = x + cols.minX;
    const oy = y + cols.minY;
    const bx = Float64Array.from({ length: nx + 1 }, (_, i) => round(ox + Math.min(i * size, cols.width)));
    const by = Float64Array.from({ length: ny + 1 }, (_, j) => round(oy + Math.min(j * size, cols.depth)));
    const at = new Int32Array(nx * ny).fill(-1);
    columns.forEach((c, k) => {
      at[c.i + nx * c.j] = k;
    });
    const bottom = columns.map((c) => round(hStart + c.off));
    const lineOf = (lines: Float64Array, n: number, o: number, v: number): number => {
      let i = Math.floor((v - o) / size);
      if (i < 0) i = 0;
      if (i > n - 1) i = n - 1;
      while (i > 0 && v < lines[i]!) i--;
      while (i < n - 1 && v >= lines[i + 1]!) i++;
      // 呼び手が v を [lines[0], lines[n]] に寄せてから呼ぶので、-1 には来ない(mmview2 と同じ形のまま残す)。
      return v >= lines[i]! && (v < lines[i + 1]! || (i === n - 1 && v === lines[n]!)) ? i : /* v8 ignore next -- v は [lines[0], lines[n]] に寄せてある */ -1;
    };
    const x0 = bx[0]!;
    const x1 = bx[nx]!;
    const y0 = by[0]!;
    const y1 = by[ny]!;
    forEachPointInBox(index, { min: [x0, y0, index.grid.min[2]], max: [x1, y1, topZ] }, (px, py, pz, h) => {
      // 足元の矩形へ寄せる。寄せた量が h を超える点は足元に掛からない(points は h 0 で、走査の箱の外の点は来ない)。
      const e = h === 0 ? 0 : h + BITMAP_BOUND_EPS;
      if (px + e < x0 || px - e > x1 || py + e < y0 || py - e > y1) return true;
      const cx = px < x0 ? x0 : px > x1 ? x1 : px;
      const cy = py < y0 ? y0 : py > y1 ? y1 : py;
      const i = lineOf(bx, nx, ox, cx);
      const j = i < 0 ? /* v8 ignore next -- cx は [x0, x1] に寄せてあり lineOf は -1 を返さない */ -1 : lineOf(by, ny, oy, cy);
      /* v8 ignore next -- cy は [y0, y1] に寄せてあり lineOf は -1 を返さない */
      if (j < 0) return true;
      const k = at[i + nx * j]!;
      if (k < 0) return true;
      const support = h === 0 ? pz : pz + h * Math.sqrt(3);
      if (support >= bottom[k]! || support - columns[k]!.off > cap) return true;
      keys.push(support - columns[k]!.off);
      owner.push(k);
      return true;
    });
  }
  if (settings.stack && settings.targets.models) {
    // 当たり判定のモデルの相手と同じ絞り方(範囲と交わる相手)に、外接箱の xy が足元と重なり、底が柱の底の最大より下のものに限る。
    // 柱ごとにも、柱の中心が外接箱の xy の外・外接箱の底が柱の底以上の相手には打たない(真下のレイは当たらないか、柱の底より下にならない。答えは同じ)。
    const fx0 = x + cols.minX;
    const fy0 = y + cols.minY;
    const fx1 = fx0 + cols.width;
    const fy1 = fy0 + cols.depth;
    const E = STACK_BOUNDS_EPS_M;
    const counterparts = counterpartsInRange(index, others).filter(({ bounds: b }) => b.min[0] - E <= fx1 && b.max[0] + E >= fx0 && b.min[1] - E <= fy1 && b.max[1] + E >= fy0 && b.min[2] - E < topZ);
    columns.forEach((c, k) => {
      const bottom = hStart + c.off;
      const px = x + c.x;
      const py = y + c.y;
      let best: number | null = null;
      for (const o of counterparts) {
        const b = o.bounds;
        if (px < b.min[0] - E || px > b.max[0] + E || py < b.min[1] - E || py > b.max[1] + E || b.min[2] - E >= bottom) continue;
        const z = o.shape.raycastDown(o.pose, [px, py, bottom]);
        if (z !== null && z < bottom && (best === null || z > best)) best = z;
      }
      if (best !== null && best - c.off <= cap) {
        keys.push(best - c.off);
        owner.push(k);
      }
    });
  }
  return { keys: Float64Array.from(keys), owner: Int32Array.from(owner) };
}

/** 支持の走査の答え: 底の最も低い格子の底を置く高さ(鍵)と、窓に鍵を持つ下面の柱の数。 */
export interface SupportFound {
  readonly anchor: number;
  readonly touching: number;
}

/**
 * 支持の高さを 1 回の走査で求める(§65.10 の 4。規則 ratio)。鍵を高い順に掃き、窓 [k − band, k] に鍵を持つ下面の柱(柱ごとに 1 と数える)が
 * need 以上になる最も高い k を返す。無ければ null。「接している柱が足りなければその支持を飛ばして下を探す」を回数の上限なしで最後まで行ったのと同じ答え。
 */
export function sweepSupport(keys: Float64Array, owner: Int32Array, cols: Pick<SupportColumns, 'columns'>, band: number, need: number): SupportFound | null {
  const n = keys.length;
  if (n === 0) return null;
  const order = new Uint32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  order.sort((a, b) => keys[b]! - keys[a]! || a - b);
  const inBand = new Int32Array(cols.columns.length);
  let touching = 0;
  let tail = 0;
  for (let head = 0; head < n; head++) {
    const a = keys[order[head]!]!;
    // 窓 [a − band, a] に入る鍵を足す(差で比べる: a − k ≤ band)。
    while (tail < n && a - keys[order[tail]!]! <= band) {
      const k = owner[order[tail]!]!;
      if (cols.columns[k]!.base && inBand[k]!++ === 0) touching++;
      tail++;
    }
    if (touching >= need) return { anchor: a, touching };
    // a の支持を飛ばす(同じ高さの別の柱の鍵は次の head で外れる)。
    const k = owner[order[head]!]!;
    if (cols.columns[k]!.base && --inBand[k]! === 0) touching--;
  }
  return null;
}

/** 規則 any(§65.10・§65.11 の段差の乗り越え): 全部の柱の鍵の最大(下面の柱かどうかを見ない)。接している柱の数は割合の報告のためだけに数える。鍵が無ければ null。 */
export function highestSupport(keys: Float64Array, owner: Int32Array, cols: Pick<SupportColumns, 'columns'>, band: number): SupportFound | null {
  if (keys.length === 0) return null;
  let anchor = -Infinity;
  for (let i = 0; i < keys.length; i++) if (keys[i]! > anchor) anchor = keys[i]!;
  const seen = new Uint8Array(cols.columns.length);
  let touching = 0;
  for (let i = 0; i < keys.length; i++) {
    const k = owner[i]!;
    if (anchor - keys[i]! <= band && cols.columns[k]!.base && seen[k] === 0) {
      seen[k] = 1;
      touching++;
    }
  }
  return { anchor, touching };
}

/**
 * 支持の高さ support(I の z)に置くときの位置の z(§65.20.1)。底 = 支持 + クリアランス。標本の間に落ちる最も低い角の分(edgeDrop)だけ上げる。
 * settleZ の支持の枝と、水平の移動の p0 の底を上げる読み(sweep.ts の horizontalBase)が共有する。下限 minZ は当てない。
 */
export function supportedZ(map: HeightMap, settings: Pick<DropSettings, 'clearance'>, support: number): number {
  return support - map.lowest + settings.clearance + map.edgeDrop;
}

/**
 * 落とし直し(§65.10 の 2〜5)。xy と H から位置の z を決める。どの高さでも支持に要る柱の数に届かなければ落下先。
 * 足元の柱は、底の最も低い格子を H に置いたときのその柱の底より下を探す。requireRatio が偽(規則 any)なら要る数を使わず、鍵の最大を採る。
 * maxSupport があれば、それを超える鍵を支持に選ばない(残る鍵で選び、選べなければ落下先。§65.21.1)。
 */
export function settleZ(input: SettleInput, x: number, y: number, hStart: number, options: SettleOptions = {}): Settled {
  const { map, settings, index } = input;
  const requireRatio = options.requireRatio ?? true;
  const floor = (z: number): number => (options.minZ === undefined ? z : Math.max(z, options.minZ));
  const cols = supportColumns(map, settings);
  if (cols.columns.length > 0 && cols.baseCount > 0) {
    const { keys, owner } = supportKeys(input, cols, x, y, hStart, options.maxSupport);
    const band = settings.voxel / 2;
    const found = requireRatio ? sweepSupport(keys, owner, cols, band, requiredColumns(cols.baseCount, settings.supportRatio)) : highestSupport(keys, owner, cols, band);
    if (found !== null) return { z: floor(supportedZ(map, settings, found.anchor)), kind: 'support', ratio: found.touching / cols.baseCount, support: found.anchor };
  }
  const boxBottom = -index.box.size[2] / 2;
  let target = boxBottom;
  if (settings.fallback === 'floorZ' && input.floorBelow !== undefined) target = input.floorBelow(x, y, hStart) ?? boxBottom;
  return { z: floor(target - (Number.isNaN(map.lowest) ? 0 : map.lowest)), kind: 'fallback', ratio: null, support: null };
}

/** 落とす(§65.10)。 */
export function drop(input: DropInput): DropResult {
  const { settings, index, hint, shape, quaternion, others } = input;
  if (settings.direction !== 'down') return { position: input.position, kind: 'unsupported', ratio: null, contact: null, ground: null };
  if (hint !== null && !insideOrientedBox(index.box, index.margin, hint.point[0], hint.point[1], hint.point[2])) return { position: input.position, kind: 'outside', ratio: null, contact: null, ground: null };
  const start = dropStart(input);
  const settled = settleZ(input, start.x, start.y, start.h);
  const at = (z: number): Vec3 => [start.x, start.y, z];
  // 支持に置いたときは、採った支持と置いた位置の外接箱で接地の除外範囲を作り、置いた直後と持ち上げの全部に渡す(持ち上げは z だけを変えるので作り直さない。§65.20.2)。
  const ground: GroundRef | null = settled.support !== null ? { support: settled.support } : null;
  const skip = ground !== null ? groundSkip(ground, shape.bounds({ position: at(settled.z), quaternion }), settings) : undefined;
  const judge = (z: number, collect: ContactCollect): ContactResult => judgeContact(index, shape, { position: at(z), quaternion }, others, settings, collect, undefined, undefined, skip);
  const first = judge(settled.z, true);
  const { kind, ratio } = settled;
  if (!first.hit) return { position: at(settled.z), kind, ratio, contact: first, ground };
  // 6. 当たれば stepHeight までを v の刻みで上へ探し、当たらない最も低い刻みとその 1 つ下の間を二分で詰める。
  // 一度に stepHeight を試すと、上や横に物があるときに少し上げれば解ける当たりを残してしまう。どの刻みでも当たればその位置に置いたまま当たりを返す。
  const top = settled.z + settings.stepHeight;
  let lo = settled.z;
  let clear: number | null = null;
  const step = settings.voxel > 0 ? settings.voxel : settings.stepHeight;
  while (clear === null && lo < top) {
    const next = Math.min(top, lo + step);
    if (judge(next, 'hit').hit) lo = next;
    else clear = next;
  }
  if (clear === null) return { position: at(settled.z), kind, ratio, contact: first, ground };
  let hi = clear;
  for (let i = 0; i < PHYSICS_BISECT_STEPS; i++) {
    const mid = (lo + hi) / 2;
    if (judge(mid, 'hit').hit) lo = mid;
    else hi = mid;
  }
  return { position: at(hi), kind, ratio, contact: judge(hi, true), ground };
}
