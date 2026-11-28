// タイルの仕上げ(詳細設計 §19.4.6・§19.2.6)。推論の部品の結果(枠の形 result.svf)を §17.4.3 の検証に通し、段ごとに頂点へ出力の原点 o_t を倍精度で
// 足して範囲の局所の座標 R の単精度にし、R の原点の GLB 3 つ(l0・l1・l2)と細かい段の印のファイルを書き、目録のタイルの項目を作る。
// 細かい段の GLB が実行を始めた時点の 1 ファイルの上限を超えれば何も残さず tooLarge。書く順は「新しい世代のファイル → 目録 → 前の世代の work のファイルを消す」。
// 置き場(tiled-store.ts)は TiledFinishFiles の口でだけ使い、目録の全体を知らない(タイルの項目を commit に渡す)。
import { readFile, rm } from 'node:fs/promises';
import type { MeshStats } from '../../shared/mesh-api.ts';
import { type TiledLevel, type TiledTile, tileLevelFile, tileMarksFile } from '../../shared/mesh-tiled-api.ts';
import type { Vec3 } from '../../shared/node-box.ts';
import type { TileBox } from '../../shared/tile-grid.ts';
import { writeMeshGlbAt, type MeshGeometry } from '../mesh/mesh-glb.ts';
import { type MeshResultRead, type MeshLevels, parseMeshResult } from '../mesh/mesh-output.ts';
import { encodeMarks } from '../mesh/mesh-repository.ts';

/** R の原点(タイルの GLB はすべてここを原点にする)。 */
export const R_ORIGIN: Vec3 = [0, 0, 0];

/** 仕上げが使う置き場の口(1 サイトの途中の結果に結び付けたもの)。失敗は投げる(reason が disk なら空きの不足)。 */
export interface TiledFinishFiles {
  writeTileFile(name: string, bytes: Uint8Array): Promise<void>;
  removeTileFiles(names: readonly string[]): Promise<void>;
}

/** 結果の読み(統計を組む呼び手に渡す)。 */
export type TileResultRead = Extract<MeshResultRead, { status: 'ok' }> & { readonly levels: MeshLevels };

export interface FinishTileInput {
  readonly name: string;
  readonly col: number;
  readonly row: number;
  /** 芯(R)。 */
  readonly core: TileBox;
  /** 新しい世代。 */
  readonly gen: number;
  /** 出力の原点 o_t(R)。 */
  readonly origin: Vec3;
  /** 結果の枠(result.svf)のパスかバイト列。 */
  readonly result: string | Uint8Array;
  /** タイルの作業の置き場(mesh-work/<実行 ID>/tiles/<タイルの実行 ID>/)。仕上げの後に消す。null なら消さない。 */
  readonly workDir: string | null;
  /** 実行を始めた時点の 1 ファイルの上限。 */
  readonly maxFileBytes: number;
  /** 統計を組む(推論の部品の stats・実行の数えから。MeshService の組み方と同じ形)。 */
  readonly stats: (read: TileResultRead) => MeshStats;
  /** 前の世代(やり直し)。work のファイルを目録の後に消す。 */
  readonly previous?: Pick<TiledTile, 'levels' | 'marks' | 'src'> | null;
  /** 目録のこのタイルの項目を置き換えて書く(書けてから返る。失敗は投げる)。 */
  readonly commit: (tile: TiledTile) => Promise<void>;
}

export type FinishFailure = 'tooLarge' | 'inferenceResponse' | 'emptyMesh' | 'workWrite' | 'disk';
export type FinishOutcome = { readonly ok: true; readonly tile: TiledTile } | { readonly ok: false; readonly reason: FinishFailure };

/** L の頂点に o_t を倍精度で足して R の単精度にする。 */
export function toR(vertices: Float32Array, origin: Vec3): Float32Array {
  const out = new Float32Array(vertices.length);
  for (let i = 0; i < vertices.length; i++) out[i] = vertices[i]! + origin[i % 3]!;
  return out;
}

/** R の頂点から o_t を引いて L の単精度にする(meshLod へ送る形)。 */
export function toL(vertices: Float32Array, origin: Vec3): Float32Array {
  const out = new Float32Array(vertices.length);
  for (let i = 0; i < vertices.length; i++) out[i] = vertices[i]! - origin[i % 3]!;
  return out;
}

/** 頂点の外接の箱(頂点が無ければ原点の点)。 */
export function bboxOf(vertices: Float32Array): TileBox {
  if (vertices.length === 0) return { min: [0, 0, 0], max: [0, 0, 0] };
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < vertices.length; i++) {
    const k = i % 3;
    const v = vertices[i]!;
    if (v < min[k]!) min[k] = v;
    if (v > max[k]!) max[k] = v;
  }
  return { min: [min[0]!, min[1]!, min[2]!], max: [max[0]!, max[1]!, max[2]!] };
}

/** 段の GLB と目録の段の項目。 */
export function levelEntry(file: string, glb: Uint8Array, mesh: MeshGeometry): TiledLevel {
  return { file, bytes: glb.byteLength, faces: mesh.faces.length / 3, vertices: mesh.vertices.length / 3, bbox: bboxOf(mesh.vertices) };
}

/** 置き場の書き込みの失敗の理由(空きの不足は disk、他は workWrite)。 */
export const writeFailure = (e: unknown): 'disk' | 'workWrite' => (typeof e === 'object' && e !== null && (e as { reason?: unknown }).reason === 'disk' ? 'disk' : 'workWrite');

/** 前の世代の work のファイル(base のファイルは途中の結果からは消さない。§19.2.6)。 */
export function previousWorkFiles(previous: Pick<TiledTile, 'levels' | 'marks' | 'src'> | null | undefined, keep: readonly string[]): string[] {
  if (previous === null || previous === undefined || previous.src !== 'work') return [];
  const names = [...(previous.levels ?? []).map((l) => l.file), ...(previous.marks === undefined ? [] : [previous.marks.file])];
  return names.filter((n) => !keep.includes(n));
}

/** 新しい世代のファイルを書く。途中で失敗したら書いたものを消して投げる。 */
export async function writeGeneration(files: TiledFinishFiles, entries: readonly { readonly name: string; readonly bytes: Uint8Array }[]): Promise<void> {
  const written: string[] = [];
  try {
    for (const e of entries) {
      written.push(e.name);
      await files.writeTileFile(e.name, e.bytes);
    }
  } catch (e) {
    await files.removeTileFiles(written).catch(() => undefined);
    throw e;
  }
}

async function readResult(source: string | Uint8Array): Promise<Uint8Array | null> {
  if (typeof source !== 'string') return source;
  try {
    return new Uint8Array(await readFile(source));
  } catch {
    return null;
  }
}

/**
 * 仕上げ。結果を検証して 4 つのファイルを書き、commit で目録の項目を書かせてから前の世代の work のファイルを消す。
 * 検証の失敗は inferenceResponse、空の結果は emptyMesh、細かい段の GLB が上限を超えれば tooLarge(何も書かない)、置き場への書き込みの失敗は workWrite・disk。
 * どの終わり方でもタイルの作業の置き場(result.svf を含む)を消す。
 */
export async function finishTile(files: TiledFinishFiles, input: FinishTileInput): Promise<FinishOutcome> {
  try {
    return await finishInner(files, input);
  } finally {
    if (input.workDir !== null) await rm(input.workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function finishInner(files: TiledFinishFiles, input: FinishTileInput): Promise<FinishOutcome> {
  const bytes = await readResult(input.result);
  if (bytes === null) return { ok: false, reason: 'inferenceResponse' };
  const half: Vec3 = [(input.core.max[0] - input.core.min[0]) / 2, (input.core.max[1] - input.core.min[1]) / 2, (input.core.max[2] - input.core.min[2]) / 2];
  const parsed = parseMeshResult(bytes, half, { lod: true });
  if (!parsed.ok) return { ok: false, reason: 'inferenceResponse' };
  const read = parsed.value;
  if (read.status !== 'ok' || read.levels === undefined) return { ok: false, reason: 'emptyMesh' };
  const o = input.origin;
  const l0: MeshGeometry = { vertices: toR(read.mesh.vertices, o), colors: read.mesh.colors, faces: read.mesh.faces };
  const glb0 = writeMeshGlbAt(l0, R_ORIGIN);
  if (glb0.byteLength > input.maxFileBytes) return { ok: false, reason: 'tooLarge' };
  const levels = read.levels.levels.map((l): MeshGeometry => ({ vertices: toR(l.vertices, o), colors: l.colors, faces: l.faces }));
  const glbs = [glb0, ...levels.map((l) => writeMeshGlbAt(l, R_ORIGIN))];
  const marks = encodeMarks(read.mesh.marks, read.mesh.distances, []);
  const names = [0, 1, 2].map((k) => tileLevelFile(input.name, input.gen, k as 0 | 1 | 2));
  const marksName = tileMarksFile(input.name, input.gen);
  const entries = [...names.map((name, k) => ({ name, bytes: glbs[k]! })), { name: marksName, bytes: marks }];
  try {
    await writeGeneration(files, entries);
  } catch (e) {
    return { ok: false, reason: writeFailure(e) };
  }
  const meshes = [l0, ...levels];
  const tile: TiledTile = {
    name: input.name,
    col: input.col,
    row: input.row,
    core: input.core,
    state: 'done',
    gen: input.gen,
    depth: read.depth,
    stats: input.stats(read as TileResultRead),
    levels: [0, 1, 2].map((k) => levelEntry(names[k]!, glbs[k]!, meshes[k]!)) as unknown as readonly [TiledLevel, TiledLevel, TiledLevel],
    marks: { file: marksName, bytes: marks.byteLength },
    src: 'work',
  };
  try {
    await input.commit(tile);
  } catch (e) {
    // 目録が書けなければ新しい世代を残さない(目録は前の世代を指したまま)。
    await files.removeTileFiles(entries.map((x) => x.name)).catch(() => undefined);
    return { ok: false, reason: writeFailure(e) };
  }
  const stale = previousWorkFiles(input.previous, entries.map((x) => x.name));
  if (stale.length > 0) await files.removeTileFiles(stale).catch(() => undefined);
  return { ok: true, tile };
}
