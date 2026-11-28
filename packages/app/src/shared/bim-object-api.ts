// 部材の残りの点群のオブジェクト(詳細設計 §20.2、機能設計 §19.5・§19.12)。オブジェクトの型と検証(parseBimRecord が呼ぶ)・変更の当て方
// applyObjectChange・表示の名前・名前の受け付け・条件の既定と受け付ける値・定数・ファイル名の規則・印のファイルの読み parseMarks・
// 記録が参照するファイル名の列 objectFilesOf を持つ。main と renderer が同じ関数を使う。shared は Node も electron も import しない。
// bim-api.ts はこのファイルの値を読み込みの時点で使うので、ここからは bim-api.ts の型だけを import する(循環させない)。
// 記録のバイト列からファイル名の列を返す bimRecordFiles は parseBimRecord を使うので bim-api.ts に置く。
import type { BimExternal, BimRecord, BimState, Vec3Tuple } from './bim-api.ts';

// ---- 型(§20.2.1) ----

/** 外接箱。center はサイト座標(倍精度)、size は回した軸の x・y と高さ z、yaw は 0 以上 π/2 未満。 */
export interface BimObjectBox {
  readonly center: Vec3Tuple;
  readonly size: Vec3Tuple;
  readonly yaw: number;
}

/** 記録に属するファイルの参照(§20.2.3)。 */
export interface BimFileRef {
  readonly file: string;
  readonly size: number;
  readonly sha256: string;
}

export interface BimNameCandidate {
  readonly labelId: string;
  /** ラベルの名前の写し(ラベルを後で消しても残る)。 */
  readonly name: string;
  readonly ratio: number;
}

/** 補った面の名前(推論の部品の contact.py の face)。 */
export const BIM_FILLED_FACES = ['wall+', 'wall-', 'floor', 'ceiling', 'column0', 'column1', 'column2', 'column3'] as const;
export type BimFilledFace = (typeof BIM_FILLED_FACES)[number];

export interface BimObjectEvidence {
  readonly confidence: number;
  readonly repPoints: number;
  readonly labelRatio: number | null;
  readonly filledRatio: number;
  readonly filled: readonly { readonly memberId: string; readonly face: BimFilledFace; readonly points: number }[];
  /** null は膜を判定しなかった。 */
  readonly membrane: { readonly panoramas: number; readonly removed: number } | null;
}

export interface BimObjectMeshing {
  readonly depth: number;
  readonly voxel: number;
  readonly simplified: boolean;
}

/** オブジェクトの変えた操作(§18.2.1 の値に objectify・rename・join・split を足したもの)。 */
export const BIM_OBJECT_CHANGED_BY = ['fit', 'approve', 'reject', 'revert', 'edit', 'move', 'objectify', 'rename', 'join', 'split'] as const;
export type BimObjectChangedBy = (typeof BIM_OBJECT_CHANGED_BY)[number];

/** オブジェクト(記録の members の要素のうち kind が object のもの)。params・fitted・defaultThickness を持たない。 */
export interface BimObject {
  readonly id: string;
  readonly kind: 'object';
  readonly seq: number;
  readonly state: BimState;
  readonly name: string | null;
  readonly nameCandidate: BimNameCandidate | null;
  readonly box: BimObjectBox;
  readonly mesh: BimFileRef;
  readonly marks: BimFileRef;
  readonly touching: readonly string[];
  readonly points: number;
  readonly meshing: BimObjectMeshing;
  readonly evidence: BimObjectEvidence;
  readonly external: BimExternal;
  readonly runId: string;
  readonly changedAt: string;
  readonly changedBy: BimObjectChangedBy;
}

// ---- 定数(§20.9) ----

/** 条件の既定(設定の bim.objects と同じキー。長さは m、割合は 0〜1。機能設計 §19.12)。 */
export const BIM_OBJECTS_DEFAULTS = {
  explainWall: 0.03,
  explainColumn: 0.03,
  explainPipeRatio: 0.1,
  explainPipeMin: 0.01,
  voxel: 0.05,
  minClusterPoints: 500,
  contactDistance: 0.05,
  contactPoints: 50,
  fillGrid: 0.02,
  nameRatio: 0.5,
} as const;

export type BimObjectConditions = { readonly [K in keyof typeof BIM_OBJECTS_DEFAULTS]: number };
export type BimObjectConditionKey = keyof BimObjectConditions;

/** 条件の範囲と刻み(機能設計 §19.12)。 */
export const BIM_OBJECTS_RANGES: Readonly<Record<BimObjectConditionKey, { readonly min: number; readonly max: number; readonly step: number }>> = {
  explainWall: { min: 0.01, max: 0.1, step: 0.005 },
  explainColumn: { min: 0.01, max: 0.1, step: 0.005 },
  explainPipeRatio: { min: 0.05, max: 0.5, step: 0.05 },
  explainPipeMin: { min: 0.005, max: 0.05, step: 0.005 },
  voxel: { min: 0.02, max: 0.2, step: 0.01 },
  minClusterPoints: { min: 100, max: 100_000, step: 100 },
  contactDistance: { min: 0.01, max: 0.2, step: 0.005 },
  contactPoints: { min: 10, max: 1000, step: 10 },
  fillGrid: { min: 0.01, max: 0.05, step: 0.005 },
  nameRatio: { min: 0.3, max: 0.9, step: 0.05 },
};

const CONDITION_KEYS = Object.keys(BIM_OBJECTS_DEFAULTS) as BimObjectConditionKey[];

/** 条件の他の値(要求の conditions に写す。値の正は機能設計 §19.4・§19.9.1、構造で決めた値は詳細設計 §20.9)。時間は秒。 */
export const BIM_OBJECTS_CONSTANTS = {
  seed: 0,
  indexGrid: 0.5,
  boxMargin: 0.1,
  tooLargeEdge: 20,
  tooLargePoints: 2_000_000,
  maxObjects: 200,
  repVoxel: 0.02,
  densityQuantile: 0.01,
  markDistance: 0.05,
  maxFaces: 3000,
  membraneRange: 15,
  visibilitySamples: 200,
  visibleRatio: 0.2,
  membranePanoramas: 8,
  occupancyCell: 0.05,
  occupancySkip: 0.1,
  depthNear: 0.5,
  clusterTimeout: 300,
} as const;

/** 印のファイルの形式の版と、ファイル名のハッシュの桁(§20.9)。 */
export const BIM_MARKS_VERSION = 1;
export const BIM_FILE_HASH_DIGITS = 16;
/** 名前の長さ(コードポイント)。 */
export const BIM_OBJECT_NAME_MAX = 100;
/** 接している部材の ID の上限。 */
export const BIM_OBJECT_TOUCHING_MAX = 100;
/** 印のビット(§20.2.3。0 点群から離れた面・1 補完で足した面・2 塞いだ疑いが残る面)。 */
export const BIM_MARK_BITS = { far: 1, filled: 2, suspect: 4 } as const;
const MARK_ALL = 7;

// ---- 小さな道具 ----

const EPS = 1e-9;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const hasExactKeys = (o: Record<string, unknown>, keys: readonly string[]): boolean => {
  const own = Object.keys(o);
  return own.length === keys.length && keys.every((k) => Object.hasOwn(o, k));
};
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const isRatio = (v: unknown): v is number => finite(v) && v >= 0 && v <= 1;
const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);
const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
const isIsoDate = (v: unknown): v is string =>
  typeof v === 'string' && v.length <= 64 && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(v) && !Number.isNaN(Date.parse(v));
const COORD_MAX = 1e7;

// ---- ファイル名(§20.2.3) ----

const FILE_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-[0-9a-f]{16}\.(glb|svm)$/;

/** オブジェクトのファイル名 <ID>-<SHA-256 の先頭 16 桁>.<拡張子>。sha256 は 16 進の小文字。 */
export const objectFileName = (id: string, sha256: string, ext: 'glb' | 'svm'): string => `${id}-${sha256.slice(0, BIM_FILE_HASH_DIGITS)}.${ext}`;

/** ファイル名の規則に合うか(ext を渡せばその拡張子に限る)。 */
export const isObjectFileName = (v: unknown, ext?: 'glb' | 'svm'): v is string => typeof v === 'string' && FILE_NAME.test(v) && (ext === undefined || v.endsWith(`.${ext}`));

const isFileRef = (v: unknown, ext: 'glb' | 'svm'): v is BimFileRef =>
  isRecord(v) && hasExactKeys(v, ['file', 'size', 'sha256']) && isObjectFileName(v['file'], ext) && isCount(v['size']) && (v['size'] as number) >= 1 && typeof v['sha256'] === 'string' && /^[0-9a-f]{64}$/.test(v['sha256']);

// ---- 検証(§20.2.1) ----

const OBJECT_KEYS = ['id', 'kind', 'seq', 'state', 'name', 'nameCandidate', 'box', 'mesh', 'marks', 'touching', 'points', 'meshing', 'evidence', 'external', 'runId', 'changedAt', 'changedBy'] as const;
const STATES: readonly unknown[] = ['candidate', 'approved', 'edited', 'rejected'];

const isVec3 = (v: unknown): v is Vec3Tuple => Array.isArray(v) && v.length === 3 && v.every((x) => finite(x) && Math.abs(x) <= COORD_MAX);

export function isObjectBox(v: unknown): v is BimObjectBox {
  if (!isRecord(v) || !hasExactKeys(v, ['center', 'size', 'yaw'])) return false;
  const size = v['size'];
  if (!isVec3(v['center']) || !isVec3(size) || !size.every((s) => s > 0)) return false;
  const yaw = v['yaw'];
  return finite(yaw) && yaw >= 0 && yaw < Math.PI / 2;
}

const isNameCandidate = (v: unknown): v is BimNameCandidate =>
  isRecord(v) && hasExactKeys(v, ['labelId', 'name', 'ratio']) && isText(v['labelId'], 128) && (v['labelId'] as string).length >= 1 && isText(v['name'], 512) && isRatio(v['ratio']);

const isMeshing = (v: unknown): v is BimObjectMeshing =>
  isRecord(v) && hasExactKeys(v, ['depth', 'voxel', 'simplified']) && Number.isSafeInteger(v['depth']) && (v['depth'] as number) >= 1 && finite(v['voxel']) && (v['voxel'] as number) > 0 && typeof v['simplified'] === 'boolean';

function isObjectEvidence(v: unknown): v is BimObjectEvidence {
  if (!isRecord(v) || !hasExactKeys(v, ['confidence', 'repPoints', 'labelRatio', 'filledRatio', 'filled', 'membrane'])) return false;
  if (!isRatio(v['confidence']) || !isCount(v['repPoints']) || !(v['labelRatio'] === null || isRatio(v['labelRatio'])) || !isRatio(v['filledRatio'])) return false;
  const filled = v['filled'];
  if (!Array.isArray(filled) || filled.length > BIM_OBJECT_TOUCHING_MAX * 8) return false;
  const faces: readonly unknown[] = BIM_FILLED_FACES;
  if (!filled.every((f) => isRecord(f) && hasExactKeys(f, ['memberId', 'face', 'points']) && isUuid(f['memberId']) && faces.includes(f['face']) && isCount(f['points']))) return false;
  const m = v['membrane'];
  return m === null || (isRecord(m) && hasExactKeys(m, ['panoramas', 'removed']) && isCount(m['panoramas']) && isCount(m['removed']));
}

const isExternal = (v: unknown): v is BimExternal =>
  isRecord(v) && hasExactKeys(v, ['plateRecordId', 'equipmentKey', 'poiId']) && ['plateRecordId', 'equipmentKey', 'poiId'].every((k) => v[k] === null || isText(v[k], 256));

/** 記録の中のオブジェクトの形(§20.2.1)。 */
export function isBimObject(v: unknown): v is BimObject {
  if (!isRecord(v) || v['kind'] !== 'object' || !hasExactKeys(v, OBJECT_KEYS)) return false;
  if (!isUuid(v['id']) || !(isCount(v['seq']) && (v['seq'] as number) >= 1) || !STATES.includes(v['state'])) return false;
  // 名前は受け付けの規則を通した後の形(前後の空白なし・空でない)だけ。
  if (v['name'] !== null) {
    const n = normalizeObjectName(v['name']);
    if (!n.ok || n.name !== v['name']) return false;
  }
  if (!(v['nameCandidate'] === null || isNameCandidate(v['nameCandidate'])) || !isObjectBox(v['box'])) return false;
  if (!isFileRef(v['mesh'], 'glb') || !isFileRef(v['marks'], 'svm')) return false;
  const t = v['touching'];
  if (!Array.isArray(t) || t.length > BIM_OBJECT_TOUCHING_MAX || !t.every(isUuid) || new Set(t).size !== t.length) return false;
  if (!isCount(v['points']) || !isMeshing(v['meshing']) || !isObjectEvidence(v['evidence']) || !isExternal(v['external']) || !isUuid(v['runId'])) return false;
  return isIsoDate(v['changedAt']) && (BIM_OBJECT_CHANGED_BY as readonly unknown[]).includes(v['changedBy']);
}

// ---- 名前(§20.2.1) ----

export type BimNameCheck = { readonly ok: true; readonly name: string | null } | { readonly ok: false };

/** 名前の受け付け。前後の空白を除いた後のコードポイントで 1〜100 字。null と空白だけは null。文字列でも null でもなければ拒む。 */
export function normalizeObjectName(v: unknown): BimNameCheck {
  if (v === null) return { ok: true, name: null };
  if (typeof v !== 'string') return { ok: false };
  const s = v.trim();
  if (s.length === 0) return { ok: true, name: null };
  return [...s].length <= BIM_OBJECT_NAME_MAX ? { ok: true, name: s } : { ok: false };
}

/** 表示の名前: name → nameCandidate.name → objectWord + ' ' + seq。objectWord は呼び手が言語ごとに渡す。 */
export function objectDisplayName(object: Pick<BimObject, 'name' | 'nameCandidate' | 'seq'>, objectWord: string): string {
  if (object.name !== null) return object.name;
  if (object.nameCandidate !== null) return object.nameCandidate.name;
  return `${objectWord} ${object.seq}`;
}

// ---- 確認の状態と変更(§20.2.2) ----

export type BimObjectChangeReason = 'op' | 'transition' | 'name';
export type BimObjectApplied = { readonly ok: true; readonly member: BimObject } | { readonly ok: false; readonly reason: BimObjectChangeReason };

const OBJECT_ACCEPTS: Readonly<Record<'approve' | 'reject' | 'revert', readonly BimState[]>> = {
  approve: ['candidate'],
  reject: ['candidate', 'edited'],
  revert: ['approved', 'rejected', 'edited'],
};
const OBJECT_TO = { approve: 'approved', reject: 'rejected', revert: 'candidate' } as const;

/** 変更を当てた新しいオブジェクトか拒否の理由(§20.2.2)。入力を書き換えない。edit・move と知らない操作は拒む。 */
export function applyObjectChange(object: BimObject, change: { readonly op: unknown; readonly name?: unknown }, now: string): BimObjectApplied {
  if ((object as { kind: unknown }).kind !== 'object') return { ok: false, reason: 'op' };
  const op = change.op;
  if (op === 'rename') {
    if (!Object.hasOwn(change, 'name')) return { ok: false, reason: 'name' };
    const n = normalizeObjectName(change.name);
    if (!n.ok) return { ok: false, reason: 'name' };
    return { ok: true, member: { ...object, name: n.name, state: 'edited', changedAt: now, changedBy: 'rename' } };
  }
  if (op !== 'approve' && op !== 'reject' && op !== 'revert') return { ok: false, reason: 'op' };
  if (!OBJECT_ACCEPTS[op].includes(object.state)) return { ok: false, reason: 'transition' };
  const name = op === 'revert' && object.state === 'edited' ? null : object.name;
  return { ok: true, member: { ...object, name, state: OBJECT_TO[op], changedAt: now, changedBy: op } };
}

// ---- 条件(§20.2.4) ----

export type BimObjectConditionsCheck =
  | { readonly ok: true; readonly value: BimObjectConditions }
  | { readonly ok: false; readonly reason: 'item'; readonly key: string }
  | { readonly ok: false; readonly reason: 'pair' };

/** 1 項目の範囲と刻み(値 ÷ 刻みが整数から 1e-9 以内)。 */
export function objectConditionOk(key: BimObjectConditionKey, v: unknown): v is number {
  const r = BIM_OBJECTS_RANGES[key];
  if (!finite(v) || v < r.min - EPS || v > r.max + EPS) return false;
  const q = v / r.step;
  return Math.abs(q - Math.round(q)) <= 1e-9;
}

/** 組の規則: 接触の距離が壁・床・天井と柱の閾値の大きいほうより大きい。 */
export const objectConditionsPairOk = (c: BimObjectConditions): boolean => c.contactDistance > Math.max(c.explainWall, c.explainColumn) + EPS;

/** 10 項目の範囲・刻みと組の規則を確かめる。値を書き換えない。 */
export function checkObjectConditions(v: unknown): BimObjectConditionsCheck {
  if (!isRecord(v)) return { ok: false, reason: 'item', key: '' };
  for (const k of Object.keys(v)) if (!(CONDITION_KEYS as readonly string[]).includes(k)) return { ok: false, reason: 'item', key: k };
  for (const k of CONDITION_KEYS) if (!objectConditionOk(k, v[k])) return { ok: false, reason: 'item', key: k };
  const value = Object.fromEntries(CONDITION_KEYS.map((k) => [k, v[k] as number])) as BimObjectConditions;
  return objectConditionsPairOk(value) ? { ok: true, value } : { ok: false, reason: 'pair' };
}

/** settings.json の bim.objects を読む。外れた項目はその項目だけ既定、組の規則が外れれば全部を既定(§20.2.4)。 */
export function readObjectConditions(v: unknown): BimObjectConditions {
  const o = isRecord(v) ? v : {};
  const value = Object.fromEntries(CONDITION_KEYS.map((k) => [k, objectConditionOk(k, o[k]) ? o[k] : BIM_OBJECTS_DEFAULTS[k]])) as BimObjectConditions;
  return objectConditionsPairOk(value) ? value : { ...BIM_OBJECTS_DEFAULTS };
}

/** settings:update の bim.objects を今の値に当てる。知らないキー・範囲の外・当てた後の組の外れは null(invalidArgument)。 */
export function applyObjectConditionsPatch(current: BimObjectConditions, patch: unknown): BimObjectConditions | null {
  if (!isRecord(patch)) return null;
  const next: Record<string, number> = { ...current };
  for (const [k, value] of Object.entries(patch)) {
    if (!(CONDITION_KEYS as readonly string[]).includes(k) || !objectConditionOk(k as BimObjectConditionKey, value)) return null;
    next[k] = value;
  }
  const r = checkObjectConditions(next);
  return r.ok ? r.value : null;
}

// ---- 印のファイル(§20.2.3) ----

export interface BimMarks {
  readonly faces: number;
  /** 面ごとの印のビット。 */
  readonly flags: Uint8Array;
  /** 面ごとの点群からの距離(m)。 */
  readonly distances: Float32Array;
}

const MARKS_MAGIC = [0x53, 0x56, 0x4d, 0x4b]; // SVMK
const pad4 = (n: number): number => (4 - (n % 4)) % 4;

/** 印のファイルの長さ・版・面の数・ビット・距離を確かめて読む。外れたら null(長さが合わなければ配列を作らない)。 */
export function parseMarks(bytes: Uint8Array): BimMarks | null {
  if (bytes.byteLength < 12) return null;
  for (let i = 0; i < 4; i++) if (bytes[i] !== MARKS_MAGIC[i]) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(4, true) !== BIM_MARKS_VERSION) return null;
  const n = view.getUint32(8, true);
  const distOffset = 12 + n + pad4(12 + n);
  if (bytes.byteLength !== distOffset + 4 * n) return null;
  const flags = bytes.slice(12, 12 + n);
  for (const f of flags) if ((f & ~MARK_ALL) !== 0) return null;
  for (let i = 12 + n; i < distOffset; i++) if (bytes[i] !== 0) return null;
  const distances = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const d = view.getFloat32(distOffset + 4 * i, true);
    if (!Number.isFinite(d) || d < 0) return null;
    distances[i] = d;
  }
  return { faces: n, flags, distances };
}

// ---- 記録が参照するファイル(§20.2.3) ----

/** 記録の全オブジェクト(却下を含む)の mesh と marks のファイル名。 */
export function objectFilesOf(record: BimRecord): string[] {
  const out: string[] = [];
  for (const m of record.members) if (m.kind === 'object') out.push(m.mesh.file, m.marks.file);
  return out;
}
