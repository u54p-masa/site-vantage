// タイル化メッシュの目録の見本(試験の部品。詳細設計 §19.2.4)。格子の値は手で書き、tile-grid.ts を通さない。
import type { MeshStats } from '../../src/shared/mesh-api.ts';
import type { TiledLevel, TiledManifest, TiledTile } from '../../src/shared/mesh-tiled-api.ts';

export const TILE_STATS: MeshStats = {
  points: { range: 5000, box: 4000, representatives: 3000, filled: 0 },
  faces: { initial: 20, density: 2, membrane: 6, manual: 0, filled: 0, current: 12 },
  marks: { far: 2, filled: 2, suspect: 2, pointed: 0 },
  membrane: { rounds: 2, visibleRatio: 0.8, undecidedRatio: 0.1 },
  skippedStages: [{ stage: 'holes', reason: 'noGpu' }],
  mask: { applied: false, reason: 'noSam' },
  skippedPanoramas: { membrane: {}, holes: {}, pointing: {} },
  depth: { value: 10, auto: true },
  durationMs: 1234,
};

const level = (tile: string, gen: number, l: 0 | 1 | 2, faces: number): TiledLevel => ({
  file: `${tile}-g${gen}-l${l}.glb`,
  bytes: 1000 >> l,
  faces,
  vertices: faces,
  bbox: { min: [-1, -1, 0], max: [1, 1, 3] },
});

/** 済んだタイルの段と印(世代 gen)。 */
export function doneFiles(tile: string, gen = 1): Pick<TiledTile, 'levels' | 'marks'> {
  return { levels: [level(tile, gen, 0, 12), level(tile, gen, 1, 3), level(tile, gen, 2, 1)], marks: { file: `${tile}-g${gen}-marks.bin`, bytes: 12 } };
}

/**
 * 20 m × 20 m × 3 m の箱の範囲を s 10 で 2 × 2 に分けた目録。A1・B1 が done、A2 が failed、B2 が skipped で、work を持つ。
 * 芯: A [−10, 0)・B [0, 10]、1 [−10, 0)・2 [0, 10]。
 */
export function tiledManifest(over: Partial<TiledManifest> = {}): TiledManifest {
  const core = (x0: number, y0: number) => ({ min: [x0, y0, 0] as const, max: [x0 + 10, y0 + 10, 3] as const });
  const tiles: TiledTile[] = [
    { name: 'A1', col: 0, row: 0, core: core(-10, -10), state: 'done', gen: 1, depth: { value: 10, auto: true }, stats: TILE_STATS, ...doneFiles('A1'), src: 'work', deleted: 0 },
    { name: 'B1', col: 1, row: 0, core: core(0, -10), state: 'done', gen: 2, stats: TILE_STATS, ...doneFiles('B1', 2), src: 'work' },
    { name: 'A2', col: 0, row: 1, core: core(-10, 0), state: 'failed', reason: 'buildFailed', gen: 1 },
    { name: 'B2', col: 1, row: 1, core: core(0, 0), state: 'skipped', reason: 'noPanoramas', gen: 1 },
  ];
  return {
    format: 'sv-mesh-tiled',
    version: 1,
    range: { kind: 'box', center: [100, 200, 5], yaw: 0.3, size: [20, 20, 3] },
    grid: { tileSize: 10, overlap: 1, threshold: 15, cols: 2, rows: 2 },
    conditions: {
      voxelSize: 0.02,
      depth: 'auto',
      densityPercent: 1,
      distanceThreshold: 0.05,
      holeFill: true,
      opacity: 0.5,
      plan: [{ stage: 'read', state: 'run' }, { stage: 'holes', state: 'skip', reason: 'noGpu' }],
      mask: { state: 'skip', reason: 'noSam' },
      concurrency: 2,
      threads: 4,
    },
    datasets: [{ id: 5, name: 'DS', version: null }],
    panoramas: [
      {
        imageId: 3,
        datasetId: 5,
        position: [100, 200, 6.5],
        uses: { A1: { membrane: { state: 'used' }, holes: { state: 'skipped', reason: 'noGpu' }, pointing: { state: 'notPlanned' }, depthSource: 'cloud' } },
      },
    ],
    inference: { variant: 'cpu', form: 'native', version: '1.0.0', models: [], libs: [{ name: 'open3d', version: '0.19.0' }] },
    ranAt: '2026-11-03T10:00:00.000Z',
    stats: {
      points: { range: 10000, box: 8000, representatives: 6000, filled: 0 },
      faces: { initial: 40, density: 4, membrane: 12, manual: 0, filled: 0, current: 24 },
      marks: { far: 4, filled: 4, suspect: 4, pointed: 0 },
      counts: { wait: 0, done: 2, failed: 1, skipped: 1 },
      reasons: { skipped: { noPanoramas: 1 }, failed: { buildFailed: 1 } },
      durationMs: 2468,
      elapsedMs: 3000,
    },
    pointed: [],
    tiles,
    work: { state: 'paused', dirty: true },
    ...over,
  };
}
