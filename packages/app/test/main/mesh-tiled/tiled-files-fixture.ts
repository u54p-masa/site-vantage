// タイル化メッシュの仕上げ・作り直し・保存・PLY の試験の共通(詳細設計 §19.11 の「仕上げと作り直し」「保存」)。
// 途中の結果の置き場は TiledWorkFiles(実物の口の型)を満たすメモリの偽物、目録は parseTiledManifest が通る 2 × 2 の格子(20 m × 20 m × 3 m、s 10 m)。
import { buildFrames } from '../../../src/main/ai/frames.ts';
import type { MeshArrays } from '../../../src/main/mesh/mesh-arrays.ts';
import { writeMeshGlbAt, type MeshGeometry } from '../../../src/main/mesh/mesh-glb.ts';
import { encodeMarks } from '../../../src/main/mesh/mesh-repository.ts';
import { bboxOf } from '../../../src/main/mesh-tiled/tiled-finish.ts';
import type { TiledWorkFiles } from '../../../src/main/mesh-tiled/tiled-repository.ts';
import type { MeshStats } from '../../../src/shared/mesh-api.ts';
import { type TiledManifest, type TiledTile, parseTiledManifest, tileLevelFile, tileMarksFile } from '../../../src/shared/mesh-tiled-api.ts';
import type { Vec3 } from '../../../src/shared/node-box.ts';
import { tileCore, tileName } from '../../../src/shared/tile-grid.ts';

export const SIZE: Vec3 = [20, 20, 3];
export const TILE_SIZE = 10;

export function meshStats(faces = 12): MeshStats {
  return {
    points: { range: 5000, box: 4000, representatives: 3000, filled: 0 },
    faces: { initial: faces + 4, density: 2, membrane: 2, manual: 0, filled: 0, current: faces },
    marks: { far: 0, filled: 0, suspect: 0, pointed: 0 },
    membrane: { rounds: 1, visibleRatio: 0.9, undecidedRatio: 0 },
    skippedStages: [],
    mask: { applied: false, reason: 'noSam' },
    skippedPanoramas: { membrane: {}, holes: {}, pointing: {} },
    depth: { value: 10, auto: true },
    durationMs: 100,
  };
}

/** 頂点 8・面 12 の閉じた箱(中心 c、半分の辺 h)。色は頂点の番号から決める。 */
export function boxMesh(c: Vec3 = [0, 0, 0], h: Vec3 = [1, 1, 1]): MeshArrays {
  const v: number[] = [];
  for (const z of [-1, 1]) for (const y of [-1, 1]) for (const x of [-1, 1]) v.push(c[0] + x * h[0], c[1] + y * h[1], c[2] + z * h[2]);
  const quads = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]];
  const f: number[] = [];
  for (const [a, b, cc, d] of quads) f.push(a!, b!, cc!, a!, cc!, d!);
  const colors = new Uint8Array(24);
  for (let i = 0; i < 8; i++) colors.set([i * 10, i * 20, 200 - i * 20], 3 * i);
  return { vertices: new Float32Array(v), colors, faces: new Uint32Array(f), marks: new Uint8Array(12), distances: new Float32Array(12).fill(0.01) };
}

/** n 面の扇形の平面(頂点 n + 2)。 */
export function fanMesh(n: number, c: Vec3 = [0, 0, 0]): MeshGeometry {
  const v: number[] = [c[0], c[1], c[2]];
  for (let i = 0; i <= n; i++) v.push(c[0] + Math.cos(i / n) , c[1] + Math.sin(i / n), c[2]);
  const f: number[] = [];
  for (let i = 0; i < n; i++) f.push(0, i + 1, i + 2);
  return { vertices: new Float32Array(v), colors: new Uint8Array(v.length).fill(9), faces: new Uint32Array(f) };
}

const f32 = (a: Float32Array): Uint8Array => new Uint8Array(a.buffer.slice(a.byteOffset, a.byteOffset + a.byteLength));
const u32 = (a: Uint32Array): Uint8Array => new Uint8Array(a.buffer.slice(a.byteOffset, a.byteOffset + a.byteLength));

/** 推論の部品の結果の枠(細かい段と粗さの段 2 つ。頂点は L)。 */
export function resultFrame(fine: MeshArrays, l1: MeshGeometry, l2: MeshGeometry, over: Record<string, unknown> = {}): Uint8Array {
  const counts = { vertices: fine.vertices.length / 3, faces: fine.faces.length / 3, l1: { vertices: l1.vertices.length / 3, faces: l1.faces.length / 3 }, l2: { vertices: l2.vertices.length / 3, faces: l2.faces.length / 3 }, lod: { snapped: 0, retargeted: 0, outOfTolerance: 0 } };
  return buildFrames(
    { status: 'ok', depth: { value: 10, auto: true }, stats: {}, panoramas: [], libs: {}, counts, ...over },
    [f32(fine.vertices), fine.colors, u32(fine.faces), fine.marks, f32(fine.distances), ...[l1, l2].flatMap((l) => [f32(l.vertices), l.colors, u32(l.faces)])],
  );
}

/** メモリの途中の結果の置き場(呼びを記録する)。 */
export class MemoryWorkFiles implements TiledWorkFiles {
  readonly files = new Map<string, Uint8Array>();
  readonly deleted = new Map<string, number[]>();
  manifest: TiledManifest | null = null;
  readonly log: string[] = [];
  /** 名前ごとの書き込みの失敗の差し込み。 */
  failWrite: (name: string) => Error | null = () => null;
  failManifest: Error | null = null;

  async writeTileFile(name: string, bytes: Uint8Array): Promise<void> {
    this.log.push(`write ${name}`);
    const e = this.failWrite(name);
    if (e !== null) throw e;
    this.files.set(name, bytes.slice());
  }
  async readTileFile(name: string): Promise<Uint8Array> {
    this.log.push(`read ${name}`);
    const b = this.files.get(name);
    if (b === undefined) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    return b.slice();
  }
  async removeTileFiles(names: readonly string[]): Promise<void> {
    for (const n of names) {
      this.log.push(`remove ${n}`);
      this.files.delete(n);
    }
  }
  async readDeleted(tile: string, gen: number): Promise<number[]> {
    return [...(this.deleted.get(`${tile}-g${gen}`) ?? [])];
  }
  async clearDeleted(tile: string, gen: number): Promise<void> {
    this.log.push(`clearDeleted ${tile}-g${gen}`);
    this.deleted.delete(`${tile}-g${gen}`);
  }
  async writeManifest(manifest: TiledManifest): Promise<void> {
    this.log.push('manifest');
    if (this.failManifest !== null) throw this.failManifest;
    this.manifest = manifest;
  }
}

export interface TileSpec {
  readonly state?: TiledTile['state'];
  readonly reason?: TiledTile['reason'];
  /** 細かい段(R)。既定は芯の中心の箱。 */
  readonly mesh?: MeshArrays;
  readonly gen?: number;
  readonly src?: 'work' | 'base';
  readonly deleted?: readonly number[];
}

/** 2 × 2 の目録と、済んだタイルのファイル(work は files に置き、base は呼び手が保存先へ置く)。 */
export function buildWork(specs: Readonly<Record<string, TileSpec>>, files: MemoryWorkFiles, over: Partial<TiledManifest> = {}): { manifest: TiledManifest; bytes: Map<string, Uint8Array> } {
  const tiles: TiledTile[] = [];
  const bytes = new Map<string, Uint8Array>();
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 2; col++) {
      const name = tileName(col, row);
      const core = tileCore(SIZE, TILE_SIZE, col, row);
      const spec = specs[name] ?? { state: 'skipped', reason: 'noPanoramas' };
      const state = spec.state ?? 'done';
      const gen = spec.gen ?? 1;
      if (state !== 'done') {
        tiles.push({ name, col, row, core, state, gen, ...(spec.reason === undefined ? {} : { reason: spec.reason }) });
        continue;
      }
      const center: Vec3 = [(core.min[0] + core.max[0]) / 2, (core.min[1] + core.max[1]) / 2, 1.5];
      const mesh = spec.mesh ?? boxMesh(center);
      const coarse: MeshGeometry[] = [mesh, { vertices: mesh.vertices, colors: mesh.colors, faces: mesh.faces.slice(0, 9) }, { vertices: mesh.vertices, colors: mesh.colors, faces: mesh.faces.slice(0, 3) }];
      const levels = coarse.map((g, k) => {
        const file = tileLevelFile(name, gen, k as 0 | 1 | 2);
        const glb = writeMeshGlbAt(g, [0, 0, 0]);
        bytes.set(file, glb);
        return { file, bytes: glb.byteLength, faces: g.faces.length / 3, vertices: g.vertices.length / 3, bbox: bboxOf(g.vertices) };
      }) as unknown as TiledTile['levels'] & object;
      const marksFile = tileMarksFile(name, gen);
      const marks = encodeMarks(mesh.marks, mesh.distances, []);
      bytes.set(marksFile, marks);
      const src = spec.src ?? 'work';
      if (src === 'work') for (const [n, b] of bytes) if (n.startsWith(`${name}-`)) files.files.set(n, b);
      if (spec.deleted !== undefined && spec.deleted.length > 0) files.deleted.set(`${name}-g${gen}`, [...spec.deleted]);
      tiles.push({
        name,
        col,
        row,
        core,
        state,
        gen,
        depth: { value: 10, auto: true },
        stats: meshStats(mesh.faces.length / 3),
        levels,
        marks: { file: marksFile, bytes: marks.byteLength },
        src,
        ...(spec.deleted !== undefined && spec.deleted.length > 0 ? { deleted: spec.deleted.length } : {}),
      });
    }
  }
  const manifest: TiledManifest = {
    format: 'sv-mesh-tiled',
    version: 1,
    range: { kind: 'box', center: [1000.25, -500.5, 10], yaw: 0, size: SIZE },
    grid: { tileSize: TILE_SIZE, overlap: 1, threshold: 15, cols: 2, rows: 2 },
    conditions: { voxelSize: 0.02, depth: 'auto', densityPercent: 1, distanceThreshold: 0.05, holeFill: true, opacity: 0.5, plan: [], mask: { state: 'skip', reason: 'noSam' }, concurrency: 2, threads: 4 },
    datasets: [{ id: 5, name: 'DS', version: null }],
    panoramas: [],
    inference: { variant: 'cpu', form: 'native', version: '1.0.0', models: [], libs: [] },
    ranAt: '2026-11-03T10:00:00.000Z',
    stats: {
      points: { range: 0, box: 0, representatives: 0, filled: 0 },
      faces: { initial: 0, density: 0, membrane: 0, manual: 0, filled: 0, current: 0 },
      marks: { far: 0, filled: 0, suspect: 0, pointed: 0 },
      counts: { wait: 0, done: 0, failed: 0, skipped: 0 },
      reasons: { skipped: {}, failed: {} },
      durationMs: 0,
      elapsedMs: 0,
    },
    pointed: [],
    tiles,
    work: { state: 'done', dirty: true },
    ...over,
  };
  const parsed = parseTiledManifest(JSON.parse(JSON.stringify(manifest)));
  if (!parsed.ok) throw new Error(`fixture manifest is ${parsed.reason}`);
  return { manifest, bytes };
}
