// ラベルの写しの試験の補助(test-unit/ai-label-points.yml の共通の注記)。点の配列と格子を試験の中で直接作る。
// パノラマの位置 p = (0, 0, 0)・q = 恒等を既定とし、点の格子の位置は equirectDirection / Projector で決める。
import { createBitGrid, setBit, type BitGrid } from '../../../src/shared/bit-grid.ts';
import { EQUIRECT_HEIGHT, EQUIRECT_WIDTH, DEPTH_GRID_HEIGHT, DEPTH_GRID_WIDTH, equirectDirection, type Quat, type Vec3 } from '../../../src/shared/pano-geometry.ts';
import { DEPTH_CELLS, DEPTH_MAX_MM, Projector, type DepthCells } from '../../../src/renderer/ai/depth-grid.ts';
import type { LabelWorkFiles } from '../../../src/renderer/ai/label-core.ts';
import type { LabelRequest, LabelResponse } from '../../../src/renderer/ai/label-protocol.ts';
import { WorkFileError, type WorkPano } from '../../../src/renderer/ai/work-files.ts';

export const IDENTITY: Quat = [1, 0, 0, 0];
export const ORIGIN: Vec3 = [0, 0, 0];
export const IDENTITY_MATRIX = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0] as const;

/** 切り出しの画素 (x, y) の中心の方向に、p から距離 d の点。 */
export function pointAtCut(x: number, y: number, d: number, p: Vec3 = ORIGIN): [number, number, number] {
  const v = equirectDirection(EQUIRECT_WIDTH, EQUIRECT_HEIGHT, x + 0.5, y + 0.5);
  return [p[0] + v[0] * d, p[1] + v[1] * d, p[2] + v[2] * d];
}

/** 切り出しの画素の行 y の [x0, x0 + n) に 1 点ずつ、距離 d の点を並べる(奥行きの格子では 2 点ずつ並び、どれも見える)。 */
export function row(x0: number, y: number, n: number, d = 5): [number, number, number][] {
  return Array.from({ length: n }, (_, i) => pointAtCut(x0 + i, y, d));
}

export const fullGrid = (): BitGrid => {
  const g = createBitGrid(EQUIRECT_WIDTH, EQUIRECT_HEIGHT);
  g.bits.fill(0xff);
  return g;
};
export const emptyGrid = (): BitGrid => createBitGrid(EQUIRECT_WIDTH, EQUIRECT_HEIGHT);

/** 和の格子の指定の画素を立てる。 */
export function unionAt(pixels: readonly (readonly [number, number])[]): BitGrid {
  const g = emptyGrid();
  for (const [x, y] of pixels) setBit(g, x, y);
  return g;
}

/** 分類を直接決める格子(near は上限、unknown なし)。classes は点 → 分類を当てる。 */
export type Klass = 'hit' | 'miss' | 'hidden' | 'unknown';
export interface PanoCells {
  readonly position: Vec3;
  readonly quaternion: Quat;
  readonly radius: number;
  readonly cells: DepthCells;
  readonly union: BitGrid;
  readonly edge: BitGrid;
}

/** p から見た点ごとの分類を当てた格子を作る(写らない点は無視する)。他の画素は当たらない。 */
export function cellsFor(position: Vec3, radius: number, assign: readonly { readonly point: Vec3; readonly klass: Klass }[]): PanoCells {
  const near = new Uint16Array(DEPTH_CELLS).fill(DEPTH_MAX_MM);
  const unknown = createBitGrid(DEPTH_GRID_WIDTH, DEPTH_GRID_HEIGHT);
  const union = emptyGrid();
  const edge = emptyGrid();
  const p = new Projector(position, IDENTITY, radius);
  for (const { point, klass } of assign) {
    if (!p.project(point[0], point[1], point[2])) continue;
    if (klass === 'hit') setBit(union, p.cutX, p.cutY);
    else if (klass === 'hidden') near[p.depthCell] = 0;
    else if (klass === 'unknown') setBit(unknown, p.depthCell % DEPTH_GRID_WIDTH, Math.floor(p.depthCell / DEPTH_GRID_WIDTH));
  }
  return { position, quaternion: IDENTITY, radius, cells: { near, unknown }, union, edge };
}

/** メモリの作業の置き場(LabelCore が使う write・read だけ)。読みの回数を数え、失敗を差し込める。 */
export class MemoryWorkFiles implements LabelWorkFiles {
  readonly files = new Map<string, WorkPano>();
  readonly reads: string[] = [];
  failWrite = false;
  failRead = false;

  async write(runId: string, order: number, pano: WorkPano): Promise<void> {
    if (this.failWrite) throw new WorkFileError();
    // 書いた後に呼び手が配列を変えても影響しないよう写す。
    this.files.set(`${runId}/${order}`, {
      header: pano.header,
      union: { ...pano.union, bits: pano.union.bits.slice() },
      edge: { ...pano.edge, bits: pano.edge.bits.slice() },
      near: pano.near.slice(),
      unknown: { ...pano.unknown, bits: pano.unknown.bits.slice() },
    });
  }

  async read(runId: string, order: number): Promise<WorkPano> {
    this.reads.push(`${runId}/${order}`);
    const pano = this.files.get(`${runId}/${order}`);
    if (this.failRead || pano === undefined) throw new WorkFileError();
    return pano;
  }
}

/** 応答を控える。 */
export function recorder(): { readonly messages: LabelResponse[]; readonly post: (m: LabelResponse) => void; readonly of: <T extends LabelResponse['type']>(type: T) => Extract<LabelResponse, { type: T }>[] } {
  const messages: LabelResponse[] = [];
  return {
    messages,
    post: (m) => messages.push(m),
    of: <T extends LabelResponse['type']>(type: T) => messages.filter((m): m is Extract<LabelResponse, { type: T }> => m.type === type),
  };
}

export const begin = (generation: number, extra: Partial<Extract<LabelRequest, { type: 'begin' }>> = {}): Extract<LabelRequest, { type: 'begin' }> => ({
  type: 'begin',
  generation,
  runId: 'run1',
  origin: [0, 0, 0],
  matrices: { '1': IDENTITY_MATRIX },
  ratio: 0.5,
  limits: { heldBytes: 1024 ** 3, candidates: 20_000_000, workBytes: 0.4 * 1024 ** 3 },
  ...extra,
});

/** 点の列を node の通知にする(行列は恒等、nodeMin は 0)。 */
export const nodeMessage = (generation: number, name: string, pts: readonly (readonly number[])[], dataset = 1, indices: Uint32Array | null = null): Extract<LabelRequest, { type: 'node' }> => ({
  type: 'node',
  generation,
  dataset,
  name,
  nodeMin: [0, 0, 0],
  positions: Float32Array.from(pts.flat()),
  indices,
});

export const panoMessage = (generation: number, order: number, union: BitGrid, extra: Partial<Extract<LabelRequest, { type: 'pano' }>> = {}): Extract<LabelRequest, { type: 'pano' }> => ({
  type: 'pano',
  generation,
  order,
  imageId: 100 + order,
  position: [0, 0, 0],
  quaternion: IDENTITY,
  radius: 15,
  union: union.bits,
  edge: emptyGrid().bits,
  ...extra,
});
