// bundle-editor の core を読む口(詳細設計 §72.2)。bundle の読み取りプロセスが core から使うものは、ここを通して import する。
// 読むのは core の読むだけの入口(packages/core/src/read.ts)と、そこに無い点群のノードの復号(packages/core/src/potree/node-codec.ts。
// 重なりの整理の worker が使う。§74.2.4)だけ。node-codec.ts は node:zlib・誤りの型・morton.ts だけを読む。どれも sharp を辿らないので、SiteVantage の束に native の依存が入らない。
// 別名(alias)ではなく相対パスで読む: ビルドのスクリプトと E2E は src を Node でそのまま読むので、別名は解決できない。
// core の読み方を変えるとき(パッケージの依存にするなど)は、このファイルだけを直す。中身は bundle-editor の詳細設計 §1.37。
export { Bundle, BundleEditorError, ERROR_CODES, PotreeCloud, ZipReader, mapEntries, readSiteMaps, readSiteModel } from '../../../../../core/src/read.ts';
export { decodeNode } from '../../../../../core/src/potree/node-codec.ts';
export type { MapEntries, SiteTransformJson, ZipEntry } from '../../../../../core/src/read.ts';
