// bundle-editor の core を読む口(詳細設計 §72.2)。bundle の読み取りプロセスが core から使うものは、ここを通して import する。
// 読むのは core の読むだけの入口(packages/core/src/read.ts)だけ。sharp を辿らないので、SiteVantage の束に native の依存が入らない。
// 別名(alias)ではなく相対パスで読む: ビルドのスクリプトと E2E は src を Node でそのまま読むので、別名は解決できない。
// core の読み方を変えるとき(パッケージの依存にするなど)は、このファイルだけを直す。中身は bundle-editor の詳細設計 §1.37。
export {
  Bundle,
  BundleEditorError,
  ERROR_CODES,
  ZipReader,
  mapEntries,
  parseMapYaml,
  readSiteMaps,
  readSiteModel,
} from '../../../../../core/src/read.ts';
export type {
  DatasetInfo,
  MapEntries,
  PanoramaInfo,
  SiteFloor,
  SiteInfo,
  SiteMapInfo,
  SiteModelFloor,
  SiteTransformJson,
  ZipEntry,
} from '../../../../../core/src/read.ts';
