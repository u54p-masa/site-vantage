// マスクのプロジェクトの IPC(詳細設計 §73.3)。開いている bundle の読み取りプロセス(§73.2)へ読み書きを渡す。
// パスは main だけが持つ(bundle のパスは Backend が開いたときに控え、プロジェクトのファイルのパスは読み取りプロセスが bundle から決める)。
// レンダラへは表示のためのパスの文字列だけを返す。IVION のサイトでは unsupported、今の bundle でない handle は invalidArgument。
// 書き出し(§73.8): 出力先は main が出す保存のダイアログで決めて main が覚え、CLI は ExportHost が Electron の外の Node で起こす。
import { basename, dirname, extname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { IpcMain, SaveDialogOptions, WebContents } from 'electron';
import type { Mask2d, Mask2dShape, MaskProjectData, ProjectExport } from '../../shared/be-core.ts';
import { CHANNELS, type InstanceView, isIntId } from '../../shared/bridge-api.ts';
import { type BundleKind, MASK_MAX_VOLUMES, isMaskExportPhase, type MaskExportEvent, type MaskExportRejected, type MaskExportTarget, type MaskProjectView, type MaskToolsStatus } from '../../shared/mask-api.ts';
import {
  MASK_MAX_MASKS2D,
  MASK_PANO_DUPLICATE,
  MASK_PANO_INVALID,
  MASK_PANO_TARGET,
  maskPanoProblem,
  type MaskPanoSave,
  type MaskPanoView,
} from '../../shared/mask-pano.ts';
import type { BundleReaderClient } from '../bundle/reader-client.ts';
import { IvionError } from '../ivion-client.ts';
import { type IpcRecord, createRegistrar } from '../ipc.ts';
import type { ExportEvent, ExportHost } from './export-host.ts';
import type { MaskTools } from './mask-tools.ts';
import type { MaskHostPano } from './service-host.ts';

/**
 * 開いている bundle(Backend が渡す。§73.3)。path は bundle のパス(main の中だけで使う)。panos はマスクのヘルパーが数える地点(maskPanosOf。§73.12.4)。
 * kind は中身の種類(書き出しの絞り込みと既定の名前を決める。詳細設計 §75.2)。
 */
export interface MaskBundle {
  readonly handle: number;
  readonly path: string;
  readonly kind: BundleKind;
  readonly reader: Pick<BundleReaderClient, 'projectLoad' | 'projectSave' | 'projectReset' | 'checkOutput'>;
  readonly panos: readonly MaskHostPano[];
}

/** プロジェクトの区画のほかの中身(§73.12.4)。書き出しの設定はマスクのヘルパーへ渡す。masks2d は保存で target を引くために覚える(プレビューは使わない。§73.18.4)。レンダラへは渡さない。 */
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
  /** 保存のダイアログ(.bundle か .nvd を kind で決める。maskOutputDialog の作り。詳細設計 §75.2)。取りやめは null。 */
  pickSave(defaultPath: string, kind: BundleKind): Promise<PickedOutput | null>;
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
 * 絞り込みは入力の中身の種類で決める(bundle は .bundle、NVD は .nvd。詳細設計 §75.2)。confirmed の決まりは種類によらない。
 */
export function maskOutputDialog(defaultPath: string, platform: NodeJS.Platform, kind: BundleKind): { readonly options: SaveDialogOptions; readonly confirmed: boolean } {
  const confirmed = platform !== 'linux';
  const filter = kind === 'nvd' ? { name: 'NVD', extensions: ['nvd'] } : { name: 'bundle', extensions: ['bundle'] };
  const options: SaveDialogOptions = { defaultPath, filters: [filter], ...(confirmed ? { properties: ['showOverwriteConfirmation'] } : {}) };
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

/** パノラマのマスクの保存の断り(§73.18.3)。レンダラへは invalidArgument で返り、符号は main の記録と試験が読む。 */
export class MaskPanoRefusal extends IvionError {
  readonly code: string;
  constructor(code: typeof MASK_PANO_TARGET | typeof MASK_PANO_INVALID | typeof MASK_PANO_DUPLICATE) {
    super('invalidArgument');
    this.code = code;
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** マスクの target(データセットのフォルダ名と番号)を、パノラマの一覧から imageId へ引く(§73.18.1)。引けなければ null。 */
function imageIdOf(panos: readonly MaskHostPano[], target: unknown): number | null {
  if (!isObject(target)) return null;
  return panos.find((p) => p.dataset === target['dataset'] && p.index === target['index'])?.imageId ?? null;
}

/** 読んだ Mask2d → レンダラへ渡す形(target を除く。知らない項目は残す。§73.18.1)。 */
function toPanoView(panos: readonly MaskHostPano[], mask: Mask2d): MaskPanoView {
  const { target, ...value } = mask;
  return { id: mask.id, mask: value, imageId: imageIdOf(panos, target) };
}

/**
 * 保存で届いたマスクの列 → ファイルへ書く Mask2d の列(§73.18.3)。レンダラの値を信じず、ここで全部確かめる。
 * target は、読んだマスクに同じ id があればその target(imageId は見ない)、無ければ imageId から作る。引けなければ MASK_PANO_TARGET。
 * 読んだまま形が読んだ値のままのマスクは形の確かめ(64 点・0.2°・core)を省く(名前や処理だけを直しても、ほかの道具が作った形を止めない)。
 */
function buildMasks2d(sent: unknown, read: readonly unknown[], panos: readonly MaskHostPano[]): Mask2d[] {
  if (!Array.isArray(sent) || sent.length > MASK_MAX_MASKS2D) throw badArgument();
  const byId = new Map<string, Record<string, unknown>>();
  for (const m of read) if (isObject(m) && typeof m['id'] === 'string') byId.set(m['id'], m);
  const seen = new Set<string>();
  const out: Mask2d[] = [];
  for (const entry of sent as unknown[]) {
    if (!isObject(entry) || typeof entry['id'] !== 'string' || !isObject(entry['mask'])) throw new MaskPanoRefusal(MASK_PANO_INVALID);
    const { id, mask, imageId } = entry as unknown as { id: string; mask: Record<string, unknown>; imageId: unknown };
    if (imageId !== null && !(Number.isSafeInteger(imageId) && (imageId as number) >= 0)) throw new MaskPanoRefusal(MASK_PANO_INVALID);
    if (mask['id'] !== id || 'target' in mask || !isObject(mask['shape']) || !isObject(mask['panorama'])) throw new MaskPanoRefusal(MASK_PANO_INVALID);
    if (seen.has(id)) throw new MaskPanoRefusal(MASK_PANO_DUPLICATE);
    seen.add(id);
    const existing = byId.get(id);
    let target: unknown;
    if (existing !== undefined) target = existing['target'];
    else {
      const pano = imageId === null ? undefined : panos.find((p) => p.imageId === imageId);
      if (pano === undefined) throw new MaskPanoRefusal(MASK_PANO_TARGET);
      target = { dataset: pano.dataset, index: pano.index };
    }
    // 形が読んだ値のままなら、アプリだけの決まり(64 点・0.2°)も core の確かめも見ない(ファイルに元からあった形で、名前や処理だけの変更を止めない)。
    const shapeUntouched = existing !== undefined && isDeepStrictEqual(existing['shape'], mask['shape']);
    if (!shapeUntouched && maskPanoProblem(mask['shape'] as Mask2dShape) !== null) throw new MaskPanoRefusal(MASK_PANO_INVALID);
    // 読んだマスクのキーの順を保つ(触っていないマスクはファイルの並びも変えない)。
    const ordered: Record<string, unknown> = {};
    if (existing !== undefined) for (const key of Object.keys(existing)) if (key === 'target' || key in mask) ordered[key] = key === 'target' ? target : mask[key];
    for (const key of Object.keys(mask)) if (!(key in ordered)) ordered[key] = mask[key];
    if (!('target' in ordered)) ordered['target'] = target;
    out.push(ordered as unknown as Mask2d);
  }
  return out;
}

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
        return { kind: 'ready', path, volumes: data.volumes, masks2d: data.masks2d.map((m) => toPanoView(bundle.panos, m)), migrated: state.migrated };
      }
      case 'mismatch':
        return { kind: 'mismatch', path, fields: state.fields };
      case 'invalid':
        return { kind: 'invalid', path, code: state.code };
    }
  }

  /**
   * 区画の列と 2D のマスクの列を保存する(§73.3・§73.18.3)。区画は配列で MASK_MAX_VOLUMES 件までだけを渡し、中身の検査は読み取りプロセス(core)が行う。
   * 2D のマスクは main がここで確かめて Mask2d(target 付き)に直す(件数・id の重なり・target・形)。断ったらファイルに触らない。
   */
  async save(handle: number, volumes: unknown, masks2d: unknown): Promise<null> {
    const bundle = this.#bundle(handle);
    if (!Array.isArray(volumes) || volumes.length > MASK_MAX_VOLUMES) throw badArgument();
    const remembered = this.#extras;
    const read = remembered?.bundle === bundle && remembered.value !== null ? remembered.value.masks2d : [];
    const built = buildMasks2d(masks2d, read, bundle.panos);
    await bundle.reader.projectSave(volumes, built);
    // 書けたマスクを覚える(次の保存が、今足したマスクの target を引けるように)。待つ間に bundle が替わっていれば覚えない。
    const now = this.#extras;
    if (this.#deps.current() === bundle && now?.bundle === bundle && now.value !== null) this.#extras = { bundle, value: { ...now.value, masks2d: built } };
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
   * 保存のダイアログで出力先を選ぶ(§73.8)。既定は bundle と同じフォルダの <名前>_masked.bundle(NVD は <名前>_masked.nvd。
   * 元の名前の最後の拡張子を外し、拡張子ではなく中身の種類で決める。詳細設計 §75.2)。取りやめは null。
   * 選ばれたら読み取りプロセスの checkOutput を通し、通れば覚えて表示の値(とダイアログの confirmed)を返す。断られたら覚えず { rejected: 符号 } を返す。
   * 取りやめ・断られたときは前に選んだ出力先をそのまま残す。
   */
  async exportPick(handle: number): Promise<MaskExportTarget | MaskExportRejected | null> {
    const bundle = this.#bundle(handle);
    const name = basename(bundle.path, extname(bundle.path));
    const picked = await this.#deps.pickSave(join(dirname(bundle.path), `${name}_masked.${bundle.kind === 'nvd' ? 'nvd' : 'bundle'}`), bundle.kind);
    if (picked === null) return null;
    const check = await bundle.reader.checkOutput(picked.path);
    if ('rejected' in check) return { rejected: check.rejected };
    // ダイアログを待つ間に bundle が替わっていれば覚えない。
    if (this.#deps.current() !== bundle) throw new IvionError('aborted');
    this.#target = { handle, output: check.output, existing: check.existing };
    return { output: check.output, report: check.report, existing: check.existing, confirmed: picked.confirmed, kind: bundle.kind };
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
  handle(CHANNELS.maskSave, (v, volumes, masks2d) => handlers.save(h(v), volumes, masks2d));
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
