// マスクのプロジェクトの IPC の型と上限(詳細設計 §73.3)。main とレンダラが共有する。パスは表示のための文字列だけを渡す。
import type { Volume } from './be-core.ts';

/** mask:load の値(§73.3)。path は表示のためのプロジェクトのファイルのパス。 */
export type MaskProjectView =
  | { readonly kind: 'none'; readonly path: string }
  | { readonly kind: 'ready'; readonly path: string; readonly volumes: readonly Volume[]; readonly masks2dCount: number; readonly migrated: boolean }
  | { readonly kind: 'mismatch'; readonly path: string; readonly fields: readonly ('fileName' | 'size' | 'serial')[] }
  | { readonly kind: 'invalid'; readonly path: string; readonly code: string };

/** 区画の数の上限(IPC の引数の守り)。 */
export const MASK_MAX_VOLUMES = 10_000;
