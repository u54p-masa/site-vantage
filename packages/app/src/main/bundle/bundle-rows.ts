// bundle の要約 → IVION の応答と同じ形の本文(詳細設計 §72.5.2)。今の読み手(pano-source.ts・tiled-map.ts・site-model.ts)を
// そのまま通すため、images・tiled_maps・site_model とデータセットの行を、要約から組み直す。組み直しはこのファイルだけに置く。
import type { DatasetView } from '../../shared/bridge-api.ts';
import type { BundleSummary, BundleSummaryFloor } from './reader-protocol.ts';

/** bundle のサイトの ID(§72.5.2)。今の読み手のパスの検査(tiledMapPrefix)を通る正の整数。 */
export const BUNDLE_SITE_ID = 1;
/** 画像の ID = データセットの ID × これ + パノラマの番号(§72.5.2)。 */
export const IMAGE_ID_STRIDE = 1_000_000;
/** データセットの ID(要約の位置 + 1)。 */
export const datasetIdOf = (position: number): number => position + 1;

export interface BundleRows {
  readonly datasets: readonly DatasetView[];
  /** IVION の images と同じ形の JSON。 */
  readonly imagesBody: Uint8Array;
  /** tiled_maps と同じ形。 */
  readonly tiledMapsBody: Uint8Array;
  /** site_model と同じ形。 */
  readonly siteModelBody: Uint8Array;
  /** images の storage_file_path → 要約のデータセットとパノラマの位置。 */
  readonly panoByPath: ReadonlyMap<string, { readonly dataset: number; readonly pano: number }>;
  /** tiled_maps の storage_file_path → 要約の地図の位置。 */
  readonly mapByPath: ReadonlyMap<string, number>;
}

const encode = (value: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(value));

/** パノラマの storage_file_path(位置から作る。zip のエントリの名前は使わない)。isPanoPath を通る。 */
const panoPath = (dataset: number, index: number): string => `d${dataset}/pano/${index}.nvr`;
/** カラーの地図の storage_file_path。tiledMapPrefix(path, BUNDLE_SITE_ID) を通る 4 区間。 */
const mapPath = (map: number): string => `${BUNDLE_SITE_ID}/maps/b/${map}.nvr`;

const floorRow = (f: BundleSummaryFloor): Record<string, unknown> => ({ id: f.id, name: f.name, scs_z_min: f.zMin, scs_z_max: f.zMax, scs_polygon: f.polygon });

export function buildBundleRows(summary: BundleSummary): BundleRows {
  const datasets: DatasetView[] = summary.datasets.map((d, i) =>
    d.cloud === null ? { id: datasetIdOf(i), label: d.name, streamable: false, reason: 'notPotree2' } : { id: datasetIdOf(i), label: d.name, streamable: true },
  );

  // images: .nvr の無いパノラマと、番号が IMAGE_ID_STRIDE 以上(ID が隣のデータセットと重なる)のものは行にしない。同じ番号の 2 つ目も外す。
  const images: Record<string, unknown>[] = [];
  const panoByPath = new Map<string, { readonly dataset: number; readonly pano: number }>();
  summary.datasets.forEach((d, dataset) => {
    d.panoramas.forEach((p, pano) => {
      if (p.size === null || !Number.isSafeInteger(p.index) || p.index < 0 || p.index >= IMAGE_ID_STRIDE) return;
      const path = panoPath(dataset, p.index);
      if (panoByPath.has(path)) return;
      panoByPath.set(path, { dataset, pano });
      images.push({
        id: datasetIdOf(dataset) * IMAGE_ID_STRIDE + p.index,
        dataset_id: datasetIdOf(dataset),
        storage_file_path: path,
        hidden: p.hidden,
        scs_location: [...p.position],
        scs_orientation: [...p.quaternion],
        ...(p.floor === null ? {} : { scs_floor_location: [...p.floor] }),
      });
    });
  });

  // tiled_maps: 階の id が空の地図は行にしない(今の読み手が floor_id で階と対応させるため)。
  const tiled: Record<string, unknown>[] = [];
  const mapByPath = new Map<string, number>();
  summary.tiledMaps.forEach((m, k) => {
    const floor = summary.floors[m.floor];
    if (floor === undefined || floor.id === '') return;
    const path = mapPath(k);
    mapByPath.set(path, k);
    tiled.push({
      id: k + 1,
      floor_id: floor.id,
      type: 'TILED_PYRAMID',
      outdoor: false,
      storage_file_path: path,
      map_size_m: m.tileSize,
      tile_size_px: m.tileSizePx,
      max_depth: m.depth,
      quadtree: m.quadtree,
      scs_location: [m.offset[0], m.offset[1], floor.zMin],
      scs_orientation: [Math.cos(m.orientation / 2), 0, 0, Math.sin(m.orientation / 2)],
    });
  });

  // site_model: 建物の名前ごとにまとめ(最初に出た順)、building が null の階は最上位に置く。
  const top: (Record<string, unknown> & { children?: Record<string, unknown>[] })[] = [];
  const buildings = new Map<string, Record<string, unknown>[]>();
  for (const f of summary.floors) {
    if (f.building === null) {
      top.push(floorRow(f));
      continue;
    }
    let children = buildings.get(f.building);
    if (children === undefined) {
      children = [];
      buildings.set(f.building, children);
      top.push({ name: f.building, children });
    }
    children.push(floorRow(f));
  }

  return { datasets, imagesBody: encode(images), tiledMapsBody: encode(tiled), siteModelBody: encode(top), panoByPath, mapByPath };
}
