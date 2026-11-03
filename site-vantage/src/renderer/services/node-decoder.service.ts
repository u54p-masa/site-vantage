// 階層の解析と Morton の復号の worker プール(詳細設計 §4.1)。min(4, max(1, hardwareConcurrency − 2)) 本。
// 取り消された要求は worker へ渡る前に捨て(§5.7)、応答を受けた時点でも確かめる。閉じたら待ち行列を空にする。
import { err, ok, type Result } from '../../shared/result.ts';
import type { DecodedNode, NodeDecodeInput, WorkerGeneration, WorkerRequest, WorkerResponse, WorkerTask } from '../view/node-decode.ts';
import type { HierarchyChunk } from '../../shared/potree-hierarchy.ts';

export type DecoderWorker = Pick<Worker, 'postMessage' | 'addEventListener' | 'terminate'>;

export function decoderPoolSize(hardwareConcurrency: number): number {
  return Math.min(4, Math.max(1, hardwareConcurrency - 2));
}

/** 転送するバッファ(同じバッファを 2 回挙げると DataCloneError になるので重複を除く)。 */
export function transferList(parts: readonly (Uint8Array | null)[]): ArrayBuffer[] {
  const buffers = new Set<ArrayBuffer>();
  for (const part of parts) if (part !== null) buffers.add(part.buffer as ArrayBuffer);
  return [...buffers];
}

interface Job {
  readonly task: WorkerTask;
  readonly transfer: ArrayBuffer[];
  readonly signal: AbortSignal;
  readonly resolve: (result: Result<unknown>) => void;
  /** worker へ渡した時点で呼ぶ。 */
  readonly onStart: (() => void) | undefined;
}

interface Slot {
  worker: DecoderWorker;
  job: Job | null;
  jobId: number;
}

export class NodeDecoderService {
  readonly #create: () => DecoderWorker;
  readonly #size: number;
  readonly #slots: Slot[] = [];
  readonly #queue: Job[] = [];
  #nextId = 1;
  #generation = 0;

  constructor(create: () => DecoderWorker, size: number) {
    this.#create = create;
    this.#size = size;
  }

  decode(input: NodeDecodeInput, signal: AbortSignal, onStart?: () => void): Promise<Result<DecodedNode>> {
    return this.#run({ type: 'decode', input }, transferList([input.bytes, input.mask]), signal, onStart) as Promise<Result<DecodedNode>>;
  }

  parseHierarchy(bytes: Uint8Array, rootName: string, visibility: boolean, signal: AbortSignal): Promise<Result<HierarchyChunk>> {
    return this.#run({ type: 'hierarchy', bytes, rootName, visibility }, transferList([bytes]), signal) as Promise<Result<HierarchyChunk>>;
  }

  #run(task: WorkerTask, transfer: ArrayBuffer[], signal: AbortSignal, onStart?: () => void): Promise<Result<unknown>> {
    if (signal.aborted) return Promise.resolve(err('aborted'));
    return new Promise((resolve) => {
      this.#queue.push({ task, transfer, signal, resolve, onStart });
      this.#pump();
    });
  }

  #freeSlot(): Slot | null {
    const free = this.#slots.find((s) => s.job === null);
    if (free !== undefined) return free;
    if (this.#slots.length >= this.#size) return null;
    const slot: Slot = { worker: this.#create(), job: null, jobId: 0 };
    this.#listen(slot);
    this.#tellGeneration(slot.worker);
    this.#slots.push(slot);
    return slot;
  }

  #listen(slot: Slot): void {
    slot.worker.addEventListener('message', (event) => {
      const response = (event as MessageEvent<WorkerResponse>).data;
      if (slot.job === null || response.id !== slot.jobId) return;
      const job = slot.job;
      slot.job = null;
      if (job.signal.aborted || (!response.ok && response.stale === true)) job.resolve(err('aborted'));
      else job.resolve(response.ok ? ok(response.value) : err('invalid'));
      this.#pump();
    });
    slot.worker.addEventListener('error', () => {
      // worker が落ちたら作り直す(抱えていた要求は読めなかったものとして返す)。
      const job = slot.job;
      slot.job = null;
      slot.worker.terminate();
      slot.worker = this.#create();
      this.#listen(slot);
      this.#tellGeneration(slot.worker);
      job?.resolve(err('invalid'));
      this.#pump();
    });
  }

  #pump(): void {
    while (this.#queue.length > 0) {
      const head = this.#queue[0]!;
      if (head.signal.aborted) {
        this.#queue.shift();
        head.resolve(err('aborted'));
        continue;
      }
      const slot = this.#freeSlot();
      if (slot === null) return;
      this.#queue.shift();
      slot.job = head;
      slot.jobId = this.#nextId++;
      const request: WorkerRequest = { id: slot.jobId, generation: this.#generation, task: head.task };
      slot.worker.postMessage(request, head.transfer);
      head.onStart?.();
    }
  }

  #tellGeneration(worker: DecoderWorker): void {
    const message: WorkerGeneration = { setGeneration: this.#generation };
    worker.postMessage(message);
  }

  /** サイトの世代を進めて待ち行列を空にする(サイトを閉じたとき)。worker は古い要求の処理を始めない。 */
  clearQueue(): void {
    this.#generation++;
    for (const s of this.#slots) this.#tellGeneration(s.worker);
    for (const j of this.#queue.splice(0)) j.resolve(err('aborted'));
  }

  dispose(): void {
    for (const s of this.#slots) {
      s.worker.terminate();
      s.job?.resolve(err('aborted'));
    }
    this.#slots.length = 0;
    this.clearQueue();
  }
}
