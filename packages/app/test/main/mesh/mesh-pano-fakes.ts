// メッシュ化のパノラマの準備の試験の偽物(詳細設計 §17.11)。推論の口は InferenceProvider の型から使う口だけを Pick で導き、
// パノラマの worker thread は ai-service.ts の PanoWorkerPort の形だけを持つ。.nvr の取得は fetchNvr の型の関数で差し込む。
import type { PanoWorkerPort } from '../../../src/main/ai/ai-service.ts';
import type { PanoRequest, PanoResponse } from '../../../src/main/ai/pano-protocol.ts';
import type { fetchNvr } from '../../../src/main/ai/pano-source.ts';
import type { PanoImage } from '../../../src/main/ai/pano-source.ts';
import type { InferenceProvider, JobEvent, JobRequest, JobResult } from '../../../src/main/ai/provider/inference-provider.ts';
import type { MeshPanoProvider } from '../../../src/main/mesh/mesh-pano.ts';
import { err, ok } from '../../../src/shared/result.ts';

export const GRID_PIXELS = 2048 * 1024;
export const EQ_MASK_BYTES = (4096 * 2048) / 8;

export const image = (imageId: number, quaternion: PanoImage['quaternion'] = [1, 0, 0, 0]): PanoImage => ({
  imageId,
  datasetId: 1,
  storagePath: `p/${imageId}.nvr`,
  position: [0, 0, 1.5],
  quaternion,
  hidden: false,
  floorZ: null,
});

/** 投入の筋書き。返した結果で終わる。 */
export type Script = (request: JobRequest, index: number) => JobResult;

/** 偽の推論の口。in flight は submit から result までの数。 */
export class FakeMeshProvider implements MeshPanoProvider {
  readonly submitted: JobRequest[] = [];
  readonly cancelled: string[] = [];
  inFlight = 0;
  maxInFlight = 0;
  readonly #listeners = new Set<(e: JobEvent) => void>();
  readonly #results = new Map<string, JobResult>();
  #n = 0;
  script: Script;
  /** 真なら投入のジョブを終わらせない(取り消しの試験)。 */
  hold = false;

  constructor(script: Script) {
    this.script = script;
  }

  submit: InferenceProvider['submit'] = async (request) => {
    const jobId = `job-${++this.#n}`;
    this.submitted.push(request);
    this.inFlight++;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    const result = this.script(request, this.submitted.length - 1);
    this.#results.set(jobId, result);
    if (!this.hold) {
      queueMicrotask(() => {
        for (const l of [...this.#listeners]) l({ jobId, state: result.ok ? 'done' : 'failed', done: 1, total: 1 });
      });
    }
    return { jobId };
  };

  onJob: InferenceProvider['onJob'] = (listener) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  cancel: InferenceProvider['cancel'] = async (jobId) => {
    this.cancelled.push(jobId);
    this.inFlight = Math.max(0, this.inFlight - 1);
  };

  result: InferenceProvider['result'] = async (jobId) => {
    this.inFlight--;
    return this.#results.get(jobId) ?? { ok: false, failure: 'unavailable' };
  };
}

export const segmentOk = (request: JobRequest, status: 'ok' | 'timeout' = 'ok'): JobResult => {
  if (request.kind !== 'segment') throw new Error('segment only');
  return {
    ok: true,
    kind: 'segment',
    value: {
      faces: request.payload.faces.map((f) => ({ face: f.face, status, objects: status === 'ok' ? [{ score: 0.9, mask: new Uint8Array(127_008) }] : [], boxesInvalid: 0, boxesOverLimit: 0 })),
      tier: request.tier,
      precision: 'bf16',
      models: [],
    },
  };
};

export const depthResult = (status: 'ok' | 'badFormat' | 'timeout' | 'modelFailed', fill = 2): JobResult => ({
  ok: true,
  kind: 'panoDepth',
  value: { status, depth: status === 'ok' ? new Float32Array(GRID_PIXELS).fill(fill) : null, model: 'dap', precision: 'fp16' },
});

export const scriptOf = (over: { segment?: (r: JobRequest, i: number) => JobResult; depth?: (r: JobRequest, i: number) => JobResult } = {}): Script => (r, i) => {
  if (r.kind === 'segment') return (over.segment ?? ((x) => segmentOk(x)))(r, i);
  if (r.kind === 'panoDepth') return (over.depth ?? (() => depthResult('ok')))(r, i);
  return { ok: false, failure: 'unavailable' };
};

/** 偽の worker thread の筋書き(meshGrid の返し方)。 */
export type WorkerMode = 'ok' | 'panoCorrupt' | 'responseShape' | 'error' | 'exit' | 'silent';

/** 偽のパノラマの worker thread。受けた要求を記録し、筋書きで返す。 */
export class FakePanoWorker implements PanoWorkerPort {
  readonly received: PanoRequest[] = [];
  readonly #listeners: Record<string, ((v: unknown) => void)[]> = { message: [], error: [], exit: [] };
  terminated = false;
  readonly mode: () => WorkerMode;
  /** meshDepth の返す格子(既定は受けた奥行きをそのまま)。 */
  readonly depthOut: ((d: Float32Array) => Float32Array) | undefined;
  constructor(mode: () => WorkerMode, depthOut?: (d: Float32Array) => Float32Array) {
    this.mode = mode;
    this.depthOut = depthOut;
  }

  postMessage(message: PanoRequest): void {
    this.received.push(message);
    if (message.type === 'cancel') return;
    const reply = (r: PanoResponse): void => queueMicrotask(() => this.#emit('message', r));
    const { requestId } = message;
    if (message.type === 'meshGrid') {
      const mode = this.mode();
      if (mode === 'silent') return;
      if (mode === 'error' || mode === 'exit') {
        queueMicrotask(() => this.#emit(mode, mode === 'error' ? new Error('x') : 1));
        return;
      }
      if (mode !== 'ok') {
        reply({ type: 'failure', requestId, reason: mode });
        return;
      }
      reply({
        type: 'meshGrid',
        requestId,
        photo: new Uint8Array([0xff, 0xd8, message.nvr[0] ?? 0, 0xff, 0xd9]),
        faces: message.mask ? Array.from({ length: 6 }, () => new Uint8Array(1008 * 1008 * 3)) : null,
        color: message.holes ? new Uint8Array(GRID_PIXELS * 3).fill(7) : null,
        rgb: message.holes ? new Uint8Array(GRID_PIXELS * 3).fill(9) : null,
        tile: null,
      });
      return;
    }
    if (message.type === 'merge') {
      reply({ type: 'merged', requestId, union: new Uint8Array(EQ_MASK_BYTES), edge: new Uint8Array(EQ_MASK_BYTES), objects: 0 });
      return;
    }
    if (message.type === 'meshDepth') {
      reply({ type: 'meshDepth', requestId, depth: this.depthOut?.(message.depth) ?? message.depth.slice() });
      return;
    }
  }

  on(event: 'message' | 'error' | 'exit', listener: (value: unknown) => void): unknown {
    this.#listeners[event]!.push(listener);
    return this;
  }

  async terminate(): Promise<number> {
    this.terminated = true;
    return 0;
  }

  #emit(event: string, value: unknown): void {
    for (const l of this.#listeners[event] ?? []) l(value);
  }
}

/** 偽の .nvr の取得。calls に順を残す。 */
export function fakeFetch(calls: string[], outcome: (imageId: number) => 'ok' | 'network' | 'notFound' | 'corrupt' | 'hang' = () => 'ok'): typeof fetchNvr {
  return async (_source, img, signal) => {
    const id = (img as PanoImage).imageId;
    calls.push(`fetch:${id}`);
    const o = outcome(id);
    if (o === 'hang') {
      await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()));
      return err('aborted');
    }
    if (o === 'network') return err('skipped', { reason: 'panoNetwork' });
    if (o === 'notFound') return err('skipped', { reason: 'panoNotFound' });
    if (o === 'corrupt') return err('skipped', { reason: 'panoCorrupt' });
    return ok(new Uint8Array([id, 1, 2, 3]));
  };
}
