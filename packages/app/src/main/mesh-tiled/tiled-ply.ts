// タイル化したモデルの PLY の書き出し(詳細設計 §19.4.7、機能設計 §18.10.3)。タイルの PLY と全体の PLY(結合した 1 ファイル)を、
// 細かい段から削った面を除いた頂点と面で、R → サイト座標(c と yaw、倍精度)へ移して binary little endian で書く(形は mesh-ply.ts と同じ)。
// 全体はメモリに持たない: 削った面の無いタイルの数を目録から、あるタイルの数を 1 回読んで数えてから見出しを書き、タイルを 1 つずつ読んで頂点を書き、
// 面は同じフォルダの一時のファイルへ書いて最後に続ける。継ぎ目の頂点はつながない。保存のダイアログで選んだ先の一時のファイルへ書いて rename する。
import { randomUUID } from 'node:crypto';
import type { FileHandle } from 'node:fs/promises';
import * as fsp from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type { TiledManifest, TiledTile } from '../../shared/mesh-tiled-api.ts';
import { type Result, err, ok } from '../../shared/result.ts';
import { tileToSite, type TileFrame } from '../../shared/tile-grid.ts';
import { compactMesh } from '../mesh/mesh-arrays.ts';
import { readMeshGlbAt, type MeshGeometry } from '../mesh/mesh-glb.ts';
import { plyFileName, plyHeader } from '../mesh/mesh-ply.ts';
import { R_ORIGIN } from './tiled-finish.ts';
import { type TileFileReader, editedTiles } from './tiled-rebuild.ts';

/** 全体の PLY の面の数の警告(§19.9)。 */
export const TILED_PLY_WARN_FACES = 20_000_000;
const VERTEX_BYTES = 27;
const FACE_BYTES = 13;
/** 一時のファイルから続けるときの区切り。 */
const COPY_CHUNK = 16 * 1024 * 1024;

type Handle = Pick<FileHandle, 'write' | 'read' | 'sync' | 'close'>;

/** 使う fs の操作(試験が差し替える)。 */
export interface TiledPlyFs {
  open(path: string, flags: string, mode?: number): Promise<Handle>;
  rename(from: string, to: string): Promise<void>;
  rm(path: string, options: { force: boolean }): Promise<void>;
}

const realFs: TiledPlyFs = {
  open: (path, flags, mode) => fsp.open(path, flags, mode),
  rename: (from, to) => fsp.rename(from, to),
  rm: (path, options) => fsp.rm(path, options),
};

export interface TiledPlyDeps {
  /** OS の保存のダイアログ。取りやめたら null。 */
  showSaveDialog(defaultName: string): Promise<string | null>;
  /** タイルのファイルを読む(work か base)。 */
  readonly read: TileFileReader;
  /** 削った面の列。 */
  readDeleted(tile: string, gen: number): Promise<number[]>;
  /** meshLod が使えるか(使えず削った面があれば全体を拒む。§19.4.7)。 */
  readonly lodAvailable: boolean;
  readonly fs?: Partial<TiledPlyFs>;
  readonly uuid?: () => string;
  readonly signal?: AbortSignal;
}

export interface TiledPlyRequest {
  readonly manifest: TiledManifest;
  /** タイルの名前か null(全体)。 */
  readonly tile: string | null;
  readonly warned: boolean;
  /** 結果の名前(既定のファイル名に使う)。 */
  readonly name: string;
}

export type TiledPlyOutcome = { readonly written: boolean } | { readonly warn: { readonly faces: number } };

const errnoOf = (e: unknown): string | undefined => (typeof e === 'object' && e !== null ? ((e as { code?: unknown }).code as string | undefined) : undefined);

class Aborted extends Error {}

/** 細かい段の GLB を読み、削った面を除く。 */
async function readTile(deps: TiledPlyDeps, t: TiledTile): Promise<MeshGeometry> {
  const g = readMeshGlbAt(await deps.read(t, t.levels![0].file), R_ORIGIN);
  if (g === null) throw new Error('corrupt');
  if ((t.deleted ?? 0) === 0) return g;
  const deleted = await deps.readDeleted(t.name, t.gen);
  if (deleted.length === 0) return g;
  const m = g.faces.length / 3;
  return compactMesh({ ...g, marks: new Uint8Array(m), distances: new Float32Array(m) }, deleted, []).mesh;
}

/** 頂点を R → サイト座標(倍精度)で書く。 */
function vertexBytes(mesh: MeshGeometry, frame: TileFrame): Uint8Array {
  const n = mesh.vertices.length / 3;
  const out = new Uint8Array(VERTEX_BYTES * n);
  const view = new DataView(out.buffer);
  for (let v = 0; v < n; v++) {
    const p = tileToSite([mesh.vertices[3 * v]!, mesh.vertices[3 * v + 1]!, mesh.vertices[3 * v + 2]!], frame);
    const at = VERTEX_BYTES * v;
    view.setFloat64(at, p[0], true);
    view.setFloat64(at + 8, p[1], true);
    view.setFloat64(at + 16, p[2], true);
    out[at + 24] = mesh.colors[3 * v]!;
    out[at + 25] = mesh.colors[3 * v + 1]!;
    out[at + 26] = mesh.colors[3 * v + 2]!;
  }
  return out;
}

function faceBytes(mesh: MeshGeometry, offset: number): Uint8Array {
  const m = mesh.faces.length / 3;
  const out = new Uint8Array(FACE_BYTES * m);
  const view = new DataView(out.buffer);
  for (let f = 0; f < m; f++) {
    const at = FACE_BYTES * f;
    out[at] = 3;
    view.setUint32(at + 1, mesh.faces[3 * f]! + offset, true);
    view.setUint32(at + 5, mesh.faces[3 * f + 1]! + offset, true);
    view.setUint32(at + 9, mesh.faces[3 * f + 2]! + offset, true);
  }
  return out;
}

async function writeAll(h: Handle, bytes: Uint8Array, position: number): Promise<number> {
  let done = 0;
  while (done < bytes.length) {
    const { bytesWritten } = await h.write(bytes, done, bytes.length - done, position + done);
    done += bytesWritten;
  }
  return position + bytes.length;
}

/**
 * PLY を書き出す。全体で削った面があり meshLod が使えなければ inferenceUnavailable、全体の面の数が 2,000 万を超え warned が偽なら書かずに warn。
 * 取りやめは {written: false}。空きの不足は noSpace、他の書けない失敗は writeFailed、取り消し(signal)は aborted。失敗では一時のファイルを消す。
 */
export async function exportTiledPly(deps: TiledPlyDeps, req: TiledPlyRequest): Promise<Result<TiledPlyOutcome>> {
  const m = req.manifest;
  const frame: TileFrame = { center: m.range.center, yaw: m.range.yaw };
  let tiles: TiledTile[];
  if (req.tile === null) {
    if (editedTiles(m).length > 0 && !deps.lodAvailable) return err('mesh', { reason: 'inferenceUnavailable' });
    tiles = m.tiles.filter((t) => t.state === 'done' && t.levels !== undefined);
  } else {
    const t = m.tiles.find((x) => x.name === req.tile);
    if (t === undefined || t.levels === undefined) return err('invalidArgument');
    tiles = [t];
  }
  // 見出しの数: 削った面の無いタイルは目録から、あるタイルは 1 回読んで数える。
  let vertices = 0;
  let faces = 0;
  try {
    for (const t of tiles) {
      if ((t.deleted ?? 0) > 0) {
        const g = await readTile(deps, t);
        vertices += g.vertices.length / 3;
        faces += g.faces.length / 3;
      } else {
        vertices += t.levels![0].vertices;
        faces += t.levels![0].faces;
      }
    }
  } catch {
    return err('corrupt');
  }
  if (req.tile === null && faces > TILED_PLY_WARN_FACES && !req.warned) return ok({ warn: { faces } });
  const suggested = req.tile === null ? req.name : `${req.name}-${req.tile}`;
  const target = await deps.showSaveDialog(plyFileName(suggested));
  if (target === null) return ok({ written: false });
  const fs: TiledPlyFs = { ...realFs, ...deps.fs };
  const id = (deps.uuid ?? randomUUID)();
  const tmp = join(dirname(target), `.${basename(target)}.${id}.tmp`);
  const facesTmp = join(dirname(target), `.${basename(target)}.${id}.faces.tmp`);
  let out: Handle | null = null;
  let fh: Handle | null = null;
  const check = (): void => {
    if (deps.signal?.aborted === true) throw new Aborted();
  };
  try {
    out = await fs.open(tmp, 'wx', 0o644);
    fh = await fs.open(facesTmp, 'wx+', 0o600);
    let at = await writeAll(out, new TextEncoder().encode(plyHeader(vertices, faces)), 0);
    let facesAt = 0;
    let offset = 0;
    for (const t of tiles) {
      check();
      const g = await readTile(deps, t);
      at = await writeAll(out, vertexBytes(g, frame), at);
      facesAt = await writeAll(fh, faceBytes(g, offset), facesAt);
      offset += g.vertices.length / 3;
    }
    // 面を続ける。
    const buf = new Uint8Array(Math.min(COPY_CHUNK, Math.max(1, facesAt)));
    for (let pos = 0; pos < facesAt; ) {
      check();
      const { bytesRead } = await fh.read(buf, 0, Math.min(buf.length, facesAt - pos), pos);
      if (bytesRead === 0) throw new Error('short read');
      at = await writeAll(out, buf.subarray(0, bytesRead), at);
      pos += bytesRead;
    }
    await fh.close();
    fh = null;
    await out.sync();
    await out.close();
    out = null;
    await fs.rename(tmp, target);
    await fs.rm(facesTmp, { force: true }).catch(() => undefined);
    return ok({ written: true });
  } catch (e) {
    if (out !== null) await out.close().catch(() => undefined);
    if (fh !== null) await fh.close().catch(() => undefined);
    await fs.rm(tmp, { force: true }).catch(() => undefined);
    await fs.rm(facesTmp, { force: true }).catch(() => undefined);
    if (e instanceof Aborted) return err('aborted');
    const code = errnoOf(e);
    return err('mesh', { reason: code === 'ENOSPC' || code === 'EDQUOT' ? 'noSpace' : 'writeFailed' });
  }
}
