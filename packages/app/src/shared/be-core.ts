// bundle-editor の core を読む口(詳細設計 §15.13)。SiteVantage が core から使うものは、ここを通して import する。
// 読むのは core の Node に依らない幾何の入口(packages/core/src/geometry.ts)だけ。main・worker・レンダラのどれからも読める。
// 別名(alias)ではなく相対パスで読む: ビルドのスクリプトと E2E は src を Node でそのまま読むので、別名は解決できない。
// core の読み方を変えるとき(パッケージの依存にするなど)は、このファイルだけを直す。
export {
  EXPORT_DEFAULTS,
  FACE,
  LEVEL_COUNT,
  NVR_ENTRY_COUNT,
  cubeDirection,
  cubePosition,
  defaultStrengthDeg,
  equirectDirection,
  equirectPosition,
  frameOf,
  fromLocal,
  newVolumeProcesses,
  rectPolygon,
  resolveVolumePanorama,
  resolveVolumePointCloud,
  rotateByQuat,
  STRENGTH_CM_MAX,
  STRENGTH_CM_MIN,
  STRENGTH_DEG_MAX,
  volumeCorners,
  volumeOrientation,
  wrapCubePixel,
  wrapEquirectPixel,
} from '../../../core/src/geometry.ts';
export type { CloudProcess, FacePosition, MaskProjectData, NvrFormat, Quat, Vec3, Volume, VolumePanorama, VolumePanoramaMethod, VolumePointCloud, VolumeShape } from '../../../core/src/geometry.ts';
