// Node に依存しない幾何の入口(詳細設計 §1.9・機能設計 §3.15)。レンダラ・読み取りプロセスが import する。
// ここから値の import で辿れるモジュールは node: で始まる指定子・sharp・yauzl・zod・fast-png を import しない(UT-551 が辿って確かめる)。
// 値は元のモジュールの再 export だけにし、写しを持たない(式を 1 か所に置くため)。型は export type で出す。

// 方向と画素
export {
  FACE,
  LEVEL_COUNT,
  cubeDirection,
  cubePosition,
  equirectDirection,
  equirectPosition,
  levelGeometry,
  rotateByQuat,
  wrapCubePixel,
  wrapEquirectPixel,
} from './mask/projection.ts';
export { cubePixelLatLon, equirectPixelLatLon, latLonOf } from './mask/geometry.ts';
// ボリュームの判定
export { inCone, isSelfIntersecting, pointInPolygon, pointInPrism, rayEntry, rectPolygon, sphereCone, toCounterClockwise } from './mask/geometry.ts';
export { normalizeMask2d, normalizeMask2dShape, normalizeVolume } from './mask/normalize.ts';
// ボリュームの局所座標(詳細設計 §4.55・§3.20)
export { dirToLocal, frameOf, fromLocal, toLocal, volumeCorners, volumeOrientation } from './mask/frame.ts';
// 2D マスクの形
export { enclosesPole, mask2dContains, unwrapLongitudes } from './mask/geometry.ts';
// 座標の変換
export { siteTransformOf } from './bundle/transform.ts';
export { toSite, transformBox } from './mask/geometry.ts';
// 書き出し設定・レポート
export {
  defaultStrengthDeg,
  EXPORT_DEFAULTS,
  fillColorRgb,
  newMaskPanorama,
  newVolumeProcesses,
  resolveExportSettings,
  resolveVolumePanorama,
  resolveVolumePointCloud,
  STRENGTH_CM_MAX,
  STRENGTH_CM_MIN,
  STRENGTH_DEG_MAX,
} from './mask/settings.ts';
export { reportPathFor } from './mask/report.ts';
// 点群のプレビューの判定(詳細設計 §4.50)
export { CLOUD_PREVIEW_CUT, CLOUD_PREVIEW_KEEP, CloudPreviewJudge, localCloudPaint, needsCloudCollect } from './mask/cloud-preview.ts';
// サイト地図の四分木(詳細設計 §1.37)。site/site-map.ts を経由せず、純粋な site/quadtree.ts から出す。
export { parseQuadtree } from './site/quadtree.ts';
export type { QuadNode, SiteMapInfo } from './site/quadtree.ts';
export type { VolumePaint } from './mask/types.ts';
export type { VoxelColorTable, VoxelGrid } from './mask/voxel.ts';

export type { Mat3, Quat, SiteTransform, SiteTransformJson, Vec3 } from './bundle/transform.ts';
export type { ErrorCode, ErrorParams } from './errors.ts';
export type { NvrFormat } from './nvr/layout.ts';
// .nvr の型ごとのエントリ数(SiteVantage の .nvr の分解が使う。packages/app/src/main/ai/nvr.ts)
export { NVR_ENTRY_COUNT } from './nvr/layout.ts';
export type { Cone } from './mask/geometry.ts';
export type { FreeFrame, VerticalFrame, VolumeFrame } from './mask/frame.ts';
export type { FacePosition, LevelGeometry } from './mask/projection.ts';
export type {
  Box3,
  CloudProcessValues,
  ExportSettings,
  PanoramaProcess,
  PlannedMask2d,
  PlannedVolume,
  Point2,
  Prism,
  Rgb8,
  SiteTransformValues,
  Sphere,
} from './mask/types.ts';
export type {
  CloudColorMode,
  CloudProcess,
  Mask2d,
  Mask2dPanorama,
  Mask2dShape,
  Mask2dTarget,
  MaskProjectData,
  PanoramaMethod,
  ProjectExport,
  Volume,
  VolumePanorama,
  VolumeOrientation,
  VolumePanoramaMethod,
  VolumePlane,
  VolumeFreePlane,
  VolumePointCloud,
  VolumeShape,
} from './project/schema.ts';
export type * from './mask/service-protocol.ts';
