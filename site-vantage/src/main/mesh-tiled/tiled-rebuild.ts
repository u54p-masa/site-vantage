// 削った面のあるタイルの作り直し(詳細設計 §19.4.7・§19.2.6)。保存・登録・PLY(全体)の前に共有する。
// タイルごとに細かい段の GLB と印を読み、削った面を compactMesh で除き、meshLod で粗さの段を作り直し、新しい世代で 4 つのファイルを書く。
// 書く順は「全タイルの新しい世代のファイル → 目録 → 削った面の列と前の世代の work のファイルを消す」。meshLod が使えなければ inferenceUnavailable。
// meshLod の投入(runMeshLod)は推論の口の入力の操作(openInput・sendInputPart・closeInput)と結果の塊(resultPart)で行う(§19.3.3)。
import { createHash, randomUUID } from 'node:crypto';
import type { MeshPointedFaces, MeshStats } from '../../shared/mesh-api.ts';
import { TILED_LIMITS, type TiledLevel, type TiledManifest, type TiledTile, tileLevelFile, tileMarksFile } from '../../shared/mesh-tiled-api.ts';
import type { Vec3 } from '../../shared/node-box.ts';
import { type Result, err, ok } from '../../shared/result.ts';
import { outputOrigin, type TileBox } from '../../shared/tile-grid.ts';
import { type InferenceProvider, type JobResult, type MeshLodHeader } from '../ai/provider/inference-provider.ts';
import { compactMesh, type MeshArrays } from '../mesh/mesh-arrays.ts';
import { readMeshGlbAt, writeMeshGlbAt, type MeshGeometry } from '../mesh/mesh-glb.ts';
import { INPUT_PART_BYTES } from '../mesh/mesh-input.ts';
import { type MeshLevels, type MeshLevel, parseLodResult } from '../mesh/mesh-output.ts';
import { decodeMarks, encodeMarks } from '../mesh/mesh-repository.ts';
import { R_ORIGIN, type TiledFinishFiles, levelEntry, previousWorkFiles, toL, toR, writeFailure, writeGeneration } from './tiled-finish.ts';

/** 作り直しが使う置き場の口(1 サイトの途中の結果に結び付けたもの)。 */
export interface TiledRebuildFiles extends TiledFinishFiles {
  /** 削った面の番号の昇順の列(無ければ空)。 */
  readDeleted(tile: string, gen: number): Promise<number[]>;
  /** 削った面の列のファイルを消す。 */
  clearDeleted(tile: string, gen: number): Promise<void>;
  writeManifest(manifest: TiledManifest): Promise<void>;
}

/** タイルのファイルを読む(src が work なら途中の結果の置き場、base なら保存先の口)。失敗は投げる。 */
export type TileFileReader = (tile: TiledTile, file: string) => Promise<Uint8Array>;

/** meshLod の入力(L の細かい段と芯の箱)。 */
export interface MeshLodInput {
  readonly vertices: Float32Array;
  readonly colors: Uint8Array;
  readonly faces: Uint32Array;
  /** 芯(L。中心は芯の中心 − o_t)。 */
  readonly box: { readonly center: Vec3; readonly half: Vec3 };
  readonly threads: number;
}

/** 粗さの段を作る口(runMeshLod か偽物)。 */
export type TiledLodPort = (input: MeshLodInput, signal: AbortSignal) => Promise<Result<MeshLevels>>;

export interface TiledRebuildDeps {
  readonly files: TiledRebuildFiles;
  readonly read: TileFileReader;
  /** meshLod が使えなければ null。 */
  readonly lod: TiledLodPort | null;
  readonly signal?: AbortSignal;
}

export interface TiledRebuilt {
  readonly manifest: TiledManifest;
  /** 作り直したタイルの名前。 */
  readonly rebuilt: readonly string[];
}

/** 削った面のあるタイル(作り直しの対象)。 */
export const editedTiles = (manifest: Pick<TiledManifest, 'tiles'>): TiledTile[] => manifest.tiles.filter((t) => (t.deleted ?? 0) > 0 && t.levels !== undefined);

const coreBoxL = (core: TileBox, o: Vec3): MeshLodInput['box'] => ({
  center: [(core.min[0] + core.max[0]) / 2 - o[0], (core.min[1] + core.max[1]) / 2 - o[1], (core.min[2] + core.max[2]) / 2 - o[2]],
  half: [(core.max[0] - core.min[0]) / 2, (core.max[1] - core.min[1]) / 2, (core.max[2] - core.min[2]) / 2],
});

const emptyLevel = (): MeshLevel => ({ vertices: new Float32Array(0), colors: new Uint8Array(0), faces: new Uint32Array(0) });

/** 統計の面の数と印を作り直した後の値に。 */
function updatedStats(stats: MeshStats | undefined, removed: number, mesh: MeshArrays): MeshStats | undefined {
  if (stats === undefined) return undefined;
  const marks = { far: 0, filled: 0, suspect: 0, pointed: 0 };
  for (const b of mesh.marks) {
    if (b & 1) marks.far++;
    if (b & 2) marks.filled++;
    if (b & 4) marks.suspect++;
    if (b & 8) marks.pointed++;
  }
  return { ...stats, faces: { ...stats.faces, manual: stats.faces.manual + removed, current: mesh.faces.length / 3 }, marks };
}

interface Rebuilt {
  readonly tile: TiledTile;
  readonly previous: TiledTile;
  readonly files: readonly string[];
  readonly pointed: readonly MeshPointedFaces[];
}

/**
 * 削った面のあるタイルだけを作り直す。削った面が無ければ何もせず今の目録を返す。読めない GLB・印は corrupt、
 * meshLod の失敗はその理由、置き場の失敗は workWrite・disk。失敗では書いた新しい世代を消し、目録を変えない。
 */
export async function rebuildEdited(deps: TiledRebuildDeps, manifest: TiledManifest): Promise<Result<TiledRebuilt>> {
  const edited = editedTiles(manifest);
  if (edited.length === 0) return ok({ manifest, rebuilt: [] });
  if (deps.lod === null) return err('mesh', { reason: 'inferenceUnavailable' });
  const signal = deps.signal ?? new AbortController().signal;
  const done: Rebuilt[] = [];
  const dropWritten = async (): Promise<void> => {
    for (const r of done) await deps.files.removeTileFiles(r.files).catch(() => undefined);
  };
  for (const t of edited) {
    const r = await rebuildTile(deps, manifest, t, signal);
    if (!r.ok) {
      await dropWritten();
      return r;
    }
    done.push(r.value);
  }
  const byName = new Map(done.map((r) => [r.tile.name, r]));
  const pointed = (manifest.pointed ?? []).filter((p) => {
    const r = byName.get(p.tile);
    return r === undefined || r.pointed.some((x) => x.id === p.id);
  });
  const next: TiledManifest = { ...manifest, tiles: manifest.tiles.map((t) => byName.get(t.name)?.tile ?? t), ...(manifest.pointed === undefined ? {} : { pointed }), ...(manifest.work === undefined ? {} : { work: { ...manifest.work, dirty: true } }) };
  try {
    await deps.files.writeManifest(next);
  } catch (e) {
    await dropWritten();
    return err('mesh', { reason: writeFailure(e) });
  }
  for (const r of done) {
    await deps.files.clearDeleted(r.previous.name, r.previous.gen).catch(() => undefined);
    const stale = previousWorkFiles(r.previous, r.files);
    if (stale.length > 0) await deps.files.removeTileFiles(stale).catch(() => undefined);
  }
  return ok({ manifest: next, rebuilt: done.map((r) => r.tile.name) });
}

async function rebuildTile(deps: TiledRebuildDeps, manifest: TiledManifest, t: TiledTile, signal: AbortSignal): Promise<Result<Rebuilt>> {
  const levels = t.levels!;
  let geometry: MeshGeometry | null;
  let marksBytes: Uint8Array | null;
  let deleted: number[];
  try {
    geometry = readMeshGlbAt(await deps.read(t, levels[0].file), R_ORIGIN);
    marksBytes = t.marks === undefined ? null : await deps.read(t, t.marks.file);
    deleted = await deps.files.readDeleted(t.name, t.gen);
  } catch {
    return err('corrupt');
  }
  if (geometry === null) return err('corrupt');
  const m = geometry.faces.length / 3;
  const decoded = marksBytes === null ? { marks: new Uint8Array(m), distances: new Float32Array(m), pointed: [] as number[][] } : decodeMarks(marksBytes);
  if (decoded === null || decoded.marks.length !== m) return err('corrupt');
  const tilePointed = (manifest.pointed ?? []).filter((p) => p.tile === t.name);
  const pointedFaces: MeshPointedFaces[] = tilePointed.map((p, i) => ({ id: p.id, faces: decoded.pointed[i] ?? [] }));
  const compact = compactMesh({ ...geometry, marks: decoded.marks, distances: decoded.distances }, deleted, pointedFaces);
  const mesh = compact.mesh;
  const o = outputOrigin(t.core);
  let coarse: readonly [MeshLevel, MeshLevel];
  if (mesh.faces.length === 0) coarse = [emptyLevel(), emptyLevel()];
  else {
    const r = await deps.lod!({ vertices: toL(mesh.vertices, o), colors: mesh.colors, faces: mesh.faces, box: coreBoxL(t.core, o), threads: manifest.conditions.threads }, signal);
    if (!r.ok) return r;
    coarse = [{ ...r.value.levels[0], vertices: toR(r.value.levels[0].vertices, o) }, { ...r.value.levels[1], vertices: toR(r.value.levels[1].vertices, o) }];
  }
  const gen = t.gen + 1;
  const meshes: MeshGeometry[] = [mesh, coarse[0], coarse[1]];
  const glbs = meshes.map((g) => writeMeshGlbAt(g, R_ORIGIN));
  const names = [0, 1, 2].map((k) => tileLevelFile(t.name, gen, k as 0 | 1 | 2));
  const marksName = tileMarksFile(t.name, gen);
  // 印のファイルの指摘は目録の pointed のこのタイルの順(面が全部消えた指摘は除く)。
  const keptPointed = tilePointed.map((p) => compact.pointed.find((x) => x.id === p.id)).filter((x): x is MeshPointedFaces => x !== undefined);
  const marks = encodeMarks(mesh.marks, mesh.distances, keptPointed.map((p) => p.faces));
  const entries = [...names.map((name, k) => ({ name, bytes: glbs[k]! })), { name: marksName, bytes: marks }];
  try {
    await writeGeneration(deps.files, entries);
  } catch (e) {
    return err('mesh', { reason: writeFailure(e) });
  }
  const stats = updatedStats(t.stats, (t.deleted ?? deleted.length), mesh);
  const { deleted: _d, ...rest } = t;
  const tile: TiledTile = {
    ...rest,
    gen,
    levels: [0, 1, 2].map((k) => levelEntry(names[k]!, glbs[k]!, meshes[k]!)) as unknown as readonly [TiledLevel, TiledLevel, TiledLevel],
    marks: { file: marksName, bytes: marks.byteLength },
    src: 'work',
    ...(stats === undefined ? {} : { stats }),
  };
  return ok({ tile, previous: t, files: entries.map((e) => e.name), pointed: keptPointed });
}

// ---- meshLod の投入(§19.3.3) ----

/** 使う推論の口。 */
export type MeshLodProvider = Pick<InferenceProvider, 'openInput' | 'sendInputPart' | 'closeInput' | 'cancel' | 'onJob' | 'status' | 'result' | 'resultPart'>;

const pad4 = (n: number): number => (n + 3) & ~3;

/** meshLod の見出しと入力のバイト列(vertices・colors(4 の倍数へ 0 で詰める)・faces)。 */
export function buildLodInput(input: MeshLodInput): { readonly header: MeshLodHeader; readonly body: Uint8Array } {
  const n = input.vertices.length / 3;
  const vBytes = 12 * n;
  const cBytes = pad4(3 * n);
  const fBytes = 4 * input.faces.length;
  const body = new Uint8Array(vBytes + cBytes + fBytes);
  const view = new DataView(body.buffer);
  for (let i = 0; i < input.vertices.length; i++) view.setFloat32(4 * i, input.vertices[i]!, true);
  body.set(input.colors.subarray(0, 3 * n), vBytes);
  for (let i = 0; i < input.faces.length; i++) view.setUint32(vBytes + cBytes + 4 * i, input.faces[i]!, true);
  const header: MeshLodHeader = {
    version: 1,
    box: { center: [...input.box.center] as [number, number, number], half: [...input.box.half] as [number, number, number] },
    lod: { ratios: [...TILED_LIMITS.lodRatios] },
    threads: input.threads,
    blobs: [
      { name: 'vertices', offset: 0, length: vBytes },
      { name: 'colors', offset: vBytes, length: cBytes },
      { name: 'faces', offset: vBytes + cBytes, length: fBytes },
    ],
  };
  return { header, body };
}

const failureOf = (r: Extract<JobResult, { ok: false }>): Result<never> =>
  r.failure === 'cancelled' ? err('aborted') : err('mesh', { reason: r.reason === 'timeout' ? 'timeout' : r.failure === 'resource' ? 'memory' : r.failure === 'badResponse' ? 'inferenceResponse' : 'inferenceDown' });

/** meshLod を 1 つ流して粗さの段を受ける。取り消し(signal)では投入を取り消して aborted。 */
export async function runMeshLod(provider: MeshLodProvider, input: MeshLodInput, signal: AbortSignal, uuid: () => string = randomUUID): Promise<Result<MeshLevels>> {
  if (signal.aborted) return err('aborted');
  const { header, body } = buildLodInput(input);
  let jobId: string;
  try {
    ({ jobId } = await provider.openInput({ requestId: uuid(), kind: 'meshLod', header, totalBytes: body.byteLength }));
  } catch {
    return err('mesh', { reason: 'inferenceDown' });
  }
  const finished = new Promise<void>((resolve) => {
    const stop = provider.onJob((e) => {
      if (e.jobId === jobId && (e.state === 'done' || e.state === 'failed' || e.state === 'cancelled')) {
        stop();
        resolve();
      }
    });
    signal.addEventListener('abort', () => {
      stop();
      resolve();
    }, { once: true });
  });
  try {
    let seq = 0;
    for (let at = 0; at < body.byteLength; at += INPUT_PART_BYTES) {
      await provider.sendInputPart(jobId, seq++, body.subarray(at, Math.min(body.byteLength, at + INPUT_PART_BYTES)));
    }
    await provider.closeInput(jobId, { parts: seq, totalBytes: body.byteLength, sha256: createHash('sha256').update(body).digest('hex') });
  } catch {
    await provider.cancel(jobId).catch(() => undefined);
    return err('mesh', { reason: 'inferenceDown' });
  }
  const st = await provider.status(jobId);
  if (st.state !== 'done' && st.state !== 'failed' && st.state !== 'cancelled') await finished;
  if (signal.aborted) {
    await provider.cancel(jobId).catch(() => undefined);
    return err('aborted');
  }
  const result = await provider.result(jobId);
  if (!result.ok) return failureOf(result);
  if (result.kind !== 'meshLod') return err('mesh', { reason: 'inferenceResponse' });
  const hash = createHash('sha256');
  const out = new Uint8Array(result.value.totalBytes);
  let total = 0;
  try {
    for (let seq = 0; seq < result.value.parts; seq++) {
      const part = await provider.resultPart(jobId, seq);
      if (total + part.byteLength > out.byteLength) return err('mesh', { reason: 'inferenceResponse' });
      out.set(part, total);
      total += part.byteLength;
      hash.update(part);
    }
  } catch {
    return err('mesh', { reason: 'inferenceDown' });
  }
  if (total !== out.byteLength || hash.digest('hex') !== result.value.sha256) return err('mesh', { reason: 'inferenceResponse' });
  const parsed = parseLodResult(out, input.box.half);
  return parsed.ok ? ok({ levels: parsed.value.levels, lod: parsed.value.lod }) : parsed;
}
