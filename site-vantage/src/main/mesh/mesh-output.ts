// 推論の部品の結果(枠の形)の受け取りと検証、配列への読み出し(詳細設計 §17.4.3・§17.3.4)。
// 結果は resultPart を順に受けて result.svf へ書き、全体の SHA-256 を照合してから読む。見出しは
// {status: 'ok' | 'empty', depth: {value, auto}, stats, panoramas, libs, counts: {vertices, faces}}、塊は vertices(float32 × 3、L)・colors(u8 × 3)・
// faces(u32 × 3)・marks(u8)・distances(float32)の順。stats・panoramas の中身は推論の部品との約束が緩いので、形を問わずに返す(MeshService が組む)。
// タイル化メッシュ(§19.3.3)は粗さの段の塊 l<k>-vertices・l<k>-colors・l<k>-faces(k = 1, 2)を後に足し、counts に l<k>: {vertices, faces} と
// lod: {snapped, retargeted, outOfTolerance} を足す。meshLod の結果は {status: 'ok', counts: {l1, l2, lod}, libs} と粗さの段の塊だけを持つ。
import { createHash } from 'node:crypto';
import { open, readFile } from 'node:fs/promises';
import { MESH_MARK_ALL } from '../../shared/mesh-api.ts';
import type { Vec3 } from '../../shared/node-box.ts';
import { err, ok, type Result } from '../../shared/result.ts';
import { readFrames } from '../ai/frames.ts';
import type { InferenceProvider, InputResultValue } from '../ai/provider/inference-provider.ts';
import type { MeshArrays } from './mesh-arrays.ts';

/** 頂点が箱の各辺の半分に足してよい幅(0.1 mm)。 */
export const BOX_TOLERANCE = 0.0001;

export type MeshResultProvider = Pick<InferenceProvider, 'resultPart'>;

const bad = (): Result<never> => err('mesh', { reason: 'inferenceResponse' });

/** 結果の塊を順に受けて path へ書き、合計の大きさと SHA-256 を照合する。受け取りの失敗は inferenceDown、食い違いは inferenceResponse。 */
export async function receiveMeshResult(provider: MeshResultProvider, jobId: string, value: InputResultValue, path: string, signal: AbortSignal): Promise<Result<void>> {
  if (!Number.isSafeInteger(value.parts) || value.parts < 0 || !Number.isSafeInteger(value.totalBytes) || value.totalBytes < 0 || !/^[0-9a-f]{64}$/.test(value.sha256)) return bad();
  const hash = createHash('sha256');
  let total = 0;
  const fh = await open(path, 'w');
  try {
    for (let seq = 0; seq < value.parts; seq++) {
      if (signal.aborted) return err('aborted');
      let part: Uint8Array;
      try {
        part = await provider.resultPart(jobId, seq);
      } catch {
        return signal.aborted ? err('aborted') : err('mesh', { reason: 'inferenceDown' });
      }
      if (signal.aborted) return err('aborted');
      total += part.byteLength;
      if (total > value.totalBytes) return bad();
      hash.update(part);
      await fh.write(part);
    }
  } finally {
    await fh.close();
  }
  if (total !== value.totalBytes || hash.digest('hex') !== value.sha256) return bad();
  return ok(undefined);
}

/** 読んだ結果。stats・panoramas・libs は推論の部品の返したまま(形を確かめない)。 */
export type MeshResultRead =
  | {
      readonly status: 'ok';
      readonly mesh: MeshArrays;
      readonly depth: { readonly value: number; readonly auto: boolean };
      readonly stats: unknown;
      readonly panoramas: unknown;
      readonly libs: unknown;
      readonly counts: { readonly vertices: number; readonly faces: number };
    }
  | { readonly status: 'empty'; readonly depth: { readonly value: number; readonly auto: boolean } | null; readonly stats: unknown; readonly panoramas: unknown; readonly libs: unknown };

/** 粗さの段の頂点(L)・色・面。 */
export type MeshLevel = Pick<MeshArrays, 'vertices' | 'colors' | 'faces'>;

/** 粗さの段の数え(推論の部品の lod.py の統計)。 */
export interface MeshLodCounts {
  readonly snapped: number;
  readonly retargeted: number;
  readonly outOfTolerance: number;
}

/** 粗さの段の塊(l1・l2)と数え。 */
export interface MeshLevels {
  readonly levels: readonly [MeshLevel, MeshLevel];
  readonly lod: MeshLodCounts;
}

/** 粗さの段の数(段 1・段 2)。 */
export const LOD_LEVELS = 2;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const pad4 = (n: number): number => (n + 3) & ~3;

/** 単精度の頂点と比べる境(箱の半分 + 0.1 mm を単精度へ丸めたもの。書いた値のちょうど境を受ける)。 */
const limitOf = (half: number): number => Math.fround(half + BOX_TOLERANCE);

function readDepth(v: unknown): { value: number; auto: boolean } | null {
  if (!isRecord(v) || !isCount(v['value']) || typeof v['auto'] !== 'boolean') return null;
  return { value: v['value'], auto: v['auto'] };
}

/** 塊の長さが 3n か、4 の倍数へ詰めた長さなら受ける(詰めは捨てる)。 */
const fitsU8 = (blob: Uint8Array, n: number): boolean => blob.byteLength === n || (blob.byteLength === pad4(n) && blob.subarray(n).every((b) => b === 0));

function f32(blob: Uint8Array): Float32Array {
  const out = new Float32Array(blob.byteLength / 4);
  const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  for (let i = 0; i < out.length; i++) out[i] = view.getFloat32(i * 4, true);
  return out;
}

function u32(blob: Uint8Array): Uint32Array {
  const out = new Uint32Array(blob.byteLength / 4);
  const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  for (let i = 0; i < out.length; i++) out[i] = view.getUint32(i * 4, true);
  return out;
}

/**
 * 結果を読んで確かめる(枠の形・塊の長さが件数と合う・面の頂点の番号が頂点の数の内・数値が有限・印のビットが 15 以下・
 * 頂点が箱(L、中心 0)の各辺の半分 + 0.1 mm の内)。外れたら inferenceResponse。path か、読んだバイト列を受ける。
 */
export async function readMeshResult(source: string | Uint8Array, boxHalf: Vec3): Promise<Result<MeshResultRead>> {
  let bytes: Uint8Array;
  try {
    bytes = typeof source === 'string' ? new Uint8Array(await readFile(source)) : source;
  } catch {
    return bad();
  }
  return parseMeshResult(bytes, boxHalf);
}

/** 頂点が有限で箱(L、中心 0)の各辺の半分 + 0.1 mm の内か。 */
function verticesInside(vertices: Float32Array, boxHalf: Vec3): boolean {
  const limits = [limitOf(boxHalf[0]), limitOf(boxHalf[1]), limitOf(boxHalf[2])];
  for (let i = 0; i < vertices.length; i++) {
    const v = vertices[i] as number;
    if (!Number.isFinite(v) || Math.abs(v) > (limits[i % 3] as number)) return false;
  }
  return true;
}

/** 粗さの段の塊を blobs の先頭から読む(counts の l1・l2・lod)。形が違えば null。 */
function readLevels(counts: Record<string, unknown>, blobs: readonly Uint8Array[], boxHalf: Vec3): MeshLevels | null {
  const lod = counts['lod'];
  if (!isRecord(lod) || !isCount(lod['snapped']) || !isCount(lod['retargeted']) || !isCount(lod['outOfTolerance'])) return null;
  if (blobs.length !== 3 * LOD_LEVELS) return null;
  const levels: MeshLevel[] = [];
  for (let k = 1; k <= LOD_LEVELS; k++) {
    const c = counts[`l${k}`];
    if (!isRecord(c) || !isCount(c['vertices']) || !isCount(c['faces'])) return null;
    const n = c['vertices'];
    const m = c['faces'];
    const [vb, cb, fb] = blobs.slice(3 * (k - 1), 3 * k) as [Uint8Array, Uint8Array, Uint8Array];
    if (vb.byteLength !== 12 * n || !fitsU8(cb, 3 * n) || fb.byteLength !== 12 * m) return null;
    const vertices = f32(vb);
    if (!verticesInside(vertices, boxHalf)) return null;
    const faces = u32(fb);
    for (let i = 0; i < faces.length; i++) if ((faces[i] as number) >= n) return null;
    levels.push({ vertices, colors: cb.slice(0, 3 * n), faces });
  }
  return { levels: levels as unknown as readonly [MeshLevel, MeshLevel], lod: { snapped: lod['snapped'], retargeted: lod['retargeted'], outOfTolerance: lod['outOfTolerance'] } };
}

/** 結果を読む。lod が真なら粗さの段の塊を必ず持つ結果として読み、levels を添える(§19.3.3)。 */
export function parseMeshResult(bytes: Uint8Array, boxHalf: Vec3): Result<MeshResultRead>;
export function parseMeshResult(bytes: Uint8Array, boxHalf: Vec3, options: { readonly lod: true }): Result<MeshResultRead & { readonly levels?: MeshLevels }>;
export function parseMeshResult(bytes: Uint8Array, boxHalf: Vec3, options: { readonly lod: boolean } = { lod: false }): Result<MeshResultRead & { readonly levels?: MeshLevels }> {
  const frames = readFrames(bytes);
  if (!frames.ok) return bad();
  const h = frames.header;
  const status = h['status'];
  if (status === 'empty') {
    if (frames.blobs.some((b) => b.byteLength > 0)) return bad();
    return ok({ status: 'empty', depth: readDepth(h['depth']), stats: h['stats'], panoramas: h['panoramas'], libs: h['libs'] });
  }
  if (status !== 'ok') return bad();
  const depth = readDepth(h['depth']);
  const counts = h['counts'];
  if (depth === null || !isRecord(counts) || !isCount(counts['vertices']) || !isCount(counts['faces'])) return bad();
  const n = counts['vertices'];
  const m = counts['faces'];
  if (frames.blobs.length !== (options.lod ? 5 + 3 * LOD_LEVELS : 5)) return bad();
  const [vb, cb, fb, mb, db] = frames.blobs as [Uint8Array, Uint8Array, Uint8Array, Uint8Array, Uint8Array];
  if (vb.byteLength !== 12 * n || !fitsU8(cb, 3 * n) || fb.byteLength !== 12 * m || !fitsU8(mb, m) || db.byteLength !== 4 * m) return bad();
  const vertices = f32(vb);
  if (!verticesInside(vertices, boxHalf)) return bad();
  const faces = u32(fb);
  for (let i = 0; i < faces.length; i++) if ((faces[i] as number) >= n) return bad();
  const marks = mb.slice(0, m);
  for (let i = 0; i < m; i++) if ((marks[i] as number) > MESH_MARK_ALL) return bad();
  const distances = f32(db);
  for (let i = 0; i < m; i++) if (!Number.isFinite(distances[i] as number)) return bad();
  const base = { status: 'ok' as const, mesh: { vertices, colors: cb.slice(0, 3 * n), faces, marks, distances }, depth, stats: h['stats'], panoramas: h['panoramas'], libs: h['libs'], counts: { vertices: n, faces: m } };
  if (!options.lod) return ok(base);
  const levels = readLevels(counts, frames.blobs.slice(5), boxHalf);
  return levels === null ? bad() : ok({ ...base, levels });
}

/** meshLod の結果({status: 'ok', counts: {l1, l2, lod}, libs} と粗さの段の塊)を読む。外れたら inferenceResponse。 */
export function parseLodResult(bytes: Uint8Array, boxHalf: Vec3): Result<MeshLevels & { readonly libs: unknown }> {
  const frames = readFrames(bytes);
  if (!frames.ok) return bad();
  const h = frames.header;
  if (h['status'] !== 'ok' || !isRecord(h['counts'])) return bad();
  const levels = readLevels(h['counts'], frames.blobs, boxHalf);
  return levels === null ? bad() : ok({ ...levels, libs: h['libs'] });
}
