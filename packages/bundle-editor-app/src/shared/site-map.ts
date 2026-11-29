// サイト地図(maps-<階>.nvr)の諸元と四分木(詳細設計 §2.8・§2.9)。読み取りプロセス・レンダラ・試験から同じ定義を読む。
// 本体は core の site/quadtree.ts(bundle-editor の詳細設計 §1.37)。ここは幾何の入口(@bundle-editor/core/geometry)の再 export だけ。
export { parseQuadtree } from '@bundle-editor/core/geometry';
export type { QuadNode, SiteMapInfo } from '@bundle-editor/core/geometry';
