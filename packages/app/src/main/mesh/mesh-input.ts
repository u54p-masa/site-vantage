// meshBuild の見出しと入力の並び(塊の表)を作り、作業の置き場のファイルから 32 MiB の塊を順に読み出して送る(詳細設計 §17.4.3・§17.3.3・§17.3.4)。
// 入力の並びは塊の表 blobs の順に positions・colors(4 の倍数へ 0 で詰める)・パノラマごとの depth-<n>・count-<n>・mask-<n>・estimate-<n>・rgb-<n>
// (estimate・rgb は深度推定の成り立ったパノラマだけ)。塊の境とファイルの境は合わせない。SHA-256 は読み出しながら全体に足す。
import { createHash } from 'node:crypto';
import { open, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Vec3 } from '../../shared/node-box.ts';
import type { MeshBoxL } from '../../shared/mesh-box.ts';
import { TILED_LIMITS } from '../../shared/mesh-tiled-api.ts';
import { err, ok, type Result } from '../../shared/result.ts';
import type { BimFitHeader, BimObjectsHeader, InferenceProvider } from '../ai/provider/inference-provider.ts';
import { GRID_SIZE, readGridLayout } from './mesh-pano.ts';

/** 入力・結果の塊(§17.9)。 */
export const INPUT_PART_BYTES = 32 * 1024 * 1024;
/** 塊の送り直しの回数(同じ番号で 2 回まで)。 */
export const PART_RETRIES = 2;
export const MESH_HEADER_VERSION = 1;
export const POINTS_FILE = 'points.f32';
export const COLORS_FILE = 'colors.u8';

/** 見出しの条件(控えた条件に子のスレッドの数と乱数の種を足したもの。§17.2.2)。 */
export interface MeshHeaderConditions {
  readonly depth: 'auto' | number;
  readonly densityPercent: number;
  readonly distanceThreshold: number;
  readonly holeFill: boolean;
  readonly threads: number;
  readonly seed: number;
}

export interface MeshHeaderPano {
  readonly index: number;
  /** L の位置。 */
  readonly position: Vec3;
  readonly depthSource: 'tile' | 'cloud';
  /** 写り込みのマスクを切り出せたか(偽ならマスクの塊は全部 0)。 */
  readonly mask: boolean;
  /** 深度推定と写真の色の塊を持つか。 */
  readonly estimate: boolean;
}

export interface MeshHeaderBlob {
  readonly name: string;
  readonly offset: number;
  readonly length: number;
}

/** タイル化メッシュの見出しの tile(§19.3.3)。origin は出力の原点 o_t(R)。 */
export interface MeshHeaderTile {
  readonly name: string;
  readonly origin: Vec3;
  readonly lod: { readonly ratios: readonly number[] };
}

/** 見出し(§17.3.3 の MeshHeader。タイルのときだけ tile を持つ)。 */
export interface MeshHeader {
  readonly version: 1;
  readonly yaw: number;
  readonly box: MeshBoxL;
  readonly range: MeshBoxL;
  readonly voxel: { readonly size: number; readonly origin: Vec3 };
  readonly conditions: MeshHeaderConditions;
  readonly points: { readonly count: number };
  readonly panoramas: readonly MeshHeaderPano[];
  readonly blobs: readonly MeshHeaderBlob[];
  readonly [key: string]: unknown;
}

/** 見出しに入れるパノラマ(奥行きの画素のあるものだけを呼び手が選ぶ)。gridPath は pano-<n>.grid。 */
export interface MeshInputPano extends Omit<MeshHeaderPano, 'mask' | 'estimate'> {
  readonly gridPath: string;
}

export interface MeshInputSpec {
  readonly workDir: string;
  readonly yaw: number;
  readonly box: MeshBoxL;
  readonly range: MeshBoxL;
  readonly voxel: { readonly size: number; readonly origin: Vec3 };
  readonly conditions: MeshHeaderConditions;
  /** 代表の点の数(mesh:points で届いた数)。 */
  readonly points: number;
  readonly panoramas: readonly MeshInputPano[];
  /** タイルの実行の控え(名前と出力の原点 o_t)。あれば見出しに tile を足し、voxel.origin を −o_t にする(§19.2.1・§19.3.3)。 */
  readonly tile?: { readonly name: string; readonly origin: Vec3 };
}

/** 読み出しの区間。path が null なら 0 の詰め。 */
export interface InputSegment {
  readonly path: string | null;
  readonly offset: number;
  readonly length: number;
}

export interface MeshInput {
  readonly header: MeshHeader;
  readonly segments: readonly InputSegment[];
  readonly totalBytes: number;
}

/** sendMeshInput が送る入力(メッシュ化の MeshInput か、部材の当てはめの bimFit の見出しと区間。詳細設計 §18.4.1)。 */
export type InputPayload =
  | MeshInput
  | { readonly header: BimFitHeader | BimObjectsHeader; readonly segments: readonly InputSegment[]; readonly totalBytes: number };

const pad4 = (n: number): number => (n + 3) & ~3;

async function sizeOf(path: string): Promise<number | null> {
  try {
    return (await stat(path)).size;
  } catch {
    return null;
  }
}

/**
 * 見出しと読み出しの区間を作る。points.f32・colors.u8 の大きさが点の数と合わない、格子のファイルが読めないときは inputIncomplete。
 */
export async function createMeshInput(spec: MeshInputSpec): Promise<Result<MeshInput>> {
  const n = spec.points;
  const pointsPath = join(spec.workDir, POINTS_FILE);
  const colorsPath = join(spec.workDir, COLORS_FILE);
  if ((await sizeOf(pointsPath)) !== n * 12 || (await sizeOf(colorsPath)) !== n * 3) return err('mesh', { reason: 'inputIncomplete' });
  const blobs: MeshHeaderBlob[] = [];
  const segments: InputSegment[] = [];
  let offset = 0;
  const add = (name: string, parts: readonly InputSegment[]): void => {
    const length = parts.reduce((s, p) => s + p.length, 0);
    blobs.push({ name, offset, length });
    segments.push(...parts.filter((p) => p.length > 0));
    offset += length;
  };
  add('positions', [{ path: pointsPath, offset: 0, length: n * 12 }]);
  add('colors', [
    { path: colorsPath, offset: 0, length: n * 3 },
    { path: null, offset: 0, length: pad4(n * 3) - n * 3 },
  ]);
  const panoramas: MeshHeaderPano[] = [];
  for (const p of spec.panoramas) {
    const layout = await readGridLayout(p.gridPath).catch(() => null);
    if (layout === null || layout.depth.length !== GRID_SIZE.pixels * 4 || layout.count.length !== GRID_SIZE.pixels || layout.mask.length !== GRID_SIZE.maskBytes) return err('mesh', { reason: 'inputIncomplete' });
    const at = (r: { readonly offset: number; readonly length: number }): InputSegment[] => [{ path: p.gridPath, offset: r.offset, length: r.length }];
    add(`depth-${p.index}`, at(layout.depth));
    add(`count-${p.index}`, at(layout.count));
    add(`mask-${p.index}`, at(layout.mask));
    const estimate = layout.estimate !== null && layout.color !== null;
    if (estimate) {
      add(`estimate-${p.index}`, at(layout.estimate!));
      add(`rgb-${p.index}`, at(layout.color!));
    }
    panoramas.push({ index: p.index, position: p.position, depthSource: p.depthSource, mask: layout.header.mask, estimate });
  }
  const header: MeshHeader = {
    version: MESH_HEADER_VERSION,
    yaw: spec.yaw,
    box: spec.box,
    range: spec.range,
    voxel: spec.voxel,
    conditions: spec.conditions,
    points: { count: n },
    panoramas,
    blobs,
  };
  if (spec.tile !== undefined) {
    const o = spec.tile.origin;
    const tiled: MeshHeader = {
      ...header,
      // ボクセルの境は R の 0 にそろえ、代表の点は L(R − o_t)で受けるので、L から見たボクセルの原点は −o_t。
      voxel: { size: spec.voxel.size, origin: [-o[0] || 0, -o[1] || 0, -o[2] || 0] },
      tile: { name: spec.tile.name, origin: [o[0], o[1], o[2]], lod: { ratios: [...TILED_LIMITS.lodRatios] } },
    };
    return ok({ header: tiled, segments, totalBytes: offset });
  }
  return ok({ header, segments, totalBytes: offset });
}

/** 区間を順に読み、partBytes ずつの塊にして返す(最後だけ短い。空の塊は作らない)。 */
export async function* readInputParts(input: Pick<MeshInput, 'segments'>, partBytes = INPUT_PART_BYTES): AsyncGenerator<Uint8Array> {
  let part = new Uint8Array(partBytes);
  let used = 0;
  for (const seg of input.segments) {
    let done = 0;
    const fh = seg.path === null ? null : await open(seg.path, 'r');
    try {
      while (done < seg.length) {
        const n = Math.min(seg.length - done, partBytes - used);
        if (fh === null) part.fill(0, used, used + n);
        else {
          let got = 0;
          while (got < n) {
            const r = await fh.read(part, used + got, n - got, seg.offset + done + got);
            if (r.bytesRead === 0) throw new Error('short read');
            got += r.bytesRead;
          }
        }
        used += n;
        done += n;
        if (used === partBytes) {
          yield part;
          part = new Uint8Array(partBytes);
          used = 0;
        }
      }
    } finally {
      await fh?.close();
    }
  }
  if (used > 0) yield part.subarray(0, used);
}

/** 使う推論の口。 */
export type MeshInputProvider = Pick<InferenceProvider, 'openInput' | 'sendInputPart' | 'closeInput' | 'cancel'>;

/**
 * openInput → sendInputPart を 1 つずつ(応答を待ってから次)→ closeInput。塊の失敗は同じ番号で 2 回まで送り直し、
 * それでも失敗すれば inferenceDown。取り消し(signal)では送りを止め、開いたジョブに cancel を呼んで aborted。成功は jobId。
 */
export async function sendMeshInput(
  provider: MeshInputProvider,
  requestId: string,
  input: InputPayload,
  signal: AbortSignal,
  partBytes = INPUT_PART_BYTES,
  /** 開けたときの jobId(閉じた直後の進みの知らせを呼び手が落とさないため)。 */
  onOpen?: (jobId: string) => void,
  /** 開く種類(既定 meshBuild。部材の当てはめは bimFit、オブジェクト化は bimObjects。詳細設計 §18.1.5・§20.4.1)。見出しの形は種類に合わせて呼び手が渡す。 */
  kind: 'meshBuild' | 'bimFit' | 'bimObjects' = 'meshBuild',
): Promise<Result<{ readonly jobId: string }>> {
  if (signal.aborted) return err('aborted');
  let jobId: string;
  try {
    const open =
      kind === 'bimFit'
        ? { requestId, kind, header: input.header as BimFitHeader, totalBytes: input.totalBytes }
        : kind === 'bimObjects'
          ? { requestId, kind, header: input.header as BimObjectsHeader, totalBytes: input.totalBytes }
          : { requestId, kind, header: input.header as MeshHeader, totalBytes: input.totalBytes };
    ({ jobId } = await provider.openInput(open));
  } catch {
    return err('mesh', { reason: 'inferenceDown' });
  }
  onOpen?.(jobId);
  const drop = async (result: Result<never>): Promise<Result<never>> => {
    await provider.cancel(jobId).catch(() => undefined);
    return result;
  };
  const hash = createHash('sha256');
  let seq = 0;
  try {
    for await (const part of readInputParts(input, partBytes)) {
      if (signal.aborted) return drop(err('aborted'));
      hash.update(part);
      let sent = false;
      for (let attempt = 0; attempt <= PART_RETRIES && !sent; attempt++) {
        try {
          await provider.sendInputPart(jobId, seq, part);
          sent = true;
        } catch {
          if (signal.aborted) return drop(err('aborted'));
        }
      }
      if (signal.aborted) return drop(err('aborted'));
      if (!sent) return drop(err('mesh', { reason: 'inferenceDown' }));
      seq++;
    }
  } catch {
    return drop(err('mesh', { reason: 'inputIncomplete' }));
  }
  if (signal.aborted) return drop(err('aborted'));
  try {
    await provider.closeInput(jobId, { parts: seq, totalBytes: input.totalBytes, sha256: hash.digest('hex') });
  } catch {
    return drop(err('mesh', { reason: 'inferenceDown' }));
  }
  if (signal.aborted) return drop(err('aborted'));
  return ok({ jobId });
}
