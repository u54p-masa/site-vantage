// 部材の当てはめの作業の置き場 `<userData>/bim-work/<runId>/` の点のファイルへの追記、bimFit の見出しと塊の表の組み立て、
// 結果の枠の読み(詳細設計 §18.4.1・§18.3.3・§18.3.4)。送りと受けは mesh-input.ts の sendMeshInput・mesh-output.ts の receiveMeshResult に任せる。
// 入力の並びは塊の表 blobs の順に positions(float32 × 3 × 点の数、L、origin からの相対)・kinds(u8 × 点の数、4 の倍数へ 0 で詰める)。
import { appendFile, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  BIM_LIMITS,
  BIM_POINT_BYTES,
  BIM_POINT_BYTES_OBJECTS,
  type BimFittedMember,
  type BimParams,
  type BimStats,
  checkParams,
  isBimEvidence,
  isBimKind,
  type Vec3Tuple,
} from '../../shared/bim-api.ts';
import { type Result, err, ok } from '../../shared/result.ts';
import { readFrames } from '../ai/frames.ts';
import type { BimFitHeader, BimObjectsHeader } from '../ai/provider/inference-provider.ts';
import type { InputSegment } from '../mesh/mesh-input.ts';

export const BIM_WORK_DIR = 'bim-work';
export const BIM_POINTS_FILE = 'points.f32';
export const BIM_KINDS_FILE = 'kinds.u8';
export const BIM_RESULT_FILE = 'result.svf';
/** 形 2(オブジェクト化・つなぐ・分ける。§20.3.4)の色とラベルの番号のファイル。 */
export const BIM_COLORS_FILE = 'colors.u8';
export const BIM_LABELS_FILE = 'labels.u8';
export const BIM_HEADER_VERSION = 1;
/** 結果の大きさの上限(§18.3.4)。 */
export const BIM_RESULT_MAX_BYTES = 64 * 1024 * 1024;

const bad = (): Result<never> => err('bim', { reason: 'inferenceResponse' });
const pad4 = (n: number): number => (n + 3) & ~3;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** 1 塊(count 点の 13 バイトの並び: float32 × 3 × count の後に u8 × count)を位置と種類のファイルの末尾へ足す。 */
export async function appendBimChunk(dir: string, count: number, bytes: Uint8Array): Promise<void> {
  const split = count * 12;
  if (bytes.byteLength !== count * BIM_POINT_BYTES) throw new RangeError('長さが合わない');
  await appendFile(join(dir, BIM_POINTS_FILE), bytes.subarray(0, split));
  await appendFile(join(dir, BIM_KINDS_FILE), bytes.subarray(split));
}

/** 形 2 の 1 塊(count 点の 16 バイトの並び: float32 × 3 × count・RGB の u8 × 3 × count・ラベルの番号の u8 × count)を 3 つのファイルの末尾へ足す。 */
export async function appendObjectsChunk(dir: string, count: number, bytes: Uint8Array): Promise<void> {
  if (bytes.byteLength !== count * BIM_POINT_BYTES_OBJECTS) throw new RangeError('長さが合わない');
  await appendFile(join(dir, BIM_POINTS_FILE), bytes.subarray(0, count * 12));
  await appendFile(join(dir, BIM_COLORS_FILE), bytes.subarray(count * 12, count * 15));
  await appendFile(join(dir, BIM_LABELS_FILE), bytes.subarray(count * 15));
}

/** bimObjects の入力(§20.3.4)。 */
export interface BimObjectsInput {
  readonly header: BimObjectsHeader;
  readonly segments: readonly InputSegment[];
  readonly totalBytes: number;
}

/**
 * 見出し(objectsHeader が組んだ塊の表を持つもの)と読み出しの区間を作る。対象の GLB は作業の置き場の glb-<n>.glb に書いて読む。
 * 点のファイルの大きさが点の数と合わない・塊の表が並びと合わなければ inputIncomplete。
 */
export async function createObjectsInput(dir: string, header: BimObjectsHeader, targets: readonly Uint8Array[]): Promise<Result<BimObjectsInput>> {
  const n = header.points.count;
  const incomplete = (): Result<never> => err('bim', { reason: 'inputIncomplete' });
  const pointsPath = join(dir, BIM_POINTS_FILE);
  const colorsPath = join(dir, BIM_COLORS_FILE);
  const labelsPath = join(dir, BIM_LABELS_FILE);
  if ((await sizeOf(pointsPath)) !== n * 12 || (await sizeOf(colorsPath)) !== n * 3 || (await sizeOf(labelsPath)) !== n) return incomplete();
  const segments: InputSegment[] = [
    { path: pointsPath, offset: 0, length: n * 12 },
    { path: colorsPath, offset: 0, length: n * 3 },
    { path: null, offset: 0, length: pad4(n * 3) - n * 3 },
    { path: labelsPath, offset: 0, length: n },
    { path: null, offset: 0, length: pad4(n) - n },
  ];
  const lengths = [n * 12, pad4(n * 3), pad4(n)];
  for (let i = 0; i < targets.length; i++) {
    const t = targets[i]!;
    const path = join(dir, `glb-${i}.glb`);
    await writeFile(path, t);
    segments.push({ path, offset: 0, length: t.byteLength }, { path: null, offset: 0, length: pad4(t.byteLength) - t.byteLength });
    lengths.push(pad4(t.byteLength));
  }
  // 塊の表が並びと合うこと(見出しの組み立てとの食い違いを送る前に見つける)。
  let offset = 0;
  if (header.blobs.length !== lengths.length) return incomplete();
  for (let i = 0; i < lengths.length; i++) {
    const b = header.blobs[i]!;
    if (b.offset !== offset || b.length !== lengths[i]) return incomplete();
    offset += b.length;
  }
  return ok({ header, segments: segments.filter((x) => x.length > 0), totalBytes: offset });
}

export interface BimInputSpec {
  readonly dir: string;
  readonly points: number;
  readonly header: Pick<BimFitHeader, 'origin' | 'range' | 'labelKinds' | 'conditions' | 'panoramas' | 'threads'>;
}

export interface BimInput {
  readonly header: BimFitHeader;
  readonly segments: readonly InputSegment[];
  readonly totalBytes: number;
}

async function sizeOf(path: string): Promise<number | null> {
  try {
    return (await stat(path)).size;
  } catch {
    return null;
  }
}

/** 見出しと読み出しの区間を作る。点のファイルの大きさが点の数と合わなければ inputIncomplete。 */
export async function createBimInput(spec: BimInputSpec): Promise<Result<BimInput>> {
  const n = spec.points;
  const pointsPath = join(spec.dir, BIM_POINTS_FILE);
  const kindsPath = join(spec.dir, BIM_KINDS_FILE);
  if ((await sizeOf(pointsPath)) !== n * 12 || (await sizeOf(kindsPath)) !== n) return err('bim', { reason: 'inputIncomplete' });
  const header: BimFitHeader = {
    version: BIM_HEADER_VERSION,
    ...spec.header,
    points: { count: n, format: 1 },
    blobs: [
      { name: 'positions', offset: 0, length: n * 12 },
      { name: 'kinds', offset: n * 12, length: pad4(n) },
    ],
  };
  const segments: InputSegment[] = [
    { path: pointsPath, offset: 0, length: n * 12 },
    { path: kindsPath, offset: 0, length: n },
    { path: null, offset: 0, length: pad4(n) - n },
  ].filter((s) => s.length > 0);
  return ok({ header, segments, totalBytes: n * 12 + pad4(n) });
}

/** 相対の params に原点を倍精度で足し戻す(開口の u・v は壁に対する相対なので変えない)。 */
export function addOrigin(kind: BimFittedMember['kind'], params: BimParams, o: Vec3Tuple): BimParams {
  const xy = (p: readonly [number, number]): [number, number] => [p[0] + o[0], p[1] + o[1]];
  switch (kind) {
    case 'wall': {
      const p = params as Extract<BimFittedMember, { kind: 'wall' }>['params'];
      return { ...p, start: xy(p.start), end: xy(p.end), bottom: p.bottom + o[2], top: p.top + o[2], openings: p.openings.map((x) => ({ ...x })) };
    }
    case 'floor':
    case 'ceiling': {
      const p = params as Extract<BimFittedMember, { kind: 'floor' }>['params'];
      return { ...p, outline: p.outline.map(xy), height: p.height + o[2] };
    }
    case 'column': {
      const p = params as Extract<BimFittedMember, { kind: 'column' }>['params'];
      return { ...p, position: xy(p.position), section: { ...p.section }, bottom: p.bottom + o[2], top: p.top + o[2] };
    }
    case 'pipe': {
      const p = params as Extract<BimFittedMember, { kind: 'pipe' }>['params'];
      return { axis: p.axis.map((a) => [a[0] + o[0], a[1] + o[1], a[2] + o[2]] as const), diameters: [...p.diameters] };
    }
  }
}

export type BimResultRead =
  | { readonly status: 'ok'; readonly members: readonly BimFittedMember[]; readonly stats: BimStats; readonly libs: readonly { readonly name: string; readonly version: string }[] }
  | { readonly status: 'tooFewPoints' };

/** 統計を数の平らな表(1 段の入れ子まで)として読む。他の形の値は落とす。members は部材の数にする。 */
function readStats(v: unknown, members: number): BimStats {
  const out: Record<string, number | Record<string, number>> = {};
  if (isRecord(v)) {
    for (const [k, x] of Object.entries(v).slice(0, 199)) {
      if (typeof x === 'number' && Number.isFinite(x) && x >= 0) out[k] = x;
      else if (isRecord(x)) {
        const inner: Record<string, number> = {};
        for (const [ik, ix] of Object.entries(x).slice(0, 200)) if (typeof ix === 'number' && Number.isFinite(ix) && ix >= 0) inner[ik] = ix;
        out[k] = inner;
      }
    }
  }
  return { ...out, members } as BimStats;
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

/**
 * 結果の枠(見出し {status, members, stats, libs}、塊なし)を読んで確かめ、原点を足し戻す。数値が有限でない・checkParams を通らない・
 * 件数が上限を超える・形が違うものは inferenceResponse。
 */
export function parseBimResult(bytes: Uint8Array, origin: Vec3Tuple): Result<BimResultRead> {
  const frames = readFrames(bytes);
  if (!frames.ok) return bad();
  const h = frames.header;
  if (h['status'] === 'tooFewPoints') return ok({ status: 'tooFewPoints' });
  if (h['status'] !== 'ok') return bad();
  const list = h['members'];
  if (!Array.isArray(list) || list.length > BIM_LIMITS.members) return bad();
  const members: BimFittedMember[] = [];
  for (const m of list) {
    if (!isRecord(m) || !isBimKind(m['kind']) || typeof m['defaultThickness'] !== 'boolean' || !isBimEvidence(m['evidence'])) return bad();
    // 相対の形を先に確かめる(NaN・形の誤りを足し戻しの前に弾く)。
    if (checkParams(m['kind'], m['params']) !== null) return bad();
    const params = addOrigin(m['kind'], m['params'] as BimParams, origin);
    if (checkParams(m['kind'], params) !== null) return bad();
    members.push({ kind: m['kind'], params, defaultThickness: m['defaultThickness'], evidence: m['evidence'] } as BimFittedMember);
  }
  return ok({ status: 'ok', members, stats: readStats(h['stats'], members.length), libs: readLibs(h['libs']) });
}

/** result.svf を読んで parseBimResult。読めなければ inferenceResponse。 */
export async function readBimResult(path: string, origin: Vec3Tuple): Promise<Result<BimResultRead>> {
  try {
    return parseBimResult(new Uint8Array(await readFile(path)), origin);
  } catch {
    return bad();
  }
}
