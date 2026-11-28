// メッシュ化の結果の PLY の書き出し(詳細設計 §17.4.4、機能設計 §16.9.4)。binary little endian で、頂点は L から yaw で回して o を足した
// サイト座標の倍精度、色は 8 ビット、面は list uchar uint。保存のダイアログで選んだ先と同じフォルダの一時のファイルに書いて fsync し、rename する
// (失敗と取りやめでは一時のファイルを消し、選んだ先のファイルを変えない)。書き出す先のパスは main の中だけに置く。
import { randomUUID } from 'node:crypto';
import type { FileHandle } from 'node:fs/promises';
import * as fsp from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { type MeshFrame, localToSite } from '../../shared/mesh-box.ts';
import { type Result, err, ok } from '../../shared/result.ts';
import type { MeshGeometry } from './mesh-glb.ts';

/** 頂点 27 バイト(double × 3 + uchar × 3)、面 13 バイト(uchar + uint × 3)。 */
const VERTEX_BYTES = 27;
const FACE_BYTES = 13;

export function plyHeader(vertices: number, faces: number): string {
  return [
    'ply',
    'format binary_little_endian 1.0',
    `element vertex ${vertices}`,
    'property double x',
    'property double y',
    'property double z',
    'property uchar red',
    'property uchar green',
    'property uchar blue',
    `element face ${faces}`,
    'property list uchar uint vertex_indices',
    'end_header',
    '',
  ].join('\n');
}

/** PLY のバイト列。 */
export function encodeMeshPly(mesh: MeshGeometry, frame: MeshFrame): Uint8Array {
  const n = mesh.vertices.length / 3;
  const m = mesh.faces.length / 3;
  const header = new TextEncoder().encode(plyHeader(n, m));
  const out = new Uint8Array(header.length + VERTEX_BYTES * n + FACE_BYTES * m);
  out.set(header, 0);
  const view = new DataView(out.buffer);
  let at = header.length;
  for (let v = 0; v < n; v++) {
    const p = localToSite(frame, [mesh.vertices[3 * v]!, mesh.vertices[3 * v + 1]!, mesh.vertices[3 * v + 2]!]);
    view.setFloat64(at, p[0], true);
    view.setFloat64(at + 8, p[1], true);
    view.setFloat64(at + 16, p[2], true);
    out[at + 24] = mesh.colors[3 * v]!;
    out[at + 25] = mesh.colors[3 * v + 1]!;
    out[at + 26] = mesh.colors[3 * v + 2]!;
    at += VERTEX_BYTES;
  }
  for (let f = 0; f < m; f++) {
    out[at] = 3;
    view.setUint32(at + 1, mesh.faces[3 * f]!, true);
    view.setUint32(at + 5, mesh.faces[3 * f + 1]!, true);
    view.setUint32(at + 9, mesh.faces[3 * f + 2]!, true);
    at += FACE_BYTES;
  }
  return out;
}

/** 使う fs の操作(試験が差し替える)。 */
export interface PlyFs {
  open(path: string, flags: string, mode?: number): Promise<Pick<FileHandle, 'write' | 'sync' | 'close'>>;
  rename(from: string, to: string): Promise<void>;
  rm(path: string, options: { force: boolean }): Promise<void>;
}

export interface PlyExportDeps {
  /** OS の保存のダイアログ。取りやめたら null。既定のファイル名を受ける。 */
  showSaveDialog(defaultName: string): Promise<string | null>;
  readonly fs?: Partial<PlyFs>;
  readonly uuid?: () => string;
}

const realPlyFs: PlyFs = {
  open: (path, flags, mode) => fsp.open(path, flags, mode),
  rename: (from, to) => fsp.rename(from, to),
  rm: (path, options) => fsp.rm(path, options),
};

// ファイル名に使えない文字(Windows の予約の記号と制御文字)。
// eslint-disable-next-line no-control-regex
const UNSAFE = /[\u0000-\u001f<>:"/\\|?*]/g;

/** 既定のファイル名「<結果の名前>.ply」(使えない記号は _ に替える)。 */
export function plyFileName(name: string): string {
  const base = name.replace(UNSAFE, '_').trim() || 'mesh';
  return base.toLowerCase().endsWith('.ply') ? base : `${base}.ply`;
}

const errnoOf = (e: unknown): string | undefined => (typeof e === 'object' && e !== null ? ((e as { code?: unknown }).code as string | undefined) : undefined);

/**
 * 保存のダイアログを出し、選んだ先へ書く。取りやめは {written: false}。空きの不足は mesh の noSpace、他の書けない失敗は writeFailed。
 * 失敗では一時のファイルを消し、選んだ先のファイルを変えない。
 */
export async function exportMeshPly(deps: PlyExportDeps, mesh: MeshGeometry, frame: MeshFrame, suggestedName: string): Promise<Result<{ written: boolean }>> {
  const fs: PlyFs = { ...realPlyFs, ...deps.fs };
  const target = await deps.showSaveDialog(plyFileName(suggestedName));
  if (target === null) return ok({ written: false });
  const bytes = encodeMeshPly(mesh, frame);
  const tmp = join(dirname(target), `.${basename(target)}.${(deps.uuid ?? randomUUID)()}.tmp`);
  let handle: Pick<FileHandle, 'write' | 'sync' | 'close'> | null = null;
  try {
    handle = await fs.open(tmp, 'wx', 0o644);
    let done = 0;
    while (done < bytes.length) {
      const { bytesWritten } = await handle.write(bytes, done, bytes.length - done, done);
      done += bytesWritten;
    }
    await handle.sync();
    await handle.close();
    handle = null;
    await fs.rename(tmp, target);
    return ok({ written: true });
  } catch (e) {
    if (handle !== null) await handle.close().catch(() => undefined);
    await fs.rm(tmp, { force: true }).catch(() => undefined);
    const code = errnoOf(e);
    return err('mesh', { reason: code === 'ENOSPC' || code === 'EDQUOT' ? 'noSpace' : 'writeFailed' });
  }
}
