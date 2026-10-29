// マスクの計画(詳細設計 §4.12)。主スレッドで 1 度だけ作る。入力はプロジェクトの値と Bundle(と各点群の metadata.json・hierarchy.bin)、
// 出力は worker へ渡せる値(数・配列・文字列だけ)にする。Bundle を受けるのは mask/ の中でこのモジュールだけ。
// 誤りはすべて書き始める前(作業領域を作る前)に出す。プロジェクトの並びで最初に見つかった 1 件だけを投げる(ボリューム → 2D マスク)。
import type { Bundle, DatasetInfo, PanoramaInfo } from '../bundle/bundle.ts';
import type { Vec3 } from '../bundle/transform.ts';
import { BundleEditorError, ERROR_CODES, WARNING_CODES, type BundleWarning, type WarningListener } from '../errors.ts';
import { isNvrFormat } from '../nvr/layout.ts';
import { parseHierarchy, type HierarchyNode } from '../potree/hierarchy.ts';
import { parsePotreeMetadata } from '../potree/potree-cloud.ts';
import type { Mask2d, MaskProjectData, ProjectExport, Volume } from '../project/schema.ts';
import {
  boundingSphere,
  boxesIntersect,
  checkMask2dPolygon,
  isSelfIntersecting,
  prismBox,
  rectPolygon,
  toCounterClockwise,
  transformBox,
} from './geometry.ts';
import type {
  Box3,
  CloudMaskContext,
  ExportSettings,
  MaskVolumesContext,
  PanoMaskJob,
  PlannedMask2d,
  PlannedVolume,
  Point2,
  SiteTransformValues,
} from './types.ts';

/** 書き出し設定の既定値(機能設計 §3.8。仮の値で、実物レビューで決め直す)。strengthDeg は方式ごと(fill は持たない)。 */
export const EXPORT_DEFAULTS = {
  panorama: { method: 'gaussian', strengthDeg: { gaussian: 0.5, mosaic: 1.0 } },
  pointCloud: { color: 'average' },
  occlusion: { marginPx: 2, toleranceM: 0.1 },
} as const;

/** 書き出し設定を既定値で埋める。strengthDeg を省いたら方式ごとの既定、fill では値があっても null。 */
export function resolveExportSettings(value: ProjectExport): ExportSettings {
  const method = value.panorama?.method ?? EXPORT_DEFAULTS.panorama.method;
  const strengthDeg = method === 'fill' ? null : (value.panorama?.strengthDeg ?? EXPORT_DEFAULTS.panorama.strengthDeg[method]);
  return {
    panorama: { method, strengthDeg },
    pointCloud: { color: value.pointCloud?.color ?? EXPORT_DEFAULTS.pointCloud.color },
    occlusion: {
      marginPx: value.occlusion?.marginPx ?? EXPORT_DEFAULTS.occlusion.marginPx,
      toleranceM: value.occlusion?.toleranceM ?? EXPORT_DEFAULTS.occlusion.toleranceM,
    },
  };
}

/** 開くパノラマ 1 枚。 */
export interface PanoramaPlan {
  /** データセットの位置(DatasetInfo.position)とフォルダ名。 */
  readonly dataset: number;
  readonly folder: string;
  /** パノラマの番号(PanoramaInfo.index)。 */
  readonly panorama: number;
  /** nvr のエントリの番号(ZipEntry.index。pipeline/plan.ts の仕分けで引く)。 */
  readonly entryIndex: number;
  /** nvrMask に渡す値(job.entry は nvr のエントリ名)。 */
  readonly job: PanoMaskJob;
}

/** 点群の候補ノード(交わる実ノード)。 */
export interface CandidateNode {
  readonly name: string;
  /** octree.bin の中の範囲と点数(hierarchy.bin の記録の値)。 */
  readonly offset: number;
  readonly size: number;
  readonly pointCount: number;
}

/** 候補ノードを持つデータセット 1 つ(候補の無いデータセットは載せず、cloud/ を写す)。 */
export interface CloudPlan {
  readonly dataset: number;
  readonly folder: string;
  readonly context: CloudMaskContext;
  /** 候補ノード(hierarchy.bin の記録の順)。 */
  readonly candidates: readonly CandidateNode[];
  /** 平均色の集計の候補(candidates のうち average の色のぼかしのボリュームと交わるもの)。 */
  readonly aggregate: readonly CandidateNode[];
}

/** 処理する PLY 1 つ(ボリュームが 1 つでもあれば全データセットの PLY)。 */
export interface PlyPlan {
  readonly dataset: number;
  readonly folder: string;
  readonly entryIndex: number;
  readonly context: MaskVolumesContext;
}

/** マスクの計画。ボリュームも 2D マスクも無ければ panoramas・clouds・plys が空。 */
export interface MaskPlan {
  readonly settings: ExportSettings;
  /** 全部のボリューム(プロジェクトの並び)。 */
  readonly volumes: readonly PlannedVolume[];
  /** 全部の 2D マスク(プロジェクトの並び。nvr が無くて外したものも含む。当てるかはパノラマの job が決める)。 */
  readonly masks2d: readonly PlannedMask2d[];
  /** 開くパノラマ(zip の中の nvr の順)。 */
  readonly panoramas: readonly PanoramaPlan[];
  /** データセットの並び。 */
  readonly clouds: readonly CloudPlan[];
  readonly plys: readonly PlyPlan[];
}


/**
 * 計画を作る(§4.12)。警告 MASK2D_NVR_MISSING は onWarning へ出す(計画が誤りなく作れたときだけ、2D マスクの並びで)。
 * 点群の metadata.json・hierarchy.bin は bundle から解凍して読む(boundingBox が無ければ POTREE_FORMAT の reason boundingBox)。
 */
export async function planMask(bundle: Bundle, project: MaskProjectData, onWarning: WarningListener): Promise<MaskPlan> {
  const settings = resolveExportSettings(project.export);
  const volumes = project.volumes.map(planVolume);
  const warnings: BundleWarning[] = [];
  /** 2D マスクごとの対象(nvr が無くて外したものは null)。 */
  const targets: { readonly mask: PlannedMask2d; readonly target: Target | null }[] = [];
  for (const mask of project.masks2d) {
    const target = findTarget(bundle, mask);
    const planned = planMask2d(mask);
    const nvr = target.panorama.nvrEntry;
    if (nvr === null) {
      warnings.push({
        code: WARNING_CODES.MASK2D_NVR_MISSING,
        params: {
          id: mask.id,
          dataset: target.dataset.folder,
          panorama: target.panorama.name,
          entry: `${target.dataset.folder}/pano/${target.panorama.name}.nvr`,
        },
      });
    }
    targets.push({ mask: planned, target: nvr === null ? null : target });
  }

  const panoramas = planPanoramas(bundle, volumes, targets, settings);
  const hasVolumes = volumes.length > 0;
  const clouds: CloudPlan[] = [];
  const plys: PlyPlan[] = [];
  if (hasVolumes) {
    for (const ds of bundle.datasets) {
      const siteTransform = siteTransformValues(ds);
      const cloud = await planCloud(bundle, ds, siteTransform, volumes, settings);
      if (cloud !== null) clouds.push(cloud);
      if (ds.ply !== null) plys.push({ dataset: ds.position, folder: ds.folder, entryIndex: ds.ply.index, context: { siteTransform, volumes } });
    }
  }
  for (const warning of warnings) onWarning(warning);
  return { settings, volumes, masks2d: targets.map((t) => t.mask), panoramas, clouds, plys };
}

/** 2D マスクの対象(データセットとパノラマ)。 */
interface Target {
  readonly dataset: DatasetInfo;
  readonly panorama: PanoramaInfo;
}

/** ボリュームを正規化する: rect は反時計回りの 4 頂点、polygon は反時計回りにそろえ、自己交差を見て外接箱と外接球を持たせる。 */
function planVolume(volume: Volume): PlannedVolume {
  const shape = volume.shape;
  const raw: Point2[] =
    shape.type === 'rect'
      ? rectPolygon([shape.center[0], shape.center[1]], shape.width, shape.depth, shape.rotationDeg)
      : shape.points.map((p) => [p[0], p[1]] as const);
  if (isSelfIntersecting(raw)) throw new BundleEditorError(ERROR_CODES.VOLUME_SELF_INTERSECT, { id: volume.id, name: volume.name });
  const polygon = toCounterClockwise(raw);
  const box = prismBox(polygon, volume.zBottom, volume.zTop);
  return {
    id: volume.id,
    name: volume.name,
    pointCloud: volume.pointCloud,
    panorama: volume.panorama,
    polygon,
    zBottom: volume.zBottom,
    zTop: volume.zTop,
    box,
    sphere: boundingSphere(box),
  };
}

/** 2D マスクの対象をフォルダ名とパノラマの番号で引く。無ければ MASK2D_TARGET_NOT_FOUND。 */
function findTarget(bundle: Bundle, mask: Mask2d): Target {
  const { dataset: folder, index } = mask.target;
  const dataset = bundle.datasets.find((ds) => ds.folder === folder);
  const panorama = dataset?.panoramas.find((p) => p.index === index);
  if (dataset === undefined || panorama === undefined) {
    throw new BundleEditorError(ERROR_CODES.MASK2D_TARGET_NOT_FOUND, { id: mask.id, dataset: folder, index });
  }
  return { dataset, panorama };
}

/** 2D マスクを正規化する。多角形は経度を連続にほどき、極・自己交差を見る(geometry.ts の checkMask2dPolygon)。 */
function planMask2d(mask: Mask2d): PlannedMask2d {
  const shape = mask.shape;
  if (shape.type === 'rect') {
    return { id: mask.id, type: 'rect', latMin: shape.latMin, latMax: shape.latMax, lonMin: shape.lonMin, lonMax: shape.lonMax };
  }
  return { id: mask.id, type: 'polygon', points: checkMask2dPolygon(mask.id, shape.points) };
}

/**
 * 開くパノラマ: 「ぼかす」のボリュームが 1 つでもあれば nvr の有る全部(hidden を含む)、無ければ 2D マスクの対象だけ。
 * 並びは zip の中の nvr の順。型が未知のデータセットのパノラマは NVR_TYPE(count は nvr を読まないので -1)。
 */
function planPanoramas(
  bundle: Bundle,
  volumes: readonly PlannedVolume[],
  targets: readonly { readonly mask: PlannedMask2d; readonly target: Target | null }[],
  settings: ExportSettings,
): PanoramaPlan[] {
  const blurVolumes = volumes.filter((v) => v.panorama === 'blur');
  const masksOf = (ds: DatasetInfo, p: PanoramaInfo): PlannedMask2d[] =>
    targets.filter((t) => t.target !== null && t.target.dataset === ds && t.target.panorama === p).map((t) => t.mask);
  const out: PanoramaPlan[] = [];
  for (const ds of bundle.datasets) {
    for (const p of ds.panoramas) {
      if (p.nvrEntry === null) continue;
      const masks2d = masksOf(ds, p);
      if (blurVolumes.length === 0 && masks2d.length === 0) continue;
      const format = ds.panoramaFormat;
      if (!isNvrFormat(format)) throw new BundleEditorError(ERROR_CODES.NVR_TYPE, { entry: p.nvrEntry.name, format, count: -1 });
      const job: PanoMaskJob = {
        entry: p.nvrEntry.name,
        format,
        sitePosition: [...p.sitePosition],
        siteQuaternion: [...p.siteQuaternion],
        volumes: blurVolumes,
        masks2d,
        settings,
      };
      out.push({ dataset: ds.position, folder: ds.folder, panorama: p.index, entryIndex: p.nvrEntry.index, job });
    }
  }
  return out.sort((a, b) => a.entryIndex - b.entryIndex);
}

/** site_transform の行列と並進だけ(四元数を除いた worker へ渡す値)。 */
function siteTransformValues(ds: DatasetInfo): SiteTransformValues {
  return { rotation: [...ds.siteTransform.rotation], translation: [...ds.siteTransform.translation] };
}

/**
 * 点群の候補: データセットの boundingBox を写した外接箱と各ボリュームの外接箱を比べ、交われば hierarchy.bin のノードの箱を同じように写して、
 * 交わる実ノードを候補にする(箱の比較は境界を含める)。候補が無ければ null(cloud/ を写す)。
 */
async function planCloud(
  bundle: Bundle,
  ds: DatasetInfo,
  siteTransform: SiteTransformValues,
  volumes: readonly PlannedVolume[],
  settings: ExportSettings,
): Promise<CloudPlan | null> {
  if (ds.cloud === null) return null;
  const entries = ds.cloud;
  const metadataText = (await bundle.reader.readBuffer(entries.metadata)).toString('utf8');
  // metadata.json の検査は Bundle.open で済んでいる(ここで読むのは boundingBox と rgb の max だけ)。
  const metadata = parsePotreeMetadata(metadataText);
  const json = JSON.parse(metadataText) as Record<string, unknown>;
  const root = readBoundingBox(json['boundingBox']);
  if (root === null) throw new BundleEditorError(ERROR_CODES.POTREE_FORMAT, { entry: entries.metadata.name, reason: 'boundingBox' });

  const hits = (box: Box3, among: readonly PlannedVolume[]): boolean => {
    const site = transformBox(siteTransform, box);
    return among.some((v) => boxesIntersect(site, v.box));
  };
  if (!hits(root, volumes)) return null;

  let nodes: readonly HierarchyNode[];
  try {
    nodes = parseHierarchy(await bundle.reader.readBuffer(entries.hierarchy), metadata.firstChunkSize).nodes;
  } catch (error) {
    throw withEntry(error, entries.hierarchy.name);
  }
  const blurColor = settings.pointCloud.color === 'average' ? volumes.filter((v) => v.pointCloud === 'blurColor') : [];
  const candidates: CandidateNode[] = [];
  const aggregate: CandidateNode[] = [];
  for (const node of nodes) {
    const box = nodeBox(root, node.name);
    if (!hits(box, volumes)) continue;
    const candidate: CandidateNode = { name: node.name, offset: node.offset, size: node.size, pointCount: node.pointCount };
    candidates.push(candidate);
    if (hits(box, blurColor)) aggregate.push(candidate);
  }
  if (candidates.length === 0) return null;
  const context: CloudMaskContext = {
    siteTransform,
    volumes,
    scale: [...metadata.scale],
    offset: [...metadata.offset],
    colorScale: colorScaleOf(json['attributes']),
  };
  return { dataset: ds.position, folder: ds.folder, context, candidates, aggregate };
}

/** boundingBox の min・max(各 3 個の有限の数)。揃わなければ null。 */
function readBoundingBox(value: unknown): Box3 | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  const min = vec3(record['min']);
  const max = vec3(record['max']);
  return min === null || max === null ? null : { min, max };
}

function vec3(value: unknown): Vec3 | null {
  if (!Array.isArray(value) || value.length !== 3 || !value.every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
  return [value[0] as number, value[1] as number, value[2] as number];
}

/** ノードの箱(根は boundingBox。子は親の箱を各軸で半分にし、子の番号のビット 2 が x・1 が y・0 が z の上半分。§2.4)。 */
function nodeBox(root: Box3, name: string): Box3 {
  let min: [number, number, number] = [...root.min];
  let max: [number, number, number] = [...root.max];
  for (const c of name.slice(1)) {
    const bit = Number(c);
    const nextMin: [number, number, number] = [...min];
    const nextMax: [number, number, number] = [...max];
    for (let axis = 0; axis < 3; axis++) {
      const mid = ((min[axis] as number) + (max[axis] as number)) / 2;
      if ((bit & (4 >> axis)) !== 0) nextMin[axis] = mid;
      else nextMax[axis] = mid;
    }
    min = nextMin;
    max = nextMax;
  }
  return { min, max };
}

/** 色の倍率: rgb の max の最大が 255 以下なら 1、超えるか max が無ければ 256(§4.12)。 */
function colorScaleOf(attributes: unknown): 1 | 256 {
  if (!Array.isArray(attributes)) return 256;
  const rgb = attributes.find((a): a is Record<string, unknown> => typeof a === 'object' && a !== null && (a as Record<string, unknown>)['name'] === 'rgb');
  const max = rgb?.['max'];
  if (!Array.isArray(max) || max.length === 0 || !max.every((n) => typeof n === 'number')) return 256;
  return Math.max(...(max as number[])) <= 255 ? 1 : 256;
}

/** POTREE_FORMAT・POTREE_NODE の空の entry をエントリ名で埋める(pipeline/cloud-group.ts の withCloudEntry と同じ扱い)。 */
function withEntry(error: unknown, entry: string): unknown {
  if (
    error instanceof BundleEditorError &&
    (error.code === ERROR_CODES.POTREE_FORMAT || error.code === ERROR_CODES.POTREE_NODE) &&
    error.params['entry'] === ''
  ) {
    return new BundleEditorError(error.code, { ...error.params, entry }, { cause: error });
  }
  return error;
}
