// プレートの worker の 1 通の処理(詳細設計 §16.5.1・§16.5.2・§16.7)。worker の入口 plate.worker.ts はこれを呼ぶだけ。
// 点の保持と LRU は label-core.ts の LabelCore を中に持って使い回す(begin・need・node をそのまま渡し、持っている点を heldNode で読む)。
// 写りの範囲の中の点を §15.7.2 の classify で見えて当たったものに絞ってプレートの点とし、面・円筒・場所の判定・グループへの属させ・まとめ・決めを行う。
// 世代の違う通知と形の違う通知は捨てる。上限を超えたら memory を返して持つものを捨てる。
import type { ClusterResult, CropInfo, GroupCandidate, PlaceResult, PlateShape, Reading, UnknownName, Vec3Tuple, ExtentRle } from '../../shared/plate-api.ts';
import { clusterItems, decideReadings, nearPanos, splitByText, type ClusterItem, type DecideItem, type SplitItem } from '../../shared/plate-cluster.ts';
import { matchPlace, type PlaceMatch, type PlaceRule } from '../../shared/plate-group.ts';
import { EQUIRECT_HEIGHT, EQUIRECT_WIDTH, equirectDirection, rotateByQuat } from '../../shared/pano-geometry.ts';
import { add, normalize, sub } from '../../shared/plate-frame.ts';
import { DEPTH_GRID_BYTES, DepthGrid, Projector, VIS_HIT, addPositions, classify } from '../ai/depth-grid.ts';
import { LabelCore, type LabelWorkFiles } from '../ai/label-core.ts';
import type { LabelBegin, LabelResponse } from '../ai/label-protocol.ts';
import {
  CYLINDER_NEIGHBOR_M,
  DEFAULT_RADIUS_RANGE,
  FALLBACK_DEPTH_M,
  buildCylinderShape,
  buildPlaneShape,
  fitCylinder,
  fitPlane,
  isOnCylinder,
  medianDepth,
  planeTolerance,
  plateSeed,
  withinRadius,
  xorshift,
} from './plate-fit.ts';
import { WALL_REACH_M, judgePlace } from './plate-place.ts';
import {
  parsePlateRequest,
  type PlateBegin,
  type PlateCluster,
  type PlateCrops,
  type PlateDecide,
  type PlateGroupRules,
  type PlateNeed,
  type PlateNodeRef,
  type PlatePano,
  type PlatePost,
  type PlateShapeResult,
  type PlateSightingInput,
} from './plate-protocol.ts';

/** 写りの範囲の境からこの画素以内を縁とする(§16.5.1)。 */
export const EDGE_MARGIN_PX = 2;

/** 点の保持だけに使うので、作業の置き場は使わない(呼ばれたら誤り)。 */
const NO_WORK: LabelWorkFiles = {
  write: () => Promise.reject(new Error('plate worker does not write work files')),
  read: () => Promise.reject(new Error('plate worker does not read work files')),
};

// ---- 写りの範囲(4,096 × 2,048 の基準の行の区間) ----

/** 行の区間の列 runs([x0, x1, …])の中で、[lo, hi](両端を含む画素。0〜4,095)が 1 つの区間に収まるか。 */
function pieceCovered(runs: readonly number[], lo: number, hi: number): boolean {
  // x0 ≦ lo の最後の区間を二分探索で探す。
  let a = 0;
  let b = runs.length / 2 - 1;
  let found = -1;
  while (a <= b) {
    const m = (a + b) >> 1;
    if (runs[m * 2]! <= lo) {
      found = m;
      a = m + 1;
    } else b = m - 1;
  }
  return found >= 0 && hi < runs[found * 2 + 1]!;
}

/** 行 y の [lo, hi] が範囲に覆われるか(x は輪。継ぎ目をまたげば 2 つに分けて見る)。 */
export function extentCovers(extent: ExtentRle, y: number, lo: number, hi: number): boolean {
  const row = extent.rows[y - extent.y0];
  if (row === undefined || row.length === 0) return false;
  const W = EQUIRECT_WIDTH;
  if (lo < 0) return pieceCovered(row, lo + W, W - 1) && pieceCovered(row, 0, hi);
  if (hi >= W) return pieceCovered(row, lo, W - 1) && pieceCovered(row, 0, hi - W);
  return pieceCovered(row, lo, hi);
}

/** 画素 (x, y) が範囲の縁(境から 2 px 以内)か。範囲の中の画素について呼ぶ。 */
export function extentOnEdge(extent: ExtentRle, x: number, y: number): boolean {
  for (let dy = -EDGE_MARGIN_PX; dy <= EDGE_MARGIN_PX; dy++) {
    if (!extentCovers(extent, y + dy, x - EDGE_MARGIN_PX, x + EDGE_MARGIN_PX)) return true;
  }
  return false;
}

/** 範囲の重心の視線(局所の単位ベクトル)。画素の中心の方向の和を正規化する。範囲が空なら null。 */
export function extentRay(extent: ExtentRle): Vec3Tuple | null {
  let sx = 0;
  let sy = 0;
  let sz = 0;
  extent.rows.forEach((row, i) => {
    const y = extent.y0 + i + 0.5;
    for (let k = 0; k + 1 < row.length; k += 2) {
      for (let x = row[k]!; x < row[k + 1]!; x++) {
        const d = equirectDirection(EQUIRECT_WIDTH, EQUIRECT_HEIGHT, x + 0.5, y);
        sx += d[0];
        sy += d[1];
        sz += d[2];
      }
    }
  });
  return normalize([sx, sy, sz]);
}

// ---- グループへの属させ(§16.5.2) ----

/** 候補を確からしさの高い順(同じなら選んだグループの順)に当て、最初に合ったグループ。どれにも合わなければ null。選んでいないグループの候補は見ない。 */
export function assignGroup(
  candidates: readonly GroupCandidate[],
  groups: readonly PlateGroupRules[],
  result: PlaceResult,
  match: (rules: readonly PlaceRule[], result: PlaceResult) => PlaceMatch = matchPlace,
): { readonly groupId: string; readonly unknown: readonly UnknownName[] } | null {
  const order = new Map(groups.map((g, i) => [g.groupId, i]));
  const sorted = candidates
    .filter((c) => order.has(c.groupId))
    .sort((a, b) => b.score - a.score || order.get(a.groupId)! - order.get(b.groupId)!);
  for (const c of sorted) {
    const m = match(groups[order.get(c.groupId)!]!.place, result);
    if (m.match) return { groupId: c.groupId, unknown: m.unknown };
  }
  return null;
}

/** 選んだグループの規則の半径の範囲の和(m)。規則に範囲が無ければ既定の 1〜40 cm。 */
export function radiusRangeOf(groups: readonly PlateGroupRules[]): readonly [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (const g of groups) {
    for (const r of g.place) {
      const [a, b] = r.radius === null ? DEFAULT_RADIUS_RANGE : [r.radius[0] / 100, r.radius[1] / 100];
      lo = Math.min(lo, a);
      hi = Math.max(hi, b);
    }
  }
  return lo <= hi ? [lo, hi] : DEFAULT_RADIUS_RANGE;
}

// ---- 1 枚の写りの形と場所(§16.5.2) ----

/** 写り 1 つの点(O からの相対の倍精度)。 */
export interface SightingPoints {
  /** 写りの範囲の中の見えて当たった点。 */
  readonly plate: Float64Array;
  /** 写りの範囲の中の点(分類を問わない。面を求められないときの奥行きに使う)。 */
  readonly extent: Float64Array;
  /** 周りの点(中心から水平に 0.75 m の柱の点)。 */
  readonly around: Float64Array;
}

/** 写り 1 つの形と場所の判定(O からの相対)。around は中心を決めてから集めるので関数で受ける。 */
export function sightingShape(
  input: { readonly imageId: number; readonly sightingId: number; readonly pano: Vec3Tuple; readonly ray: Vec3Tuple; readonly plate: Float64Array; readonly extent: Float64Array },
  around: (center: Vec3Tuple) => Float64Array,
  range: readonly [number, number],
): { readonly shape: PlateShape; readonly place: PlaceResult; readonly points: Float64Array } {
  const rng = xorshift(plateSeed(input.imageId, input.sightingId));
  const distance = medianDepth(input.plate, input.pano) ?? medianDepth(input.extent, input.pano) ?? FALLBACK_DEPTH_M;
  const tau = planeTolerance(distance);
  const fit = fitPlane(input.plate, input.pano, tau, rng);
  const plane = buildPlaneShape(input.plate, input.extent, input.pano, input.ray, fit);
  const points = around(plane.shape.center);
  const cyl = fitCylinder(withinRadius(points, plane.shape.center, CYLINDER_NEIGHBOR_M), tau, rng, range);
  let onCylinder: boolean | null = null;
  let shape: PlateShape = plane.shape;
  let cylinderRadius: number | null = null;
  if (cyl.kind === 'none') onCylinder = false;
  else if (cyl.kind === 'fit') {
    onCylinder = isOnCylinder(cyl.fit, plane.shape.center, range);
    if (onCylinder) {
      shape = buildCylinderShape(input.plate, input.pano, input.ray, cyl.fit, plane.shape.center);
      cylinderRadius = cyl.fit.radius;
    }
  }
  const place = judgePlace({ shape, fitted: fit.fitted, onCylinder, cylinderRadius, points, uRange: plane.uRange });
  return { shape, place, points };
}

/** O からの相対の形をサイト座標へ移す。 */
function toSite(shape: PlateShape, o: Vec3Tuple): PlateShape {
  if (shape.kind === 'plane') return { ...shape, center: add(shape.center, o) };
  return { ...shape, center: add(shape.center, o), axisPoint: add(shape.axisPoint, o) };
}

// ---- 状態 ----

interface SightingRecord {
  readonly sightingId: number;
  readonly imageId: number;
  readonly groupId: string;
  /** サイト座標。 */
  readonly shape: PlateShape;
  readonly place: PlaceResult;
  /** 合ったグループの規則で、判定を求められず通した条件。 */
  readonly unknown: readonly UnknownName[];
}

interface RunState {
  readonly begin: PlateBegin;
  /** need の順番 → 挙げたノード。platePano はこの順番のノードの点を使う。 */
  readonly needs: Map<number, readonly PlateNodeRef[]>;
  /** グループに属させた写り。 */
  readonly sightings: Map<number, SightingRecord>;
  readonly groups: Map<string, PlateGroupRules>;
  readonly crops: Map<number, CropInfo>;
}

const keyOf = (r: PlateNodeRef): string => `${r.dataset}/${r.name}`;
const bothFailed = (r: Reading): boolean => r.vlm.status !== 'ok' && r.ocr.status !== 'ok';

export class PlateCore {
  readonly #post: PlatePost;
  readonly #label: LabelCore;
  #generation = -1;
  #state: RunState | null = null;

  constructor(post: PlatePost) {
    this.#post = post;
    this.#label = new LabelCore(NO_WORK, (message: LabelResponse, transfer?: Transferable[]) => {
      // 点の保持が上限を超えたら、こちらの状態も捨てる。missing はそのまま返す。
      if (message.type === 'failure') this.#state = null;
      if (message.type === 'missing' || message.type === 'failure') this.#post(message.type === 'failure' ? { type: 'failure', generation: message.generation, reason: 'memory' } : message, transfer);
    });
  }

  /** worker が持つ点の保持のバイト数。 */
  get heldBytes(): number {
    return this.#label.heldBytes;
  }

  /** グループに属させた写りの数(試験が見る)。 */
  get sightingCount(): number {
    return this.#state?.sightings.size ?? 0;
  }

  /** 1 通を処理する(§16.5.1 の表)。呼び手(worker の入口)は 1 通ずつ順に待つ。 */
  async handlePlateMessage(raw: unknown): Promise<void> {
    const message = parsePlateRequest(raw);
    if (message === null) return;
    if (message.type === 'begin') {
      this.#generation = message.generation;
      this.#state = { begin: message, needs: new Map(), sightings: new Map(), groups: new Map(), crops: new Map() };
      await this.#label.handle(this.#labelBegin(message));
      return;
    }
    const state = this.#state;
    if (message.generation !== this.#generation || state === null) return;
    switch (message.type) {
      case 'need':
        this.#need(state, message);
        await this.#label.handle(message);
        return;
      case 'node':
        await this.#label.handle(message);
        return;
      case 'platePano':
        this.#pano(state, message);
        return;
      case 'plateCrops':
        this.#crops(state, message);
        return;
      case 'cluster':
        this.#cluster(state, message);
        return;
      case 'decide':
        this.#decide(state, message);
        return;
    }
  }

  #labelBegin(begin: PlateBegin, matrices = begin.matrices): LabelBegin {
    return { type: 'begin', generation: begin.generation, runId: begin.runId, origin: begin.origin, matrices, ratio: 0, limits: begin.limits };
  }

  #fail(state: RunState): void {
    // 持つものを全部捨て(点の保持は空の begin で作り直す)、この世代の残りの通知を受けない。
    this.#state = null;
    void this.#label.handle(this.#labelBegin(state.begin, {}));
    this.#post({ type: 'failure', generation: this.#generation, reason: 'memory' });
  }

  #need(state: RunState, message: PlateNeed): void {
    state.needs.set(message.order, message.nodes.map((n) => ({ dataset: n.dataset, name: n.name })));
  }

  #pano(state: RunState, message: PlatePano): void {
    if (DEPTH_GRID_BYTES > state.begin.limits.workBytes) return this.#fail(state);
    for (const g of message.groups) state.groups.set(g.groupId, g);
    const o = state.begin.origin;
    const pano: Vec3Tuple = sub(message.position, o);
    const refs = state.needs.get(message.order) ?? [];
    for (const order of [...state.needs.keys()]) if (order <= message.order) state.needs.delete(order);
    const seen = new Set<string>();
    const nodes: Float32Array[] = [];
    for (const r of refs) {
      if (seen.has(keyOf(r))) continue;
      seen.add(keyOf(r));
      const held = this.#label.heldNode(r.dataset, r.name);
      if (held !== undefined) nodes.push(held.positions);
    }
    const shapes = this.#shapes(message, pano, nodes, o);
    for (const s of shapes.records) state.sightings.set(s.sightingId, s);
    this.#post({ type: 'plateShapes', generation: message.generation, order: message.order, imageId: message.imageId, shapes: shapes.results, heldBytes: this.heldBytes });
  }

  /** 1 枚のパノラマの写りの形・場所・グループ(§16.5.1・§16.5.2)。 */
  #shapes(message: PlatePano, pano: Vec3Tuple, nodes: readonly Float32Array[], o: Vec3Tuple): { readonly results: PlateShapeResult[]; readonly records: SightingRecord[] } {
    const results: PlateShapeResult[] = [];
    const records: SightingRecord[] = [];
    if (message.sightings.length === 0) return { results, records };
    const projector = new Projector(pano, message.quaternion, message.radius);
    const grid = new DepthGrid();
    for (const positions of nodes) addPositions(grid, projector, positions);
    grid.finish();
    // 行ごとに、その行を範囲に持つ写りの番号。
    const byRow: (number[] | undefined)[] = new Array(EQUIRECT_HEIGHT);
    message.sightings.forEach((s, i) => {
      s.extentRle.rows.forEach((row, k) => {
        if (row.length === 0) return;
        const y = s.extentRle.y0 + k;
        (byRow[y] ??= []).push(i);
      });
    });
    const plate: number[][] = message.sightings.map(() => []);
    const extent: number[][] = message.sightings.map(() => []);
    for (const positions of nodes) {
      for (let i = 0; i + 2 < positions.length; i += 3) {
        const x = positions[i]!;
        const y = positions[i + 1]!;
        const z = positions[i + 2]!;
        if (!projector.project(x, y, z)) continue;
        const list = byRow[projector.cutY];
        if (list === undefined) continue;
        for (const si of list) {
          const ext = message.sightings[si]!.extentRle;
          if (!extentCovers(ext, projector.cutY, projector.cutX, projector.cutX)) continue;
          extent[si]!.push(x, y, z);
          const onEdge = extentOnEdge(ext, projector.cutX, projector.cutY);
          if (classify(grid, projector.depthCell, projector.d, true, onEdge) === VIS_HIT) plate[si]!.push(x, y, z);
        }
      }
    }
    const range = radiusRangeOf(message.groups);
    message.sightings.forEach((s, si) => {
      const local = extentRay(s.extentRle) ?? [1, 0, 0];
      const ray = rotateByQuat(message.quaternion, local) as Vec3Tuple;
      const { shape, place } = sightingShape(
        { imageId: message.imageId, sightingId: s.sightingId, pano, ray, plate: Float64Array.from(plate[si]!), extent: Float64Array.from(extent[si]!) },
        (center) => aroundPoints(nodes, center),
        range,
      );
      const site = toSite(shape, o);
      const assigned = assignGroup(s.candidates, message.groups, place);
      results.push({ sightingId: s.sightingId, shape: site, place, groupId: assigned?.groupId ?? null, reason: assigned === null ? 'placeMismatch' : null });
      if (assigned !== null) records.push({ sightingId: s.sightingId, imageId: message.imageId, groupId: assigned.groupId, shape: site, place, unknown: assigned.unknown });
    });
    return { results, records };
  }

  #crops(state: RunState, message: PlateCrops): void {
    for (const c of message.crops) if (state.sightings.has(c.sightingId)) state.crops.set(c.sightingId, c);
  }

  #cluster(state: RunState, message: PlateCluster): void {
    const items: ClusterItem[] = [];
    for (const s of state.sightings.values()) {
      const crop = state.crops.get(s.sightingId);
      if (crop === undefined) continue;
      items.push({ sightingId: s.sightingId, imageId: s.imageId, groupId: s.groupId, shape: s.shape, quality: crop.quality });
    }
    this.#post({ type: 'clusters', generation: message.generation, clusters: clusterItems(items, message.maxDistance) });
  }

  #decide(state: RunState, message: PlateDecide): void {
    const results: ClusterResult[] = [];
    let readFailed = 0;
    for (const cluster of message.clusters) {
      const members = cluster.sightingIds.map((id) => state.sightings.get(id)).filter((s): s is SightingRecord => s !== undefined);
      if (members.length === 0) continue;
      const cropOf = new Map<string, CropInfo>();
      for (const s of members) {
        const c = state.crops.get(s.sightingId);
        if (c !== undefined) cropOf.set(c.cropId, c);
      }
      // 写りごとの使える読み(両方の読み手が失敗した読みは使わない)。
      const readingOf = new Map<number, Reading>();
      for (const r of cluster.readings) {
        const c = cropOf.get(r.cropId);
        if (c !== undefined && !bothFailed(r)) readingOf.set(c.sightingId, r);
      }
      const split: SplitItem[] = members.map((s) => ({ sightingId: s.sightingId, center: s.shape.center, reading: readingOf.get(s.sightingId) ?? null }));
      for (const part of splitByText(split)) {
        const r = this.#decidePart(state, part, readingOf);
        if (r === null) readFailed++;
        else results.push(r);
      }
    }
    this.#post({ type: 'decided', generation: message.generation, results, readFailed });
  }

  /** 分けた 1 つの組を決める(§16.7.2)。読み手の失敗だけで尽きたら null。 */
  #decidePart(state: RunState, part: readonly number[], readingOf: ReadonlyMap<number, Reading>): ClusterResult | null {
    const members = part.map((id) => state.sightings.get(id)!);
    const items: DecideItem[] = [];
    const extra: { shape: PlateShape; quality: number }[] = [];
    let readable = 0;
    for (const s of members) {
      const crop = state.crops.get(s.sightingId);
      const quality = crop?.quality ?? 0;
      if (crop !== undefined && crop.unreadable === null && quality > 0) readable++;
      const reading = readingOf.get(s.sightingId);
      if (reading !== undefined) items.push({ id: reading.cropId, imageId: s.imageId, quality, shape: s.shape, reading });
      else extra.push({ shape: s.shape, quality });
    }
    // 読める写りがあるのに使える読みが無い = 両方の読み手の失敗だけで尽きた(§16.12.3 の readFailed)。
    if (items.length === 0 && readable > 0) return null;
    const group = state.groups.get(members[0]!.groupId)!;
    const decision = decideReadings(items, group.direction, extra);
    const byId = new Map(items.map((it) => [it.id, it]));
    const rep = decision.representative === null ? undefined : byId.get(decision.representative);
    const repSighting = (rep === undefined ? undefined : members.find((s) => state.crops.get(s.sightingId)?.cropId === rep.id)) ?? bestOf(members, state);
    const readings = decision.keep
      .map((id) => byId.get(id)!)
      .sort((a, b) => b.quality - a.quality || a.imageId - b.imageId)
      .map((it) => it.reading);
    const unknown = new Set<UnknownName>(repSighting.unknown);
    if (decision.planeUnknown) unknown.add('plane');
    return {
      groupSnapshot: { groupId: group.groupId, rev: group.rev },
      sightingIds: [...part],
      readings,
      representative: decision.representative,
      confidence: decision.confidence,
      shape: decision.shape,
      place: repSighting.place,
      direction: decision.direction,
      nearPanos: decision.confidence === 'unreadable' ? nearPanos(decision.shape.center, state.begin.panos) : null,
      unknown: [...unknown],
    };
  }
}

/** 良さの最も高い写り(同じなら画像 ID・写りの番号の昇順)。 */
function bestOf(members: readonly SightingRecord[], state: RunState): SightingRecord {
  const q = (s: SightingRecord): number => state.crops.get(s.sightingId)?.quality ?? 0;
  return [...members].sort((a, b) => q(b) - q(a) || a.imageId - b.imageId || a.sightingId - b.sightingId)[0]!;
}

/** 中心から水平に 0.75 m の柱の点(床と天井・壁・円筒の判定に使う)。 */
export function aroundPoints(nodes: readonly Float32Array[], center: Vec3Tuple): Float64Array {
  const out: number[] = [];
  const r2 = WALL_REACH_M * WALL_REACH_M;
  for (const positions of nodes) {
    for (let i = 0; i + 2 < positions.length; i += 3) {
      const dx = positions[i]! - center[0];
      const dy = positions[i + 1]! - center[1];
      if (dx * dx + dy * dy <= r2) out.push(positions[i]!, positions[i + 1]!, positions[i + 2]!);
    }
  }
  return Float64Array.from(out);
}

export type { PlateSightingInput };
