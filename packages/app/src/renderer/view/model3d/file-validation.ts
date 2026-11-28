// mmview2 `cad/cad-file-validation.ts` の写し(詳細設計 §14.1.3)。中の節・要件の参照は移植元 mmview2 の文書を指す。
/**
 * CADファイルの登録前の検証の部品(Angular に依存しない関数だけを置く)。
 *
 * - ヘッダ検査 `checkCadFileHeader()`: 移植元 kepco の `CadFileValidatorService.validateCadFile()` と
 *   同じ規則で、ファイルの先頭(DAE は 8KB、ほかは 1KB)だけを読んで署名を確かめる。
 * - DAE の計時 `startCadTrialLoadTimer()`: 試し読み(プレビューの読み込み)の時間の上限。DAE だけ30秒。
 * - 検証の判定 `judgeCadFileValidation()`: 対象・ヘッダ検査の結果・試し読みの結果・スイッチの状態から、
 *   段階・検証メッセージ・[追加 / 保存]を止めるか・プレビューへ渡してよいかを決める。
 *   試し読みの失敗の見出しと説明は形式 × 原因で選ぶ(model3d-library 詳細設計 §4.12.3)。
 * - 試し読みの失敗の状態 `cadTrialLoadFailureOf()` と DAE のシーン無しのエラー `CadDaeNoSceneError`
 *   (同 §4.12.2)、説明の差し込みの組み立て `cadValidationDescriptionParams()`(同 §4.12.4)。
 *
 * ライブラリの追加・編集ダイアログと、model3d-cad の直接配置(右クリック「CADモデル読込」)の
 * 2つの呼び出し側で共用する。スイッチの状態は引数で受け、スイッチのサービスを import しない
 * (model3d-library 詳細設計 §4.10.1)。
 */
import type { Object3D } from 'three';

/** ヘッダ検査の規則の区分(不合格の文言を選ぶ単位。STP・IGS・BRP は対の形式の区分に入る) */
export type CadHeaderFormat = 'GLB' | 'FBX' | 'DAE' | 'IFC' | 'STEP' | 'IGES' | 'BREP' | 'ZIP';

/** ヘッダ検査の結果。reject はしない(先頭を読めなかったときも不合格) */
export type CadHeaderCheckResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly format: CadHeaderFormat };

/** 判定へ渡すヘッダ検査の状態 */
export type CadHeaderState =
  | { readonly status: 'checking' }
  | { readonly status: 'passed' }
  | { readonly status: 'failed'; readonly format: CadHeaderFormat };

/**
 * 試し読みの失敗の原因(model3d-library 詳細設計 §4.12.1)。
 * - `prepare`: ローダを呼ぶ前(ファイルの blob URL の作成)で例外が出た
 * - `loader`: ローダ(`loadByExtension`)が reject した
 * - `daeNoScene`: ローダが DAE のシーン無しのエラー(`CadDaeNoSceneError`)で reject した
 */
export type CadTrialLoadFailureCause = 'prepare' | 'loader' | 'daeNoScene';

/** 試し読みの失敗の状態(詳細は例外の message。`Error` でなければ文字列にしたもの) */
export interface CadTrialLoadFailure {
  readonly status: 'failed';
  readonly detail: string;
  readonly cause: CadTrialLoadFailureCause;
}

/** 判定へ渡す試し読み(プレビューの読み込み)の状態 */
export type CadTrialLoadState =
  | { readonly status: 'pending' }
  | { readonly status: 'loading' }
  | { readonly status: 'loaded'; readonly model: Object3D }
  | CadTrialLoadFailure
  | { readonly status: 'timeout' };

/** 試し読みの止めの区分(コンソールの口 `cadValidation` の単位。その他は13拡張子のうち GLB・FBX・DAE 以外) */
export type CadTrialLoadBlockKind = 'glb' | 'fbx' | 'dae' | 'other';

/** 登録前の検証のスイッチの状態(true = 有効) */
export interface CadValidationSwitchState {
  /** ヘッダ検査(`cadHeaderValidation`) */
  readonly headerCheck: boolean;
  /** 試し読みによる[追加 / 保存]の止め(`cadValidation`) */
  readonly trialLoadBlock: Readonly<Record<CadTrialLoadBlockKind, boolean>>;
}

/** 検証の段階 */
export type CadValidationStage =
  | 'none'
  | 'validating'
  | 'headerInvalid'
  | 'trialLoadFailed'
  | 'passed';

/** 辞書キーとパラメータの組 */
export interface CadValidationText {
  readonly key: string;
  readonly params?: Readonly<Record<string, string>>;
}

/**
 * 説明に差し込む「詳細」(model3d-library 詳細設計 §4.12.4)。文字列は例外の message で訳さない。
 * キーとパラメータの組は判定の決めた原因の文で、表示側が先に訳してから差し込む。
 */
export type CadValidationDetail = string | CadValidationText;

/** 検証メッセージの説明(キーと差し込みの `fileName`・`detail`) */
export interface CadValidationDescription {
  readonly key: string;
  /** 対象のファイル名(`cadAdd.validationParseFailedDesc` だけが取る) */
  readonly fileName?: string;
  readonly detail: CadValidationDetail;
}

/**
 * 検証メッセージ(見出しの i18n キーとパラメータ + 任意の説明。§4.12.4)。
 * ヘッダ不正・読み込み中は見出しだけを持ち、試し読みの失敗は必ず説明を持つ。
 */
export interface CadValidationMessage extends CadValidationText {
  readonly description?: CadValidationDescription;
}

export interface CadFileValidationInput {
  /** 検証の対象のファイル名(null = 対象なし) */
  readonly fileName: string | null;
  readonly header: CadHeaderState;
  readonly trialLoad: CadTrialLoadState;
  readonly switches: CadValidationSwitchState;
}

export interface CadFileValidationJudgement {
  readonly stage: CadValidationStage;
  readonly message: CadValidationMessage | null;
  /** [追加 / 保存]を止めるか */
  readonly blocksSubmit: boolean;
  /** 対象をプレビューへ渡してよいか(試し読みを始めてよいか) */
  readonly passToPreview: boolean;
}

/** DAE の試し読みの時間の上限(ms。移植元 kepco と同じ30秒) */
export const CAD_DAE_TRIAL_LOAD_TIMEOUT_MS = 30_000;

/** ヘッダ検査で読む長さ(bytes)。DAE は XML の前置きが長いことがあるので 8KB */
const HEADER_BYTES_DAE = 8192;
const HEADER_BYTES_DEFAULT = 1024;

/** ヘッダ不正の文言キー(区分ごと。キーはリテラルで持つ: 静的検査が文字列リテラルを集めるため) */
const HEADER_INVALID_KEYS: Readonly<Record<CadHeaderFormat, string>> = {
  GLB: 'cadAdd.validationHeaderGlb',
  FBX: 'cadAdd.validationHeaderFbx',
  DAE: 'cadAdd.validationHeaderDae',
  IFC: 'cadAdd.validationHeaderIfc',
  STEP: 'cadAdd.validationHeaderStep',
  IGES: 'cadAdd.validationHeaderIges',
  BREP: 'cadAdd.validationHeaderBrep',
  ZIP: 'cadAdd.validationHeaderZip',
};

/** 読み込めてもメッシュが0件なら失敗にする拡張子(移植元 kepco と同じ3形式) */
const MESH_REQUIRED_EXTENSIONS = new Set(['glb', 'fbx', 'dae']);

/** DAE のシーン無しのエラーの `name`(判別はこの値で行う) */
const CAD_DAE_NO_SCENE_ERROR_NAME = 'CadDaeNoSceneError';

/**
 * DAE のシーン無しのエラー(model3d-library 詳細設計 §4.12.2)。`ColladaLoader` の結果か
 * その `scene` が無いときにローダが投げる。message は英語の文のまま(POI の読み込みの側の見え方を変えない)。
 */
export class CadDaeNoSceneError extends Error {
  constructor(message: string) {
    super(message);
    this.name = CAD_DAE_NO_SCENE_ERROR_NAME;
  }
}

/**
 * DAE のシーン無しのエラーかどうか。`instanceof` ではなく `name` で見分ける
 * (`@defer` の境界でクラス実体が重複すると `instanceof` が偽になりうる。`isCadOrphanPoiError` と同じ)。
 */
export function isCadDaeNoSceneError(error: unknown): boolean {
  return error instanceof Error && error.name === CAD_DAE_NO_SCENE_ERROR_NAME;
}

/**
 * 例外と段階(準備 / ローダ)から試し読みの失敗の状態を作る(model3d-library 詳細設計 §4.12.2)。
 * ローダの段階で DAE のシーン無しのエラーなら原因をシーン無しにする。
 */
export function cadTrialLoadFailureOf(
  error: unknown,
  phase: 'prepare' | 'loader',
): CadTrialLoadFailure {
  const detail = error instanceof Error ? error.message : String(error);
  if (phase === 'prepare') {
    return { status: 'failed', detail, cause: 'prepare' };
  }
  return { status: 'failed', detail, cause: isCadDaeNoSceneError(error) ? 'daeNoScene' : 'loader' };
}

/** ファイル名の拡張子(小文字・ドットなし) */
function extensionOf(fileName: string): string {
  return fileName.toLowerCase().split('.').pop() ?? '';
}

/** 拡張子からヘッダ検査の規則の区分を引く(規則の無い拡張子は null) */
function headerFormatOf(extension: string): CadHeaderFormat | null {
  switch (extension) {
    case 'glb':
      return 'GLB';
    case 'fbx':
      return 'FBX';
    case 'dae':
      return 'DAE';
    case 'ifc':
      return 'IFC';
    case 'step':
    case 'stp':
      return 'STEP';
    case 'iges':
    case 'igs':
      return 'IGES';
    case 'brep':
    case 'brp':
      return 'BREP';
    case 'zip':
      return 'ZIP';
    default:
      return null;
  }
}

/** 区分ごとの署名の規則(移植元 kepco の validateCadFile() の switch と同じ) */
function matchesHeader(format: CadHeaderFormat, bytes: Uint8Array, text: string): boolean {
  switch (format) {
    case 'GLB':
      // "glTF"(0x67 0x6C 0x54 0x46)で始まる
      return (
        bytes.length >= 4 &&
        bytes[0] === 0x67 &&
        bytes[1] === 0x6c &&
        bytes[2] === 0x54 &&
        bytes[3] === 0x46
      );
    case 'FBX':
      // バイナリは "Kaydara FBX Binary"、ASCII は "; FBX"
      return text.includes('Kaydara FBX Binary') || text.includes('; FBX');
    case 'DAE':
      // XML らしさだけを見る(移植元も COLLADA 要素の厳密な検査は誤検知が多く外している)
      return text.includes('<') && text.includes('>');
    case 'IFC':
      return text.includes('ISO-10303-21') || text.includes('FILE_DESCRIPTION');
    case 'STEP':
      return text.includes('ISO-10303-21');
    case 'IGES': {
      // 1行目の73文字目(列 73)が 'S'(開始セクション)
      const firstLine = text.split('\n')[0] ?? '';
      return firstLine.length >= 73 && firstLine[72] === 'S';
    }
    case 'BREP':
      return text.includes('DBRep_DrawableShape');
    case 'ZIP':
      // "PK" + 0x03(ローカルファイルヘッダ)か 0x05(空アーカイブの終端レコード)
      return (
        bytes.length >= 4 &&
        bytes[0] === 0x50 &&
        bytes[1] === 0x4b &&
        (bytes[2] === 0x03 || bytes[2] === 0x05)
      );
  }
}

/**
 * ヘッダ検査(要件 REQ-43)。形式は拡張子で決め(大文字小文字を区別しない)、規則の無い拡張子
 * (OBJ・PLY)は読まずに合格にする。GLB と ZIP はバイト列で、ほかは先頭を非 fatal の
 * UTF-8 で文字列にして見る。読み出しに失敗したときも不合格にし、Promise は reject しない。
 */
export async function checkCadFileHeader(file: File): Promise<CadHeaderCheckResult> {
  const extension = extensionOf(file.name);
  const format = headerFormatOf(extension);
  if (!format) {
    return { ok: true };
  }
  try {
    const length = Math.min(
      file.size,
      extension === 'dae' ? HEADER_BYTES_DAE : HEADER_BYTES_DEFAULT,
    );
    const bytes = new Uint8Array(await file.slice(0, length).arrayBuffer());
    const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    return matchesHeader(format, bytes, text) ? { ok: true } : { ok: false, format };
  } catch (error) {
    console.warn('[CadFileValidation] Failed to read the file header.', error);
    return { ok: false, format };
  }
}

/**
 * 試し読みの時間の上限のタイマーを張る(DAE だけ30秒。ほかの形式は何もしない)。
 * 戻り値は取消関数(何度呼んでもよい)。
 */
export function startCadTrialLoadTimer(fileName: string, onTimeout: () => void): () => void {
  if (extensionOf(fileName) !== 'dae') {
    return () => undefined;
  }
  const timer = setTimeout(onTimeout, CAD_DAE_TRIAL_LOAD_TIMEOUT_MS);
  return () => clearTimeout(timer);
}

/** 拡張子(またはファイル名)から試し読みの止めの区分を引く */
export function cadTrialLoadBlockKindOf(fileName: string): CadTrialLoadBlockKind {
  const extension = extensionOf(fileName);
  return extension === 'glb' || extension === 'fbx' || extension === 'dae' ? extension : 'other';
}

function countMeshes(model: Object3D): number {
  let count = 0;
  model.traverse((child) => {
    if ((child as { isMesh?: boolean }).isMesh) {
      count++;
    }
  });
  return count;
}

/**
 * 検証の判定(model3d-library 詳細設計 §4.10.1 の表)。
 * ヘッダ検査は有効なときだけ効き、検査中・不合格の間はプレビューへ渡さず止める。
 * ヘッダを通った(または検査が無効な)あとは試し読みの結果で段階を決め、止めるかどうかは
 * その形式の試し読みの止めに従う。
 */
export function judgeCadFileValidation(input: CadFileValidationInput): CadFileValidationJudgement {
  const { fileName, header, trialLoad, switches } = input;
  if (fileName === null) {
    return { stage: 'none', message: null, blocksSubmit: false, passToPreview: false };
  }
  if (switches.headerCheck) {
    if (header.status === 'checking') {
      return {
        stage: 'validating',
        message: { key: 'cadAdd.validationLoading' },
        blocksSubmit: true,
        passToPreview: false,
      };
    }
    if (header.status === 'failed') {
      return {
        stage: 'headerInvalid',
        message: { key: HEADER_INVALID_KEYS[header.format] },
        blocksSubmit: true,
        passToPreview: false,
      };
    }
  }

  const trialLoadBlock = switches.trialLoadBlock[cadTrialLoadBlockKindOf(fileName)];
  const extension = extensionOf(fileName);
  const format = extension.toUpperCase();
  switch (trialLoad.status) {
    case 'pending':
    case 'loading':
      return {
        stage: 'validating',
        message: { key: 'cadAdd.validationLoading' },
        blocksSubmit: trialLoadBlock,
        passToPreview: true,
      };
    case 'failed':
      return {
        stage: 'trialLoadFailed',
        message: trialLoadFailureMessage(extension, fileName, trialLoad),
        blocksSubmit: trialLoadBlock,
        passToPreview: true,
      };
    case 'timeout':
      return {
        stage: 'trialLoadFailed',
        message: parseFailedMessage(format, fileName, { key: 'cadAdd.validationDaeTimeout' }),
        blocksSubmit: trialLoadBlock,
        passToPreview: true,
      };
    case 'loaded':
      if (MESH_REQUIRED_EXTENSIONS.has(extension) && countMeshes(trialLoad.model) === 0) {
        return {
          stage: 'trialLoadFailed',
          message: parseFailedMessage(
            format,
            fileName,
            extension === 'dae'
              ? { key: 'cadAdd.validationNoMeshDae' }
              : { key: 'cadAdd.validationNoMesh', params: { format } },
          ),
          blocksSubmit: trialLoadBlock,
          passToPreview: true,
        };
      }
      return { stage: 'passed', message: null, blocksSubmit: false, passToPreview: true };
  }
}

/** 既定の見出しと説明(「<EXT>ファイルの解析に失敗しました。」+ ファイル名 + 詳細) */
function parseFailedMessage(
  format: string,
  fileName: string,
  detail: CadValidationDetail,
): CadValidationMessage {
  return {
    key: 'cadAdd.validationParseFailed',
    params: { format },
    description: { key: 'cadAdd.validationParseFailedDesc', fileName, detail },
  };
}

/** 形式ごとの見出しと説明(説明は `detail` だけを取る) */
function describedMessage(key: string, descriptionKey: string, detail: string): CadValidationMessage {
  return { key, description: { key: descriptionKey, detail } };
}

/** 詳細(小文字)がどれかの語を部分一致で含むか */
function includesAny(lowerDetail: string, words: readonly string[]): boolean {
  return words.some((word) => lowerDetail.includes(word));
}

/**
 * 試し読みの失敗の見出しと説明を形式 × 原因で決める(model3d-library 詳細設計 §4.12.3 の順 1〜10。
 * 移植元 kepco の `cad-file-preparse-validator.service.ts` と同じ規則)。上の行が勝つ。
 * 形式は拡張子(小文字)で決め、`glb` だけを GLB とする。語は詳細を小文字にして部分一致で見る。
 */
function trialLoadFailureMessage(
  extension: string,
  fileName: string,
  failure: CadTrialLoadFailure,
): CadValidationMessage {
  const { detail, cause } = failure;
  if (cause === 'prepare') {
    return describedMessage(
      'cadAdd.validationPrepareFailed',
      'cadAdd.validationPrepareFailedDesc',
      detail,
    );
  }
  const format = extension.toUpperCase();
  if (cause === 'daeNoScene') {
    return parseFailedMessage(format, fileName, { key: 'cadAdd.validationDaeNoScene' });
  }
  const lower = detail.toLowerCase();
  if (extension === 'fbx') {
    if (includesAny(lower, ['invalid', 'parse', 'unexpected'])) {
      return describedMessage('cadAdd.validationFbxCorrupt', 'cadAdd.validationFbxCorruptDesc', detail);
    }
    if (includesAny(lower, ['version'])) {
      return describedMessage('cadAdd.validationFbxVersion', 'cadAdd.validationFbxVersionDesc', detail);
    }
  } else if (extension === 'dae') {
    if (includesAny(lower, ['xml', 'parse'])) {
      return describedMessage('cadAdd.validationDaeXml', 'cadAdd.validationDaeXmlDesc', detail);
    }
    if (includesAny(lower, ['collada'])) {
      return describedMessage('cadAdd.validationDaeCollada', 'cadAdd.validationDaeColladaDesc', detail);
    }
  } else if (extension === 'glb') {
    if (includesAny(lower, ['json', 'parse'])) {
      return describedMessage('cadAdd.validationGlbJson', 'cadAdd.validationGlbJsonDesc', detail);
    }
    if (includesAny(lower, ['buffer', 'accessor'])) {
      return describedMessage('cadAdd.validationGlbData', 'cadAdd.validationGlbDataDesc', detail);
    }
  }
  if (includesAny(lower, ['network', 'fetch'])) {
    return describedMessage('cadAdd.validationNetwork', 'cadAdd.validationNetworkDesc', detail);
  }
  return parseFailedMessage(format, fileName, detail);
}

/**
 * 検証メッセージの説明の差し込み(`fileName`・`detail`)を組み立てる(model3d-library 詳細設計 §4.12.4)。
 * `detailText` は説明の「詳細」を表示側が先に訳した文字列(詳細が文字列ならそのまま、キーとパラメータの組なら
 * その訳)。2つのダイアログが同じ形で使う(訳はテンプレートの `| transloco` が受け持ち、言語の切り替えに追随する)。
 */
export function cadValidationDescriptionParams(
  description: CadValidationDescription,
  detailText: string,
): Record<string, string> {
  const { fileName } = description;
  return fileName === undefined ? { detail: detailText } : { fileName, detail: detailText };
}
