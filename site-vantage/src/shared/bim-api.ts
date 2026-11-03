// 部材の当てはめの IPC の口と部材の型(詳細設計 §18.2・§18.3.1・§18.3.2、機能設計 §17.6・§17.8)。チャネル名・DTO・理由のコード・
// 引数の検証・パラメータの受け付ける値 checkParams・確認の状態の遷移 applyChange・記録の検証 parseBimRecord・設定の既定の厚みを持つ。
// main と renderer が同じ関数を使う。shared は Node も electron も import しない。
// どの値にもファイルのパス・鍵・ポート・推論の部品の中のパスを載せない(§18.3.1 の不変条件)。
import type { CloudVersion, Vec3Tuple } from './ai-api.ts';
import { type CropBox, CROP_MAX_SIZE, CROP_MIN_SIZE, parseCropBox } from './crop.ts';
import type { Result } from './result.ts';

export type { Vec3Tuple };
export type Vec2Tuple = readonly [number, number];

export const BIM_CHANNELS = {
  load: 'bim:load',
  prepare: 'bim:prepare',
  points: 'bim:points',
  fit: 'bim:fit',
  commit: 'bim:commit',
  cancel: 'bim:cancel',
  discard: 'bim:discard',
  update: 'bim:update',
  delete: 'bim:delete',
  export: 'bim:export',
} as const;

/** M→R の知らせ。 */
export const BIM_EVENTS = { progress: 'bim:progress', changed: 'bim:changed' } as const;

// ---- 理由のコード(§18.3.2・§20.3.2)。文言は辞書の bim にだけ置く ----

/** 可否(bim-judge.ts)。objectsUnsupported はオブジェクト化(§20.3.2)。 */
export const BIM_JUDGE_REASONS = ['notInstalled', 'cpuFormUnusable', 'bimUnsupported', 'probing', 'objectsUnsupported'] as const;
/** 準備の拒否(busy は使っている機能、disk は要る空き、labelVersion は版の合わないラベルを添える)。後ろの 4 つはオブジェクト化。 */
export const BIM_PREPARE_REASONS = [
  'busy', 'rangeMismatch', 'tooManyPoints', 'tooFewPoints', 'disk', 'labelVersion', 'recordReadOnly', 'noMembers', 'objectMissing', 'objectUnreadable', 'joinTooLarge',
] as const;
/** 点の受け取りの拒否。 */
export const BIM_POINTS_REASONS = ['badRange'] as const;
/** 実行の失敗(cloudUnreadable は §2.10 の種別を添える)。後ろの 2 つはオブジェクト化。 */
export const BIM_STOP_REASONS = [
  'tooFewPoints', 'cloudUnreadable', 'inputIncomplete', 'inferenceDown', 'inferenceResponse', 'memory', 'disk', 'timeout', 'noClusters', 'splitTooSmall',
] as const;
/** 保存の失敗(保存先の種別は Result の種別そのもので返す)。 */
export const BIM_SAVE_REASONS = ['tooLarge', 'objectMissing'] as const;
/** 書き出しの失敗(schemaInvalid は通らなかった部材の ID を添える)。 */
export const BIM_EXPORT_REASONS = ['nothingToExport', 'schemaInvalid', 'writeFailed', 'tooLarge'] as const;

export type BimReason =
  | (typeof BIM_JUDGE_REASONS)[number]
  | (typeof BIM_PREPARE_REASONS)[number]
  | (typeof BIM_POINTS_REASONS)[number]
  | (typeof BIM_STOP_REASONS)[number]
  | (typeof BIM_SAVE_REASONS)[number]
  | (typeof BIM_EXPORT_REASONS)[number];

/** 区分の和(重なるコードは 1 つに数える)。 */
export const BIM_REASONS: readonly BimReason[] = [
  ...new Set<BimReason>([...BIM_JUDGE_REASONS, ...BIM_PREPARE_REASONS, ...BIM_POINTS_REASONS, ...BIM_STOP_REASONS, ...BIM_SAVE_REASONS, ...BIM_EXPORT_REASONS]),
];
export const isBimReason = (v: unknown): v is BimReason => (BIM_REASONS as readonly unknown[]).includes(v);

/** AiStatus.bim(§18.3.2)。使えなければ reasons に可否の理由(使えれば空)。 */
export interface AiBimStatus {
  readonly usable: boolean;
  readonly reasons: readonly BimReason[];
}

// ---- 部材の型(§18.2.1) ----

export const BIM_KINDS = ['wall', 'floor', 'ceiling', 'column', 'pipe'] as const;
export type BimKind = (typeof BIM_KINDS)[number];
export const isBimKind = (v: unknown): v is BimKind => (BIM_KINDS as readonly unknown[]).includes(v);

export const BIM_STATES = ['candidate', 'approved', 'edited', 'rejected'] as const;
export type BimState = (typeof BIM_STATES)[number];

export const BIM_OPS = ['approve', 'reject', 'revert', 'edit', 'move'] as const;
export type BimOp = (typeof BIM_OPS)[number];
export const BIM_CHANGED_BY = ['fit', ...BIM_OPS] as const;
export type BimChangedBy = (typeof BIM_CHANGED_BY)[number];

export const OPENING_KINDS = ['door', 'window', 'opening'] as const;
export type OpeningKind = (typeof OPENING_KINDS)[number];

/** ラベルの種類の番号(1〜7。0 はなし。機能設計 §17.4.3)。 */
export const BIM_LABEL_KINDS = ['wall', 'floor', 'ceiling', 'column', 'pipe', 'door', 'window'] as const;
export type BimLabelKindName = (typeof BIM_LABEL_KINDS)[number];
/** ラベルの名前(大文字小文字を問わない)から種類の番号。当たらなければ null(機能設計 §17.9.2)。 */
export function labelKindOfName(name: string): number | null {
  const i = (BIM_LABEL_KINDS as readonly string[]).indexOf(name.trim().toLowerCase());
  return i < 0 ? null : i + 1;
}

/** 種類ごとの色と開口の枠の色(機能設計 §17.9.5)。 */
export const BIM_COLORS: Readonly<Record<BimKind, string>> = { wall: '#4c8bf5', floor: '#7cb342', ceiling: '#ab47bc', column: '#fb8c00', pipe: '#00acc1' };
export const OPENING_COLORS: Readonly<Record<OpeningKind, string>> = { door: '#e53935', window: '#fdd835', opening: '#9e9e9e' };

export interface WallOpening {
  readonly id: string;
  readonly kind: OpeningKind;
  /** 始点からの距離(m)。 */
  readonly u: number;
  /** 壁の下端からの高さ(m)。 */
  readonly v: number;
  readonly width: number;
  readonly height: number;
}

export interface WallParams {
  readonly start: Vec2Tuple;
  readonly end: Vec2Tuple;
  readonly thickness: number;
  readonly bottom: number;
  readonly top: number;
  readonly openings: readonly WallOpening[];
}

export interface SlabParams {
  readonly outline: readonly Vec2Tuple[];
  readonly height: number;
  readonly thickness: number;
}

export type ColumnSection = { readonly shape: 'rect'; readonly width: number; readonly depth: number; readonly angle: number } | { readonly shape: 'circle'; readonly diameter: number };

export interface ColumnParams {
  readonly position: Vec2Tuple;
  readonly section: ColumnSection;
  readonly bottom: number;
  readonly top: number;
}

export interface PipeParams {
  readonly axis: readonly Vec3Tuple[];
  readonly diameters: readonly number[];
}

export interface BimParamsOf {
  readonly wall: WallParams;
  readonly floor: SlabParams;
  readonly ceiling: SlabParams;
  readonly column: ColumnParams;
  readonly pipe: PipeParams;
}
export type BimParams = BimParamsOf[BimKind];

/** 種類とパラメータの組(判別の共用体)。 */
export type BimShape = { readonly [K in BimKind]: { readonly kind: K; readonly params: BimParamsOf[K] } }[BimKind];

export interface BimEvidencePanorama {
  readonly imageId: number;
  readonly visibleRatio: number;
  readonly distance: number;
}

export interface BimEvidence {
  readonly confidence: number;
  readonly points: number;
  readonly rmsMm: number;
  readonly p95Mm: number;
  readonly coverage: number;
  readonly labelRatio: number | null;
  readonly hullOutline: boolean;
  readonly panoramas: readonly BimEvidencePanorama[];
}

export interface BimExternal {
  readonly plateRecordId: string | null;
  readonly equipmentKey: string | null;
  readonly poiId: string | null;
}

interface BimMemberBase {
  readonly id: string;
  readonly seq: number;
  readonly state: BimState;
  readonly defaultThickness: boolean;
  readonly evidence: BimEvidence;
  readonly external: BimExternal;
  readonly runId: string;
  readonly changedAt: string;
  readonly changedBy: BimChangedBy;
}

/** 部材(§18.2.1)。fitted は作った時の params の写し。 */
export type BimMember = { readonly [K in BimKind]: BimMemberBase & { readonly kind: K; readonly params: BimParamsOf[K]; readonly fitted: BimParamsOf[K] } }[BimKind];

/** 当てはめの結果の部材(§18.3.3。id・seq・state を持たない。main が原点を足し戻してサイト座標にしたもの)。 */
export type BimFittedMember = { readonly [K in BimKind]: { readonly kind: K; readonly params: BimParamsOf[K]; readonly defaultThickness: boolean; readonly evidence: BimEvidence } }[BimKind];

// ---- 上限(§18.9) ----

export const BIM_LIMITS = {
  /** 1 つの塊の点(bim:points)。 */
  chunkPoints: 2_000_000,
  /** 見積もりの上限と下限。 */
  estimateMax: 30_000_000,
  estimateMin: 10_000,
  /** 送った点の下限(bim:fit)。 */
  pointsMin: 10_000,
  /** 記録 1 件の大きさ・部材・実行の記録。 */
  recordBytes: 16 * 1024 * 1024,
  members: 10_000,
  runs: 100,
  labels: 16,
  changes: 10_000,
  openings: 100,
  outlineMin: 3,
  outlineMax: 500,
  pipeVerticesMin: 2,
  pipeVerticesMax: 100,
  evidencePanoramas: 5,
  externalMax: 256,
  kindNameMax: 32,
  /** 座標の絶対値(m)。 */
  coordMax: 1e7,
} as const;

/** 1 点のバイト数(float32 × 3 と種類の番号。形 2 は §20.3.4)。 */
export const BIM_POINT_BYTES = 13;
export const BIM_POINT_BYTES_OBJECTS = 16;

// ---- 受け付ける値(checkParams。機能設計 §17.6.2) ----

export const BIM_PARAM_REASONS = [
  'shape', 'notFinite', 'coordRange', 'wallLength', 'thickness', 'wallHeight',
  'openingCount', 'openingKind', 'openingId', 'openingU', 'openingWidth', 'openingV', 'openingHeight', 'openingOverlap',
  'outlineVertices', 'outlineSelfIntersect', 'outlineArea',
  'sectionShape', 'columnSize', 'columnHeight',
  'pipeVertices', 'pipeSegment', 'pipeDiameter', 'pipeDiameterCount',
] as const;
export type BimParamReason = (typeof BIM_PARAM_REASONS)[number];

export const BIM_PARAM_RANGES = {
  wallLengthMin: 0.05,
  thicknessMin: 0.01,
  thicknessMax: 2.0,
  openingMin: 0.05,
  areaMin: 0.01,
  columnMin: 0.01,
  pipeSegmentMin: 0.01,
  diameterMin: 0.005,
  diameterMax: 2.0,
} as const;

/** 境の比べの幅(遠い座標の引き算の丸めを吸う)。 */
const EPS = 1e-9;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const hasExactKeys = (o: Record<string, unknown>, keys: readonly string[]): boolean => {
  const own = Object.keys(o);
  return own.length === keys.length && keys.every((k) => Object.hasOwn(o, k));
};
const isNum = (v: unknown): v is number => typeof v === 'number';
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isSafeCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
export const isBimUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

/** 数値の検査の結果(形の誤り・有限でない・座標の範囲の外)。 */
type NumCheck = 'shape' | 'notFinite' | 'coordRange' | null;
const numCheck = (v: unknown, coord: boolean): NumCheck => {
  if (!isNum(v)) return 'shape';
  if (!Number.isFinite(v)) return 'notFinite';
  return coord && Math.abs(v) > BIM_LIMITS.coordMax ? 'coordRange' : null;
};
const vecCheck = (v: unknown, n: 2 | 3): NumCheck => {
  if (!Array.isArray(v) || v.length !== n) return 'shape';
  for (const x of v) {
    const c = numCheck(x, true);
    if (c !== null) return c;
  }
  return null;
};
/** 数値の欄を順に確かめ、最初の誤りを返す。 */
const firstOf = (checks: readonly NumCheck[]): NumCheck => checks.find((c) => c !== null) ?? null;

const thicknessOk = (t: number): boolean => t >= BIM_PARAM_RANGES.thicknessMin - EPS && t <= BIM_PARAM_RANGES.thicknessMax + EPS;

function checkOpenings(v: unknown, length: number, height: number): BimParamReason | null {
  if (!Array.isArray(v)) return 'shape';
  if (v.length > BIM_LIMITS.openings) return 'openingCount';
  const rects: [number, number, number, number][] = [];
  const ids = new Set<string>();
  for (const o of v) {
    if (!isRecord(o) || !hasExactKeys(o, ['id', 'kind', 'u', 'v', 'width', 'height'])) return 'shape';
    const n = firstOf([numCheck(o['u'], false), numCheck(o['v'], false), numCheck(o['width'], false), numCheck(o['height'], false)]);
    if (n !== null) return n;
    if (!isBimUuid(o['id']) || ids.has(o['id'])) return 'openingId';
    if (!(OPENING_KINDS as readonly unknown[]).includes(o['kind'])) return 'openingKind';
    const u = o['u'] as number;
    const w = o['width'] as number;
    const ov = o['v'] as number;
    const h = o['height'] as number;
    if (u < -EPS) return 'openingU';
    if (w < BIM_PARAM_RANGES.openingMin - EPS || u + w > length + EPS) return 'openingWidth';
    if (ov < -EPS) return 'openingV';
    if (h < BIM_PARAM_RANGES.openingMin - EPS || ov + h > height + EPS) return 'openingHeight';
    ids.add(o['id']);
    rects.push([u, ov, u + w, ov + h]);
  }
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i]!;
      const b = rects[j]!;
      // 内部が重なる(辺が接するのは許す)。
      if (Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > EPS && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > EPS) return 'openingOverlap';
    }
  }
  return null;
}

function checkWall(p: Record<string, unknown>): BimParamReason | null {
  if (!hasExactKeys(p, ['start', 'end', 'thickness', 'bottom', 'top', 'openings'])) return 'shape';
  const n = firstOf([vecCheck(p['start'], 2), vecCheck(p['end'], 2), numCheck(p['thickness'], false), numCheck(p['bottom'], true), numCheck(p['top'], true)]);
  if (n !== null) return n;
  const s = p['start'] as Vec2Tuple;
  const e = p['end'] as Vec2Tuple;
  const length = Math.hypot(e[0] - s[0], e[1] - s[1]);
  if (length < BIM_PARAM_RANGES.wallLengthMin - EPS) return 'wallLength';
  if (!thicknessOk(p['thickness'] as number)) return 'thickness';
  const height = (p['top'] as number) - (p['bottom'] as number);
  if (!(height > 0)) return 'wallHeight';
  return checkOpenings(p['openings'], length, height);
}

/** 線分 p1-p2 と q1-q2 が交わるか(端点で触れる・共線で重なるも交わる)。 */
function segmentsTouch(p1: Vec2Tuple, p2: Vec2Tuple, q1: Vec2Tuple, q2: Vec2Tuple): boolean {
  const orient = (a: Vec2Tuple, b: Vec2Tuple, c: Vec2Tuple): number => {
    const v = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    return Math.abs(v) <= 1e-12 ? 0 : Math.sign(v);
  };
  const onSeg = (a: Vec2Tuple, b: Vec2Tuple, c: Vec2Tuple): boolean =>
    Math.min(a[0], b[0]) - 1e-12 <= c[0] && c[0] <= Math.max(a[0], b[0]) + 1e-12 && Math.min(a[1], b[1]) - 1e-12 <= c[1] && c[1] <= Math.max(a[1], b[1]) + 1e-12;
  const d1 = orient(q1, q2, p1);
  const d2 = orient(q1, q2, p2);
  const d3 = orient(p1, p2, q1);
  const d4 = orient(p1, p2, q2);
  if (d1 * d2 < 0 && d3 * d4 < 0) return true;
  return (d1 === 0 && onSeg(q1, q2, p1)) || (d2 === 0 && onSeg(q1, q2, p2)) || (d3 === 0 && onSeg(p1, p2, q1)) || (d4 === 0 && onSeg(p1, p2, q2));
}

/** 輪郭の符号付きの面積(最初の頂点からの相対で求める。遠い座標の丸めを避ける)。 */
export function signedArea(outline: readonly Vec2Tuple[]): number {
  if (outline.length < 3) return 0;
  const [ox, oy] = outline[0]!;
  let s = 0;
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i]!;
    const b = outline[(i + 1) % outline.length]!;
    s += (a[0] - ox) * (b[1] - oy) - (b[0] - ox) * (a[1] - oy);
  }
  return s / 2;
}

/** 自分と交差するか(隣でない辺の交わりの総当たり)。 */
export function selfIntersects(outline: readonly Vec2Tuple[]): boolean {
  const n = outline.length;
  const [ox, oy] = outline[0]!;
  const rel = outline.map((p) => [p[0] - ox, p[1] - oy] as const);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      // 隣の辺(i と i+1、最後と最初)は除く。
      if (j === i + 1 || (i === 0 && j === n - 1)) continue;
      if (segmentsTouch(rel[i]!, rel[(i + 1) % n]!, rel[j]!, rel[(j + 1) % n]!)) return true;
    }
  }
  return false;
}

function checkSlab(p: Record<string, unknown>): BimParamReason | null {
  if (!hasExactKeys(p, ['outline', 'height', 'thickness'])) return 'shape';
  const outline = p['outline'];
  if (!Array.isArray(outline)) return 'shape';
  const n = firstOf([...outline.map((q) => vecCheck(q, 2)), numCheck(p['height'], true), numCheck(p['thickness'], false)]);
  if (n !== null) return n;
  if (outline.length < BIM_LIMITS.outlineMin || outline.length > BIM_LIMITS.outlineMax) return 'outlineVertices';
  const pts = outline as Vec2Tuple[];
  if (selfIntersects(pts)) return 'outlineSelfIntersect';
  if (Math.abs(signedArea(pts)) < BIM_PARAM_RANGES.areaMin - EPS) return 'outlineArea';
  return thicknessOk(p['thickness'] as number) ? null : 'thickness';
}

function checkColumn(p: Record<string, unknown>): BimParamReason | null {
  if (!hasExactKeys(p, ['position', 'section', 'bottom', 'top'])) return 'shape';
  const s = p['section'];
  if (!isRecord(s)) return 'shape';
  let dims: unknown[];
  if (s['shape'] === 'rect' && hasExactKeys(s, ['shape', 'width', 'depth', 'angle'])) dims = [s['width'], s['depth']];
  else if (s['shape'] === 'circle' && hasExactKeys(s, ['shape', 'diameter'])) dims = [s['diameter']];
  else return 'sectionShape';
  const n = firstOf([vecCheck(p['position'], 2), ...dims.map((d) => numCheck(d, false)), ...(s['shape'] === 'rect' ? [numCheck(s['angle'], false)] : []), numCheck(p['bottom'], true), numCheck(p['top'], true)]);
  if (n !== null) return n;
  if ((dims as number[]).some((d) => d < BIM_PARAM_RANGES.columnMin - EPS)) return 'columnSize';
  return (p['top'] as number) - (p['bottom'] as number) > 0 ? null : 'columnHeight';
}

function checkPipe(p: Record<string, unknown>): BimParamReason | null {
  if (!hasExactKeys(p, ['axis', 'diameters'])) return 'shape';
  const axis = p['axis'];
  const diameters = p['diameters'];
  if (!Array.isArray(axis) || !Array.isArray(diameters)) return 'shape';
  const n = firstOf([...axis.map((q) => vecCheck(q, 3)), ...diameters.map((d) => numCheck(d, false))]);
  if (n !== null) return n;
  if (axis.length < BIM_LIMITS.pipeVerticesMin || axis.length > BIM_LIMITS.pipeVerticesMax) return 'pipeVertices';
  if (diameters.length !== axis.length - 1) return 'pipeDiameterCount';
  const pts = axis as Vec3Tuple[];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    if (Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) < BIM_PARAM_RANGES.pipeSegmentMin - EPS) return 'pipeSegment';
  }
  const ok = (diameters as number[]).every((d) => d >= BIM_PARAM_RANGES.diameterMin - EPS && d <= BIM_PARAM_RANGES.diameterMax + EPS);
  return ok ? null : 'pipeDiameter';
}

/** 種類とパラメータの受け付ける値。通れば null、通らなければ最初に見つけた違反の理由のコード。値を書き換えない。 */
export function checkParams(kind: unknown, params: unknown): BimParamReason | null {
  if (!isBimKind(kind) || !isRecord(params)) return 'shape';
  switch (kind) {
    case 'wall':
      return checkWall(params);
    case 'floor':
    case 'ceiling':
      return checkSlab(params);
    case 'column':
      return checkColumn(params);
    case 'pipe':
      return checkPipe(params);
  }
}

// ---- 確認の状態と変更(§18.2.2) ----

export interface BimChange {
  readonly op: BimOp;
  /** edit・move の新しい params。 */
  readonly params?: BimParams;
}

export type BimChangeReason = 'op' | 'transition' | 'params' | BimParamReason;
export type BimApplied = { readonly ok: true; readonly member: BimMember } | { readonly ok: false; readonly reason: BimChangeReason };

const ACCEPTS: Readonly<Record<BimOp, readonly BimState[]>> = {
  approve: ['candidate'],
  reject: ['candidate', 'edited'],
  revert: ['approved', 'rejected', 'edited'],
  edit: ['candidate', 'approved', 'rejected', 'edited'],
  move: ['candidate', 'approved', 'rejected', 'edited'],
};
const TO: Readonly<Record<BimOp, BimState>> = { approve: 'approved', reject: 'rejected', revert: 'candidate', edit: 'edited', move: 'edited' };

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** 変更を当てた新しい部材か拒否の理由を返す純関数(機能設計 §17.6.3)。入力を書き換えない。 */
export function applyChange(member: BimMember, change: { readonly op: unknown; readonly params?: unknown }, now: string): BimApplied {
  const op = change.op;
  if (!(BIM_OPS as readonly unknown[]).includes(op)) return { ok: false, reason: 'op' };
  const o = op as BimOp;
  if (!ACCEPTS[o].includes(member.state)) return { ok: false, reason: 'transition' };
  let params: BimParams = member.params;
  if (o === 'edit' || o === 'move') {
    if (change.params === undefined) return { ok: false, reason: 'params' };
    const reason = checkParams(member.kind, change.params);
    if (reason !== null) return { ok: false, reason };
    params = clone(change.params as BimParams);
  } else if (o === 'revert' && member.state === 'edited') {
    params = clone(member.fitted);
  }
  return { ok: true, member: { ...member, params, state: TO[o], changedAt: now, changedBy: o } as BimMember };
}

// ---- 記録(§18.2.3) ----

export const BIM_FORMAT = 'sv-bim';
export const BIM_FORMAT_VERSION = 1;
/** サイトの文書の名前(保存先の SITE_DOCS のキー)。 */
export const BIM_DOC_NAME = 'bim';

export type BimRunRange =
  | { readonly kind: 'crop'; readonly box: CropBox }
  | { readonly kind: 'floor'; readonly building: string; readonly name: string; readonly floor: number; readonly zMin: number; readonly zMax: number };

export interface BimRunLabel {
  readonly id: string;
  readonly name: string;
  readonly kind: number;
}

export interface BimInferenceInfo {
  readonly version: string | null;
  readonly libs: readonly { readonly name: string; readonly version: string }[];
}

/** 統計(推論の部品の返した数を写す。members は main が数える)。 */
export type BimStats = Readonly<Record<string, number | Readonly<Record<string, number>>>> & { readonly members: number };

export interface BimRunCounts {
  readonly added: number;
  readonly replaced: number;
  readonly skipped: number;
}

/** 実行の記録(§18.2.3・§20.2.4)。kind は部材の当てはめでは fit。 */
export interface BimRunRecord {
  readonly kind: 'fit';
  readonly runId: string;
  readonly at: string;
  readonly range: BimRunRange;
  readonly labels: readonly BimRunLabel[];
  readonly datasets: readonly { readonly id: number; readonly version: CloudVersion | null }[];
  readonly conditions: Readonly<Record<string, number>>;
  readonly inference: BimInferenceInfo;
  readonly stats: BimStats;
  readonly counts: BimRunCounts;
}

export type BimNextSeq = Readonly<Record<BimKind, number>>;

export interface BimRecord {
  readonly format: typeof BIM_FORMAT;
  readonly version: 1;
  readonly members: readonly BimMember[];
  readonly nextSeq: BimNextSeq;
  readonly runs: readonly BimRunRecord[];
}

export const emptyBimRecord = (): BimRecord => ({ format: BIM_FORMAT, version: 1, members: [], nextSeq: { wall: 1, floor: 1, ceiling: 1, column: 1, pipe: 1 }, runs: [] });

export type BimRecordParse =
  | { readonly ok: true; readonly record: BimRecord }
  | { readonly ok: false; readonly reason: 'corrupt' }
  | { readonly ok: false; readonly reason: 'newerFormat'; readonly version: number };

const isIsoDate = (v: unknown): v is string =>
  typeof v === 'string' && v.length <= 64 && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(v) && !Number.isNaN(Date.parse(v));
const isRatio = (v: unknown): v is number => finite(v) && v >= 0 && v <= 1;
const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
const isHex64 = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const isCloudVersion = (v: unknown): v is CloudVersion =>
  isRecord(v) && hasExactKeys(v, ['metadataSha256', 'hierarchySha256', 'octreeLength']) && isHex64(v['metadataSha256']) && isHex64(v['hierarchySha256']) && isSafeCount(v['octreeLength']);

export function isBimEvidence(v: unknown): v is BimEvidence {
  if (!isRecord(v) || !hasExactKeys(v, ['confidence', 'points', 'rmsMm', 'p95Mm', 'coverage', 'labelRatio', 'hullOutline', 'panoramas'])) return false;
  if (!isRatio(v['confidence']) || !isSafeCount(v['points']) || !(finite(v['rmsMm']) && v['rmsMm'] >= 0) || !(finite(v['p95Mm']) && v['p95Mm'] >= 0)) return false;
  if (!isRatio(v['coverage']) || !(v['labelRatio'] === null || isRatio(v['labelRatio'])) || typeof v['hullOutline'] !== 'boolean') return false;
  const p = v['panoramas'];
  return (
    Array.isArray(p) &&
    p.length <= BIM_LIMITS.evidencePanoramas &&
    p.every((x) => isRecord(x) && hasExactKeys(x, ['imageId', 'visibleRatio', 'distance']) && isSafeCount(x['imageId']) && isRatio(x['visibleRatio']) && finite(x['distance']) && x['distance'] >= 0)
  );
}

const isExternal = (v: unknown): v is BimExternal =>
  isRecord(v) && hasExactKeys(v, ['plateRecordId', 'equipmentKey', 'poiId']) && ['plateRecordId', 'equipmentKey', 'poiId'].every((k) => v[k] === null || isText(v[k], BIM_LIMITS.externalMax));

const MEMBER_KEYS = ['id', 'kind', 'seq', 'params', 'state', 'fitted', 'defaultThickness', 'evidence', 'external', 'runId', 'changedAt', 'changedBy'] as const;

export function isBimMember(v: unknown): v is BimMember {
  if (!isRecord(v) || !hasExactKeys(v, MEMBER_KEYS)) return false;
  if (!isBimUuid(v['id']) || !isBimKind(v['kind']) || !(isSafeCount(v['seq']) && v['seq'] >= 1)) return false;
  if (checkParams(v['kind'], v['params']) !== null || checkParams(v['kind'], v['fitted']) !== null) return false;
  if (!(BIM_STATES as readonly unknown[]).includes(v['state']) || typeof v['defaultThickness'] !== 'boolean') return false;
  if (!isBimEvidence(v['evidence']) || !isExternal(v['external']) || !isBimUuid(v['runId'])) return false;
  return isIsoDate(v['changedAt']) && (BIM_CHANGED_BY as readonly unknown[]).includes(v['changedBy']);
}

function isRunRange(v: unknown): v is BimRunRange {
  if (!isRecord(v)) return false;
  if (v['kind'] === 'crop') return hasExactKeys(v, ['kind', 'box']) && parseCropBox(v['box']) !== null;
  return (
    v['kind'] === 'floor' &&
    hasExactKeys(v, ['kind', 'building', 'name', 'floor', 'zMin', 'zMax']) &&
    isText(v['building'], 512) &&
    isText(v['name'], 512) &&
    isSafeCount(v['floor']) &&
    finite(v['zMin']) &&
    finite(v['zMax']) &&
    v['zMin'] < v['zMax']
  );
}

const isNumberMap = (v: unknown, depth: number): boolean =>
  isRecord(v) && Object.keys(v).length <= 200 && Object.values(v).every((x) => (finite(x) && x >= 0) || (depth > 0 && isNumberMap(x, depth - 1)));

export function isBimRunRecord(v: unknown): v is BimRunRecord {
  if (!isRecord(v) || !hasExactKeys(v, ['kind', 'runId', 'at', 'range', 'labels', 'datasets', 'conditions', 'inference', 'stats', 'counts'])) return false;
  if (v['kind'] !== 'fit' || !isBimUuid(v['runId']) || !isIsoDate(v['at']) || !isRunRange(v['range'])) return false;
  const labels = v['labels'];
  if (!Array.isArray(labels) || labels.length > BIM_LIMITS.labels) return false;
  if (!labels.every((l) => isRecord(l) && hasExactKeys(l, ['id', 'name', 'kind']) && isText(l['id'], 128) && isText(l['name'], 512) && Number.isInteger(l['kind']) && (l['kind'] as number) >= 1 && (l['kind'] as number) <= 7)) return false;
  const ds = v['datasets'];
  if (!Array.isArray(ds) || ds.length > 64 || !ds.every((d) => isRecord(d) && hasExactKeys(d, ['id', 'version']) && isSafeCount(d['id']) && (d['version'] === null || isCloudVersion(d['version'])))) return false;
  const c = v['conditions'];
  if (!isRecord(c) || Object.keys(c).length > 200 || !Object.values(c).every(finite)) return false;
  const inf = v['inference'];
  if (!isRecord(inf) || !hasExactKeys(inf, ['version', 'libs']) || !(inf['version'] === null || isText(inf['version'], 256))) return false;
  const libs = inf['libs'];
  if (!Array.isArray(libs) || libs.length > 32 || !libs.every((x) => isRecord(x) && hasExactKeys(x, ['name', 'version']) && isText(x['name'], 256) && isText(x['version'], 256))) return false;
  if (!isNumberMap(v['stats'], 1) || !isSafeCount((v['stats'] as Record<string, unknown>)['members'])) return false;
  const n = v['counts'];
  return isRecord(n) && hasExactKeys(n, ['added', 'replaced', 'skipped']) && isSafeCount(n['added']) && isSafeCount(n['replaced']) && isSafeCount(n['skipped']);
}

function parseBody(v: Record<string, unknown>): BimRecord | null {
  if (!hasExactKeys(v, ['format', 'version', 'members', 'nextSeq', 'runs'])) return null;
  const members = v['members'];
  if (!Array.isArray(members) || members.length > BIM_LIMITS.members) return null;
  const ids = new Set<string>();
  for (const m of members) {
    if (!isBimMember(m) || ids.has(m.id)) return null;
    ids.add(m.id);
  }
  const seq = v['nextSeq'];
  // object はオブジェクト化(§20.2.1)の次の通し番号。持たない記録も読む。
  if (!isRecord(seq) || !(hasExactKeys(seq, BIM_KINDS) || hasExactKeys(seq, [...BIM_KINDS, 'object']))) return null;
  if (!Object.values(seq).every((n) => isSafeCount(n) && n >= 1)) return null;
  const runs = v['runs'];
  if (!Array.isArray(runs) || runs.length > BIM_LIMITS.runs || !runs.every(isBimRunRecord)) return null;
  const nextSeq = Object.fromEntries(BIM_KINDS.map((k) => [k, seq[k] as number])) as BimNextSeq;
  return { format: BIM_FORMAT, version: 1, members: members as BimMember[], nextSeq, runs: runs as BimRunRecord[] };
}

/**
 * 記録の検証。バイト列(UTF-8)・JSON の文字列・JSON の値を受ける。読めない・形が合わない・ID が重なる・件数の上限を超えるは corrupt、
 * format が合い version が 1 より大きい整数は newerFormat(その version を添える)。
 */
export function parseBimRecord(input: unknown): BimRecordParse {
  let value = input;
  if (input instanceof Uint8Array) {
    try {
      value = new TextDecoder('utf-8', { fatal: true }).decode(input);
    } catch {
      return { ok: false, reason: 'corrupt' };
    }
  }
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value) as unknown;
    } catch {
      return { ok: false, reason: 'corrupt' };
    }
  }
  if (!isRecord(value) || value['format'] !== BIM_FORMAT) return { ok: false, reason: 'corrupt' };
  const version = value['version'];
  if (typeof version === 'number' && Number.isInteger(version) && version > BIM_FORMAT_VERSION) return { ok: false, reason: 'newerFormat', version };
  if (version !== BIM_FORMAT_VERSION) return { ok: false, reason: 'corrupt' };
  const record = parseBody(value);
  return record === null ? { ok: false, reason: 'corrupt' } : { ok: true, record };
}

/** 記録が参照するファイル名の列(保存先の SITE_DOCS の bim。詳細設計 §20.2.3)。部材の当てはめの記録はファイルを持たないので空、読めない記録は null。 */
export const bimRecordFiles = (bytes: Uint8Array): readonly string[] | null => (parseBimRecord(bytes).ok ? [] : null);

/** 記録を書く形(UTF-8 の JSON)にする。 */
export const encodeBimRecord = (record: BimRecord): Uint8Array => new TextEncoder().encode(JSON.stringify(record));

// ---- 設定(§18.2.4) ----

export interface BimSettings {
  /** m。0.01〜1.0 の 0.01 刻み。 */
  readonly wallThickness: number;
  readonly slabThickness: number;
}

export const DEFAULT_BIM_SETTINGS: BimSettings = { wallThickness: 0.15, slabThickness: 0.2 };
export const BIM_THICKNESS_RANGE = { min: 0.01, max: 1.0, step: 0.01 } as const;

const thicknessSetting = (v: unknown): v is number =>
  finite(v) && v >= BIM_THICKNESS_RANGE.min - EPS && v <= BIM_THICKNESS_RANGE.max + EPS && Math.abs(v / BIM_THICKNESS_RANGE.step - Math.round(v / BIM_THICKNESS_RANGE.step)) <= 1e-6;

/** settings.json の bim を項目ごとに確かめる。無い・範囲の外はその項目だけ既定。 */
export function readBimSettings(v: unknown): BimSettings {
  const o = isRecord(v) ? v : {};
  return {
    wallThickness: thicknessSetting(o['wallThickness']) ? o['wallThickness'] : DEFAULT_BIM_SETTINGS.wallThickness,
    slabThickness: thicknessSetting(o['slabThickness']) ? o['slabThickness'] : DEFAULT_BIM_SETTINGS.slabThickness,
  };
}

/** settings:update の bim。知らないキー・範囲の外は null(invalidArgument)。 */
export function parseBimSettingsPatch(v: unknown): Partial<BimSettings> | null {
  if (!isRecord(v)) return null;
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(v)) {
    if ((key !== 'wallThickness' && key !== 'slabThickness') || !thicknessSetting(value)) return null;
    out[key] = value;
  }
  return out as Partial<BimSettings>;
}

// ---- 条件(§18.9。値の正は機能設計 §17.5) ----

/** 当てはめの条件の既定(長さは m、角は度)。既定の厚みは設定から足す(fitConditions)。 */
export const BIM_FIT_DEFAULTS = {
  seed: 0,
  voxel: 0.01,
  outlierNeighbors: 16,
  outlierStd: 3,
  normalRadius: 0.05,
  normalMaxNeighbors: 30,
  occupancy: 0.05,
  planeDistance: 0.01,
  planeIterations: 1000,
  planeMinPoints: 2000,
  regionDistance: 0.05,
  regionNormalDeg: 15,
  regionMinArea: 0.1,
  orientationDeg: 10,
  cylinderDistance: 0.005,
  cylinderRadiusMin: 0.005,
  cylinderRadiusMax: 0.5,
  cylinderMinLength: 0.2,
  cylinderMinPoints: 300,
  cylinderIterations: 2000,
  prismFaceWidth: 1.2,
  labelMinRatio: 0.1,
  labelMajority: 0.5,
  columnAxisDeg: 5,
  columnRadiusMin: 0.1,
  columnHeightRatio: 0.8,
  columnMinLength: 2.0,
  pipeRadiusMax: 0.3,
  wallGrid: 0.05,
  wallGapFill: 0.5,
  heightPercentile: 1,
  snapDistance: 0.1,
  pairAngleDeg: 5,
  pairDistanceMin: 0.03,
  pairDistanceMax: 0.6,
  pairOverlap: 0.5,
  openingGrid: 0.05,
  openingPanoramaRange: 15,
  openingMinSize: 0.3,
  openingFillRatio: 0.7,
  openingLabelRatio: 0.3,
  openingBand: 0.05,
  slabGrid: 0.05,
  slabSimplify: 0.05,
  prismAngleDeg: 5,
  prismAbsorbMargin: 0.05,
  prismAbsorbRatio: 0.9,
  pipeMergeDeg: 2,
  pipeMergeGap: 0.5,
  pipeCornerFactor: 2,
  evidenceSamples: 200,
  evidenceRange: 15,
  evidenceVisibleRatio: 0.5,
  evidencePanoramas: 5,
  residualScaleMm: 10,
} as const;

export type BimFitConditions = { readonly [K in keyof typeof BIM_FIT_DEFAULTS]: number } & { readonly wallThickness: number; readonly slabThickness: number };

/** 準備の時点の条件(既定と設定の既定の厚み)。 */
export const fitConditions = (settings: BimSettings): BimFitConditions => ({ ...BIM_FIT_DEFAULTS, wallThickness: settings.wallThickness, slabThickness: settings.slabThickness });

// ---- 口の値(§18.3.1) ----

export type BimRange = { readonly kind: 'crop'; readonly box: CropBox } | { readonly kind: 'floor'; readonly floorIndex: number; readonly box: CropBox };

export interface BimPrepareRequest {
  readonly handle: number;
  readonly range: BimRange;
  readonly labels: readonly { readonly labelId: string; readonly kind: number }[];
  readonly estimate: number;
}

export interface BimPrepared {
  readonly runId: string;
  /** サイト座標。 */
  readonly origin: Vec3Tuple;
}

export interface BimPointsRequest {
  readonly runId: string;
  readonly seq: number;
  readonly count: number;
  /** count × 13(形 1)か count × 16(形 2。§20.3.1)。 */
  readonly bytes: Uint8Array;
}

export interface BimFitRequest {
  readonly runId: string;
  readonly requestId: string;
}

export interface BimChangeRequest {
  readonly id: string;
  readonly op: BimOp;
  readonly params?: BimParams;
  /** renderer が見た changedAt。 */
  readonly basis: string;
}

export interface BimUpdateRequest {
  readonly handle: number;
  readonly changes: readonly BimChangeRequest[];
  readonly version: string | null;
  readonly opId: string;
}

export type BimDeleteRequest =
  | { readonly handle: number; readonly ids: readonly string[]; readonly version: string | null }
  | { readonly handle: number; readonly all: true; readonly version: string | null };

export type BimKindNameKey = BimKind | 'object';
export const BIM_KIND_NAME_KEYS: readonly BimKindNameKey[] = [...BIM_KINDS, 'object'];

export interface BimExportRequest {
  readonly handle: number;
  readonly format: 'ifc' | 'glb';
  readonly requestId: string;
  readonly kindNames: Readonly<Record<BimKindNameKey, string>>;
}

export type BimLoaded =
  | { readonly state: 'ok'; readonly version: string; readonly writable: boolean; readonly members: readonly BimMember[]; readonly runs: readonly BimRunRecord[] }
  | { readonly state: 'empty' }
  | { readonly state: 'unreadable'; readonly reason: 'corrupt' | 'newerFormat'; readonly version: string };

export interface BimFitted {
  readonly stats: BimStats;
}

export interface BimCommitted extends BimRunCounts {
  readonly version: string;
}

export interface BimUpdated {
  readonly version: string;
  readonly members: readonly BimMember[];
}

export const BIM_PROGRESS_STAGES = ['segment', 'fit', 'evidence', 'save', 'export'] as const;
export type BimProgressStage = (typeof BIM_PROGRESS_STAGES)[number];

/** 実行の進み(runId)か書き出しの進み(requestId)。 */
export type BimProgress = ({ readonly runId: string } | { readonly requestId: string }) & { readonly stage: BimProgressStage; readonly ratio: number };

export interface BimChanged {
  readonly handle: number;
  readonly version: string | null;
}

/** renderer の橋の部材の当てはめの部分(SiteVantageBridge が持つ)。 */
export interface BimBridge {
  bimLoad(handle: number): Promise<Result<BimLoaded>>;
  bimPrepare(request: BimPrepareRequest): Promise<Result<BimPrepared>>;
  bimPoints(request: BimPointsRequest): Promise<Result<void>>;
  bimFit(request: BimFitRequest): Promise<Result<BimFitted>>;
  bimCommit(runId: string): Promise<Result<BimCommitted>>;
  bimCancel(runId: string): Promise<Result<void>>;
  bimDiscard(runId: string): Promise<Result<void>>;
  bimUpdate(request: BimUpdateRequest): Promise<Result<BimUpdated>>;
  bimDelete(request: BimDeleteRequest): Promise<Result<{ version: string | null }>>;
  bimExport(request: BimExportRequest): Promise<Result<{ count: number }>>;
  onBimProgress(listener: (progress: BimProgress) => void): () => void;
  onBimChanged(listener: (changed: BimChanged) => void): () => void;
}

// ---- 口の引数の検証(§18.3.1)。形が違う・上限を超える・余分なキーは null(受け口が invalidArgument にする) ----

export const isBimHandle = (v: unknown): v is number => isSafeCount(v) && v > 0;
const isVersion = (v: unknown): v is string | null => v === null || (typeof v === 'string' && v.length >= 1 && v.length <= 256);
const isLabelRef = (v: unknown): boolean => isRecord(v) && hasExactKeys(v, ['labelId', 'kind']) && typeof v['labelId'] === 'string' && v['labelId'].length >= 1 && v['labelId'].length <= 128 && Number.isInteger(v['kind']) && (v['kind'] as number) >= 1 && (v['kind'] as number) <= 7;

const parseRangeBox = (v: unknown): CropBox | null => {
  const box = parseCropBox(v);
  return box !== null && box.size.every((s) => s >= CROP_MIN_SIZE && s <= CROP_MAX_SIZE) ? box : null;
};

export function parseBimRange(v: unknown): BimRange | null {
  if (!isRecord(v)) return null;
  if (v['kind'] === 'crop' && hasExactKeys(v, ['kind', 'box'])) {
    const box = parseRangeBox(v['box']);
    return box === null ? null : { kind: 'crop', box };
  }
  if (v['kind'] === 'floor' && hasExactKeys(v, ['kind', 'floorIndex', 'box']) && isSafeCount(v['floorIndex'])) {
    const box = parseRangeBox(v['box']);
    return box === null ? null : { kind: 'floor', floorIndex: v['floorIndex'], box };
  }
  return null;
}

export function parseBimPrepare(v: unknown): BimPrepareRequest | null {
  if (!isRecord(v) || !hasExactKeys(v, ['handle', 'range', 'labels', 'estimate'])) return null;
  const range = parseBimRange(v['range']);
  const labels = v['labels'];
  if (!isBimHandle(v['handle']) || range === null || !isSafeCount(v['estimate'])) return null;
  if (!Array.isArray(labels) || labels.length > BIM_LIMITS.labels || !labels.every(isLabelRef)) return null;
  return { handle: v['handle'], range, labels: labels.map((l) => ({ labelId: l.labelId as string, kind: l.kind as number })), estimate: v['estimate'] };
}

export function parseBimPoints(v: unknown): BimPointsRequest | null {
  if (!isRecord(v) || !hasExactKeys(v, ['runId', 'seq', 'count', 'bytes'])) return null;
  const { runId, seq, count, bytes } = v;
  if (!isBimUuid(runId) || !isSafeCount(seq) || !isSafeCount(count) || count < 1 || count > BIM_LIMITS.chunkPoints) return null;
  if (!(bytes instanceof Uint8Array) || (bytes.byteLength !== count * BIM_POINT_BYTES && bytes.byteLength !== count * BIM_POINT_BYTES_OBJECTS)) return null;
  return { runId, seq, count, bytes };
}

export function parseBimFit(v: unknown): BimFitRequest | null {
  if (!isRecord(v) || !hasExactKeys(v, ['runId', 'requestId'])) return null;
  return isBimUuid(v['runId']) && isBimUuid(v['requestId']) ? { runId: v['runId'], requestId: v['requestId'] } : null;
}

function parseChange(v: unknown): BimChangeRequest | null {
  if (!isRecord(v) || !isBimUuid(v['id']) || !(BIM_OPS as readonly unknown[]).includes(v['op']) || !isIsoDate(v['basis'])) return null;
  const op = v['op'] as BimOp;
  const withParams = op === 'edit' || op === 'move';
  if (!hasExactKeys(v, withParams ? ['id', 'op', 'params', 'basis'] : ['id', 'op', 'basis'])) return null;
  if (withParams && !isRecord(v['params'])) return null;
  return { id: v['id'], op, basis: v['basis'], ...(withParams ? { params: v['params'] as unknown as BimParams } : {}) };
}

export function parseBimUpdate(v: unknown): BimUpdateRequest | null {
  if (!isRecord(v) || !hasExactKeys(v, ['handle', 'changes', 'version', 'opId'])) return null;
  const changes = v['changes'];
  if (!isBimHandle(v['handle']) || !isVersion(v['version']) || !isBimUuid(v['opId'])) return null;
  if (!Array.isArray(changes) || changes.length < 1 || changes.length > BIM_LIMITS.changes) return null;
  const out: BimChangeRequest[] = [];
  const ids = new Set<string>();
  for (const c of changes) {
    const p = parseChange(c);
    if (p === null || ids.has(p.id)) return null;
    ids.add(p.id);
    out.push(p);
  }
  return { handle: v['handle'], changes: out, version: v['version'], opId: v['opId'] };
}

export function parseBimDelete(v: unknown): BimDeleteRequest | null {
  if (!isRecord(v) || !isBimHandle(v['handle']) || !isVersion(v['version'])) return null;
  if (hasExactKeys(v, ['handle', 'all', 'version'])) return v['all'] === true ? { handle: v['handle'], all: true, version: v['version'] } : null;
  if (!hasExactKeys(v, ['handle', 'ids', 'version'])) return null;
  const ids = v['ids'];
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > BIM_LIMITS.members || !ids.every(isBimUuid) || new Set(ids).size !== ids.length) return null;
  return { handle: v['handle'], ids: [...(ids as string[])], version: v['version'] };
}

export function parseBimExport(v: unknown): BimExportRequest | null {
  if (!isRecord(v) || !hasExactKeys(v, ['handle', 'format', 'requestId', 'kindNames'])) return null;
  const { handle, format, requestId, kindNames } = v;
  if (!isBimHandle(handle) || (format !== 'ifc' && format !== 'glb') || !isBimUuid(requestId)) return null;
  if (!isRecord(kindNames) || !hasExactKeys(kindNames, BIM_KIND_NAME_KEYS)) return null;
  const okName = (s: unknown): boolean => typeof s === 'string' && [...s].length >= 1 && [...s].length <= BIM_LIMITS.kindNameMax && !/[\u0000-\u001f\u007f-\u009f]/.test(s);
  if (!BIM_KIND_NAME_KEYS.every((k) => okName(kindNames[k]))) return null;
  return { handle, format, requestId, kindNames: Object.fromEntries(BIM_KIND_NAME_KEYS.map((k) => [k, kindNames[k] as string])) as Record<BimKindNameKey, string> };
}

// ---- 知らせの形の確かめ(preload が購読で使う) ----

export const isBimProgress = (v: unknown): v is BimProgress =>
  isRecord(v) &&
  (isBimUuid(v['runId']) !== isBimUuid(v['requestId'])) &&
  (BIM_PROGRESS_STAGES as readonly unknown[]).includes(v['stage']) &&
  isRatio(v['ratio']);

export const isBimChanged = (v: unknown): v is BimChanged => isRecord(v) && isBimHandle(v['handle']) && isVersion(v['version']);
