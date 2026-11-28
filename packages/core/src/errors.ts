// エラーと警告のコード(詳細設計 §3.2・§3.3)。core は表示文言を持たず、コードと引数で返す。

/** 差し込みの値。worker との受け渡し(構造化複製)と JSON に通る形に限る。 */
export type ParamValue =
  | string
  | number
  | boolean
  | null
  | readonly ParamValue[]
  | { readonly [key: string]: ParamValue };

/** 表示に差し込む値(エントリ名・ノード名・パスなど)。 */
export type ErrorParams = { readonly [key: string]: ParamValue };

export const ERROR_CODES = {
  INPUT_NOT_FOUND: 'INPUT_NOT_FOUND',
  OUTPUT_DIR_NOT_FOUND: 'OUTPUT_DIR_NOT_FOUND',
  OUTPUT_EXISTS: 'OUTPUT_EXISTS',
  OUTPUT_SAME_AS_INPUT: 'OUTPUT_SAME_AS_INPUT',
  OUTPUT_SAME_AS_PROJECT: 'OUTPUT_SAME_AS_PROJECT',
  ZIP_CORRUPT: 'ZIP_CORRUPT',
  STRUCTURE_MISSING: 'STRUCTURE_MISSING',
  NVR_FORMAT: 'NVR_FORMAT',
  NVR_TYPE: 'NVR_TYPE',
  NVR_HASH: 'NVR_HASH',
  DEPTH_FORMAT: 'DEPTH_FORMAT',
  POTREE_FORMAT: 'POTREE_FORMAT',
  POTREE_NODE: 'POTREE_NODE',
  PLY_FORMAT: 'PLY_FORMAT',
  PROJECT_NOT_FOUND: 'PROJECT_NOT_FOUND',
  PROJECT_VERSION: 'PROJECT_VERSION',
  PROJECT_INVALID: 'PROJECT_INVALID',
  PROJECT_BUNDLE_NOT_FOUND: 'PROJECT_BUNDLE_NOT_FOUND',
  PROJECT_SOURCE_MISMATCH: 'PROJECT_SOURCE_MISMATCH',
  TILE_FORMAT: 'TILE_FORMAT',
  VOLUME_SELF_INTERSECT: 'VOLUME_SELF_INTERSECT',
  MASK2D_SELF_INTERSECT: 'MASK2D_SELF_INTERSECT',
  MASK2D_ENCLOSES_POLE: 'MASK2D_ENCLOSES_POLE',
  MASK2D_TARGET_NOT_FOUND: 'MASK2D_TARGET_NOT_FOUND',
  VOXEL_LIMIT: 'VOXEL_LIMIT',
  ABORTED: 'ABORTED',
  INTERNAL: 'INTERNAL',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

export const WARNING_CODES = {
  DUPLICATE_ENTRY_NAME: 'DUPLICATE_ENTRY_NAME',
  PANO_NVR_MISSING: 'PANO_NVR_MISSING',
  PANO_INFO_MISSING: 'PANO_INFO_MISSING',
  NVR_NOT_LISTED: 'NVR_NOT_LISTED',
  VISIBILITY_MISSING: 'VISIBILITY_MISSING',
  PROJECT_SOURCE_NAME_DIFFERS: 'PROJECT_SOURCE_NAME_DIFFERS',
  PROJECT_SOURCE_SIZE_DIFFERS: 'PROJECT_SOURCE_SIZE_DIFFERS',
  MASK2D_NVR_MISSING: 'MASK2D_NVR_MISSING',
  VOLUME_NOT_VISIBLE: 'VOLUME_NOT_VISIBLE',
  PROJECT_LEGACY_MIGRATED: 'PROJECT_LEGACY_MIGRATED',
  VOLUME_NO_POINTS: 'VOLUME_NO_POINTS',
  VOLUME_NO_POINTS_GRAY: 'VOLUME_NO_POINTS_GRAY',
  MASK2D_NOT_VISIBLE: 'MASK2D_NOT_VISIBLE',
  NVD_TOP_IMAGES_COPIED: 'NVD_TOP_IMAGES_COPIED',
} as const;

export type WarningCode = (typeof WARNING_CODES)[keyof typeof WARNING_CODES];

/**
 * コードごとの params の名前(CLI の辞書 error.<code>・warning.<code> の差し込みと対で決める)。
 * 値は文字列か数。entry はエントリ名、dataset はデータセットのフォルダ名、panorama はパノラマの元の桁の文字列("00000")。
 * 該当が無い項目は空文字にする(辞書の差し込みが残らないように、名前は省かない)。
 */
export interface ErrorParamsByCode {
  INPUT_NOT_FOUND: { path: string };
  /** path は出力先(親フォルダが無い)。 */
  OUTPUT_DIR_NOT_FOUND: { path: string };
  OUTPUT_EXISTS: { path: string };
  OUTPUT_SAME_AS_INPUT: { path: string };
  OUTPUT_SAME_AS_PROJECT: { path: string };
  /** entry はエントリ単位の失敗のとき(中央ディレクトリが読めないときは空文字)。 */
  ZIP_CORRUPT: { path: string; entry: string };
  /** missing は欠けたもの(エントリ名かフォルダ名)。 */
  STRUCTURE_MISSING: { path: string; missing: string };
  NVR_FORMAT: { entry: string };
  /** format はデータセットの型、count はエントリ数。 */
  NVR_TYPE: { entry: string; format: string; count: number };
  NVR_HASH: { entry: string };
  /** index は nvr の中のエントリの番号 k。 */
  DEPTH_FORMAT: { entry: string; index: number };
  /** reason は機械向けの短い理由(encoding・position・firstChunkSize・chunk など)。 */
  POTREE_FORMAT: { entry: string; reason: string };
  POTREE_NODE: { entry: string; node: string };
  /** reason は機械向けの短い理由(format・list・property・length・header など)。 */
  PLY_FORMAT: { entry: string; reason: string };
  PROJECT_NOT_FOUND: { path: string };
  /** kind は版が無い(missing)か新しい版(newer)。version は読んだ値を文字列にしたもの。 */
  PROJECT_VERSION: { path: string; kind: 'missing' | 'newer'; version: string };
  /** issues は ProjectIssue の配列、detail は issues を表示用に連ねた文字列。 */
  PROJECT_INVALID: { path: string; issues: readonly { readonly path: string; readonly kind: string }[]; detail: string };
  /** path は探した bundle のパス。 */
  PROJECT_BUNDLE_NOT_FOUND: { path: string };
  /** expected はプロジェクトファイルの serial、actual は bundle の serial。 */
  PROJECT_SOURCE_MISMATCH: { expected: string; actual: string };
  /** 画像タイルを復号できない・jpeg か webp でない・大きさが段と合わない。entry は nvr のエントリ名、index は nvr の中の番号 k。 */
  TILE_FORMAT: { entry: string; index: number };
  /** ボリュームの底面の多角形が自己交差する(詳細設計 §4.14)。 */
  VOLUME_SELF_INTERSECT: { id: string; name: string };
  MASK2D_SELF_INTERSECT: { id: string };
  MASK2D_ENCLOSES_POLE: { id: string };
  /** dataset はデータセットのフォルダ名、index はパノラマの番号。 */
  MASK2D_TARGET_NOT_FOUND: { id: string; dataset: string; index: number };
  /** 点群の blur・mosaic のボクセルが上限を超える(詳細設計 §4.17.1)。limit は上限の数、strengthCm はボクセルの一辺(cm)。 */
  VOXEL_LIMIT: { id: string; name: string; limit: number; strengthCm: number };
  ABORTED: Record<string, never>;
  /** message は cause の message(無ければ空文字)。 */
  INTERNAL: { message: string };
}

/** 警告の params の名前(ErrorParamsByCode と同じ約束)。 */
export interface WarningParamsByCode {
  DUPLICATE_ENTRY_NAME: { entry: string };
  /** entry は在るはずの nvr のエントリ名。 */
  PANO_NVR_MISSING: { dataset: string; panorama: string; entry: string };
  /** entry は在るはずの info の JSON のエントリ名。 */
  PANO_INFO_MISSING: { dataset: string; panorama: string; entry: string };
  NVR_NOT_LISTED: { dataset: string; entry: string };
  /** entry は panorama_visibility.json のエントリ名。ファイルが無いときの panorama は空文字。 */
  VISIBILITY_MISSING: { dataset: string; panorama: string; entry: string };
  /** expected はプロジェクトファイルの記録、actual は bundle の値。 */
  PROJECT_SOURCE_NAME_DIFFERS: { expected: string; actual: string };
  PROJECT_SOURCE_SIZE_DIFFERS: { expected: number; actual: number };
  /** マスクの計画のとき。entry は在るはずの nvr のエントリ名。そのマスクは当てない(詳細設計 §3.3)。 */
  MASK2D_NVR_MISSING: { id: string; dataset: string; panorama: string; entry: string };
  /** 書き終えた後。panorama が blur で、どのパノラマにも対象の画素を持たなかった。 */
  VOLUME_NOT_VISIBLE: { id: string; name: string };
  /** 開いた後。版 1 のプロジェクトファイルを読み替えた(volumes は読み替えたボリュームの数。詳細設計 §2.6)。 */
  PROJECT_LEGACY_MIGRATED: { volumes: number; masks2d: number };
  /** 書き終えた後。八分木の点が中に 1 つも無かった(average で灰色にしたときは VOLUME_NO_POINTS_GRAY)。 */
  VOLUME_NO_POINTS: { id: string; name: string };
  VOLUME_NO_POINTS_GRAY: { id: string; name: string };
  /** 書き終えた後。どの段でも対象の画素を持たなかった。 */
  MASK2D_NOT_VISIBLE: { id: string };
  /** 書き終えた後。NVD の書き出しのレポートの warnings にだけ載せ、onWarning へは渡さない(詳細設計 §4.75.3)。 */
  NVD_TOP_IMAGES_COPIED: Record<string, never>;
}

/** core が投げる唯一の例外(詳細設計 §3.2)。 */
export class BundleEditorError extends Error {
  readonly code: ErrorCode;
  readonly params: ErrorParams;

  constructor(code: ErrorCode, params: ErrorParams = {}, options?: { cause?: unknown }) {
    super(`${code} ${JSON.stringify(params)}`, options);
    this.name = 'BundleEditorError';
    this.code = code;
    this.params = params;
  }
}

/** 警告(詳細設計 §3.3)。onWarning に渡し、処理は続ける。 */
export interface BundleWarning {
  readonly code: WarningCode;
  readonly params: ErrorParams;
}

export type WarningListener = (warning: BundleWarning) => void;

/**
 * 境界で例外を BundleEditorError にそろえる。BundleEditorError はそのまま、
 * それ以外は INTERNAL に包んで元の例外を cause に残す(詳細設計 §3.2)。
 */
export function toBundleEditorError(error: unknown): BundleEditorError {
  if (error instanceof BundleEditorError) return error;
  const message = error instanceof Error ? error.message : '';
  return new BundleEditorError(ERROR_CODES.INTERNAL, { message }, { cause: error });
}

/** signal が中断されていれば ABORTED を投げる(詳細設計 §5.5)。 */
export function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new BundleEditorError(ERROR_CODES.ABORTED);
}

/** worker から主スレッドへ運ぶ形(詳細設計 §3.2。code と params で運んで作り直す)。 */
export interface TransferableError {
  readonly code: ErrorCode;
  readonly params: ErrorParams;
}

export function toTransferableError(error: unknown): TransferableError {
  const e = toBundleEditorError(error);
  return { code: e.code, params: e.params };
}

export function fromTransferableError(error: TransferableError): BundleEditorError {
  return new BundleEditorError(error.code, error.params);
}
