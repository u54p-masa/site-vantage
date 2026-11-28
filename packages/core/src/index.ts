// 公開 API の入口(詳細設計 §3.1 に挙げるものだけを値として export する。型は自由に足してよい)。
export { BundleEditorError, ERROR_CODES, WARNING_CODES } from './errors.ts';
export type {
  BundleWarning,
  ErrorCode,
  ErrorParams,
  ErrorParamsByCode,
  ParamValue,
  WarningCode,
  WarningListener,
  WarningParamsByCode,
} from './errors.ts';

export { ZipReader } from './zip/reader.ts';
export type { ExtractResult, ZipEntry } from './zip/reader.ts';
export { ZipWriter } from './zip/writer.ts';
export type { DeflatedEntryResult, Zip64Mode, ZipWriterCloseResult, ZipWriterOptions } from './zip/writer.ts';
export type { ExtraField, ZipEntryMeta } from './zip/records.ts';

export { Bundle, inspectBundle } from './bundle/bundle.ts';
export type {
  BundleKind,
  BundleOpenOptions,
  CloudEntries,
  DatasetInfo,
  InspectDataset,
  InspectOptions,
  InspectPanorama,
  InspectResult,
  PanoramaFormat,
  PanoramaInfo,
  SiteInfo,
} from './bundle/bundle.ts';
export { siteTransformOf, toSitePose } from './bundle/transform.ts';
export type { Mat3, Pose, Quat, SiteTransform, SiteTransformJson, Vec3 } from './bundle/transform.ts';

export { NvrArchive } from './nvr/nvr-archive.ts';
export type { NvrEntry, NvrParseContext } from './nvr/nvr-archive.ts';
export type { NvrFormat, NvrSlot, NvrTileType } from './nvr/layout.ts';
export type { DepthMap } from './nvr/depth.ts';

export { PotreeCloud } from './potree/potree-cloud.ts';
export type { PotreeMetadata, RepackResult, RepackSource } from './potree/potree-cloud.ts';
export { decodeNode, encodeNode } from './potree/node-codec.ts';
export type { DecodedNode, OtherAttributeData, PotreeAttribute } from './potree/node-codec.ts';
export type { HierarchyNode, HierarchyProxy, NodeUpdate, ParsedHierarchy } from './potree/hierarchy.ts';

export { PlyCloud } from './ply/ply-cloud.ts';
export type { PlyContext, PlyElement, PlyHeader, PlyProperty, PlyType } from './ply/ply-cloud.ts';

export { MaskProject, defaultProjectPath, initProject } from './project/mask-project.ts';
export { validateProject } from './project/schema.ts';
export type { InitProjectOptions, InitProjectResult, ProjectSaveOptions, ProjectSourceInput } from './project/mask-project.ts';
export type { ProjectMigration } from './project/migrate.ts';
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
  ProjectIssue,
  ProjectSource,
  Volume,
  VolumePanorama,
  VolumePanoramaMethod,
  VolumePointCloud,
  VolumeShape,
} from './project/schema.ts';
// マスクの適用(mask/)は値を公開しない。外から見えるのは exportBundle の結果とレポートの型だけ(詳細設計 §1.1)。
export type {
  ChangedTile,
  CloudProcessValues,
  ExportReport,
  ExportSettings,
  PanoFill,
  PanoramaProcess,
  ReportNode,
  ReportPanorama,
  ReportPly,
  ReportPointCloud,
  ReportMask2d,
  ReportVolume,
  Rgb8,
} from './mask/types.ts';

export { exportBundle, roundtrip } from './pipeline/pipeline.ts';
export { checkExportOutput } from './pipeline/output-guard.ts';
export type { ExportOutputCheck } from './pipeline/output-guard.ts';
// 編集から使うパノラマのマスクの口(詳細設計 §3.12)。呼ぶのは CLI の mask-service だけ(sharp を辿るため)。
export { PanoramaMaskSession } from './mask/pano-session.ts';
export type { HitsResult, OverlayOptions, OverlayRect, OverlayResult, PreviewTile } from './mask/pano-session.ts';
export type { PanoPose } from './mask/pano-mask.ts';
export { WORK_DIR_PREFIX } from './pipeline/pipeline.ts';
// 点群のプレビューの塗り方の集計(詳細設計 §4.51)。呼ぶのは CLI の mask-service だけ。
export { collectCloudPreview } from './pipeline/cloud-preview-collect.ts';
export type { CloudPreviewCollectOptions, CloudPreviewPaintOf } from './pipeline/cloud-preview-collect.ts';
export type {
  CommittedEvent,
  ExportOptions,
  ExportResult,
  FileSummary,
  KindCount,
  PoolOption,
  RoundtripOptions,
  RoundtripResult,
  WriteOptionsBase,
} from './pipeline/pipeline.ts';
export type {
  CopiedMismatchLocation,
  Mismatch,
  MismatchKind,
  NvrMismatchLocation,
  OctreeFileName,
  OctreeMismatchLocation,
  PlyMismatchLocation,
} from './pipeline/compare.ts';
export type { VerifyMismatch, VerifyReason, VerifyResult } from './pipeline/verify.ts';
export type { ProgressEvent, ProgressListener, ProgressPhase } from './pipeline/progress.ts';
export type { WorkerPool } from './workers/pool.ts';
export type { Task, TaskResult } from './workers/tasks.ts';
