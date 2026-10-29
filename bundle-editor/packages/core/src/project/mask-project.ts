// プロジェクトファイルの読み書きと init(詳細設計 §4.7・§5.6)。
// UTF-8・BOM なし・2 字下げ・改行 LF・末尾に改行 1 つで書く。読むときは先頭の BOM を許す。
import type { MaskProjectData, ProjectSource } from './schema.ts';

/** createEmpty に渡す元 bundle の識別。 */
export interface ProjectSourceInput {
  readonly fileName: string;
  readonly size: number;
  readonly serial: string;
}

export class MaskProject {
  readonly data: MaskProjectData;

  protected constructor(data: MaskProjectData) {
    this.data = data;
  }

  /** 読む。無ければ PROJECT_NOT_FOUND、JSON として読めなければ PROJECT_INVALID、版は PROJECT_VERSION。 */
  static async load(path: string): Promise<MaskProject> {
    throw new Error('未実装: MaskProject.load');
  }

  /** version 1・source・空の volumes と masks2d・空の export を作る。 */
  static createEmpty(source: ProjectSourceInput): MaskProject {
    throw new Error('未実装: MaskProject.createEmpty');
  }

  get source(): ProjectSource {
    return this.data.source;
  }

  /** 書く中身(JSON.stringify(data, null, 2) + "\n")。 */
  toText(): string {
    throw new Error('未実装: MaskProject.toText');
  }

  /** 同じフォルダの .<名前>.<pid>-<乱数>.tmp へ書いて改名する。失敗したら一時ファイルを消す。 */
  async save(path: string): Promise<void> {
    throw new Error('未実装: MaskProject.save');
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
  throw new Error('未実装: defaultProjectPath');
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
  throw new Error('未実装: initProject');
}
