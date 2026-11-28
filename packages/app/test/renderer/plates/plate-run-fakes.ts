// PlateRun の試験の偽(偽の bridge・プレートの worker・点の読み取り。test-unit/plate-ipc.yml の共通の注記)。
// 偽は実物の型から導出する(PlateRunBridge・PlateWorkerPort・PlateRunReaderDeps)。呼ばれた順を log に控える。
import { vi } from 'vitest';
import type { ClusterResult, CropInfo, GroupSnapshot, PlaneShape, PlateCommitRequest, PlateCommitted, PlateDetected, PlatePrepared, Reading, Sighting } from '../../../src/shared/plate-api.ts';
import { DEFAULT_PLATE_SETTINGS } from '../../../src/shared/plate-api.ts';
import { err, ok, type Result } from '../../../src/shared/result.ts';
import { PlateRun, type PlateRunBridge, type PlateRunDeps, type PlateRunInput, type PlateRunTarget, type PlateWorkerPort } from '../../../src/renderer/plates/plate-run.ts';
import type { PlateRequest, PlateResponse } from '../../../src/renderer/plates/plate-protocol.ts';
import { fakeReader, flush, source, type ReadState } from '../ai/ai-run-fakes.ts';

export { flush };

export const RUN_ID = '11111111-2222-4333-8444-555555555555';

export const PLANE: PlaneShape = { kind: 'plane', center: [4, 4, 4], n: [1, 0, 0], e1: [0, 1, 0], e2: [0, 0, 1], w: 0.2, h: 0.1, fitted: true };

export const snapshot = (groupId: string): GroupSnapshot => ({
  groupId,
  rev: 1,
  def: {
    id: groupId,
    rev: 1,
    builtin: false,
    enabled: true,
    name: groupId,
    color: 0,
    detect: { prompt: 'p', samWord: 'sign' },
    place: [{ facing: 'any', toleranceDeg: 30, floorHeight: null, ceilingMax: null, cylinder: 'any', radius: null, wall: 'any', size: null }],
    items: [{ key: 'model', name: 'model', column: 'model' }],
    hint: { text: '', script: 'latin', vertical: false },
    direction: 'none',
  },
});

export const sighting = (sightingId: number, imageId: number, groupId = 'g1'): Sighting => ({
  sightingId,
  imageId,
  datasetId: 1,
  panoPosition: [4, 4, 4],
  extentRle: { y0: 1000, rows: [[2000, 2010]] },
  angularBox: { x0: 2000, x1: 2010, y0: 1000, y1: 1001 },
  candidates: [{ groupId, score: 0.9 }],
  edgeCut: false,
});

/** 読み。status で読み手の失敗を作る。 */
export const reading = (cropId: string, confidence: Reading['confidence'] = 'high', status: { vlm?: Reading['vlm']['status']; ocr?: Reading['ocr']['status'] } = {}): Reading => ({
  cropId,
  vlm: { status: status.vlm ?? 'ok', readable: true, lines: ['A'], items: {}, arrow: { kind: 'none' } },
  ocr: { status: status.ocr ?? 'ok', lines: [], meanScore: 0.9 },
  confidence,
  adopted: 'A',
  normalized: 'a',
  key: 'a',
  directionClass: 'absent',
  direction3d: null,
});

export const failed = (cropId: string, vlm: Reading['vlm']['status'] = 'badFormat'): Reading => reading(cropId, 'review', { vlm, ocr: 'timeout' });

const PLACE = { facing: 90, floorHeight: 1, ceilingDistance: 1, onCylinder: false, cylinderRadius: null, onWall: true, size: 0.2, place: 'wall' as const, unknown: [] };

export const clusterResult = (sightingIds: readonly number[], readings: readonly Reading[]): ClusterResult => ({
  groupSnapshot: { groupId: 'g1', rev: 1 },
  sightingIds: [...sightingIds],
  readings: [...readings],
  representative: readings[0]?.cropId ?? null,
  confidence: readings[0]?.confidence ?? 'unreadable',
  shape: PLANE,
  place: PLACE,
  direction: { kind: 'none', class: 'absent', vector: null, confidence: null },
  nearPanos: null,
  unknown: [],
});

const bothFailed = (r: Reading): boolean => r.vlm.status !== 'ok' && r.ocr.status !== 'ok';

/** プレートの worker の偽。need → missing(全部)、platePano → plateShapes、cluster → clusters、decide → decided。hold の種類は release まで返さない。 */
export function fakePlateWorker(log: string[]) {
  const listeners = new Map<string, ((e: unknown) => void)[]>();
  const posted: PlateRequest[] = [];
  const hold = new Set<PlateRequest['type']>();
  const held: PlateResponse[] = [];
  /** 場所の条件で外す写り。 */
  const mismatch = new Set<number>();
  const fail = new Set<PlateRequest['type']>();
  /** まとめ(null なら属させた写りごとに 1 つ)。 */
  const config: { clusters: number[][] | null; heldBytes: number } = { clusters: null, heldBytes: 4096 };
  const assigned: number[] = [];
  const terminate = vi.fn(() => log.push('terminate'));
  const emit = (type: string, e: unknown): void => listeners.get(type)?.forEach((l) => l(e));
  const respond = (m: PlateResponse): void => queueMicrotask(() => emit('message', { data: m }));
  const worker: PlateWorkerPort = {
    postMessage: ((m: PlateRequest) => {
      posted.push(m);
      log.push(m.type === 'need' || m.type === 'platePano' ? `${m.type}:${m.order}` : m.type === 'plateCrops' ? `plateCrops:${m.crops.length}` : m.type);
      if (m.type === 'begin' || m.type === 'node' || m.type === 'plateCrops') return;
      if (fail.has(m.type)) return respond({ type: 'failure', generation: m.generation, reason: 'memory' });
      let out: PlateResponse;
      if (m.type === 'need') out = { type: 'missing', generation: m.generation, order: m.order, nodes: m.nodes };
      else if (m.type === 'platePano') {
        out = {
          type: 'plateShapes',
          generation: m.generation,
          order: m.order,
          imageId: m.imageId,
          shapes: m.sightings.map((s) => {
            const miss = mismatch.has(s.sightingId);
            if (!miss) assigned.push(s.sightingId);
            return { sightingId: s.sightingId, shape: PLANE, place: PLACE, groupId: miss ? null : s.candidates[0]!.groupId, reason: miss ? ('placeMismatch' as const) : null };
          }),
          heldBytes: config.heldBytes,
        };
      } else if (m.type === 'cluster') out = { type: 'clusters', generation: m.generation, clusters: config.clusters ?? assigned.map((id) => [id]) };
      else {
        const decide = m as Extract<PlateRequest, { type: 'decide' }>;
        const results = decide.clusters.filter((c) => c.readings.some((r) => !bothFailed(r))).map((c) => clusterResult(c.sightingIds, c.readings.filter((r) => !bothFailed(r))));
        const readFailed = decide.clusters.filter((c) => c.readings.length > 0 && c.readings.every(bothFailed)).length;
        out = { type: 'decided', generation: m.generation, results, readFailed };
      }
      if (hold.has(m.type)) held.push(out);
      else respond(out);
    }) as PlateWorkerPort['postMessage'],
    addEventListener: ((type: string, l: (e: unknown) => void) => listeners.set(type, [...(listeners.get(type) ?? []), l])) as PlateWorkerPort['addEventListener'],
    terminate,
  };
  return { worker, posted, hold, mismatch, fail, config, terminate, release: () => held.splice(0).forEach(respond), send: (m: PlateResponse) => respond(m), crash: () => emit('error', {}) };
}

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void };
export const deferred = <T>(): Deferred<T> => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};

/** 偽の bridge。detect は既定で 1 枚 1 写り(写りの番号は 画像 ID × 10)。'hold' なら保留し、plates:cancel でその要求を aborted で返す。 */
export function fakePlateBridge(log: string[]) {
  const detects: { imageId: number; requestId: number; done: Deferred<Result<PlateDetected>> }[] = [];
  const textReads: { cropId: string; requestId: number; done: Deferred<Result<Reading>> }[] = [];
  const state = {
    prepare: (): Promise<Result<PlatePrepared>> | 'hold' =>
      Promise.resolve(ok({ runId: RUN_ID, snapshots: [snapshot('g1'), snapshot('g2')], panoramas: [11, 12, 13, 14, 15].map((id) => ({ imageId: id, datasetId: 1, position: [4, 4, 4] as const, hidden: false })) })),
    /** 写りの数(画像 ID ごと)。 */
    sightings: (_imageId: number): number => 1,
    detect: (imageId: number): Result<PlateDetected> | 'hold' => {
      const n = state.sightings(imageId);
      return ok({ sightings: Array.from({ length: n }, (_, k) => sighting(imageId * 10 + k, imageId)), pose: { position: [4, 4, 4], quaternion: [1, 0, 0, 0] } });
    },
    crop: (_imageId: number): Result<CropInfo[]> | null => null,
    read: (cropId: string, _n: number): Result<Reading> | 'hold' => ok(reading(cropId)),
    commit: (_r: PlateCommitRequest): Promise<Result<PlateCommitted>> => Promise.resolve(ok({ newRecords: 1, mergedRecords: 0, excludedHits: 0, sizeWarning: false })),
  };
  const preparing = deferred<Result<PlatePrepared>>();
  const bridge: PlateRunBridge = {
    platesPrepare: vi.fn<PlateRunBridge['platesPrepare']>(() => {
      log.push('prepare');
      const r = state.prepare();
      return r === 'hold' ? preparing.promise : r;
    }),
    platesDetectPano: vi.fn<PlateRunBridge['platesDetectPano']>((request) => {
      log.push(`detect:${request.imageId}`);
      const done = deferred<Result<PlateDetected>>();
      detects.push({ imageId: request.imageId, requestId: request.requestId, done });
      const r = state.detect(request.imageId);
      if (r !== 'hold') queueMicrotask(() => done.resolve(r));
      return done.promise;
    }),
    platesCrop: vi.fn<PlateRunBridge['platesCrop']>((request) => {
      log.push(`crop:${request.imageId}:${request.plates.map((p) => p.sightingId).join(',')}`);
      const custom = state.crop(request.imageId);
      if (custom !== null) return Promise.resolve(custom);
      return Promise.resolve(ok(request.plates.map((p) => ({ cropId: `c${p.sightingId}`, sightingId: p.sightingId, shape: p.shape, apparentPx: 64, viewAngleDeg: 0, distance: 1, quality: 1 - (p.sightingId % 10) * 0.1, unreadable: null }))));
    }),
    platesRead: vi.fn<PlateRunBridge['platesRead']>((request) => {
      log.push(`read:${request.cropId}`);
      const done = deferred<Result<Reading>>();
      textReads.push({ cropId: request.cropId, requestId: request.requestId, done });
      const r = state.read(request.cropId, textReads.length);
      if (r !== 'hold') queueMicrotask(() => done.resolve(r));
      return done.promise;
    }),
    platesCancel: vi.fn<PlateRunBridge['platesCancel']>((ids) => {
      log.push(`cancel:${ids.join(',')}`);
      for (const id of ids) {
        detects.find((d) => d.requestId === id)?.done.resolve(err('aborted'));
        textReads.find((d) => d.requestId === id)?.done.resolve(err('aborted'));
      }
      return Promise.resolve(ok(undefined));
    }),
    platesDiscard: vi.fn<PlateRunBridge['platesDiscard']>((runId) => {
      log.push(`discard:${runId}`);
      return Promise.resolve(ok(undefined));
    }),
    platesCommit: vi.fn<PlateRunBridge['platesCommit']>((request) => {
      log.push('commit');
      return state.commit(request);
    }),
  };
  return { bridge, state, detects, textReads, preparing };
}

export const plateTarget = (imageId: number, x = 4): PlateRunTarget => ({ imageId, datasetId: 1, position: [x, 4, 4] });

export interface PlateHarnessOptions {
  readonly targets?: readonly PlateRunTarget[];
  readonly readCount?: number;
  readonly groupIds?: readonly string[];
}

/** PlateRun と偽の組。timers は setTimer で置いた時計(fireTimers で進める)。 */
export function plateHarness(options: PlateHarnessOptions = {}) {
  const log: string[] = [];
  const b = fakePlateBridge(log);
  const readState: ReadState = { read: () => Promise.resolve(ok({ bytes: new Uint8Array(0), mask: null })) };
  const r = fakeReader(log, readState);
  const w = fakePlateWorker(log);
  const timers: { fn: () => void; ms: number; cleared: boolean }[] = [];
  let requestId = 1;
  const changed = vi.fn();
  const deps: PlateRunDeps = {
    bridge: b.bridge,
    reader: r.reader,
    createWorker: vi.fn(() => w.worker),
    nextRequestId: () => requestId++,
    setTimer: (fn, ms) => {
      const t = { fn, ms, cleared: false };
      timers.push(t);
      return () => (t.cleared = true);
    },
    changed,
  };
  const input: PlateRunInput = {
    handle: 9,
    generation: 5,
    groupIds: options.groupIds ?? ['g1'],
    conditions: { radius: DEFAULT_PLATE_SETTINGS.radius, fine: false, readCount: options.readCount ?? 2, mergeDistanceCm: 30 },
    targets: options.targets ?? [plateTarget(11), plateTarget(12, 5), plateTarget(13, 6)],
    sources: [source(1)],
  };
  const create = (): PlateRun => new PlateRun(deps, input);
  return { log, ...b, ...r, readState, w, timers, deps, input, changed, create, fireTimers: () => timers.filter((t) => !t.cleared).forEach((t) => t.fn()) };
}
