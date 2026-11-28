// mask-service の worker の中身(詳細設計 §3.5.2・§4.11.1)。口の抽象を受け worker_threads に依存しない(単体試験は主スレッドでつなぐ)。
// bundle を読み取り専用に開き、地点ごとに PanoramaMaskSession を作って重ね表示・プレビュー・出力先の検査・数え上げを行う。
// 急ぐ worker は今の地点のセッション 1 つと見えの段の結果の控えを、後回しの worker は最近の 16 地点のセッションを持つ(詳細設計 §2.12)。
import {
  Bundle,
  BundleEditorError,
  checkExportOutput,
  collectCloudPreview,
  ERROR_CODES,
  PanoramaMaskSession,
  type OverlayRect,
} from '@bundle-editor/core';
import {
  normalizeMask2d,
  normalizeVolume,
  resolveExportSettings,
  type CheckOutputArgs,
  type CheckOutputValue,
  type CloudPreviewArgs,
  type CloudPreviewPaintLine,
  type CloudPreviewValue,
  type CountArgs,
  type ExportSettings,
  type OverlayArgs,
  type OverlayValue,
  type PlannedMask2d,
  type PlannedVolume,
  type PreviewArgs,
  type PreviewValue,
  type ProjectExport,
  type ServiceError,
  type ServicePano,
  type ServiceResponse,
  type Volume,
  type VolumePaint,
} from '@bundle-editor/core/geometry';

/** worker の役目(急ぐ: overlay・preview・cloudPreview・checkOutput、後回し: count)。 */
export type WorkerRole = 'urgent' | 'deferred';

/** worker を起こすときに渡す値(worker_threads の workerData)。 */
export interface WorkerInit {
  readonly bundlePath: string;
  readonly role: WorkerRole;
}

export type ServiceOp = 'overlay' | 'preview' | 'cloudPreview' | 'checkOutput' | 'count';

/** 主スレッド → worker。 */
export type ToWorker =
  | { readonly t: 'run'; readonly id: number; readonly op: ServiceOp; readonly args: unknown }
  | { readonly t: 'cancel'; readonly id: number }
  | { readonly t: 'stop' };

/** worker → 主スレッド。res と counted は行の形のまま標準出力へ写す。 */
export type FromWorker =
  | { readonly t: 'opened' }
  | { readonly t: 'openFailed'; readonly error: ServiceError }
  | { readonly t: 'stopped' }
  | Extract<ServiceResponse, { readonly t: 'res' } | { readonly t: 'counted' }>;

/** worker の口の抽象(worker_threads の parentPort か、試験の主スレッドの受け手)。 */
export interface WorkerPort {
  postMessage(message: FromWorker): void;
  onMessage(listener: (message: ToWorker) => void): void;
}

/** 後回しの worker が持つ地点のセッションの数(詳細設計 §2.12)。 */
export const DEFERRED_SESSION_LIMIT = 16;

/** 例外を行の error の形にする。BundleEditorError でない例外は INTERNAL。 */
export function serviceErrorOf(error: unknown): ServiceError {
  if (error instanceof BundleEditorError) return { code: error.code, params: error.params };
  return { code: ERROR_CODES.INTERNAL, params: { message: error instanceof Error ? error.message : String(error) } };
}

const aborted = (): BundleEditorError => new BundleEditorError(ERROR_CODES.ABORTED, {});
const toBase64 = (bytes: Uint8Array): string => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
const panoKeyOf = (pano: ServicePano): string => `${pano.dataset}/${pano.index}`;
const occlusionOf = (occlusion: ProjectExport['occlusion']): ExportSettings['occlusion'] =>
  resolveExportSettings(occlusion === undefined ? {} : { occlusion }).occlusion;

/** 塗り方を行の形にする(切り取りの null は集計の対象に来ないので出さない)。表の配列はバイト列のまま base64 にする。 */
export function cloudPaintLine(id: string, paint: VolumePaint): CloudPreviewPaintLine[] {
  if (paint === null) return [];
  if (paint.kind === 'color') return [{ id, kind: 'color', rgb: [paint.rgb[0], paint.rgb[1], paint.rgb[2]] }];
  const { table } = paint;
  return [{ id, kind: 'voxel', grid: paint.grid, capacity: table.capacity, keys: toBase64(new Uint8Array(table.keys.buffer, table.keys.byteOffset, table.keys.byteLength)), colors: toBase64(new Uint8Array(table.colors.buffer, table.colors.byteOffset, table.colors.byteLength)) }];
}

/** 正規化できたボリューム(id を差し替える)と、できなかったものの id。 */
function normalizeAll(volumes: readonly { readonly id: string; readonly volume: Volume }[]): { planned: PlannedVolume[]; invalid: string[] } {
  const planned: PlannedVolume[] = [];
  const invalid: string[] = [];
  for (const v of volumes) {
    try {
      planned.push({ ...normalizeVolume(v.volume), id: v.id });
    } catch {
      invalid.push(v.id);
    }
  }
  return { planned, invalid };
}

/** 急ぐ worker の今の地点のセッションと、区分の控え(鍵|段|粗いか → 矩形)。 */
interface UrgentSession {
  readonly key: string;
  readonly session: PanoramaMaskSession;
  readonly rects: Map<string, readonly OverlayRect[]>;
  readonly sizes: Map<number, { readonly width: number; readonly height: number }>;
}

export class MaskServiceWorker {
  readonly #port: WorkerPort;
  readonly #opened: Promise<Bundle | null>;
  /** 走っている要求の中断の口。 */
  readonly #running = new Map<number, AbortController>();
  #urgent: UrgentSession | null = null;
  /** 後回しの worker の地点のセッション(挿入の順 = 使った順)。 */
  readonly #deferred = new Map<string, Promise<PanoramaMaskSession>>();

  constructor(port: WorkerPort, init: WorkerInit) {
    this.#port = port;
    this.#opened = Bundle.open(init.bundlePath).then(
      (bundle) => {
        port.postMessage({ t: 'opened' });
        return bundle;
      },
      (error: unknown) => {
        port.postMessage({ t: 'openFailed', error: serviceErrorOf(error) });
        return null;
      },
    );
    port.onMessage((message) => this.#handle(message));
  }

  #handle(message: ToWorker): void {
    if (message.t === 'cancel') {
      this.#running.get(message.id)?.abort();
      return;
    }
    if (message.t === 'stop') {
      void this.#stop();
      return;
    }
    const controller = new AbortController();
    this.#running.set(message.id, controller);
    void this.#run(message.id, message.op, message.args, controller.signal).then(
      (value) => this.#respond({ t: 'res', id: message.id, ok: true, value }),
      (error: unknown) => this.#respond({ t: 'res', id: message.id, ok: false, error: serviceErrorOf(error) }),
    );
  }

  #respond(message: Extract<FromWorker, { t: 'res' }>): void {
    this.#running.delete(message.id);
    this.#port.postMessage(message);
  }

  async #stop(): Promise<void> {
    for (const controller of this.#running.values()) controller.abort();
    const bundle = await this.#opened;
    await bundle?.close();
    this.#port.postMessage({ t: 'stopped' });
  }

  async #run(id: number, op: ServiceOp, args: unknown, signal: AbortSignal): Promise<OverlayValue | PreviewValue | CloudPreviewValue | CheckOutputValue | null> {
    const bundle = await this.#opened;
    if (bundle === null) throw new BundleEditorError(ERROR_CODES.INTERNAL, { message: 'bundle を開けていない' });
    switch (op) {
      case 'overlay':
        return this.#overlay(bundle, args as OverlayArgs);
      case 'preview':
        return this.#preview(bundle, args as PreviewArgs, signal);
      case 'cloudPreview':
        return this.#cloudPreview(bundle, args as CloudPreviewArgs, signal);
      case 'checkOutput':
        return checkExportOutput(args as CheckOutputArgs);
      case 'count':
        await this.#count(bundle, id, args as CountArgs, signal);
        return null;
      default:
        throw new BundleEditorError(ERROR_CODES.INTERNAL, { message: `知らない op: ${String(op)}` });
    }
  }

  /** 地点の nvr を開いてセッションを作る(失敗は書き出しと同じコード)。 */
  async #openSession(bundle: Bundle, pano: ServicePano): Promise<PanoramaMaskSession> {
    const ds = bundle.datasets.find((d) => d.folder === pano.dataset);
    const panorama = ds?.panoramas.find((p) => p.index === pano.index);
    if (ds === undefined || panorama === undefined) {
      throw new BundleEditorError(ERROR_CODES.INTERNAL, { message: `知らない地点: ${panoKeyOf(pano)}` });
    }
    if (panorama.nvrEntry === null) {
      throw new BundleEditorError(ERROR_CODES.STRUCTURE_MISSING, { path: bundle.path, missing: `${ds.folder}/pano/${panorama.name}.nvr` });
    }
    const raw: string = ds.panoramaFormat;
    const format = raw === 'equirect' || raw === 'cubemap' ? raw : null;
    if (format === null) {
      throw new BundleEditorError(ERROR_CODES.NVR_TYPE, { entry: panorama.nvrEntry.name, format: String(ds.panoramaFormat), count: -1 });
    }
    const bytes = await bundle.reader.readBuffer(panorama.nvrEntry);
    return PanoramaMaskSession.open(bytes, format, panorama.nvrEntry.name, {
      sitePosition: panorama.sitePosition,
      siteQuaternion: panorama.siteQuaternion,
    });
  }

  /** 急ぐ worker の今の地点(替われば控えごと捨てる)。 */
  async #urgentSession(bundle: Bundle, pano: ServicePano): Promise<UrgentSession> {
    const key = panoKeyOf(pano);
    if (this.#urgent?.key === key) return this.#urgent;
    this.#urgent = null;
    const session = await this.#openSession(bundle, pano);
    this.#urgent = { key, session, rects: new Map(), sizes: new Map() };
    return this.#urgent;
  }

  /** 後回しの worker の地点(最近の 16 地点を持つ。開けなかった地点は持たない)。 */
  #deferredSession(bundle: Bundle, pano: ServicePano): Promise<PanoramaMaskSession> {
    const key = panoKeyOf(pano);
    const held = this.#deferred.get(key);
    if (held !== undefined) {
      this.#deferred.delete(key);
      this.#deferred.set(key, held);
      return held;
    }
    const opening = this.#openSession(bundle, pano);
    this.#deferred.set(key, opening);
    opening.catch(() => {
      if (this.#deferred.get(key) === opening) this.#deferred.delete(key);
    });
    while (this.#deferred.size > DEFERRED_SESSION_LIMIT) this.#deferred.delete(this.#deferred.keys().next().value as string);
    return opening;
  }

  /**
   * 重ね表示: 正規化と隠れの設定の解決をしてから、鍵・段・粗いかで控えていないボリュームだけを session.overlay に通す(詳細設計 §2.12)。
   * 鍵は形と解決した隠れの設定を含むので、同じ鍵なら見えの段の結果も区分も同じになる。
   */
  async #overlay(bundle: Bundle, args: OverlayArgs): Promise<OverlayValue> {
    const urgent = await this.#urgentSession(bundle, args.pano);
    const occlusion = occlusionOf(args.occlusion);
    const keyOf = new Map(args.volumes.map((v) => [v.id, v.key]));
    const { planned, invalid } = normalizeAll(args.volumes);
    const cacheKey = (id: string): string => `${keyOf.get(id) as string}|${args.level}|${args.coarse ? 1 : 0}`;
    const missing = planned.filter((v) => !urgent.rects.has(cacheKey(v.id)));
    if (missing.length > 0 || !urgent.sizes.has(args.level)) {
      const result = await urgent.session.overlay(missing, occlusion, { level: args.level, coarse: args.coarse });
      urgent.sizes.set(args.level, { width: result.width, height: result.height });
      for (const v of result.volumes) urgent.rects.set(cacheKey(v.id), v.rects);
    }
    const size = urgent.sizes.get(args.level) as { width: number; height: number };
    return {
      format: urgent.session.format,
      width: size.width,
      height: size.height,
      volumes: planned.map((v) => ({
        id: v.id,
        rects: (urgent.rects.get(cacheKey(v.id)) ?? []).map((r) => ({ face: r.face, x: r.x, y: r.y, width: r.width, height: r.height, classes: toBase64(r.classes) })),
      })),
      invalid,
    };
  }

  /** プレビュー: 最上段の変わったタイル(正規化できないボリューム・2D マスクは除く。書き出しでは誤りになるもの)。 */
  async #preview(bundle: Bundle, args: PreviewArgs, signal: AbortSignal): Promise<PreviewValue> {
    const { session } = await this.#urgentSession(bundle, args.pano);
    const { planned } = normalizeAll(args.volumes);
    const masks2d: PlannedMask2d[] = [];
    for (const mask of args.masks2d) {
      try {
        masks2d.push(normalizeMask2d(mask));
      } catch {
        // 極を囲む・自己交差の 2D マスクは描かない(書き出しでは MASK2D_* の誤り)。
      }
    }
    const tiles = await session.preview(planned, masks2d, resolveExportSettings(args.export), { signal });
    return { tiles: tiles.map((tile) => ({ index: tile.index, mime: tile.mime, data: toBase64(tile.data) })) };
  }

  /**
   * 点群のプレビューの塗り方(詳細設計 §4.51): 正規化できないボリュームを除いて core の collectCloudPreview に通し、ボクセルの色の表は
   * keys・colors のバイト列を base64 にして返す。中断は core が区切りごとに見て ABORTED で止まる。
   */
  async #cloudPreview(bundle: Bundle, args: CloudPreviewArgs, signal: AbortSignal): Promise<CloudPreviewValue> {
    const { invalid } = normalizeAll(args.volumes);
    const bad = new Set(invalid);
    const volumes = args.volumes.filter((v) => !bad.has(v.id)).map((v) => ({ ...v.volume, id: v.id }));
    const paints = await collectCloudPreview(bundle, volumes, { signal });
    return { paints: paints.flatMap((p) => cloudPaintLine(p.id, p.paint)), invalid };
  }

  /** 数え上げ: item ごとに当たった鍵の counted を出す。読めない地点は error の counted で続ける。中断は地点の区切りで見る。 */
  async #count(bundle: Bundle, id: number, args: CountArgs, signal: AbortSignal): Promise<void> {
    const occlusion = occlusionOf(args.occlusion);
    const { planned } = normalizeAll(args.volumes.map((v) => ({ id: v.key, volume: v.volume })));
    const byKey = new Map(planned.map((v) => [v.id, v]));
    for (const item of args.items) {
      if (signal.aborted) throw aborted();
      let session: PanoramaMaskSession;
      try {
        session = await this.#deferredSession(bundle, item.pano);
      } catch (error) {
        this.#port.postMessage({ t: 'counted', id, pano: item.pano, error: serviceErrorOf(error) });
        continue;
      }
      const volumes = item.keys.flatMap((key) => {
        const v = byKey.get(key);
        return v === undefined ? [] : [v];
      });
      let hits: { readonly volumes: readonly string[]; readonly examinedTiles: number };
      try {
        hits = await session.hits(volumes, occlusion);
      } catch (error) {
        this.#port.postMessage({ t: 'counted', id, pano: item.pano, error: serviceErrorOf(error) });
        continue;
      }
      this.#port.postMessage({ t: 'counted', id, pano: item.pano, hits: [...hits.volumes], examinedTiles: hits.examinedTiles });
    }
    if (signal.aborted) throw aborted();
  }
}
