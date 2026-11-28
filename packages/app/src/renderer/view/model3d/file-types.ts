// 3D モデルのファイルの拡張子の表(詳細設計 §14.5.1)。mmview2 `cad/cad-file-types.ts` から、テナントの形式の設定
// (STEP・IGES・BREP を出し分けるフラグ)を除いて写した。SiteVantage は 13 の拡張子を常に受ける。
// `json`(移植前の表示だけの形式)と `gltf` は受けず、ローダの入口で失敗にする(REQ-99)。依存は OCCT の形式の型だけ。

import type { OcctFormat } from './occt.worker.ts';

/**
 * 受ける拡張子(小文字・ドットなし。この並び)。mmview2 で全部のフラグを真にしたときの並びと同じ
 * (`glb` `ifc` → STEP・IGES・BREP の組 → `zip` → `obj` `ply` `fbx` `dae`)。
 */
export const ACCEPTED_MODEL_EXTENSIONS = ['glb', 'ifc', 'step', 'stp', 'iges', 'igs', 'brep', 'brp', 'zip', 'obj', 'ply', 'fbx', 'dae'] as const;

export type ModelExtension = (typeof ACCEPTED_MODEL_EXTENSIONS)[number];

/**
 * タイル化したモデルの目録の拡張子(詳細設計 §19.3.4)。目録とタイルの GLB の組で 1 つのアイテムになり、メッシュ化の結果から登録するだけなので、
 * ファイルの選択で受ける 13 には入れない。ModelLoader の loadTiled が読む。
 */
export const TILED_MODEL_EXTENSION = 'svtiles';

/** ファイル名がタイル化したモデルの目録か(大文字小文字は問わない)。 */
export const isTiledModelFile = (fileName: string): boolean => fileName.toLowerCase().endsWith(`.${TILED_MODEL_EXTENSION}`);

/** 受けない拡張子(入口で失敗にする。REQ-99)。 */
export const REJECTED_MODEL_EXTENSIONS: readonly string[] = ['json', 'gltf'];

/** 受ける拡張子の列と、`<input type="file">` の `accept` に渡す文字列(`.glb, .ifc, …` の形)の組。 */
export interface AcceptedModelFileTypes {
  readonly extensions: readonly ModelExtension[];
  readonly accept: string;
}

/** 受ける拡張子の組。テナントによらず常に同じ 13 を返す。 */
export function acceptedModelFileTypes(): AcceptedModelFileTypes {
  return {
    extensions: ACCEPTED_MODEL_EXTENSIONS,
    accept: ACCEPTED_MODEL_EXTENSIONS.map((extension) => `.${extension}`).join(', '),
  };
}

/** 拡張子(ドットなし。大文字小文字は問わない)が受ける 13 のどれかなら小文字にして返し、そうでなければ null。 */
export function modelExtensionOf(extension: string): ModelExtension | null {
  const lower = extension.toLowerCase();
  return (ACCEPTED_MODEL_EXTENSIONS as readonly string[]).includes(lower) ? (lower as ModelExtension) : null;
}

/** ファイル名の拡張子(最後の `.` より後ろ、小文字)。`.` が無ければ空文字。 */
export function fileNameExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot < 0 ? '' : fileName.slice(dot + 1).toLowerCase();
}

/** OCCT で変換する拡張子(小文字・ドットなし)→ 形式。 */
export const OCCT_FORMAT_BY_EXTENSION: Readonly<Record<string, OcctFormat>> = {
  step: 'step',
  stp: 'step',
  iges: 'iges',
  igs: 'iges',
  brep: 'brep',
  brp: 'brep',
};

/** 拡張子(ドットなし。大文字小文字は問わない)から OCCT の形式を引く。OCCT の形式でなければ null。 */
export function occtFormatOfExtension(extension: string): OcctFormat | null {
  return OCCT_FORMAT_BY_EXTENSION[extension.toLowerCase()] ?? null;
}
