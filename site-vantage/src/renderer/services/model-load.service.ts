// 表示の読み込みの入口(詳細設計 §14.8.1、機能設計 §13.18.3・§13.23。移植元 MM `cad-cached-model-loader.service.ts`)。
// 同じモデルの読み込みを重ねない。読む元は配置の置き場 → ライブラリのアイテムの順。STEP・IGES・BREP は変換結果を先に見る。
// サイトの世代(取り回し番号)の違う結果は捨てる。three を知らず、組み立ては ModelBuilder、シーンへの出し入れは ModelLayerPort に任せる。
import type { FileRefDto, WriteConditionDto } from '../../shared/model3d-api.ts';
import { err, ok, type ErrorKind, type Result } from '../../shared/result.ts';
import { attributeOf, type Model3dSceneService } from './model3d-scene.service.ts';
import type { Model3dBusyService } from './model3d-busy.service.ts';
import type { Model3dStorageService } from './model3d-storage.service.ts';
import { isTiledModelFile } from '../view/model3d/file-types.ts';

/** 記録のファイル名の属性と、ライブラリから置いたときの元のアイテムの ID の属性(MM と同じ名前)。 */
export const FILE_NAME_ATTRIBUTE = 'mmviewCadFilename';
export const SOURCE_LIBRARY_ATTRIBUTE = 'mmviewSourceLibraryId';

/** 変換結果を持つ形式(機能設計 §13.23)。 */
const CONVERTIBLE = /\.(step|stp|iges|igs|brep|brp)$/i;
export const isConvertible = (fileName: string): boolean => CONVERTIBLE.test(fileName);

/** 変換結果のファイル名(元の名前から拡張子を除いて .json)。 */
export function convertedName(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return `${dot > 0 ? fileName.slice(0, dot) : fileName}.json`;
}

/** 同じ置き場の別の名前を指す。 */
export function sibling(ref: FileRefDto, name: string): FileRefDto {
  if (ref.area === 'placementModel') return { ...ref, name };
  if (ref.area === 'library') return { ...ref, name };
  throw new Error('アイコンの置き場に変換結果は無い');
}

/** 組み立ての口(実物は view/model3d/model-loader.ts と occt-result-json.ts。T は three のオブジェクト)。 */
export interface ModelBuilder<T> {
  /** ファイル名(拡張子)とバイト列から組み立てる。occtResult は STEP・IGES・BREP のときだけ。 */
  build(fileName: string, bytes: Uint8Array, signal: AbortSignal): Promise<{ readonly root: T; readonly occtResult: unknown }>;
  /** 変換結果の JSON を解く。形が違えば null。sourceVersion は記録された元の版。 */
  parseConverted(bytes: Uint8Array): { readonly sourceVersion: string; build(): T } | null;
  /** 変換結果の JSON を作る。 */
  serializeConverted(occtResult: unknown, sourceVersion: string): Uint8Array;
  /** タイル化したモデル(.svtiles の目録)を、同じ置き場のタイルのファイルを名前で読んで組み立てる(詳細設計 §19.3.4)。 */
  buildTiled(manifest: Uint8Array, readFile: (name: string, signal: AbortSignal) => Promise<Uint8Array>, signal: AbortSignal): Promise<T>;
}

/** シーンへの出し入れの口(実物は view/model3d/model3d-layer.ts)。remove は GPU の資源を解放する。 */
export interface ModelLayerPort<T> {
  add(id: string, root: T): void;
  remove(id: string): void;
}

export interface ModelLoadDeps<T> {
  readonly storage: Pick<Model3dStorageService, 'stat' | 'readFile' | 'writeConverted'>;
  readonly scene: Pick<Model3dSceneService, 'row' | 'setLoad'>;
  readonly busy: Pick<Model3dBusyService, 'beginLoad' | 'endLoad'>;
  readonly builder: ModelBuilder<T>;
  readonly layer: ModelLayerPort<T>;
  /** 変換結果の書き込みの失敗をログに残す(知らせない)。 */
  readonly log?: (message: string) => void;
}

interface Loading {
  readonly promise: Promise<Result<void>>;
  readonly abort: AbortController;
}

export class ModelLoadService<T> {
  readonly #deps: ModelLoadDeps<T>;
  #handle: number | null = null;
  #generation = 0;
  readonly #loading = new Map<string, Loading>();
  /** シーンにある ID → 読んだ元。 */
  readonly #loaded = new Map<string, FileRefDto | null>();
  /** 変換と再利用の回数(試験の口)。 */
  converted = 0;
  reused = 0;

  constructor(deps: ModelLoadDeps<T>) {
    this.#deps = deps;
  }

  /** サイトが替わった: 世代を進め、読み込み中のものを切り、シーンの分を全部外す。 */
  setSite(handle: number | null): void {
    this.#generation++;
    this.#handle = handle;
    for (const id of [...this.#loading.keys(), ...this.#loaded.keys()]) this.release(id);
  }

  isLoaded(id: string): boolean {
    return this.#loaded.has(id);
  }

  /** 今読んでいる元(配置の置き場かライブラリ)。シーンに無ければ null。 */
  sourceOf(id: string): FileRefDto | null {
    return this.#loaded.get(id) ?? null;
  }

  /** 表示する。読み込み済みなら何もせず、読み込み中なら同じ約束を返す。 */
  show(id: string): Promise<Result<void>> {
    if (this.#loaded.has(id)) return Promise.resolve(ok(undefined));
    const running = this.#loading.get(id);
    if (running !== undefined) return running.promise;
    const abort = new AbortController();
    const promise = this.#load(id, this.#generation, abort.signal);
    this.#loading.set(id, { promise, abort });
    return promise;
  }

  /** 置いた直後のオブジェクトをそのまま使う(保存先から読み直さない。機能設計 §13.20.1)。 */
  adopt(id: string, root: T, source: FileRefDto | null): void {
    this.release(id);
    this.#deps.layer.add(id, root);
    this.#loaded.set(id, source);
    this.#deps.scene.setLoad(id, 'ready');
  }

  /** シーンから外して解放する。読み込み中なら切る。 */
  release(id: string): void {
    const running = this.#loading.get(id);
    if (running !== undefined) {
      running.abort.abort();
      this.#loading.delete(id);
    }
    if (this.#loaded.delete(id)) this.#deps.layer.remove(id);
  }

  /** 読み直す(ファイルか補正が変わった)。 */
  reload(id: string): Promise<Result<void>> {
    this.release(id);
    return this.show(id);
  }

  /** 読む元の順: 配置の置き場 → 記録の元のアイテム。 */
  #sources(id: string, handle: number): { readonly fileName: string; readonly refs: FileRefDto[] } | null {
    const row = this.#deps.scene.row(id);
    if (row === null) return null;
    const fileName = attributeOf(row.working, FILE_NAME_ATTRIBUTE);
    if (fileName === undefined || fileName === '') return null;
    const refs: FileRefDto[] = [{ area: 'placementModel', handle, id, name: fileName }];
    const itemId = attributeOf(row.working, SOURCE_LIBRARY_ATTRIBUTE);
    if (itemId !== undefined && itemId !== '') refs.push({ area: 'library', itemId, name: fileName });
    return { fileName, refs };
  }

  async #load(id: string, generation: number, signal: AbortSignal): Promise<Result<void>> {
    const handle = this.#handle;
    const sources = handle === null ? null : this.#sources(id, handle);
    const current = (): boolean => generation === this.#generation && !signal.aborted;
    if (sources === null) {
      this.#loading.delete(id);
      this.#deps.scene.setLoad(id, 'failed', 'notFound');
      return err('notFound');
    }
    this.#deps.scene.setLoad(id, 'loading');
    this.#deps.busy.beginLoad(id, this.#deps.scene.row(id)?.working.title ?? sources.fileName);
    let result: Result<{ root: T; source: FileRefDto }> = err('notFound');
    try {
      for (const ref of sources.refs) {
        result = await this.#loadFrom(ref, sources.fileName, signal);
        // 見つからなければ次の元へ。それ以外の失敗はそこで閉じる。
        if (result.ok || result.error.kind !== 'notFound') break;
      }
    } catch {
      result = err('invalid');
    } finally {
      this.#deps.busy.endLoad(id);
      if (this.#loading.get(id)?.abort.signal === signal) this.#loading.delete(id);
    }
    // 閉じたサイト・外した行の結果は捨てる。
    if (!current()) return err('aborted');
    if (!result.ok) {
      this.#deps.scene.setLoad(id, 'failed', result.error.kind);
      return result;
    }
    this.#deps.layer.add(id, result.value.root);
    this.#loaded.set(id, result.value.source);
    this.#deps.scene.setLoad(id, 'ready');
    return ok(undefined);
  }

  async #loadFrom(ref: FileRefDto, fileName: string, signal: AbortSignal): Promise<Result<{ root: T; source: FileRefDto }>> {
    if (isTiledModelFile(fileName)) return this.#loadTiled(ref, signal);
    if (!isConvertible(fileName)) {
      const file = await this.#deps.storage.readFile(ref, { signal });
      if (!file.ok) return file;
      const built = await this.#deps.builder.build(fileName, file.value.bytes, signal);
      return ok({ root: built.root, source: ref });
    }
    return this.#loadConvertible(ref, fileName, signal);
  }

  /** タイル化したモデル: 目録を読み、タイルのファイルを同じ置き場の兄弟として読む。1 つでも読めなければ失敗にする。 */
  async #loadTiled(ref: FileRefDto, signal: AbortSignal): Promise<Result<{ root: T; source: FileRefDto }>> {
    const manifest = await this.#deps.storage.readFile(ref, { signal });
    if (!manifest.ok) return manifest;
    const readFile = async (name: string, s: AbortSignal): Promise<Uint8Array> => {
      const file = await this.#deps.storage.readFile(sibling(ref, name), { signal: s });
      if (!file.ok) throw new Error(`tile file: ${file.error.kind}`);
      return file.value.bytes;
    };
    try {
      return ok({ root: await this.#deps.builder.buildTiled(manifest.value.bytes, readFile, signal), source: ref });
    } catch {
      return err(signal.aborted ? 'aborted' : 'corrupt');
    }
  }

  /** 変換結果の再利用(機能設計 §13.23)。元の版を調べられないときは変換結果を読みも書きもしない。 */
  async #loadConvertible(ref: FileRefDto, fileName: string, signal: AbortSignal): Promise<Result<{ root: T; source: FileRefDto }>> {
    const stat = await this.#deps.storage.stat(ref);
    if (!stat.ok && stat.error.kind === 'notFound') return stat;
    let condition: WriteConditionDto | null = null;
    const jsonRef = sibling(ref, convertedName(fileName));
    if (stat.ok) {
      const json = await this.#deps.storage.readFile(jsonRef, { signal });
      if (json.ok) {
        const parsed = json.value.bytes.length === 0 ? null : this.#safeParse(json.value.bytes);
        if (parsed !== null && parsed.sourceVersion === stat.value.version) {
          this.reused++;
          return ok({ root: parsed.build(), source: ref });
        }
        // 版が違う・壊れている: 読んだ版を条件にして置き直す(他の書き手が置いたものを上書きしない)。
        condition = { kind: 'match', version: json.value.version };
      } else if (json.error.kind === 'notFound') {
        condition = { kind: 'absent' };
      }
    }
    const file = await this.#deps.storage.readFile(ref, { signal });
    if (!file.ok) return file;
    const built = await this.#deps.builder.build(fileName, file.value.bytes, signal);
    this.converted++;
    // 置く処理は表示を待たせず、失敗しても知らせない。元の版は読んだ元のファイルの版。
    if (condition !== null && built.occtResult !== null && built.occtResult !== undefined) {
      void this.#putConverted(jsonRef, built.occtResult, file.value.version, condition);
    }
    return ok({ root: built.root, source: ref });
  }

  #safeParse(bytes: Uint8Array): { readonly sourceVersion: string; build(): T } | null {
    try {
      return this.#deps.builder.parseConverted(bytes);
    } catch {
      return null;
    }
  }

  async #putConverted(ref: FileRefDto, occtResult: unknown, sourceVersion: string, condition: WriteConditionDto): Promise<void> {
    let kind: ErrorKind | null = null;
    try {
      const bytes = this.#deps.builder.serializeConverted(occtResult, sourceVersion);
      const result = await this.#deps.storage.writeConverted(ref, bytes, condition);
      if (!result.ok) kind = result.error.kind;
    } catch {
      kind = 'invalid';
    }
    if (kind !== null) this.#deps.log?.(`変換結果を置けない: ${kind}`);
  }
}
