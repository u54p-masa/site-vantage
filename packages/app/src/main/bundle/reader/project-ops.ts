// bundle の隣のプロジェクトのファイルの読み書き(詳細設計 §73.2)。移植元は bundle-editor の reader/project-ops.ts(bundle-editor の詳細設計 §3.10)。
// 読み取りプロセスが開いている bundle ごとに 1 つ持つ。パスは bundle のパスから決め、外から受け取らない。
// 最後に読んだ・書いた MaskProjectData を土台に持ち、保存は土台の volumes と(渡されたときの)masks2d を替えて書く(書き出しの設定・知らない項目は土台のまま)。
import { promises as fsp } from 'node:fs';
import type { ReaderError, ReaderOutputCheck, ReaderProjectExtras, ReaderProjectState } from '../reader-protocol.ts';
import { BundleEditorError } from './be-read.ts';
import { MaskProject, checkExportOutput, defaultProjectPath, type MaskProjectData } from './be-project.ts';

/** bundle の同一性(§73.2): パス・ファイル名(basename)・開いたときの大きさ・summary.serial。 */
export interface BundleIdentity {
  readonly path: string;
  readonly fileName: string;
  readonly size: number;
  readonly serial: string;
}

/** 状態が mismatch・invalid のときの保存の誤りの符号(§73.2)。 */
export const PROJECT_NOT_LOADED = 'PROJECT_NOT_LOADED';

/** 書けない誤り(§73.2。ReaderErrorKind の denied)。 */
const DENIED_ERRNO: ReadonlySet<string> = new Set(['EACCES', 'EPERM', 'EROFS']);

/** 応答にする誤り(BundleReader の toReaderError がそのまま返す)。 */
export class ProjectFailure extends Error {
  readonly error: ReaderError;
  constructor(error: ReaderError) {
    super(error.kind);
    this.error = error;
  }
}

/** 土台: null はファイルが無い、blocked は読めなかった(mismatch・invalid)。 */
type ProjectBase = MaskProjectData | null | 'blocked';

/** プロジェクトの区画のほかの中身(§73.12.4)。ファイルの masks2d と export をそのまま渡す。 */
const extrasOf = (data: MaskProjectData): ReaderProjectExtras => ({ masks2d: data.masks2d, export: data.export });

const errnoOf = (error: unknown): unknown => (typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined);

/** 書けない誤りか(core の save は知らない誤りを INTERNAL に包み、元の誤りを cause に持つ)。 */
function isDenied(error: unknown): boolean {
  const cause = error instanceof BundleEditorError ? error.cause : error;
  const code = errnoOf(cause);
  return typeof code === 'string' && DENIED_ERRNO.has(code);
}

/** 調べられない誤り(在るかの確かめ。§73.2)。 */
const UNREADABLE_ERRNO: ReadonlySet<string> = new Set(['EACCES', 'EPERM']);

/** ファイルが在るか(§73.2)。無い(ENOENT)だけが偽。調べられない(EACCES・EPERM)は denied、ほかの失敗は internal を投げる(「無い」にしない)。 */
async function exists(path: string): Promise<boolean> {
  try {
    await fsp.lstat(path);
    return true;
  } catch (error) {
    const code = errnoOf(error);
    if (code === 'ENOENT') return false;
    throw new ProjectFailure({ kind: typeof code === 'string' && UNREADABLE_ERRNO.has(code) ? 'denied' : 'internal' });
  }
}

export class ProjectFile {
  /** プロジェクトのファイルのパス(core の defaultProjectPath)。 */
  readonly path: string;
  readonly #bundle: BundleIdentity;
  /** まだ読んでいなければ undefined。 */
  #base: ProjectBase | undefined = undefined;

  constructor(bundle: BundleIdentity) {
    this.#bundle = bundle;
    this.path = defaultProjectPath(bundle.path);
  }

  /** 読む(§73.2)。ready・none は区画のほかの中身(extras。§73.12.4)を添える。無ければ none、同一性の 3 つが合えば ready、合わなければ mismatch、読めなければ invalid。
   * 在るかの確かめが ENOENT のほかで失敗したときだけ投げる(ProjectFailure の denied・internal。土台は替えない)。 */
  async load(): Promise<ReaderProjectState> {
    if (!(await exists(this.path))) {
      this.#base = null;
      // 無いときは空のプロジェクトの中身(§73.12.4)。
      return { kind: 'none', extras: extrasOf(MaskProject.createEmpty(this.#bundle).data) };
    }
    let project: MaskProject;
    try {
      project = await MaskProject.load(this.path);
    } catch (error) {
      this.#base = 'blocked';
      return { kind: 'invalid', code: error instanceof BundleEditorError ? error.code : 'INTERNAL' };
    }
    const source = project.source;
    const fields: ('fileName' | 'size' | 'serial')[] = [];
    if (source.fileName !== this.#bundle.fileName) fields.push('fileName');
    if (source.size !== this.#bundle.size) fields.push('size');
    if (source.serial !== this.#bundle.serial) fields.push('serial');
    if (fields.length > 0) {
      this.#base = 'blocked';
      return { kind: 'mismatch', fields };
    }
    // 版 1・2 の読み替え(core の migrate)は MaskProject.load の中で済む。
    this.#base = project.data;
    return { kind: 'ready', data: project.data, migrated: project.migration !== null, extras: extrasOf(project.data) };
  }

  /**
   * 土台の volumes(と、渡せば masks2d)だけを替え、core で検査してから書く(§73.2・§73.18.3)。まだ読んでいなければ先に読む。mismatch・invalid では書かない。
   * masks2d を渡さなければ土台のまま。export と知らない項目は土台のまま。
   */
  async save(volumes: unknown, masks2d?: readonly unknown[]): Promise<void> {
    if (this.#base === undefined) await this.load();
    const base = this.#base;
    if (base === 'blocked' || base === undefined) throw new ProjectFailure({ kind: 'invalid', code: PROJECT_NOT_LOADED });
    const data = base ?? MaskProject.createEmpty(this.#bundle).data;
    // 検査を通らなければ core の PROJECT_INVALID を投げる(ファイルに触らない)。
    const project = MaskProject.fromValue({ ...data, volumes, ...(masks2d === undefined ? {} : { masks2d }) }, this.path);
    await this.#write(project);
    this.#base = project.data;
  }

  /** 状態によらず、空のプロジェクトで置き換えて書く(§73.2)。 */
  async reset(): Promise<void> {
    const project = MaskProject.createEmpty(this.#bundle);
    await this.#write(project);
    this.#base = project.data;
  }

  /** 書き出しの出力先を確かめる(core の checkExportOutput。§73.2)。入力と同じ・プロジェクトと同じ・フォルダが無い、は core の誤りを投げる。 */
  async checkOutput(output: string): Promise<ReaderOutputCheck> {
    if (typeof output !== 'string' || output === '') throw new ProjectFailure({ kind: 'invalid' });
    const check = await checkExportOutput({ input: this.#bundle.path, project: this.path, output });
    return { output: check.output, report: check.report, existing: [...check.existing] };
  }

  /** core の save(書きかけを別の名前で書いてから置き換える)。書けない誤りは denied にする。 */
  async #write(project: MaskProject): Promise<void> {
    try {
      await project.save(this.path, { inputPath: this.#bundle.path });
    } catch (error) {
      if (isDenied(error)) throw new ProjectFailure({ kind: 'denied' });
      throw error;
    }
  }
}
