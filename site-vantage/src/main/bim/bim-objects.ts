// オブジェクト化・つなぐ・分けるの要求の組み立てと、結果の形の確かめ・ID の振り・原点の足し戻し(詳細設計 §20.4.1・§20.4.2・§20.3.3)。
// 純関数。通信と保存を持たない。GLB と印の形は bim-object-files.ts の inspectGlb と shared の parseMarks で確かめる。
import { BIM_LIMITS, type BimMember, type BimObjectStats, type BimPreparedLabel, type BimSplitPlane, type Vec3Tuple } from '../../shared/bim-api.ts';
import { translateMember } from '../../shared/bim-geometry.ts';
import { type BimFileRef, type BimNameCandidate, type BimObject, type BimObjectBox, type BimObjectEvidence, type BimObjectMeshing, isBimObject, objectFileName, parseMarks } from '../../shared/bim-object-api.ts';
import type { CropBox } from '../../shared/crop.ts';
import { type Result, err, ok } from '../../shared/result.ts';
import { readFrames } from '../ai/frames.ts';
import type { BimObjectsHeader } from '../ai/provider/inference-provider.ts';
import { inspectGlb, sha256Hex } from './bim-object-files.ts';

const pad4 = (n: number): number => (n + 3) & ~3;
const rel = (p: Vec3Tuple, o: Vec3Tuple): [number, number, number] => [p[0] - o[0], p[1] - o[1], p[2] - o[2]];

export type BimObjectsMode = 'run' | 'join' | 'split';

/** 対象の GLB の塊の名前(n は 0 から対象の順)。 */
export const targetBlobName = (n: number): string => `glb-${n}`;

/** 見出しの組み立ての入力。座標はすべてサイト座標(相対にするのは objectsHeader)。 */
export interface BimObjectsHeaderSpec {
  readonly mode: BimObjectsMode;
  readonly origin: Vec3Tuple;
  /** run だけ。 */
  readonly range?: CropBox;
  /** join・split だけ。glb は記録から読んだ対象の GLB のバイト列。 */
  readonly targets?: readonly { readonly id: string; readonly box: BimObjectBox; readonly glb: Uint8Array }[];
  /** split だけ。 */
  readonly plane?: BimSplitPlane;
  /** 固めた部材。 */
  readonly members: readonly BimMember[];
  readonly labels: readonly BimPreparedLabel[];
  /** 条件と定数の写し(BIM_OBJECTS_DEFAULTS の値と BIM_OBJECTS_CONSTANTS)。 */
  readonly conditions: Readonly<Record<string, number>>;
  /** 固めたパノラマの位置。 */
  readonly panoramas: readonly Vec3Tuple[];
  /** 送った点の数。 */
  readonly points: number;
}

/** bimObjects の見出し(§20.3.3)。blobs は §20.3.4 の並び(positions・colors・labels・glb-<n>)で、u8 の塊と GLB は 4 の倍数へ詰めた長さ。threads は 1。 */
export function objectsHeader(spec: BimObjectsHeaderSpec): BimObjectsHeader {
  const o = spec.origin;
  const n = spec.points;
  const targets = spec.targets ?? [];
  // 塊の表(§20.3.4): positions・colors・labels・glb-<n> の順に隙間なく並べ、u8 の塊と GLB は 4 の倍数へ詰めた長さ。
  const sizes: [string, number][] = [
    ['positions', n * 12],
    ['colors', pad4(n * 3)],
    ['labels', pad4(n)],
    ...targets.map((t, i): [string, number] => [targetBlobName(i), pad4(t.glb.byteLength)]),
  ];
  let offset = 0;
  const blobs = sizes.map(([name, length]) => {
    const b = { name, offset, length };
    offset += length;
    return b;
  });
  return {
    version: 1,
    origin: [o[0], o[1], o[2]],
    mode: spec.mode,
    ...(spec.mode === 'run' && spec.range !== undefined ? { range: { center: rel(spec.range.center, o), size: [spec.range.size[0], spec.range.size[1], spec.range.size[2]], yaw: spec.range.yaw } } : {}),
    ...(spec.mode !== 'run' ? { targets: targets.map((t, i) => ({ id: t.id, box: { center: rel(t.box.center, o), size: [t.box.size[0], t.box.size[1], t.box.size[2]] as const, yaw: t.box.yaw }, blob: targetBlobName(i) })) } : {}),
    ...(spec.mode === 'split' && spec.plane !== undefined ? { plane: { point: rel(spec.plane.point, o), normal: [spec.plane.normal[0], spec.plane.normal[1], spec.plane.normal[2]] } } : {}),
    members: spec.members.map((m) => ({ id: m.id, kind: m.kind, params: translateMember(m, [-o[0], -o[1], -o[2]]), defaultThickness: m.defaultThickness })),
    labels: spec.labels.map((l) => ({ no: l.no, name: l.name })),
    conditions: { ...spec.conditions },
    panoramas: spec.panoramas.map((p) => ({ position: rel(p, o) })),
    threads: 1,
    points: { count: n, format: 2 },
    blobs,
  };
}

/** 結果のオブジェクト(§20.4.2)。ID を振り、原点を足し戻し、名前の候補をラベルの ID と名前に引き当て、ファイル名を決めたもの。 */
export interface BimObjectResult {
  readonly id: string;
  /** split だけ keep・new。他は null。 */
  readonly role: 'keep' | 'new' | null;
  readonly nameCandidate: BimNameCandidate | null;
  readonly box: BimObjectBox;
  readonly touching: readonly string[];
  readonly points: number;
  readonly meshing: BimObjectMeshing;
  readonly evidence: BimObjectEvidence;
  readonly mesh: BimFileRef;
  readonly marks: BimFileRef;
}

export type BimObjectsRead =
  | {
      readonly status: 'ok';
      readonly objects: readonly BimObjectResult[];
      /** ファイル名 → バイト列(結果を持つ間は名前もバイト列も変えない)。 */
      readonly files: ReadonlyMap<string, Uint8Array>;
      readonly stats: BimObjectStats;
      readonly libs: readonly { readonly name: string; readonly version: string }[];
    }
  | { readonly status: 'tooFewPoints' }
  | { readonly status: 'splitTooSmall' };

export interface BimObjectsResultContext {
  readonly mode: BimObjectsMode;
  readonly origin: Vec3Tuple;
  /** 固めた部材の ID(touching はこの中だけ)。 */
  readonly members: ReadonlySet<string>;
  readonly labels: readonly BimPreparedLabel[];
  /** join・split の対象の ID(join は最初の ID を、split は keep に対象の ID を振る)。 */
  readonly targets: readonly string[];
  /** 新しい UUID(run の全部と split の new)。 */
  readonly uuid: () => string;
}

/**
 * 結果の枠(見出し {status, objects, stats, libs} と塊)を読んで確かめ、ID を振り、原点を倍精度で足し戻す(§20.4.2)。
 * 件数(run 200 まで、join 1、split は keep と new が 1 つずつ)・数値の有限・box の大きさと yaw・touching・名前の候補の番号・
 * inspectGlb と parseMarks と面の数の一致を見る。外れたら inferenceResponse。
 */
export function parseObjectsResult(bytes: Uint8Array, ctx: BimObjectsResultContext): Result<BimObjectsRead> {
  const frames = readFrames(bytes);
  if (!frames.ok) return bad();
  const h = frames.header;
  if (h['status'] === 'tooFewPoints') return ok({ status: 'tooFewPoints' });
  if (h['status'] === 'splitTooSmall') return ok({ status: 'splitTooSmall' });
  if (h['status'] !== 'ok') return bad();
  const list = h['objects'];
  if (!Array.isArray(list)) return bad();
  // 件数(run 200 まで、join 1、split は keep と new が 1 つずつ)。
  if (ctx.mode === 'run' && list.length > BIM_LIMITS.objects) return bad();
  if (ctx.mode === 'join' && list.length !== 1) return bad();
  if (ctx.mode === 'split') {
    const roles = list.map((x) => (isRecord(x) ? x['role'] : undefined));
    if (list.length !== 2 || !roles.includes('keep') || !roles.includes('new')) return bad();
  }
  if (ctx.mode !== 'run' && ctx.targets.length === 0) return bad();
  const objects: BimObjectResult[] = [];
  const files = new Map<string, Uint8Array>();
  for (const item of list) {
    const read = readObject(item, frames.blobs, ctx);
    if (read === null) return bad();
    objects.push(read.object);
    for (const [name, b] of read.files) files.set(name, b);
  }
  return ok({ status: 'ok', objects, files, stats: readStats(h['stats']), libs: readLibs(h['libs']) });
}

const bad = (): Result<never> => err('bim', { reason: 'inferenceResponse' });
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isIndex = (v: unknown, n: number): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v < n;
const RESULT_KEYS = ['box', 'touching', 'points', 'meshing', 'evidence', 'nameCandidate', 'role', 'glb', 'marks'];
/** 確かめのためだけの値(isBimObject に通す仮の項目)。 */
const PLACEHOLDER_ID = '00000000-0000-4000-8000-000000000000';
const PLACEHOLDER_AT = '2000-01-01T00:00:00.000Z';

function readObject(v: unknown, blobs: readonly Uint8Array[], ctx: BimObjectsResultContext): { object: BimObjectResult; files: [string, Uint8Array][] } | null {
  if (!isRecord(v) || Object.keys(v).length !== RESULT_KEYS.length || !RESULT_KEYS.every((k) => Object.hasOwn(v, k))) return null;
  // 役割: split は keep・new、他は null。
  const role = v['role'];
  if (ctx.mode === 'split' ? role !== 'keep' && role !== 'new' : role !== null) return null;
  // 外接箱(相対)に原点を倍精度で足し戻す。
  const box = v['box'];
  if (!isRecord(box) || !Array.isArray(box['center']) || box['center'].length !== 3 || !box['center'].every((x) => typeof x === 'number' && Number.isFinite(x))) return null;
  const c = box['center'] as number[];
  const siteBox = { ...box, center: [c[0]! + ctx.origin[0], c[1]! + ctx.origin[1], c[2]! + ctx.origin[2]] };
  // 接している部材は固めた部材の ID だけ。
  const touching = v['touching'];
  if (!Array.isArray(touching) || !touching.every((t) => typeof t === 'string' && ctx.members.has(t))) return null;
  // 名前の候補の番号をラベルの表へ引き当てる。
  let nameCandidate: BimNameCandidate | null = null;
  const nc = v['nameCandidate'];
  if (nc !== null) {
    if (!isRecord(nc) || Object.keys(nc).length !== 2) return null;
    const label = ctx.labels.find((l) => l.no === nc['no']);
    if (label === undefined) return null;
    nameCandidate = { labelId: label.labelId, name: label.name, ratio: nc['ratio'] as number };
  }
  // GLB と印の塊。
  if (!isIndex(v['glb'], blobs.length) || !isIndex(v['marks'], blobs.length)) return null;
  const glb = blobs[v['glb']]!.slice();
  const marksBytes = blobs[v['marks']]!.slice();
  const g = inspectGlb(glb);
  const m = parseMarks(marksBytes);
  if (g === null || m === null || g.faces !== m.faces) return null;
  // ID(run は全部、split の new は新しく。join と split の keep は対象の ID)。
  const id = ctx.mode === 'run' || role === 'new' ? ctx.uuid() : ctx.targets[0]!;
  const meshName = objectFileName(id, sha256Hex(glb), 'glb');
  const marksName = objectFileName(id, sha256Hex(marksBytes), 'svm');
  const mesh: BimFileRef = { file: meshName, size: glb.byteLength, sha256: sha256Hex(glb) };
  const marks: BimFileRef = { file: marksName, size: marksBytes.byteLength, sha256: sha256Hex(marksBytes) };
  // 形と範囲は記録の検証(isBimObject)と同じ規則で確かめる。
  const probe = {
    id,
    kind: 'object',
    seq: 1,
    state: 'candidate',
    name: null,
    nameCandidate,
    box: siteBox,
    mesh,
    marks,
    touching,
    points: v['points'],
    meshing: v['meshing'],
    evidence: v['evidence'],
    external: { plateRecordId: null, equipmentKey: null, poiId: null },
    runId: PLACEHOLDER_ID,
    changedAt: PLACEHOLDER_AT,
    changedBy: 'objectify',
  };
  if (!isBimObject(probe)) return null;
  const o: BimObject = probe;
  return {
    object: { id, role: ctx.mode === 'split' ? (role as 'keep' | 'new') : null, nameCandidate: o.nameCandidate, box: o.box, touching: o.touching, points: o.points, meshing: o.meshing, evidence: o.evidence, mesh, marks },
    files: [
      [meshName, glb],
      [marksName, marksBytes],
    ],
  };
}

/** 統計を数の平らな表(1 段の入れ子まで)として読む。他の形の値は落とす。 */
function readStats(v: unknown): BimObjectStats {
  const out: Record<string, number | Record<string, number>> = {};
  if (!isRecord(v)) return out;
  for (const [k, x] of Object.entries(v).slice(0, 200)) {
    if (typeof x === 'number' && Number.isFinite(x) && x >= 0) out[k] = x;
    else if (isRecord(x)) {
      const inner: Record<string, number> = {};
      for (const [ik, ix] of Object.entries(x).slice(0, 200)) if (typeof ix === 'number' && Number.isFinite(ix) && ix >= 0) inner[ik] = ix;
      out[k] = inner;
    }
  }
  return out;
}

/** ライブラリの名前と版(配列 {name, version} か、名前 → 版の表)。 */
function readLibs(v: unknown): { name: string; version: string }[] {
  const out: { name: string; version: string }[] = [];
  const add = (name: unknown, version: unknown): void => {
    if (typeof name === 'string' && typeof version === 'string' && name.length <= 256 && version.length <= 256 && out.length < 32) out.push({ name, version });
  };
  if (Array.isArray(v)) {
    for (const x of v) if (isRecord(x)) add(x['name'], x['version']);
  } else if (isRecord(v)) {
    for (const [k, x] of Object.entries(v)) add(k, x);
  }
  return out;
}
