// 非破壊の判定と一時ファイルの名前(詳細設計 §2.7・§4.10)。判定はファイルを 1 つも作らない段で行う。
import { randomBytes } from 'node:crypto';
import { basename, dirname, join } from 'node:path';

export interface OutputGuardInput {
  /** 入力の bundle(在ること)。 */
  readonly input: string;
  /** 出力先。 */
  readonly output: string;
  /** export のプロジェクトファイル(出力先が同じなら OUTPUT_SAME_AS_PROJECT)。 */
  readonly project?: string;
  readonly force?: boolean;
  /** 比べ方を決める platform(既定は process.platform。試験で差し替える)。 */
  readonly platform?: NodeJS.Platform;
}

export interface ResolvedOutput {
  /** 出力先の絶対パス(在れば realpath、無ければ親フォルダの realpath + 名前)。 */
  readonly path: string;
  readonly exists: boolean;
}

/**
 * 出力先を検査する。順は 同じファイル(入力 → プロジェクトファイル)→ 親フォルダが無い → 既にある(force なし)。
 * 同じファイルは force があっても止める。出力先が在るときだけ stat(bigint)の dev と ino でも同じと判定する。
 */
export async function checkOutput(input: OutputGuardInput): Promise<ResolvedOutput> {
  throw new Error('未実装: checkOutput');
}

/** 比べる形にする(win32・darwin は NFC と小文字化、それ以外はそのまま)。 */
export function normalizeForCompare(path: string, platform: NodeJS.Platform): string {
  throw new Error('未実装: normalizeForCompare');
}

/**
 * 書き先と同じフォルダの一時ファイルの名前 .<名前>.<pid>-<乱数><suffix> を返す(詳細設計 §2.7)。
 * 出力の一時ファイルは suffix '.partial'、プロジェクトファイルは '.tmp'。
 */
export function tempSiblingPath(target: string, suffix: '.partial' | '.tmp'): string {
  return join(dirname(target), `.${basename(target)}.${process.pid}-${randomBytes(6).toString('hex')}${suffix}`);
}
