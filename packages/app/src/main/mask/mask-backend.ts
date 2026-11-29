// マスクのプロジェクトの IPC(詳細設計 §73.3)。開いている bundle の読み取りプロセス(§73.2)へ読み書きを渡す。
// パスは main だけが持つ(bundle のパスは Backend が開いたときに控え、プロジェクトのファイルのパスは読み取りプロセスが bundle から決める)。
// レンダラへは表示のためのパスの文字列だけを返す。IVION のサイトでは unsupported、今の bundle でない handle は invalidArgument。
// 書き出し(§73.8): 出力先は main が出す保存のダイアログで決めて main が覚え、CLI は ExportHost が Electron の外の Node で起こす。
import { basename, dirname, extname, join } from 'node:path';
import type { IpcMain, SaveDialogOptions, WebContents } from 'electron';
import type { MaskProjectData, ProjectExport } from '../../shared/be-core.ts';
import { CHANNELS, type InstanceView, isIntId } from '../../shared/bridge-api.ts';
import { MASK_MAX_VOLUMES, isMaskExportPhase, type MaskExportEvent, type MaskExportRejected, type MaskExportTarget, type MaskProjectView, type MaskToolsStatus } from '../../shared/mask-api.ts';
import type { BundleReaderClient } from '../bundle/reader-client.ts';
import { IvionError } from '../ivion-client.ts';
import { type IpcRecord, createRegistrar } from '../ipc.ts';
import type { ExportEvent, ExportHost } from './export-host.ts';
import type { MaskTools } from './mask-tools.ts';
import type { MaskHostPano } from './service-host.ts';

/** 開いている bundle(Backend が渡す。§73.3)。path は bundle のパス(main の中だけで使う)。panos はマスクのヘルパーが数える地点(maskPanosOf。§73.12.4)。 */
export interface MaskBundle {
  readonly handle: number;
  readonly path: string;
  readonly reader: Pick<BundleReaderClient, 'projectLoad' | 'projectSave' | 'projectReset' | 'checkOutput'>;
  readonly panos: readonly MaskHostPano[];
}

/** プロジェクトの区画のほかの中身(§73.12.4)。マスクのヘルパーのプレビューと数え上げに渡す。レンダラへは渡さない。 */
export interface MaskProjectExtras {
  readonly masks2d: readonly unknown[];
  readonly export: ProjectExport;
}

/** 空のプロジェクトの中身(core の MaskProject.createEmpty と同じ。reset の後に使う)。 */
const EMPTY_EXTRAS: MaskProjectExtras = Object.freeze({ masks2d: Object.freeze([]), export: Object.freeze({}) });

export interface MaskBackendDeps {
  /** 開いている bundle(IVION のサイト・閉じている間は null)。 */
  current(): MaskBundle | null;
  /** Node と CLI の入口(§73.7)。 */
  readonly tools: Pick<MaskTools, 'locate'>;
  /** 書き出しの CLI(§73.8)。出来事は main.ts が exportEvent へつなぐ。 */
  readonly exportHost: Pick<ExportHost, 'start' | 'abort' | 'busy' | 'whenIdle'>;
  /** 保存のダイアログ(.bundle。maskOutputDialog の作り)。取りやめは null。 */
  pickSave(defaultPath: string): Promise<PickedOutput | null>;
  /** フォルダで見せる(shell.showItemInFolder)。 */
  reveal(path: string): void;
  /** bundle の行を足す(Backend.bundleAddPath)。 */
  addBundle(path: string): Promise<InstanceView | null>;
  /** レンダラへ書き出しの出来事を送る(MASK_EXPORT_EVENT)。 */
  send(event: MaskExportEvent): void;
}

/** 保存のダイアログで選んだパスと、bundle の上書きをダイアログが確かめたと信じてよいか(§73.9.2)。 */
export interface PickedOutput {
  readonly path: string;
  readonly confirmed: boolean;
}

/**
 * 出力先の保存のダイアログの作り(§73.8・§73.9.2)。Linux 以外は OS のダイアログが上書きを確かめる(confirmed が真)。
 * Linux は GTK のダイアログが確かめた後に Electron が絞り込みの拡張子を名前に足すことがあり、足した名前の bundle は確かめていないので、
 * showOverwriteConfirmation を渡さず(確かめを 2 度出さない)、confirmed を偽にしてアプリが確かめる。
 */
export function maskOutputDialog(defaultPath: string, platform: NodeJS.Platform): { readonly options: SaveDialogOptions; readonly confirmed: boolean } {
  const confirmed = platform !== 'linux';
  const options: SaveDialogOptions = { defaultPath, filters: [{ name: 'bundle', extensions: ['bundle'] }], ...(confirmed ? { properties: ['showOverwriteConfirmation'] } : {}) };
  return { options, confirmed };
}

/** 選んだ出力先(main の中だけ。§73.8)。 */
interface ChosenTarget {
  readonly handle: number;
  readonly output: string;
  readonly existing: readonly ('bundle' | 'report')[];
}

/** 書き出しの出来事をレンダラの形へ写す(§73.8)。警告と失敗は符号だけ、done は出力のファイル名だけ。進捗の entry(パス)は渡さない。 */
export function toMaskExportEvent(event: ExportEvent): MaskExportEvent | null {
  switch (event.kind) {
    case 'progress':
      // 知らない段は捨てる(CLI と core の段の集合は同じ。§73.8)。
      return isMaskExportPhase(event.phase) ? { kind: 'progress', phase: event.phase, done: event.done, total: event.total } : null;
    case 'warning':
      return { kind: 'warning', code: event.code };
    case 'done':
      return { kind: 'done', outputName: basename(event.output), elapsedMs: event.elapsedMs };
    case 'aborted':
      return { kind: 'aborted' };
    case 'failed':
      return { kind: 'failed', code: event.code };
  }
}

const badArgument = (): IvionError => new IvionError('invalidArgument');

export class MaskBackend {
  readonly #deps: MaskBackendDeps;
  /** 選んだ出力先(bundleClosed で忘れる)。 */
  #target: ChosenTarget | null = null;
  /** 今の書き出しの done を最後の出力として覚えるか(exportStart で真、bundleClosed で偽。閉じた後に届いた done を覚えない)。 */
  #remember = false;
  /** 最後に done になった書き出しの出力のパス(exportReveal・exportOpen が使う)。 */
  #lastOutput: string | null = null;
  /** 最後の load・reset の区画のほかの中身(§73.12.4)。mismatch・invalid・読めなかったときは value が null。bundleClosed で忘れる。 */
  #extras: { readonly bundle: MaskBundle; readonly value: MaskProjectExtras | null } | null = null;

  constructor(deps: MaskBackendDeps) {
    this.#deps = deps;
  }

  /** プロジェクトを読む(§73.3)。読み取りプロセスの状態をレンダラの形へ写す(ready は区画の列と 2D のマスクの件数)。 */
  async load(handle: number): Promise<MaskProjectView> {
    const bundle = this.#bundle(handle);
    // 読めなかったときに前の中身を残さない。
    if (this.#extras?.bundle === bundle) this.#extras = { bundle, value: null };
    const { path, state } = await bundle.reader.projectLoad();
    // 区画のほかの中身はヘルパーのために覚え、レンダラへは渡さない(§73.12.4)。待つ間に bundle が替わっていれば覚えない。
    if (this.#deps.current() === bundle) this.#extras = { bundle, value: state.kind === 'none' || state.kind === 'ready' ? state.extras : null };
    switch (state.kind) {
      case 'none':
        return { kind: 'none', path };
      case 'ready': {
        // data は読み取りプロセスが core で検査した MaskProjectData(§73.2)。
        const data = state.data as MaskProjectData;
        return { kind: 'ready', path, volumes: data.volumes, masks2dCount: data.masks2d.length, migrated: state.migrated };
      }
      case 'mismatch':
        return { kind: 'mismatch', path, fields: state.fields };
      case 'invalid':
        return { kind: 'invalid', path, code: state.code };
    }
  }

  /** 区画の列を保存する(§73.3)。配列で MASK_MAX_VOLUMES 件までだけを渡す。中身の検査は読み取りプロセス(core)が行う。 */
  async save(handle: number, volumes: unknown): Promise<null> {
    const bundle = this.#bundle(handle);
    if (!Array.isArray(volumes) || volumes.length > MASK_MAX_VOLUMES) throw badArgument();
    await bundle.reader.projectSave(volumes);
    return null;
  }

  /** 空のプロジェクトで置き換える(§73.3)。 */
  async reset(handle: number): Promise<null> {
    const bundle = this.#bundle(handle);
    await bundle.reader.projectReset();
    // 置き換えたのは空のプロジェクト(§73.12.4)。
    if (this.#deps.current() === bundle) this.#extras = { bundle, value: EMPTY_EXTRAS };
    return null;
  }

  /** 最後の load・reset の区画のほかの中身(§73.12.4)。まだ読んでいない・mismatch・invalid・handle が今の bundle でなければ null。 */
  extras(handle: number): MaskProjectExtras | null {
    const remembered = this.#extras;
    const bundle = this.#deps.current();
    if (remembered === null || bundle === null || remembered.bundle !== bundle || bundle.handle !== handle) return null;
    return remembered.value;
  }

  /** 書き出しの道具の確かめ(§73.7)。理由だけを返し、パスは返さない。 */
  async tools(): Promise<MaskToolsStatus> {
    const located = await this.#deps.tools.locate();
    return located.ok ? { ok: true } : { ok: false, reason: located.reason };
  }

  /**
   * 保存のダイアログで出力先を選ぶ(§73.8)。既定は bundle と同じフォルダの <名前>_masked.bundle。取りやめは null。
   * 選ばれたら読み取りプロセスの checkOutput を通し、通れば覚えて表示の値(とダイアログの confirmed)を返す。断られたら覚えず { rejected: 符号 } を返す。
   * 取りやめ・断られたときは前に選んだ出力先をそのまま残す。
   */
  async exportPick(handle: number): Promise<MaskExportTarget | MaskExportRejected | null> {
    const bundle = this.#bundle(handle);
    const name = basename(bundle.path, extname(bundle.path));
    const picked = await this.#deps.pickSave(join(dirname(bundle.path), `${name}_masked.bundle`));
    if (picked === null) return null;
    const check = await bundle.reader.checkOutput(picked.path);
    if ('rejected' in check) return { rejected: check.rejected };
    // ダイアログを待つ間に bundle が替わっていれば覚えない。
    if (this.#deps.current() !== bundle) throw new IvionError('aborted');
    this.#target = { handle, output: check.output, existing: check.existing };
    return { output: check.output, report: check.report, existing: check.existing, confirmed: picked.confirmed };
  }

  /**
   * 書き出しを始める(§73.8)。出力先を選んでいない・既にあるのに force が偽は invalidArgument。道具が無ければ 'unavailable' で子を起こさない。
   * プロジェクトのファイルは projectLoad が返す path(読み取りプロセスが bundle から決めたもの)。
   */
  async exportStart(handle: number, force: boolean): Promise<'started' | 'busy' | 'unavailable'> {
    const bundle = this.#bundle(handle);
    const target = this.#target;
    if (target === null || target.handle !== handle) throw badArgument();
    if (target.existing.length > 0 && !force) throw badArgument();
    if (this.#deps.exportHost.busy) return 'busy';
    const located = await this.#deps.tools.locate();
    if (!located.ok) return 'unavailable';
    const { path: project } = await bundle.reader.projectLoad();
    if (this.#deps.current() !== bundle || this.#target !== target) throw new IvionError('aborted');
    const started = await this.#deps.exportHost.start({ input: bundle.path, project, output: target.output, force });
    // 子の終わりは後の I/O で届くので、ここで替えれば新しい書き出しの done より前になる。
    if (started === 'started') {
      this.#remember = true;
      this.#lastOutput = null;
    }
    return started;
  }

  /** 書き出しを中止する(書き出し中でなければ何もしない)。 */
  async exportAbort(): Promise<null> {
    this.#deps.exportHost.abort();
    return null;
  }

  /** 最後の出力をフォルダで見せる(最後の書き出しが done でなければ何もしない)。 */
  async exportReveal(): Promise<null> {
    if (this.#lastOutput !== null) this.#deps.reveal(this.#lastOutput);
    return null;
  }

  /** 最後の出力を入口(bundle の行)に足す。最後の書き出しが done でなければ null。 */
  async exportOpen(): Promise<InstanceView | null> {
    const last = this.#lastOutput;
    return last === null ? null : this.#deps.addBundle(last);
  }

  /** ExportHost の出来事を受ける(main.ts がつなぐ)。done なら出力を覚え、レンダラの形へ写して送る。 */
  exportEvent(event: ExportEvent): void {
    if (event.kind === 'done' && this.#remember) this.#lastOutput = event.output;
    const mapped = toMaskExportEvent(event);
    if (mapped !== null) this.#deps.send(mapped);
  }

  /** bundle を閉じる・入口を替える・アプリを終えるとき。書き出しを中止し、選んだ出力先と最後の出力と区画のほかの中身を忘れる。止まるまで待つ。 */
  async bundleClosed(): Promise<void> {
    this.#target = null;
    this.#remember = false;
    this.#lastOutput = null;
    this.#extras = null;
    this.#deps.exportHost.abort();
    await this.#deps.exportHost.whenIdle();
  }

  /** 開いている bundle。無ければ unsupported、handle が違えば invalidArgument。 */
  #bundle(handle: number): MaskBundle {
    const bundle = this.#deps.current();
    if (bundle === null) throw new IvionError('unsupported');
    if (bundle.handle !== handle) throw badArgument();
    return bundle;
  }
}

/** マスクの受け口(§73.3)。handle の形だけをここで見て、ほかは MaskBackend が見る。 */
export function registerMaskIpc(
  ipcMain: Pick<IpcMain, 'handle'>,
  getApp: () => WebContents | null,
  handlers: Pick<MaskBackend, 'load' | 'save' | 'reset' | 'tools' | 'exportPick' | 'exportStart' | 'exportAbort' | 'exportReveal' | 'exportOpen'>,
  record?: (entry: IpcRecord) => void,
): void {
  const handle = createRegistrar(ipcMain, getApp, record);
  const h = (v: unknown): number => {
    if (!isIntId(v)) throw badArgument();
    return v;
  };
  handle(CHANNELS.maskLoad, (v) => handlers.load(h(v)));
  handle(CHANNELS.maskSave, (v, volumes) => handlers.save(h(v), volumes));
  handle(CHANNELS.maskReset, (v) => handlers.reset(h(v)));
  handle(CHANNELS.maskTools, () => handlers.tools());
  handle(CHANNELS.maskExportPick, (v) => handlers.exportPick(h(v)));
  handle(CHANNELS.maskExportStart, (v, force) => {
    if (typeof force !== 'boolean') throw badArgument();
    return handlers.exportStart(h(v), force);
  });
  handle(CHANNELS.maskExportAbort, () => handlers.exportAbort());
  handle(CHANNELS.maskExportReveal, () => handlers.exportReveal());
  handle(CHANNELS.maskExportOpen, () => handlers.exportOpen());
}
