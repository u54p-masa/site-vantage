// AiService の単体試験の共通(詳細設計 §15.11)。推論の口は偽の FakeProvider、パノラマの worker は偽の PanoWorkerPort、
// サイトは PinSource の使う口だけの偽、導入の管理は LocalAdmin の口だけの偽にする。子プロセスと HTTP を起こさない。
// worker の merge は実物の handlePanoMessage(face-merge.ts)で行い、faces は .nvr を読まずに決めた面の画像を返す。
import { vi } from 'vitest';
import { AiService, type AiServiceDeps, type PanoWorkerPort } from '../../../src/main/ai/ai-service.ts';
import { createPanoWorkerState, handlePanoMessage, type PanoRequest, type PanoResponse } from '../../../src/main/ai/pano-protocol.ts';
import type { PanoSourcePort } from '../../../src/main/ai/pano-source.ts';
import type { CloudVersionSource } from '../../../src/main/ai/cloud-version.ts';
import type { AdminInfo, LocalAdmin } from '../../../src/main/ai/provider/inference-provider.ts';
import type { ByteSink, DataRef, FetchedRange } from '../../../src/main/site-session.ts';
import { DEFAULT_AI_LABEL_SETTINGS, type AiInstallProgress, type AiLabelSettings, type AiStatus } from '../../../src/shared/ai-api.ts';
import type { DatasetView } from '../../../src/shared/bridge-api.ts';
import { FACE_SIZE } from '../../../src/shared/pano-geometry.ts';
import { ok } from '../../../src/shared/result.ts';
import { FakeProvider, MASK_BYTES } from './fake-provider.ts';

export const SITE = 42;
export const DATASETS: DatasetView[] = [{ id: 1, label: 'A', streamable: true }];
export const NVR_BYTES = 64;
export const SCOPE = { instanceUrl: 'https://x.example', siteId: SITE };

/** 画像の一覧の 1 行(pano-source.ts の parseImageRow の形)。 */
export const imageRow = (id: number, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id,
  dataset_id: 1,
  storage_file_path: `${SITE}/p1/pano/${id}.nvr`,
  hidden: false,
  location: { x: id, y: 2, z: 3 },
  orientation: { x: 0, y: 0, z: 0, w: 1 },
  ...over,
});

/** 偽の PinSource(使う 4 つの口だけ)。fetchTo は hold で止められ、signal を控える。 */
export function fakeSource(images: readonly Record<string, unknown>[] = [imageRow(10), imageRow(11)]) {
  const signals: AbortSignal[] = [];
  const holds: (() => void)[] = [];
  const control = { holdFetch: false };
  const source: PanoSourcePort & CloudVersionSource = {
    datasetViews: () => DATASETS,
    readApi: async () => new TextEncoder().encode(JSON.stringify(images)),
    probe: async () => ({ size: NVR_BYTES, etag: null }),
    fetchTo: async (_d: number, _r: DataRef, _offset: number, length: number, sink: ByteSink, signal: AbortSignal): Promise<FetchedRange> => {
      signals.push(signal);
      if (control.holdFetch) await new Promise<void>((resolve) => holds.push(resolve));
      await sink.write(new Uint8Array(length).fill(1));
      return { length, sha256: 'x', etag: null, total: length };
    },
  };
  return { source, signals, holds, control };
}

/** 面 f の決まったマスク: 面の中央の f + 1 行の帯(1 ビットの格子)。 */
export function faceMask(face: number): Uint8Array {
  const mask = new Uint8Array(MASK_BYTES);
  const rowBytes = FACE_SIZE / 8;
  const top = FACE_SIZE / 2 - 20;
  for (let r = top; r < top + 4 * (face + 1); r++) mask.fill(0xff, r * rowBytes + 40, r * rowBytes + 60);
  return mask;
}

/** 偽のパノラマの worker。faces は決めた面 6 枚を返し(hold なら返さない)、merge は実物の処理に通す。 */
export class FakeWorker implements PanoWorkerPort {
  readonly posted: PanoRequest[] = [];
  terminated = false;
  holdFaces = false;
  readonly #listeners = new Map<string, ((value: unknown) => void)[]>();
  readonly #state = createPanoWorkerState(async () => {
    throw new Error('復号器は使わない');
  });

  postMessage(message: PanoRequest, _transfer: readonly ArrayBuffer[]): void {
    this.posted.push(message);
    if (message.type === 'faces') {
      if (this.holdFaces) return;
      const faces = Array.from({ length: 6 }, () => new Uint8Array(FACE_SIZE * FACE_SIZE * 3));
      queueMicrotask(() => this.emit('message', { type: 'faces', requestId: message.requestId, faces } satisfies PanoResponse));
      return;
    }
    void handlePanoMessage(this.#state, message, (reply) => this.emit('message', reply));
  }

  on(event: 'message' | 'error' | 'exit', listener: (value: unknown) => void): this {
    this.#listeners.set(event, [...(this.#listeners.get(event) ?? []), listener]);
    return this;
  }

  async terminate(): Promise<number> {
    this.terminated = true;
    return 0;
  }

  /** 試験から通知を起こす(遅れて返った faces など)。 */
  emit(event: 'message' | 'error' | 'exit', value: unknown): void {
    for (const l of this.#listeners.get(event) ?? []) l(value);
  }
}

/** 偽の LocalAdmin(口だけ。値は試験が書き換える)。 */
export class FakeAdmin implements LocalAdmin {
  value: AdminInfo = { installed: true, version: '1.0.0', tokenSaved: false, job: null, bundledVersion: null };
  readonly cleanup = vi.fn(async () => undefined);
  readonly install = vi.fn(async (_op: Parameters<LocalAdmin['install']>[0], _source?: Parameters<LocalAdmin['install']>[1]) => undefined);
  readonly consent = vi.fn(async (_ids: readonly string[], _agreed: boolean) => undefined);
  readonly cancelInstall = vi.fn(async () => undefined);
  readonly tokenSet = vi.fn(async (_token: string) => undefined);
  readonly tokenClear = vi.fn(async () => undefined);
  readonly #changed = new Set<() => void>();
  readonly #progress = new Set<(p: AiInstallProgress) => void>();

  info(): AdminInfo {
    return this.value;
  }
  onChanged(listener: () => void): () => void {
    this.#changed.add(listener);
    return () => void this.#changed.delete(listener);
  }
  onProgress(listener: (progress: AiInstallProgress) => void): () => void {
    this.#progress.add(listener);
    return () => void this.#progress.delete(listener);
  }
  /** 値を変えて onChanged へ知らせる。 */
  set(value: Partial<AdminInfo>): void {
    this.value = { ...this.value, ...value };
    for (const l of [...this.#changed]) l();
  }
  progress(p: AiInstallProgress): void {
    for (const l of [...this.#progress]) l(p);
  }
}

export interface ServiceOptions {
  readonly provider?: FakeProvider;
  readonly admin?: FakeAdmin | null;
  readonly settings?: Partial<AiLabelSettings>;
  readonly freeBytes?: number;
  readonly images?: readonly Record<string, unknown>[];
  readonly deps?: Partial<AiServiceDeps>;
}

/** AiService を偽の口で作り、サイト(取り回し番号 1)を開いた状態で返す。 */
export function makeService(options: ServiceOptions = {}) {
  const provider = options.provider ?? new FakeProvider();
  const admin = options.admin === undefined ? new FakeAdmin() : options.admin;
  const settings = { value: { ...DEFAULT_AI_LABEL_SETTINGS, ...options.settings } };
  const workers: FakeWorker[] = [];
  /** 次に作る worker の既定(holdFaces を立てると faces に返さない)。 */
  const workerDefaults = { holdFaces: false };
  const sent: { channel: string; payload: AiStatus | AiInstallProgress }[] = [];
  const labels = {
    list: vi.fn(async () => ok([])),
    load: vi.fn(async () => ok(new Uint8Array(1))),
    save: vi.fn(async () => ok({ id: 'L1' })),
    rename: vi.fn(async () => ok(undefined)),
    remove: vi.fn(async () => ok(undefined)),
    removeInstance: vi.fn(async () => ok(undefined)),
  };
  const cloudVersions = { compute: vi.fn(async (_scope: unknown, _source: unknown, ids: readonly number[]) => Object.fromEntries(ids.map((id) => [String(id), null]))) };
  const site = fakeSource(options.images);
  let uuid = 0;
  const service = new AiService({
    provider,
    admin,
    settings: () => settings.value,
    labels,
    cloudVersions,
    send: (channel, payload) => void sent.push({ channel, payload }),
    createWorker: () => {
      const w = new FakeWorker();
      w.holdFaces = workerDefaults.holdFaces;
      workers.push(w);
      return w;
    },
    freeDiskBytes: async () => options.freeBytes ?? 100 * 1024 ** 3,
    randomUUID: () => `00000000-0000-4000-8000-${String(++uuid).padStart(12, '0')}`,
    ...options.deps,
  });
  service.siteOpened({ handle: 1, scope: SCOPE, source: site.source });
  return { service, provider, admin, settings, workers, workerDefaults, sent, labels, cloudVersions, site };
}

export const segmentReq = (over: Partial<{ handle: number; imageId: number; method: 'word' | 'sentence'; text: string; threshold: number; requestId: number }> = {}) => ({
  handle: 1,
  imageId: 10,
  method: 'word' as const,
  text: 'chair',
  threshold: 0.5,
  requestId: 1,
  ...over,
});

export const prepareReq = (text: string, method: 'word' | 'sentence' = 'word', count = 10) => ({ handle: 1, method, text, count });

/** microtask と短い待ちを流す。 */
export async function flushAll(): Promise<void> {
  for (let i = 0; i < 20; i++) await new Promise<void>((r) => setImmediate(r));
}
