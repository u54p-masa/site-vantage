// マスクのヘルパーの IPC の main の側(詳細設計 §73.12.5・§73.12.6)。開いている bundle ごとに MaskServiceHost を 1 つ作り(最初の頼みで)、
// 数え上げの頼みを中継して、レンダラへ状態と数の知らせ(MASK_SERVICE_EVENT)を送る。台帳はホストが持つので、bundle を閉じるとホストごと捨てる。
// 区画の id と形の鍵(maskShapeKey)は多対 1。台帳は鍵で引き、知らせは id ごとの行にする。地点は imageId だけを渡す(フォルダ名は渡さない)。
// パノラマのプレビュー(§73.14.1)は 1 地点ぶんの結果のタイルを覚え、ViewerService が viewer:pano-image の応えに添える(panoPatches)。
// 当たる範囲の重ね表示(§73.15.1)は段を main が決め、区分のバイト列を Uint8Array に直して返す(覚えない)。
// 点群のプレビュー(§73.16.1)は集めの要る区画の塗り方を求め、ボクセルの表を Float64Array・Uint32Array に直して鍵で返す(覚えない)。
import type { IpcMain, WebContents } from 'electron';
import type { CloudPreviewPaintLine, CloudPreviewValue, Mask2d, Mask2dPanorama, Mask2dShape, OverlayValue, ProjectExport, Volume } from '../../shared/be-core.ts';
import { CHANNELS, isIntId } from '../../shared/bridge-api.ts';
import { MASK_MAX_VOLUMES } from '../../shared/mask-api.ts';
import { maskShapeKey } from '../../shared/mask-keys.ts';
import { MASK_MAX_MASKS2D, isMaskPanoPanorama, maskPanoReadable } from '../../shared/mask-pano.ts';
import type { MaskCloudPaint, MaskCloudPreviewValue, MaskCountRow, MaskOverlayValue, MaskPreviewResult, MaskServiceEvent, MaskServiceState } from '../../shared/mask-service-api.ts';
import type { ViewPanoPatch } from '../../shared/viewer-api.ts';
import { IvionError } from '../ivion-client.ts';
import { type IpcRecord, createRegistrar } from '../ipc.ts';
import { volumeCenter } from './hit-counter.ts';
import type { KeyStatus } from './hit-ledger.ts';
import type { MaskBundle, MaskProjectExtras } from './mask-backend.ts';
import type { MaskHostCall, MaskHostCounted, MaskHostDeps, MaskHostPano, MaskPreviewTile, MaskServiceHost } from './service-host.ts';

export interface MaskServiceBackendDeps {
  /** 開いている bundle(IVION のサイト・閉じている間は null。MaskBackend と同じ口)。 */
  current(): MaskBundle | null;
  /** 最後の load・reset の区画のほかの中身(MaskBackend.extras)。 */
  extras(handle: number): MaskProjectExtras | null;
  /** bundle のヘルパーのホストを作る(main.ts は MaskServiceHost を作る。試験は作り物)。 */
  createHost(bundle: MaskBundle, hooks: Pick<MaskHostDeps, 'onState' | 'onCounted'>): MaskServiceHost;
  /** 書き出しが動いているか(ExportHost.busy)。 */
  exportBusy(): boolean;
  /** レンダラへ知らせを送る(MASK_SERVICE_EVENT)。 */
  send(event: MaskServiceEvent): void;
}

/** 今の数え上げ(1 つまで)。request はレンダラの番号、ids は鍵 → その鍵の区画の id(受けた順)。 */
interface CountRun {
  readonly host: MaskServiceHost;
  readonly request: number;
  readonly ids: ReadonlyMap<string, readonly string[]>;
  call: MaskHostCall<null> | null;
}

/** 今のパノラマのプレビューの頼み(1 つまで)。 */
interface PreviewRun {
  readonly host: MaskServiceHost;
  /** 頼んだ地点(送る前の確かめで同じ地点を断ったときに取り消すため)。 */
  readonly imageId: number;
  call: MaskHostCall<readonly MaskPreviewTile[]> | null;
  /** 取り消した(応えが先に解けていても覚えない)。 */
  cancelled: boolean;
}

/** 今の重ね表示の頼み(1 つまで。§73.15.1)。 */
interface OverlayRun {
  call: MaskHostCall<OverlayValue> | null;
  /** 取り消した(応えが先に解けていても返さない)。 */
  cancelled: boolean;
}

/** 今の点群のプレビューの頼み(1 つまで。§73.16.1)。 */
interface CloudRun {
  call: MaskHostCall<CloudPreviewValue> | null;
  /** 取り消した(応えが先に解けていても返さない)。 */
  cancelled: boolean;
}

/** 点群のプレビューの塗りの鍵の長さの上限(レンダラの maskPaintKey は形の点の数に比例する。区画の点の上限で十分に収まる)。 */
const MASK_PAINT_KEY_MAX = 100_000;

/** 重ね表示の段(§73.15.1。統合の計画の決めた値)。落ち着いたときは段 2、粗い追従は段 0 と粗い隠れの判定。 */
export const MASK_OVERLAY_FINE_LEVEL = 2;
export const MASK_OVERLAY_COARSE_LEVEL = 0;
/**
 * 重ね表示の大きさの上限(画素。§73.15.1)。正距円筒は幅 4,096 × 高さ 2,048、キューブは面の一辺 1,024(6 面で正距円筒と同じ角の細かさ)。
 * 越えたら、上限に収まるまで何段下げるかを最初の応えの大きさから 1 度に決めて頼み直す。段 0 でも越えるなら invalid。
 */
export const MASK_OVERLAY_MAX_WIDTH = 4096;
export const MASK_OVERLAY_MAX_HEIGHT = 2048;
export const MASK_OVERLAY_MAX_FACE = 1024;

/** 覚えているプレビュー(1 地点ぶん。§73.14.1)。 */
interface RememberedPreview {
  readonly bundle: MaskBundle;
  readonly imageId: number;
  readonly patches: readonly ViewPanoPatch[];
}

const badArgument = (): IvionError => new IvionError('invalidArgument');

/**
 * プレビューに添えて届いた 2D のマスクを確かめ、その地点を target にした Mask2d へ直す(§73.14.1・§73.18.4)。レンダラの値を信じない:
 * 件数・id(文字列で重ならない)・形(maskPanoReadable。書き出しが当てる形で、64 点・0.2° の決まりに外れる古い形も受ける)・処理(isMaskPanoPanorama)。
 * 1 つでも誤りなら invalidArgument。
 * 添えたマスクは今のパノラマのものとして扱い、target は main が地点の dataset・index から付ける(別の地点の target を受け取らない)。
 */
export function checkedPanoMasks(masks2d: unknown, pano: MaskHostPano): Mask2d[] {
  if (!Array.isArray(masks2d) || masks2d.length > MASK_MAX_MASKS2D) throw badArgument();
  const seen = new Set<string>();
  const out: Mask2d[] = [];
  for (const m of masks2d as unknown[]) {
    if (typeof m !== 'object' || m === null) throw badArgument();
    const { id, shape, panorama } = m as { id?: unknown; shape?: unknown; panorama?: unknown };
    if (typeof id !== 'string' || seen.has(id) || typeof shape !== 'object' || shape === null || typeof panorama !== 'object' || panorama === null) throw badArgument();
    seen.add(id);
    try {
      if (!maskPanoReadable(shape as Mask2dShape)) throw badArgument();
      if (!isMaskPanoPanorama(panorama)) throw badArgument();
    } catch {
      throw badArgument();
    }
    out.push({ id, target: { dataset: pano.dataset, index: pano.index }, shape: shape as Mask2dShape, panorama: panorama as Mask2dPanorama });
  }
  return out;
}

/** 区画のパノラマの方式が「なし」か(書き出しでパノラマに当てない区画。プレビューへ送らない)。 */
const panoramaNone = (volume: Volume): boolean => (volume.panorama as { method?: unknown } | undefined)?.method === 'none';

/** ホストの誤り → IPC の誤り(§73.12.5)。ABORTED は aborted、ヘルパーを使えない(MASK_SERVICE_UNAVAILABLE)は unsupported、ほかのヘルパーの誤りは invalid。 */
export function toServiceError(error: unknown): IvionError {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
  if (code === 'ABORTED') return new IvionError('aborted');
  if (code === 'MASK_SERVICE_UNAVAILABLE') return new IvionError('unsupported');
  return new IvionError('invalid');
}

/**
 * レンダラから届いた区画 1 つを確かめ、形の鍵を返す(§73.12.5)。ホストが使う計算(鍵と、数える順の中心 volumeCenter。
 * 中心は core の volumeCorners を通るので、面の無い垂直の区画などはここで投げる)を先に通し、投げたら invalidArgument。
 * 数え上げのほか、プレビュー・重ね表示・点群のプレビューの頼みでも、ホストへ渡す前にこれを通す。
 */
export function checkedVolumeKey(volume: unknown, occlusion: ProjectExport['occlusion']): string {
  if (typeof volume !== 'object' || volume === null || typeof (volume as { id?: unknown }).id !== 'string') throw badArgument();
  try {
    const key = maskShapeKey(volume as Volume, occlusion);
    volumeCenter(volume as Volume);
    return key;
  } catch {
    throw badArgument();
  }
}

/** ヘルパーの base64(区分のバイト列)→ バイト列。 */
const fromBase64 = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, 'base64'));

/**
 * ヘルパーの base64 → 型付きの配列(§73.16.1)。バイト列の長さが count × 要素の大きさでなければ、配列を作らずに invalid
 * (大きな capacity の応えで先に大きく確保しない)。バイト列を写して並びを合わせる。
 */
export function typedFromBase64<T extends Float64Array | Uint32Array>(s: string, count: number, make: (n: number) => T, bytesPerElement: number): T {
  const bytes = Buffer.from(s, 'base64');
  if (bytes.byteLength !== count * bytesPerElement) throw new IvionError('invalid');
  const out = make(count);
  new Uint8Array(out.buffer).set(bytes);
  return out;
}

/** 2 のべきの正の安全な整数か(§73.16.1。ビット演算は 32 ビットに切るので使わない)。 */
export function isPowerOfTwo(n: number): boolean {
  if (!Number.isSafeInteger(n) || n < 1) return false;
  let v = n;
  while (v % 2 === 0) v /= 2;
  return v === 1;
}

/** ボクセルの表の空きの鍵(core の voxel.ts の EMPTY)。 */
const VOXEL_EMPTY = -1;

/**
 * ヘルパーの塗り方 1 つ → IPC の塗り方(§73.16.1)。ボクセルの表は、長さが capacity で、capacity が 2 のべきで、空きの鍵を 1 つ以上持つものだけを通す
 * (core の lookupVoxelColor は開番地法で空きに当たるまで回るので、空きの無い表はレンダラを止める)。
 */
function cloudPaintOf(line: CloudPreviewPaintLine): MaskCloudPaint {
  if (line.kind === 'color') return { key: line.id, kind: 'color', rgb: line.rgb };
  const capacity = line.capacity;
  if (!isPowerOfTwo(capacity)) throw new IvionError('invalid');
  const keys = typedFromBase64(line.keys, capacity, (n) => new Float64Array(n), Float64Array.BYTES_PER_ELEMENT);
  if (!keys.includes(VOXEL_EMPTY)) throw new IvionError('invalid');
  return { key: line.id, kind: 'voxel', grid: line.grid, capacity, keys, colors: typedFromBase64(line.colors, capacity, (n) => new Uint32Array(n), Uint32Array.BYTES_PER_ELEMENT) };
}

/** 重ね表示の応えの大きさ(幅・高さ)が上限に収まるまでに下げる段の数(§73.15.1。段を 1 つ下げると幅と高さは半分。収まっていれば 0)。 */
function overlayLevelsOver(value: OverlayValue): number {
  const [maxW, maxH] = value.format === 'cubemap' ? [MASK_OVERLAY_MAX_FACE, MASK_OVERLAY_MAX_FACE] : [MASK_OVERLAY_MAX_WIDTH, MASK_OVERLAY_MAX_HEIGHT];
  let down = 0;
  while (value.width / 2 ** down > maxW || value.height / 2 ** down > maxH) down++;
  return down;
}

const isCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const isSize = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0;

/** 重ね表示の応えの大きさを確かめる(§73.15.1): 方式が正距円筒かキューブ、幅・高さが正の整数。合わなければ invalid。 */
function checkedOverlaySize(value: OverlayValue): OverlayValue {
  if ((value.format !== 'equirect' && value.format !== 'cubemap') || !isSize(value.width) || !isSize(value.height)) throw new IvionError('invalid');
  return value;
}

/**
 * ヘルパーの重ね表示の値 → IPC の値(§73.15.1)。矩形はどれも面の中(正距円筒は面 0 の幅 × 高さ、キューブは面 0〜5 の一辺 × 一辺)にあり、
 * 区分のバイト列の長さは矩形の幅 × 高さでなければ invalid(レンダラが面ごとに幅 × 高さ × 4 の画素を作るため)。区画の id と invalid は文字列。
 */
function overlayOf(imageId: number, value: OverlayValue): MaskOverlayValue {
  const W = value.width;
  const H = value.format === 'equirect' ? value.height : value.width;
  const faces = value.format === 'equirect' ? 1 : 6;
  if (!value.invalid.every((id) => typeof id === 'string')) throw new IvionError('invalid');
  const volumes = value.volumes.map((v) => {
    if (typeof v !== 'object' || v === null || typeof v.id !== 'string' || !Array.isArray(v.rects)) throw new IvionError('invalid');
    const rects = v.rects.map((r) => {
      if (typeof r !== 'object' || r === null || !isCount(r.face) || r.face >= faces || !isCount(r.x) || !isCount(r.y) || !isSize(r.width) || !isSize(r.height)) throw new IvionError('invalid');
      if (r.x + r.width > W || r.y + r.height > H || typeof r.classes !== 'string') throw new IvionError('invalid');
      const classes = fromBase64(r.classes);
      if (classes.length !== r.width * r.height) throw new IvionError('invalid');
      return { face: r.face, x: r.x, y: r.y, width: r.width, height: r.height, classes };
    });
    return { id: v.id, rects };
  });
  return { imageId, format: value.format, width: value.width, height: value.height, volumes, invalid: [...value.invalid] };
}

const rowOf = (id: string, status: KeyStatus): MaskCountRow => ({ id, done: status.done, total: status.total, found: status.found, unreadable: status.unreadable });

export class MaskServiceBackend {
  readonly #deps: MaskServiceBackendDeps;
  /** 今の bundle のホスト(まだ頼みが無い・閉じた後は null)。 */
  #host: MaskServiceHost | null = null;
  /** #host の bundle。 */
  #hostBundle: MaskBundle | null = null;
  /** レンダラへ最後に送った状態(変わったときだけ送る)。 */
  #state: MaskServiceState = 'idle';
  #count: CountRun | null = null;
  #preview: PreviewRun | null = null;
  #remembered: RememberedPreview | null = null;
  #overlay: OverlayRun | null = null;
  #cloud: CloudRun | null = null;
  /** 重ね表示の落ち着いたときの段を下げたデータセット(フォルダ名 → 段。§73.15.1)。bundle を替えると捨てる。 */
  #overlayLevels: { readonly bundle: MaskBundle; readonly levels: Map<string, number> } | null = null;
  /** 止めているホストの shutdown の全部(bundleClosed が 2 度呼ばれても、終了のときに前の止まりを待てるように)。 */
  #down: Promise<void> = Promise.resolve();

  constructor(deps: MaskServiceBackendDeps) {
    this.#deps = deps;
  }

  /**
   * 数え上げ(§73.12.5)。request はレンダラの番号で、知らせに同じ番号を付ける。前の数え上げは取り消す(前の頼みは aborted)。
   * 台帳の今を full: true で送ってからヘルパーへ頼み、地点ごとに full: false を送る。数え終わったら null で応える。
   * 書き出しの間はヘルパーへ送らずに aborted。応えを待つ間に bundle が替わった・閉じたら aborted(古い応えを新しい台帳に入れない)。
   */
  async count(handle: number, request: unknown, volumes: unknown): Promise<null> {
    if (!Number.isSafeInteger(request) || (request as number) < 0) throw badArgument();
    if (!Array.isArray(volumes) || volumes.length > MASK_MAX_VOLUMES) throw badArgument();
    const bundle = this.#bundle(handle);
    const extras = this.#deps.extras(handle);
    if (extras === null) throw badArgument();
    const occlusion = extras.export.occlusion;
    // 区画は取り消し・送りの前に全部確かめる(形の読めない頼みで、数えている途中の頼みを取り消さない)。
    // 同じ id の区画は最初の 1 つにまとめる(知らせに同じ id の行を 2 つ載せない。ホストへも渡さない)。
    const ids = new Map<string, string[]>();
    const seenIds = new Set<string>();
    const unique: Volume[] = [];
    for (const volume of volumes as Volume[]) {
      const key = checkedVolumeKey(volume, occlusion);
      if (seenIds.has(volume.id)) continue;
      seenIds.add(volume.id);
      unique.push(volume);
      const list = ids.get(key);
      if (list === undefined) ids.set(key, [volume.id]);
      else list.push(volume.id);
    }
    this.#cancelCount();
    if (this.#deps.exportBusy()) throw new IvionError('aborted');
    const host = this.#hostFor(bundle);
    const run: CountRun = { host, request: request as number, ids, call: null };
    this.#count = run;
    this.#send({ kind: 'count', request: run.request, full: true, rows: [...ids].flatMap(([key, list]) => list.map((id) => rowOf(id, host.ledger.status(key)))) });
    try {
      // ホストが同期に投げても(確かめの漏れ)、今の数え上げを残さない。
      const call = host.count({ volumes: unique, occlusion });
      run.call = call;
      await call.promise;
    } catch (error) {
      throw toServiceError(error);
    } finally {
      if (this.#count === run) this.#count = null;
    }
    if (this.#host !== host) throw new IvionError('aborted');
    return null;
  }

  /** 数え上げを取り消す(数えていなければ何もしない)。 */
  async countCancel(): Promise<null> {
    this.#cancelCount();
    return null;
  }

  /**
   * パノラマのプレビュー(§73.14.1)。地点 imageId について、パノラマの方式が「なし」でない区画と、レンダラが添えた 2D のマスク(今のパノラマのもの。main の覚えた masks2d は使わない。§73.18.4)と、書き出しの設定で
   * ヘルパーに頼み、返った一番細かい段のタイル(変わる所だけ)を覚えて、その数を返す。区画は送る前に全部確かめる(数え上げと同じ)。
   * 前のプレビューの頼みは取り消す(前の頼みは aborted)。別の地点の頼みが来たら前の覚えを捨て、同じ地点なら新しい応えが届くまで前の覚えを残す。
   * 書き出しの間はヘルパーへ送らずに aborted(覚えはそのまま)。応えを待つ間に bundle が替わった・閉じた・取り消したら、覚えずに aborted。
   * ヘルパーの失敗(aborted のほか)は、その地点の前の覚えを捨ててから断る(前の結果を失敗の横に残さない)。
   */
  async preview(handle: number, imageId: unknown, volumes: unknown, masks2d: unknown = []): Promise<MaskPreviewResult> {
    if (!Number.isSafeInteger(imageId) || (imageId as number) < 0) throw badArgument();
    if (!Array.isArray(volumes) || volumes.length > MASK_MAX_VOLUMES) throw badArgument();
    const bundle = this.#bundle(handle);
    const pano = bundle.panos.find((p) => p.imageId === imageId);
    if (pano === undefined) throw badArgument();
    const extras = this.#deps.extras(handle);
    if (extras === null) throw badArgument();
    let sentMasks2d: Mask2d[];
    try {
      for (const volume of volumes as unknown[]) checkedVolumeKey(volume, extras.export.occlusion);
      sentMasks2d = checkedPanoMasks(masks2d, pano);
    } catch (error) {
      // 送る前の確かめで断ったときも、その地点の前の覚えを捨て、同じ地点の待っている頼みを取り消す(後から届く前の結果を、失敗の印の横に覚え直さない)。
      if (this.#remembered?.bundle === bundle && this.#remembered.imageId === pano.imageId) this.#remembered = null;
      if (this.#preview?.imageId === pano.imageId) this.#cancelPreview();
      throw error;
    }
    if (this.#deps.exportBusy()) throw new IvionError('aborted');
    this.#cancelPreview();
    if (this.#remembered !== null && (this.#remembered.bundle !== bundle || this.#remembered.imageId !== pano.imageId)) this.#remembered = null;
    const sent = (volumes as Volume[]).filter((v) => !panoramaNone(v));
    // 当てるものが無ければヘルパーを起こさない(変わるタイルは無い)。
    if (sent.length === 0 && sentMasks2d.length === 0) {
      this.#remembered = { bundle, imageId: pano.imageId, patches: [] };
      return { changed: 0 };
    }
    const host = this.#hostFor(bundle);
    const run: PreviewRun = { host, imageId: pano.imageId, call: null, cancelled: false };
    this.#preview = run;
    let tiles: readonly MaskPreviewTile[];
    try {
      const call = host.preview({ pano: pano.imageId, volumes: sent, masks2d: sentMasks2d, export: extras.export });
      run.call = call;
      tiles = await call.promise;
    } catch (error) {
      const failure = toServiceError(error);
      // 失敗(取りやめのほか)は、その地点の前の覚えを捨てる(レンダラは画像を読み直して、失敗の印の横に元の画像を出す。§73.14.1)。
      if (failure.kind !== 'aborted' && !run.cancelled && this.#remembered?.bundle === bundle && this.#remembered.imageId === pano.imageId) this.#remembered = null;
      throw failure;
    } finally {
      if (this.#preview === run) this.#preview = null;
    }
    if (run.cancelled || this.#host !== host || this.#deps.current() !== bundle) throw new IvionError('aborted');
    this.#remembered = { bundle, imageId: pano.imageId, patches: tiles.map((t) => ({ region: t.region, bytes: t.bytes })) };
    return { changed: tiles.length };
  }

  /**
   * 当たる範囲の重ね表示(§73.15.1)。地点・区画の確かめはプレビューと同じ。パノラマの方式が「なし」の区画も送る(縁だけを描くため)。
   * 段は main が決める: coarse は段 0 と粗い隠れの判定、偽は段 2 で頼み、応えの大きさが上限(正距円筒は 4,096 × 2,048、キューブは面の一辺 1,024)を
   * 越えたら、収まるまでの段の数を 1 度に求めて下げた段で 1 回だけ頼み直し、そのデータセットで使う段として覚える(次からは覚えた段で頼む)。
   * 段 0 でも越える・応えの形が合わない(大きさが正の整数でない・矩形が面の外・区分の長さが違う)なら invalid。前の重ね表示の頼みは取り消す(前の頼みは aborted)。
   * 書き出しの間はヘルパーへ送らずに aborted。応えを待つ間に bundle が替わった・閉じた・取り消したら aborted。
   */
  async overlay(handle: number, imageId: unknown, volumes: unknown, coarse: unknown): Promise<MaskOverlayValue> {
    if (!Number.isSafeInteger(imageId) || (imageId as number) < 0) throw badArgument();
    if (!Array.isArray(volumes) || volumes.length > MASK_MAX_VOLUMES) throw badArgument();
    if (typeof coarse !== 'boolean') throw badArgument();
    const bundle = this.#bundle(handle);
    const pano = bundle.panos.find((p) => p.imageId === imageId);
    if (pano === undefined) throw badArgument();
    const extras = this.#deps.extras(handle);
    if (extras === null) throw badArgument();
    const occlusion = extras.export.occlusion;
    for (const volume of volumes as unknown[]) checkedVolumeKey(volume, occlusion);
    if (this.#deps.exportBusy()) throw new IvionError('aborted');
    this.#cancelOverlay();
    if (this.#overlayLevels?.bundle !== bundle) this.#overlayLevels = { bundle, levels: new Map() };
    const levels = this.#overlayLevels.levels;
    const host = this.#hostFor(bundle);
    const run: OverlayRun = { call: null, cancelled: false };
    this.#overlay = run;
    const level = coarse ? MASK_OVERLAY_COARSE_LEVEL : (levels.get(pano.dataset) ?? MASK_OVERLAY_FINE_LEVEL);
    const ask = async (at: number): Promise<OverlayValue> => {
      const call = host.overlay({ pano: pano.imageId, volumes: volumes as Volume[], occlusion, level: at, coarse });
      run.call = call;
      try {
        return await call.promise;
      } catch (error) {
        throw toServiceError(error);
      }
    };
    let value: OverlayValue;
    try {
      value = await ask(level);
      const down = run.cancelled ? 0 : overlayLevelsOver(checkedOverlaySize(value));
      if (down > 0) {
        if (coarse || level - down < 0) throw new IvionError('invalid');
        levels.set(pano.dataset, level - down);
        value = await ask(level - down);
        if (!run.cancelled && overlayLevelsOver(checkedOverlaySize(value)) > 0) throw new IvionError('invalid');
      }
    } finally {
      if (this.#overlay === run) this.#overlay = null;
    }
    if (run.cancelled || this.#host !== host || this.#deps.current() !== bundle) throw new IvionError('aborted');
    return overlayOf(pano.imageId, value);
  }

  /**
   * 点群のプレビューの塗り方(§73.16.1)。volumes は { key, volume } の列(集めの要る区画と、レンダラの塗りの鍵)。区画は送る前に全部確かめる(数え上げと同じ)。
   * 鍵を id にしてヘルパーに頼み、塗り方を鍵で返す(ボクセルの表は Float64Array・Uint32Array に直し、長さを capacity と確かめる)。区画が無ければホストを起こさない。
   * 前の点群のプレビューの頼みは取り消す(前の頼みは aborted)。書き出しの間は送らずに aborted。応えを待つ間に bundle が替わった・閉じた・取り消したら aborted。
   */
  async cloudPreview(handle: number, volumes: unknown): Promise<MaskCloudPreviewValue> {
    if (!Array.isArray(volumes) || volumes.length > MASK_MAX_VOLUMES) throw badArgument();
    const bundle = this.#bundle(handle);
    const extras = this.#deps.extras(handle);
    if (extras === null) throw badArgument();
    const entries: { readonly id: string; readonly volume: Volume }[] = [];
    for (const entry of volumes as unknown[]) {
      const e = typeof entry === 'object' && entry !== null ? (entry as { key?: unknown; volume?: unknown }) : null;
      if (e === null || typeof e.key !== 'string' || e.key.length > MASK_PAINT_KEY_MAX) throw badArgument();
      checkedVolumeKey(e.volume, extras.export.occlusion);
      entries.push({ id: e.key, volume: e.volume as Volume });
    }
    if (this.#deps.exportBusy()) throw new IvionError('aborted');
    this.#cancelCloud();
    if (entries.length === 0) return { paints: [], invalid: [] };
    const host = this.#hostFor(bundle);
    const run: CloudRun = { call: null, cancelled: false };
    this.#cloud = run;
    let value: CloudPreviewValue;
    try {
      const call = host.cloudPreview({ volumes: entries });
      run.call = call;
      value = await call.promise;
    } catch (error) {
      throw toServiceError(error);
    } finally {
      if (this.#cloud === run) this.#cloud = null;
    }
    if (run.cancelled || this.#host !== host || this.#deps.current() !== bundle) throw new IvionError('aborted');
    return { paints: value.paints.map(cloudPaintOf), invalid: value.invalid };
  }

  /** パノラマのプレビューの頼みを取り消し、覚えを捨てる(§73.14.1)。 */
  async previewClear(handle: number): Promise<null> {
    this.#bundle(handle);
    this.#cancelPreview();
    this.#remembered = null;
    return null;
  }

  /** ViewerService が読む(§73.14.2・§73.14.5)。今覚えているプレビューが、この handle・地点のものなら返す。ほか(IVION のサイトを含む)は null。 */
  panoPatches(handle: number, imageId: number): readonly ViewPanoPatch[] | null {
    const r = this.#remembered;
    if (r === null || r.bundle.handle !== handle || r.imageId !== imageId || this.#deps.current() !== r.bundle) return null;
    return r.patches;
  }

  /** あきらめた(stopped)か道具の無かった(unavailable)ヘルパーを、次の頼みで起こし直せるようにする(§73.12.5)。ホストが無い・どちらでもなければ何もしない。 */
  async retry(handle: number): Promise<null> {
    const bundle = this.#bundle(handle);
    if (this.#hostBundle === bundle) this.#host?.retry();
    return null;
  }

  /** bundle を閉じた・替えた(§73.12.6)。数え上げを取り消し、ヘルパーを止め、台帳を捨てる。止まるまで待つ(前に止めたものも)。 */
  async bundleClosed(): Promise<void> {
    this.#cancelCount();
    this.#cancelPreview();
    this.#cancelOverlay();
    this.#cancelCloud();
    this.#overlayLevels = null;
    this.#remembered = null;
    const host = this.#host;
    this.#host = null;
    this.#hostBundle = null;
    this.#setState('idle');
    if (host !== null) this.#down = Promise.all([this.#down, host.shutdown().catch(() => undefined)]).then(() => undefined);
    await this.#down;
  }

  /** 試験の口: 今のヘルパーの状態と pid(§73.12.6)。 */
  probe(): { readonly state: MaskServiceState; readonly pid: number | null } {
    return { state: this.#state, pid: this.#host?.pid ?? null };
  }

  /** 試験の口: 今のヘルパーを SIGKILL する(落ちたものとして数える)。動いていなければ偽。 */
  kill(): boolean {
    return this.#host?.kill() ?? false;
  }

  /** 開いている bundle。無ければ unsupported、handle が違えば invalidArgument(MaskBackend と同じ)。 */
  #bundle(handle: number): MaskBundle {
    const bundle = this.#deps.current();
    if (bundle === null) throw new IvionError('unsupported');
    if (bundle.handle !== handle) throw badArgument();
    return bundle;
  }

  /** 今の bundle のホスト。無ければ作る。前の bundle のホストが残っていれば止める(bundleClosed を経ずに替わったとき)。 */
  #hostFor(bundle: MaskBundle): MaskServiceHost {
    if (this.#host !== null && this.#hostBundle === bundle) return this.#host;
    const old = this.#host;
    if (old !== null) this.#down = Promise.all([this.#down, old.shutdown().catch(() => undefined)]).then(() => undefined);
    let host: MaskServiceHost | null = null;
    // 聞き手はこのホストが今のものの間だけ働く(止めた後・替えた後の知らせを捨てる)。
    host = this.#deps.createHost(bundle, {
      onState: (state) => {
        if (host !== null && this.#host === host) this.#setState(state);
      },
      onCounted: (call, statuses) => {
        if (host !== null && this.#host === host) this.#counted(host, call, statuses);
      },
    });
    this.#host = host;
    this.#hostBundle = bundle;
    this.#setState(host.state);
    return host;
  }

  /** 地点 1 つぶんの数え上げを、今の頼みの id ごとの行にして送る。 */
  #counted(host: MaskServiceHost, call: number, statuses: readonly MaskHostCounted[]): void {
    const run = this.#count;
    if (run === null || run.host !== host || run.call?.id !== call) return;
    const rows: MaskCountRow[] = [];
    for (const s of statuses) {
      for (const id of run.ids.get(s.key) ?? []) rows.push({ id, done: s.status.done, total: s.status.total, found: s.hit === null ? [] : [s.hit], unreadable: s.unreadable ? 1 : 0 });
    }
    if (rows.length > 0) this.#send({ kind: 'count', request: run.request, full: false, rows });
  }

  #cancelCount(): void {
    const run = this.#count;
    this.#count = null;
    run?.call?.cancel();
  }

  #cancelPreview(): void {
    const run = this.#preview;
    this.#preview = null;
    if (run === null) return;
    run.cancelled = true;
    run.call?.cancel();
  }

  #cancelOverlay(): void {
    const run = this.#overlay;
    this.#overlay = null;
    if (run === null) return;
    run.cancelled = true;
    run.call?.cancel();
  }

  #cancelCloud(): void {
    const run = this.#cloud;
    this.#cloud = null;
    if (run === null) return;
    run.cancelled = true;
    run.call?.cancel();
  }

  #setState(state: MaskServiceState): void {
    if (this.#state === state) return;
    this.#state = state;
    this.#send({ kind: 'state', state });
  }

  #send(event: MaskServiceEvent): void {
    try {
      this.#deps.send(event);
    } catch {
      // 送れない(ウィンドウが無い)ときも数え上げは続ける。
    }
  }
}

/** ヘルパーの受け口(§73.12.5・§73.14.1・§73.15.1・§73.16.1)。handle の形だけをここで見て、ほかは MaskServiceBackend が見る。 */
export function registerMaskServiceIpc(
  ipcMain: Pick<IpcMain, 'handle'>,
  getApp: () => WebContents | null,
  handlers: Pick<MaskServiceBackend, 'count' | 'countCancel' | 'retry' | 'preview' | 'previewClear' | 'overlay' | 'cloudPreview'>,
  record?: (entry: IpcRecord) => void,
): void {
  const handle = createRegistrar(ipcMain, getApp, record);
  const h = (v: unknown): number => {
    if (!isIntId(v)) throw badArgument();
    return v;
  };
  handle(CHANNELS.maskCount, (v, request, volumes) => handlers.count(h(v), request, volumes));
  handle(CHANNELS.maskCountCancel, () => handlers.countCancel());
  handle(CHANNELS.maskServiceRetry, (v) => handlers.retry(h(v)));
  handle(CHANNELS.maskPreview, (v, imageId, volumes, masks2d) => handlers.preview(h(v), imageId, volumes, masks2d));
  handle(CHANNELS.maskPreviewClear, (v) => handlers.previewClear(h(v)));
  handle(CHANNELS.maskOverlay, (v, imageId, volumes, coarse) => handlers.overlay(h(v), imageId, volumes, coarse));
  handle(CHANNELS.maskCloudPreview, (v, volumes) => handlers.cloudPreview(h(v), volumes));
}
