// プロジェクトファイルの読み書きと init(詳細設計 §4.7・§5.6)。
// UTF-8・BOM なし・2 字下げ・改行 LF・末尾に改行 1 つで書く。読むときは先頭の BOM を許す。
import { promises as fsp } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { BundleEditorError, ERROR_CODES, toBundleEditorError } from '../errors.ts';
import { Bundle } from '../bundle/bundle.ts';
import { checkOutput, tempSiblingPath } from '../pipeline/output-guard.ts';
import type { ProjectMigration } from './migrate.ts';
import { PROJECT_FILE_VERSION, validateAndMigrate, type MaskProjectData, type ProjectSource } from './schema.ts';

function errnoOf(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null ? (error as NodeJS.ErrnoException).code : undefined;
}

/** createEmpty に渡す元 bundle の識別。 */
export interface ProjectSourceInput {
  readonly fileName: string;
  readonly size: number;
  readonly serial: string;
}

export class MaskProject {
  /** 版 1・2 を読み替えた後の値(§2.6)。 */
  readonly data: MaskProjectData;
  /** 読み替えの結果(今の版なら null)。 */
  readonly migration: ProjectMigration | null;

  protected constructor(data: MaskProjectData, migration: ProjectMigration | null = null) {
    this.data = data;
    this.migration = migration;
  }

  /** 読む。無ければ PROJECT_NOT_FOUND、JSON として読めなければ PROJECT_INVALID、版は PROJECT_VERSION。 */
  static async load(path: string): Promise<MaskProject> {
    let text: string;
    try {
      text = await fsp.readFile(path, 'utf8');
    } catch (error) {
      const code = errnoOf(error);
      if (code === 'ENOENT' || code === 'EISDIR' || code === 'ENOTDIR') {
        throw new BundleEditorError(ERROR_CODES.PROJECT_NOT_FOUND, { path }, { cause: error });
      }
      throw toBundleEditorError(error);
    }
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch (error) {
      const detail = error instanceof Error ? error.message : '';
      throw new BundleEditorError(ERROR_CODES.PROJECT_INVALID, { path, issues: [{ path: '', kind: 'json' }], detail }, { cause: error });
    }
    const { data, migration } = validateAndMigrate(value, path);
    return new MaskProject(data, migration);
  }

  /** validateProject を通した値でインスタンスを作る(詳細設計 §3.8。レンダラが持つ値を保存するため)。版 1・2 なら読み替える。 */
  static fromValue(value: unknown, path?: string): MaskProject {
    const { data, migration } = validateAndMigrate(value, path);
    return new MaskProject(data, migration);
  }

  /** 今の version・source・空の volumes と masks2d・空の export を作る。 */
  static createEmpty(source: ProjectSourceInput): MaskProject {
    return new MaskProject({
      version: PROJECT_FILE_VERSION,
      source: { fileName: source.fileName, size: source.size, serial: source.serial },
      volumes: [],
      masks2d: [],
      export: {},
    });
  }

  get source(): ProjectSource {
    return this.data.source;
  }

  /** 書く中身(JSON.stringify(data, null, 2) + "\n")。 */
  toText(): string {
    return JSON.stringify(this.data, null, 2) + '\n';
  }

  /**
   * 同じフォルダの .<名前>.<pid>-<乱数>.tmp へ書いて改名する。失敗したら一時ファイルを消す。
   * options.inputPath があり、書き先がそれと同じ(§4.10 と同じ判定)なら書かずに OUTPUT_SAME_AS_INPUT(詳細設計 §3.8)。
   */
  async save(path: string, options?: ProjectSaveOptions): Promise<void> {
    if (options?.inputPath !== undefined) await assertNotInput(options.inputPath, path);
    const tmp = tempSiblingPath(path, '.tmp');
    try {
      const handle = await fsp.open(tmp, 'wx');
      try {
        await handle.writeFile(this.toText(), 'utf8');
        await handle.sync();
      } finally {
        await handle.close();
      }
      await fsp.rename(tmp, path);
    } catch (error) {
      await fsp.rm(tmp, { force: true }).catch(() => undefined);
      // 書き先のフォルダが無いときは出力先の判定と同じコードに寄せる。それ以外は INTERNAL に包む。
      if (errnoOf(error) === 'ENOENT') {
        throw new BundleEditorError(ERROR_CODES.OUTPUT_DIR_NOT_FOUND, { path }, { cause: error });
      }
      throw toBundleEditorError(error);
    }
  }
}

export interface ProjectSaveOptions {
  /** 元 bundle のパス。書き先がこれと同じなら OUTPUT_SAME_AS_INPUT。 */
  readonly inputPath?: string;
}

/** 書き先が入力と同じファイルなら OUTPUT_SAME_AS_INPUT。既にある別のファイルは置き換えてよい(force 扱い)。 */
async function assertNotInput(inputPath: string, path: string): Promise<void> {
  try {
    await checkOutput({ input: inputPath, output: path, force: true });
  } catch (error) {
    // 入力が無ければ同じファイルになりえない。親フォルダが無いのは書くときの判定に任せる(同じコードになる)。
    if (error instanceof BundleEditorError && error.code === ERROR_CODES.OUTPUT_SAME_AS_INPUT) throw error;
  }
}

export interface InitProjectOptions {
  /** 書き先が既にあれば置き換える。 */
  readonly force?: boolean;
}

export interface InitProjectResult {
  /** 書いたプロジェクトファイルのパス。 */
  readonly path: string;
  readonly project: MaskProject;
}

/** 既定の書き先: bundle と同じフォルダの <bundle 名>.mask.json(拡張子 .bundle を大文字小文字を問わず除く)。 */
export function defaultProjectPath(bundlePath: string): string {
  const name = basename(bundlePath).replace(/\.(?:bundle|nvd)$/i, '');
  return join(dirname(bundlePath), `${name}.mask.json`);
}

/**
 * 空のプロジェクトファイルを作る(詳細設計 §5.6)。bundle が無ければ INPUT_NOT_FOUND、書き先を §4.10 で検査し、
 * Bundle.open で serial を読んで(構造の欠落はエラー)、ファイル名・大きさと合わせて保存する。outPath を省けば既定の書き先。
 */
export async function initProject(
  bundlePath: string,
  outPath?: string | null,
  options?: InitProjectOptions,
): Promise<InitProjectResult> {
  let isFile = false;
  try {
    isFile = (await fsp.stat(bundlePath)).isFile();
  } catch (error) {
    throw new BundleEditorError(ERROR_CODES.INPUT_NOT_FOUND, { path: bundlePath }, { cause: error });
  }
  if (!isFile) throw new BundleEditorError(ERROR_CODES.INPUT_NOT_FOUND, { path: bundlePath });

  const target = outPath ?? defaultProjectPath(bundlePath);
  // 書き先の検査はファイルを 1 つも作らない段で行う(bundle と同じファイルは force があっても止める)。
  await checkOutput({ input: bundlePath, output: target, force: options?.force === true });

  const bundle = await Bundle.open(bundlePath);
  let source: ProjectSourceInput;
  try {
    source = { fileName: basename(bundlePath), size: bundle.reader.fileSize, serial: bundle.site.serial };
  } finally {
    await bundle.close();
  }
  const project = MaskProject.createEmpty(source);
  await project.save(target);
  return { path: target, project };
}
