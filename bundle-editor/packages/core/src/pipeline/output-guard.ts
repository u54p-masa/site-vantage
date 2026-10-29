// 非破壊の判定と一時ファイルの名前(詳細設計 §2.7・§4.10)。判定はファイルを 1 つも作らない段で行う。
import { randomBytes } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { BundleEditorError, ERROR_CODES } from '../errors.ts';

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
  const platform = input.platform ?? process.platform;
  let inputPath: string;
  try {
    inputPath = await fsp.realpath(resolve(input.input));
  } catch (error) {
    throw new BundleEditorError(ERROR_CODES.INPUT_NOT_FOUND, { path: input.input }, { cause: error });
  }
  const output = await resolveOutput(input.output);
  const projectPath = input.project === undefined ? undefined : await realpathOrResolved(input.project);

  // stat(bigint)の dev と ino は出力先が在るときだけ取る(無ければ同じファイルになりえない)。
  const outputStat = output.exists ? await statOrNull(output.path) : null;
  const same = async (other: string): Promise<boolean> => {
    if (normalizeForCompare(output.path, platform) === normalizeForCompare(other, platform)) return true;
    if (outputStat === null) return false;
    const otherStat = await statOrNull(other);
    return otherStat !== null && otherStat.dev === outputStat.dev && otherStat.ino === outputStat.ino;
  };

  if (await same(inputPath)) throw new BundleEditorError(ERROR_CODES.OUTPUT_SAME_AS_INPUT, { path: output.path });
  if (projectPath !== undefined && (await same(projectPath))) {
    throw new BundleEditorError(ERROR_CODES.OUTPUT_SAME_AS_PROJECT, { path: output.path });
  }
  if (!output.parentExists) throw new BundleEditorError(ERROR_CODES.OUTPUT_DIR_NOT_FOUND, { path: output.path });
  if (output.exists && input.force !== true) throw new BundleEditorError(ERROR_CODES.OUTPUT_EXISTS, { path: output.path });
  return { path: output.path, exists: output.exists };
}

/** 比べる形にする(win32・darwin は NFC と小文字化、それ以外はそのまま)。 */
export function normalizeForCompare(path: string, platform: NodeJS.Platform): string {
  return platform === 'win32' || platform === 'darwin' ? path.normalize('NFC').toLowerCase() : path;
}

interface OutputLocation {
  readonly path: string;
  readonly exists: boolean;
  readonly parentExists: boolean;
}

/** 出力先を絶対パスにする。在れば realpath、無ければ親フォルダの realpath + 名前(親が無ければ resolve したまま)。 */
async function resolveOutput(output: string): Promise<OutputLocation> {
  const absolute = resolve(output);
  try {
    return { path: await fsp.realpath(absolute), exists: true, parentExists: true };
  } catch {
    // 無い(壊れたシンボリックリンクを含む)。親フォルダで決める。
  }
  let parent: string;
  try {
    parent = await fsp.realpath(dirname(absolute));
  } catch {
    return { path: absolute, exists: false, parentExists: false };
  }
  const isDirectory = (await fsp.stat(parent)).isDirectory();
  const path = join(parent, basename(absolute));
  // 壊れたシンボリックリンクは在るものとして扱う(force なしで置き換えない)。
  const exists = isDirectory && (await lstatExists(path));
  return { path: isDirectory ? path : absolute, exists, parentExists: isDirectory };
}

async function realpathOrResolved(path: string): Promise<string> {
  try {
    return await fsp.realpath(resolve(path));
  } catch {
    return resolve(path);
  }
}

async function statOrNull(path: string): Promise<{ dev: bigint; ino: bigint } | null> {
  try {
    return await fsp.stat(path, { bigint: true });
  } catch {
    return null;
  }
}

async function lstatExists(path: string): Promise<boolean> {
  try {
    await fsp.lstat(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * 書き先と同じフォルダの一時ファイルの名前 .<名前>.<pid>-<乱数><suffix> を返す(詳細設計 §2.7)。
 * 出力の一時ファイルは suffix '.partial'、プロジェクトファイルは '.tmp'。
 */
export function tempSiblingPath(target: string, suffix: '.partial' | '.tmp'): string {
  return join(dirname(target), `.${basename(target)}.${process.pid}-${randomBytes(6).toString('hex')}${suffix}`);
}
