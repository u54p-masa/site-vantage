// 表示の読み込みの入口(詳細設計 §14.8.1、機能設計 §13.18.3・§13.23。移植元 MM `cad-cached-model-loader.service.ts`)。
// 同じモデルの読み込みを重ねない。読む元は配置の置き場 → ライブラリのアイテムの順。STEP・IGES・BREP は変換結果を先に見る。
// サイトの世代(取り回し番号)の違う結果は捨てる。three を知らず、組み立ては ModelBuilder、シーンへの出し入れは ModelLayerPort に任せる。
import type { CadConvertRecord } from '../../shared/cad-api.ts';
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
  /**
   * ファイル名(拡張子)とバイト列から組み立てる。occtResult と convert(変換の記録。詳細設計 §67.6)は STEP・IGES・BREP のときだけ。
   * label は変換の札に出す名前(§67.8.1)。
   */
  build(fileName: string, bytes: Uint8Array, signal: AbortSignal, label?: string): Promise<{ readonly root: T; readonly occtResult: unknown; readonly convert?: CadConvertRecord | null }>;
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
  /** 時計(ミリ秒。既定は performance.now)。 */
  readonly now?: () => number;
}

/** 配置ダイアログの読み込みで変換したもの(adopt に渡す)。 */
export interface AdoptedConvert {
  readonly occtResult: unknown;
  readonly convert: CadConvertRecord | null;
}

/** 読み込んだもの(変換の記録は変換しない形式で null)。 */
interface Loaded<T> {
  readonly root: T;
  readonly source: FileRefDto;
  readonly convert: CadConvertRecord | null;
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
  /** シーンにある ID → 変換の記録(詳細設計 §67.1.3。変換しない形式は持たない)。 */
  readonly #converts = new Map<string, CadConvertRecord>();
  /** 変換と再利用の回数(試験の口)。 */
  converted = 0;
  reused = 0;

  constructor(deps: ModelLoadDeps<T>) {
    this.#deps = deps;
  }

  #now(): number {
    return this.#deps.now?.() ?? performance.now();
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

  /**
   * このセッションで表示したときの変換の記録(詳細設計 §67.1.3・§67.8.2)。変換結果を読んだときは method が reused で ms は読み込みの時間。
   * 変換しない形式・未表示は null。
   */
  convertOf(id: string): CadConvertRecord | null {
    return this.#converts.get(id) ?? null;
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

  /**
   * 置いた直後のオブジェクトをそのまま使う(保存先から読み直さない。機能設計 §13.20.1)。
   * converted は配置ダイアログの読み込みで変換した結果と記録(STEP・IGES・BREP)。記録は convertOf に入れ(詳細設計 §67.8.2)、
   * 変換結果は表示の読み込みと同じく、置いた元の版を添えて無いときだけ置く(機能設計 §13.23)。
   */
  adopt(id: string, root: T, source: FileRefDto | null, converted?: AdoptedConvert): void {
    this.release(id);
    this.#deps.layer.add(id, root);
    this.#loaded.set(id, source);
    if (converted?.convert != null) this.#converts.set(id, converted.convert);
    this.#deps.scene.setLoad(id, 'ready');
    if (source !== null && source.area !== 'placementIcon' && converted?.occtResult != null && isConvertible(source.name)) void this.#putAdopted(source, converted.occtResult);
  }

  /** 置いた元の版を調べ、変換結果が無いときだけ置く(失敗は知らせない)。 */
  async #putAdopted(source: Exclude<FileRefDto, { area: 'placementIcon' }>, occtResult: unknown): Promise<void> {
    const stat = await this.#deps.storage.stat(source);
    if (!stat.ok) return;
    await this.#putConverted(sibling(source, convertedName(source.name)), occtResult, stat.value.version, { kind: 'absent' });
  }

  /** シーンから外して解放する。読み込み中なら切る。 */
  release(id: string): void {
    const running = this.#loading.get(id);
    if (running !== undefined) {
      running.abort.abort();
      this.#loading.delete(id);
    }
    this.#converts.delete(id);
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
    let result: Result<Loaded<T>> = err('notFound');
    const label = this.#deps.scene.row(id)?.working.title || sources.fileName;
    try {
      for (const ref of sources.refs) {
        result = await this.#loadFrom(ref, sources.fileName, signal, label);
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
    if (result.value.convert !== null) this.#converts.set(id, result.value.convert);
    this.#deps.scene.setLoad(id, 'ready');
    return ok(undefined);
  }

  async #loadFrom(ref: FileRefDto, fileName: string, signal: AbortSignal, label: string): Promise<Result<Loaded<T>>> {
    if (isTiledModelFile(fileName)) return this.#loadTiled(ref, signal);
    if (!isConvertible(fileName)) {
      const file = await this.#deps.storage.readFile(ref, { signal });
      if (!file.ok) return file;
      const built = await this.#deps.builder.build(fileName, file.value.bytes, signal, label);
      return ok({ root: built.root, source: ref, convert: null });
    }
    return this.#loadConvertible(ref, fileName, signal, label);
  }

  /** タイル化したモデル: 目録を読み、タイルのファイルを同じ置き場の兄弟として読む。1 つでも読めなければ失敗にする。 */
  async #loadTiled(ref: FileRefDto, signal: AbortSignal): Promise<Result<Loaded<T>>> {
    const manifest = await this.#deps.storage.readFile(ref, { signal });
    if (!manifest.ok) return manifest;
    const readFile = async (name: string, s: AbortSignal): Promise<Uint8Array> => {
      const file = await this.#deps.storage.readFile(sibling(ref, name), { signal: s });
      if (!file.ok) throw new Error(`tile file: ${file.error.kind}`);
      return file.value.bytes;
    };
    try {
      return ok({ root: await this.#deps.builder.buildTiled(manifest.value.bytes, readFile, signal), source: ref, convert: null });
    } catch {
      return err(signal.aborted ? 'aborted' : 'corrupt');
    }
  }

  /** 変換結果の再利用(機能設計 §13.23)。元の版を調べられないときは変換結果を読みも書きもしない。 */
  async #loadConvertible(ref: FileRefDto, fileName: string, signal: AbortSignal, label: string): Promise<Result<Loaded<T>>> {
    const started = this.#now();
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
          const root = parsed.build();
          // 変換を省いた(札は出さない)。時間は読み込みの時間(詳細設計 §67.6)。
          return ok({ root, source: ref, convert: { method: 'reused', ms: this.#now() - started, fallback: null } });
        }
        // 版が違う・壊れている: 読んだ版を条件にして置き直す(他の書き手が置いたものを上書きしない)。
        condition = { kind: 'match', version: json.value.version };
      } else if (json.error.kind === 'notFound') {
        condition = { kind: 'absent' };
      }
    }
    const file = await this.#deps.storage.readFile(ref, { signal });
    if (!file.ok) return file;
    const built = await this.#deps.builder.build(fileName, file.value.bytes, signal, label);
    this.converted++;
    // 置く処理は表示を待たせず、失敗しても知らせない。元の版は読んだ元のファイルの版。
    if (condition !== null && built.occtResult !== null && built.occtResult !== undefined) {
      void this.#putConverted(jsonRef, built.occtResult, file.value.version, condition);
    }
    return ok({ root: built.root, source: ref, convert: built.convert ?? null });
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
