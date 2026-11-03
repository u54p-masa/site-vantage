// AiRun の試験の偽(偽の bridge・ラベルの worker・点の読み取り。test-unit/ai-label-ipc.yml の共通の注記)。
// 偽は実物の型から導出する(AiRunBridge・LabelWorkerPort・AiRunReaderDeps)。呼ばれた順を log に控える。
import { vi } from 'vitest';
import type { AiPrepareRequest, AiSegmentRequest, AiSegmented, AiStatus, CloudVersion, LabelSaveRequest } from '../../../src/shared/ai-api.ts';
import type { LabelZip } from '../../../src/shared/label-codec.ts';
import { err, ok, type Result } from '../../../src/shared/result.ts';
import { AiRun, type AiRunBridge, type AiRunDeps, type AiRunInput, type AiRunReaderDeps, type AiRunTarget, type LabelWorkerPort } from '../../../src/renderer/ai/ai-run.ts';
import type { LabelLimits, LabelRequest, LabelResponse } from '../../../src/renderer/ai/label-protocol.ts';
import type { RemovableDirectory } from '../../../src/renderer/ai/work-files.ts';
import { NodeTree } from '../../../src/renderer/view/node-tree.ts';
import type { FullResSource } from '../../../src/renderer/volume/full-res-reader.ts';

export const flush = async (n = 20): Promise<void> => {
  for (let i = 0; i < n; i++) await Promise.resolve();
};

export const VERSION: CloudVersion = { metadataSha256: 'm'.repeat(64), hierarchySha256: 'h'.repeat(64), octreeLength: 100 };

export const STATUS: Pick<AiStatus, 'models' | 'tier' | 'tiers' | 'precision' | 'form'> = { models: [{ id: 'facebook/sam3.1', licenseName: 'SAM' }], tier: 2, tiers: [1, 2], precision: 'fp16', form: 'native' };

/** 1 つのノード r(箱 [0, 8]³、点数 points)を持つデータセット。 */
export function source(id: number, points = 100): FullResSource {
  return {
    id,
    name: `d${id}`,
    tree: new NodeTree({ nodes: [{ name: 'r', points, offset: 0, size: 10 }], proxies: [] }, null),
    rootBox: { min: [0, 0, 0], max: [8, 8, 8] },
    matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0],
    attributes: [{ name: 'position', size: 12 }, { name: 'rgb', size: 6 }],
    scale: [1, 1, 1],
    offset: [0, 0, 0],
    colorDivisor: 1,
    pointBytes: 24,
  };
}

export const target = (imageId: number, x = 4): AiRunTarget => ({ imageId, datasetId: 1, position: [x, 4, 4] });

/** 切り出しの結果(pose の位置は既定でノードの箱の中)。 */
export const segmented = (position: readonly [number, number, number] = [4, 4, 4]): AiSegmented => ({ union: new Uint8Array(1024 * 1024), edge: new Uint8Array(1024 * 1024), objects: 1, pose: { position, quaternion: [1, 0, 0, 0] } });

type Step = 'need' | 'pano' | 'finish';

/** ラベルの worker の偽。need → missing(全部)、pano → panoDone、finish → result を返す。hold の段は release まで返さない。 */
export function fakeLabelWorker(log: string[], options: { readonly pointCount?: number } = {}) {
  const listeners = new Map<string, ((e: unknown) => void)[]>();
  const posted: LabelRequest[] = [];
  const hold = new Set<Step>();
  const fail = new Map<Step | 'node', 'memory' | 'tooBroad' | 'workFile'>();
  const held: LabelResponse[] = [];
  const terminate = vi.fn(() => log.push('terminate'));
  const emit = (type: string, e: unknown): void => listeners.get(type)?.forEach((l) => l(e));
  const respond = (m: LabelResponse): void => queueMicrotask(() => emit('message', { data: m }));
  const pointCount = options.pointCount ?? 2;
  const worker: LabelWorkerPort = {
    postMessage: ((m: LabelRequest) => {
      posted.push(m);
      log.push(m.type === 'need' || m.type === 'pano' ? `${m.type}:${m.order}` : m.type);
      if (m.type === 'begin') return;
      const reason = fail.get(m.type);
      if (reason !== undefined) return respond({ type: 'failure', generation: m.generation, reason });
      let out: LabelResponse | null = null;
      if (m.type === 'need') out = { type: 'missing', generation: m.generation, order: m.order, nodes: m.nodes };
      else if (m.type === 'pano') out = { type: 'panoDone', generation: m.generation, order: m.order, counts: { hit: 1, miss: 0, hidden: 0, unknown: 0 }, candidates: 5, heldBytes: 4096 };
      else if (m.type === 'finish')
        out = {
          type: 'result',
          generation: m.generation,
          points: pointCount === 0 ? [] : [{ dataset: 1, nodes: [{ name: 'r', indices: Uint32Array.from({ length: pointCount }, (_, i) => i) }] }],
          pointCount,
          bounds: pointCount === 0 ? null : { min: [0, 0, 0], max: [1, 2, 3] },
        };
      if (out === null) return;
      if (hold.has(m.type as Step)) held.push(out);
      else respond(out);
    }) as LabelWorkerPort['postMessage'],
    addEventListener: ((type: string, l: (e: unknown) => void) => listeners.set(type, [...(listeners.get(type) ?? []), l])) as LabelWorkerPort['addEventListener'],
    terminate,
  };
  return {
    worker,
    posted,
    hold,
    fail,
    terminate,
    release: () => held.splice(0).forEach(respond),
    send: (m: LabelResponse) => respond(m),
    crash: () => emit('error', {}),
  };
}

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void };
const deferred = <T>(): Deferred<T> => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};

/** 偽の bridge。segment は既定ですぐ返す。holdSegment なら要求ごとに保留し、ai:cancel でその要求を aborted で返す。 */
export function fakeBridge(log: string[]) {
  const segments: { request: AiSegmentRequest; done: Deferred<Result<AiSegmented>> }[] = [];
  let open = 0;
  let maxOpen = 0;
  const state = {
    prepare: (_r: AiPrepareRequest): Promise<Result<{ samPrompt: string }>> => Promise.resolve(ok({ samPrompt: 'fire extinguisher' })),
    versions: (ids: readonly number[]): Promise<Result<Record<string, CloudVersion | null>>> => Promise.resolve(ok(Object.fromEntries(ids.map((id) => [String(id), VERSION])))),
    segment: (_r: AiSegmentRequest, _i: number): Result<AiSegmented> | 'hold' => ok(segmented()),
    save: (_r: LabelSaveRequest): Promise<Result<{ id: string }>> => Promise.resolve(ok({ id: 'L1' })),
    cancelResult: (): Promise<Result<void>> => Promise.resolve(ok(undefined)),
  };
  const aiCancel = vi.fn<AiRunBridge['aiCancel']>((requestId) => {
    log.push(`cancel:${requestId}`);
    const s = segments.find((x) => x.request.requestId === requestId);
    s?.done.resolve(err('aborted'));
    return state.cancelResult();
  });
  const labelsSave = vi.fn<AiRunBridge['labelsSave']>((r) => {
    log.push('save');
    return state.save(r);
  });
  const aiSegmentPano = vi.fn<AiRunBridge['aiSegmentPano']>((request) => {
    log.push(`segment:${request.imageId}`);
    open++;
    maxOpen = Math.max(maxOpen, open);
    const done = deferred<Result<AiSegmented>>();
    segments.push({ request, done });
    const r = state.segment(request, segments.length - 1);
    if (r !== 'hold') queueMicrotask(() => done.resolve(r));
    return done.promise.finally(() => open--);
  });
  const bridge: AiRunBridge = {
    aiPrepare: vi.fn((r: AiPrepareRequest) => {
      log.push('prepare');
      return state.prepare(r);
    }),
    aiCloudVersion: vi.fn((_h: number, ids: readonly number[]) => {
      log.push('cloudVersion');
      return state.versions(ids);
    }),
    aiSegmentPano,
    aiCancel,
    labelsSave,
  };
  return { bridge, state, segments, aiCancel, labelsSave, aiSegmentPano, maxOpen: () => maxOpen };
}

export interface ReadState {
  read: (signal: AbortSignal) => Promise<Result<{ bytes: Uint8Array; mask: Uint8Array | null }>>;
}

/** 偽の点の読み取り。readNodeBytes は既定ですぐ返す(state.read を差し替える)。 */
export function fakeReader(log: string[], state: ReadState = { read: () => Promise.resolve(ok({ bytes: new Uint8Array(0), mask: null })) }) {
  const reads: { dataset: number; name: string; signal: AbortSignal }[] = [];
  const reader: AiRunReaderDeps = {
    loadProxy: () => Promise.resolve(err('invalid')),
    readNodeBytes: (dataset, name, _plan, signal) => {
      log.push(`read:${dataset}/${name}`);
      reads.push({ dataset, name, signal });
      return state.read(signal);
    },
    decode: (input) => Promise.resolve(ok({ points: input.points, positions: new Float32Array(input.points * 3), colors: new Uint8Array(0), indices: null })),
    retained: () => null,
    budget: { reserve: () => true, release: () => undefined },
    sleep: () => Promise.resolve(),
  };
  return { reader, reads };
}

/** 作業の置き場の偽(消し始めた実行 ID を控える)。 */
export function fakeWorkRoot() {
  const removed: string[] = [];
  const root: RemovableDirectory = {
    getDirectoryHandle: () => Promise.resolve(root),
    removeEntry: (name) => {
      removed.push(name);
      return Promise.resolve();
    },
  };
  return { root, removed, workRoot: vi.fn(() => Promise.resolve(root)) };
}

export const IDENTITY_ZIP: LabelZip = { deflate: (d) => Promise.resolve(d), inflate: (d) => Promise.resolve(d) };

export interface RunHarnessOptions {
  readonly targets?: readonly AiRunTarget[];
  readonly sources?: readonly FullResSource[];
  readonly limits?: LabelLimits;
  readonly radius?: number;
  readonly status?: AiRunInput['status'];
  readonly pointCount?: number;
}

/** AiRun と偽の組。timers は setTimer で置いた時計(fire で進める)。 */
export function runHarness(options: RunHarnessOptions = {}) {
  const log: string[] = [];
  const b = fakeBridge(log);
  const state: ReturnType<typeof fakeBridge>['state'] & ReadState = Object.assign(b.state, { read: (): ReturnType<ReadState['read']> => Promise.resolve(ok({ bytes: new Uint8Array(0), mask: null })) });
  const r = fakeReader(log, state);
  const w = fakeLabelWorker(log, { pointCount: options.pointCount });
  const work = fakeWorkRoot();
  const workers: ReturnType<typeof fakeLabelWorker>[] = [];
  const timers: { fn: () => void; ms: number; cleared: boolean }[] = [];
  let requestId = 1;
  const zip = { ...IDENTITY_ZIP };
  const deps: AiRunDeps = {
    bridge: b.bridge,
    reader: r.reader,
    createWorker: vi.fn(() => {
      workers.push(w);
      return w.worker;
    }),
    workRoot: work.workRoot,
    zip,
    sha256: () => Promise.resolve('a'.repeat(64)),
    nextRequestId: () => requestId++,
    newRunId: () => 'run1',
    now: () => new Date('2026-11-03T00:00:00Z'),
    setTimer: (fn, ms) => {
      const t = { fn, ms, cleared: false };
      timers.push(t);
      return () => (t.cleared = true);
    },
    ...(options.limits === undefined ? {} : { limits: options.limits }),
  };
  const input: AiRunInput = {
    handle: 9,
    generation: 7,
    method: 'word',
    prompt: '消火器',
    name: 'fire',
    color: 3,
    conditions: { radius: options.radius ?? 15, ratio: 0.5, threshold: 0.5 },
    targets: options.targets ?? [target(11), target(12, 5), target(13, 6)],
    sources: options.sources ?? [source(1)],
    replaceId: null,
    status: options.status ?? STATUS,
  };
  const create = (): AiRun => new AiRun(deps, input);
  return { log, ...b, ...r, state, w, work, workers, timers, deps, input, zip, create, fireTimers: () => timers.filter((t) => !t.cleared).forEach((t) => t.fn()) };
}
