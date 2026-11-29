// 読むだけの入口(bundle-editor の詳細設計 §1.37)。bundle を開いて中身を読むだけの呼び手(SiteVantage の読み取りプロセス)が import する。
// ここから値の import で辿れるモジュールは sharp を import しない(書き出し・マスクの適用を辿らない。UT-2079 が辿って確かめる)。
// 値は元のモジュールの再 export だけにし、写しを持たない。出す値の集合の正はこのファイルで、UT-2081 が §1.37 の表と照らす。型は export type で出す。

// bundle と zip
export { Bundle } from './bundle/bundle.ts';
export { ZipReader } from './zip/reader.ts';
export { NvrArchive } from './nvr/nvr-archive.ts';
export { PotreeCloud } from './potree/potree-cloud.ts';
// 座標の変換
export { siteTransformOf, toSitePose } from './bundle/transform.ts';
// 誤りと警告
export { BundleEditorError, ERROR_CODES, WARNING_CODES } from './errors.ts';
// 階・サイト地図・地図の素材(site/)
export { parseQuadtree } from './site/quadtree.ts';
export { parseSiteModelFloors, readSiteModel } from './site/site-model.ts';
export { matchInfoFloor, matchInfoFloors, parseInfoXml, readSiteMaps } from './site/site-map.ts';
export { mapEntries, parseMapYaml } from './site/map-assets.ts';

export type { BundleKind, BundleOpenOptions, CloudEntries, DatasetInfo, PanoramaFormat, PanoramaInfo, SiteInfo } from './bundle/bundle.ts';
export type { ExtractResult, ZipEntry } from './zip/reader.ts';
export type { NvrEntry, NvrParseContext } from './nvr/nvr-archive.ts';
export type { NvrFormat } from './nvr/layout.ts';
export type { DepthMap } from './nvr/depth.ts';
export type { PotreeMetadata } from './potree/potree-cloud.ts';
export type { Mat3, Pose, Quat, SiteTransform, SiteTransformJson, Vec3 } from './bundle/transform.ts';
export type { BundleWarning, ErrorCode, ErrorParams, WarningCode, WarningListener } from './errors.ts';
export type { QuadNode, SiteMapInfo } from './site/quadtree.ts';
export type { SiteFloor, SiteModelFloor } from './site/site-model.ts';
export type { FloorHashes, InfoXml, InfoXmlFloor, SiteMapsResult } from './site/site-map.ts';
export type { MapEntries, MapYaml } from './site/map-assets.ts';
