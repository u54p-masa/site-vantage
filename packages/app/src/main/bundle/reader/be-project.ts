// bundle-editor の core を読む口(詳細設計 §73.2)。読み取りプロセスがプロジェクトのファイルの読み書きに使うものは、ここを通して import する。
// 読むのは core の project/mask-project.ts と pipeline/output-guard.ts だけ。sharp を辿らないので、SiteVantage の束に native の依存が入らない(UT-9395)。
// 別名(alias)ではなく相対パスで読む(be-read.ts と同じ理由)。core の読み方を変えるときは、このファイルだけを直す。
export { MaskProject, defaultProjectPath } from '../../../../../core/src/project/mask-project.ts';
export { checkExportOutput } from '../../../../../core/src/pipeline/output-guard.ts';
export type { ExportOutputCheck } from '../../../../../core/src/pipeline/output-guard.ts';
export type { MaskProjectData } from '../../../../../core/src/project/schema.ts';
