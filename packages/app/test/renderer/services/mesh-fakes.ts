// mesh.service.ts の試験の偽物(偽の bridge は MeshBridge の型から Pick で、MeshRun の口は MeshRunPort の型から導出する)。
import { signal } from '@angular/core';
import { vi } from 'vitest';
import type { AiStatus } from '../../../src/shared/ai-api.ts';
import { DEFAULT_SETTINGS, type AppSettings, type SettingsPatch } from '../../../src/shared/bridge-api.ts';
import type { CropBox } from '../../../src/shared/crop.ts';
import type { AiMeshStatus, MeshBuilt, MeshListItem, MeshLoaded, MeshProgress, MeshRecord, MeshSaved } from '../../../src/shared/mesh-api.ts';
import { ok, type Result } from '../../../src/shared/result.ts';
import type { MeshRunOutcome } from '../../../src/renderer/mesh/mesh-run.ts';
import { MeshService, type MeshRunHooks, type MeshRunPort, type MeshServiceBridge, type MeshServiceDeps, type MeshViewPort } from '../../../src/renderer/services/mesh.service.ts';
import { mergeSettings } from '../../../src/renderer/services/settings.service.ts';
import type { PlannedNode } from '../../../src/renderer/volume/full-res-reader.ts';
import { recordBase, savedRecord } from '../../main/mesh/mesh-fixture.ts';

export const BOX: CropBox = { center: [10, 20, 1.5], size: [4, 3, 3], yaw: 0 };
export const RUN_ID = '11111111-1111-4111-8111-111111111111';
export const WORK_ID = '22222222-2222-4222-8222-222222222222';

export const meshStatus = (over: Partial<AiMeshStatus> = {}): AiMeshStatus => ({
  variant: 'gpu',
  meshing: { usable: true },
  holes: { usable: true },
  mask: { usable: true },
  pointing: { usable: true },
  reasons: [],
  notices: [],
  ...over,
});

export const aiStatus = (mesh: AiMeshStatus = meshStatus(), over: Partial<AiStatus> = {}): AiStatus => ({
  provider: 'local',
  installed: true,
  version: '1.0.0',
  judgement: 'usable',
  reasons: [],
  modes: ['word'],
  tiers: [1],
  autoTier: 1,
  tier: 1,
  tierFallback: [],
  process: { state: 'idle' },
  form: 'native',
  precision: 'fp16',
  gpu: null,
  models: [],
  tokenSaved: false,
  job: null,
  notices: [],
  running: null,
  plates: { usable: false, reasons: [], ocr: { installed: false, version: null } },
  mesh,
  bim: { usable: true, reasons: [], objects: { available: true, reasons: [] } },
  bundledVersion: null,
  ...over,
});

const STATS = recordBase().stats;

/** 面 n の結果。 */
export function built(faces = 12): MeshBuilt {
  return {
    glb: new Uint8Array([1, 2, 3]),
    marks: new Uint8Array(faces),
    distances: new Float32Array(faces),
    stats: STATS,
    panoramas: [{ imageId: 3, datasetId: 7, position: [10, 20, 1.5], uses: { membrane: { state: 'used' }, holes: { state: 'notPlanned' }, pointing: { state: 'notPlanned' }, depthSource: 'cloud' } }],
    depth: { value: 10, auto: true },
  };
}

export const listItem = (id: string, name: string, savedAt: string): MeshListItem => ({ id, name, faces: 12, savedAt, readable: true });

export function savedValue(resultId: string, name: string, faces = 11): Extract<MeshSaved, { state: 'saved' }> {
  const record: MeshRecord = savedRecord(name, '2026-11-03T10:00:00.000Z');
  return { state: 'saved', resultId, version: 'v1', record, glb: new Uint8Array([9]), marks: new Uint8Array(faces), distances: new Float32Array(faces), pointed: [] };
}

export function loadedValue(name = '部屋A', faces = 12): MeshLoaded {
  return { workId: WORK_ID, record: savedRecord(name, '2026-11-03T10:00:00.000Z'), glb: new Uint8Array([4]), marks: new Uint8Array(faces), distances: new Float32Array(faces), pointed: [] };
}

/** 点の数 points の 1 ノード。 */
export const plannedNode = (points: number): PlannedNode => ({ source: 0, name: 'r', plan: { kind: 'read', points, cloud: { offset: 0, size: 1 }, mask: null }, fraction: 1 });

export class FakeRun implements MeshRunPort {
  readonly started: Parameters<MeshRunPort['start']>[0][] = [];
  outcome: MeshRunOutcome = { kind: 'built', built: built(), pointed: { items: [], faces: [] }, pointingSkipped: null, readPoints: 100 };
  #resolve: ((o: MeshRunOutcome) => void) | null = null;
  hold = false;
  readonly cancel = vi.fn(async () => this.#resolve?.({ kind: 'cancelled' }));
  readonly onBuildProgress = vi.fn((_p: MeshProgress) => undefined);
  readonly hooks: MeshRunHooks;
  constructor(hooks: MeshRunHooks) {
    this.hooks = hooks;
  }
  start(target: Parameters<MeshRunPort['start']>[0]): Promise<MeshRunOutcome> {
    this.started.push(target);
    if (!this.hold) return Promise.resolve(this.outcome);
    return new Promise((r) => (this.#resolve = r));
  }
  release(o: MeshRunOutcome = this.outcome): void {
    this.#resolve?.(o);
  }
  state(): ReturnType<MeshRunPort['state']> {
    return 'reading';
  }
  progress(): ReturnType<MeshRunPort['progress']> {
    return { stage: 'read', ratio: 0, readPoints: 0, preparedPanoramas: 0, skippedPanoramas: 0, representatives: 0, pointed: 0, startedAt: 0 };
  }
  probe(): ReturnType<MeshRunPort['probe']> {
    return { state: 'reading', stage: 'read', readPoints: 0, representatives: 0, plan: [] };
  }
}

export function meshHarness(over: { status?: AiStatus | null; estimate?: number; holdRun?: boolean; tiledActive?: () => boolean; range?: MeshServiceDeps['range'] } = {}) {
  const status = signal<AiStatus | null>(over.status === undefined ? aiStatus() : over.status);
  const settings = signal<AppSettings>(DEFAULT_SETTINGS);
  const patch = vi.fn(async (p: SettingsPatch) => {
    settings.set(mergeSettings(settings(), p));
    return true;
  });
  const handle = signal<number | null>(1);
  const crop = signal<CropBox | null>(BOX);
  let progress: ((p: MeshProgress) => void) | null = null;
  const bridge = {
    meshPrepare: vi.fn<MeshServiceBridge['meshPrepare']>(async () => ok({ runId: RUN_ID, panoramas: [{ imageId: 3, datasetId: 7, position: [10, 20, 1.5] }], plan: [], mask: { state: 'run' } })),
    meshList: vi.fn<MeshServiceBridge['meshList']>(async () => ok({ items: [] })),
    meshLoad: vi.fn<MeshServiceBridge['meshLoad']>(async () => ok(loadedValue())),
    meshSave: vi.fn<MeshServiceBridge['meshSave']>(async (r) => ok(savedValue('res-1', r.name, 12 - r.deleted.length))),
    meshDelete: vi.fn<MeshServiceBridge['meshDelete']>(async () => ok({ filesLeft: false })),
    meshGlb: vi.fn<MeshServiceBridge['meshGlb']>(async () => ok(new Uint8Array([7]))),
    meshExportPly: vi.fn<MeshServiceBridge['meshExportPly']>(async () => ok({ written: true })),
    meshDiscard: vi.fn<MeshServiceBridge['meshDiscard']>(async () => ok(undefined)),
    meshCancel: vi.fn<MeshServiceBridge['meshCancel']>(async () => ok(undefined)),
    onMeshProgress: vi.fn<MeshServiceBridge['onMeshProgress']>((l) => {
      progress = l;
      return () => undefined;
    }),
  } satisfies MeshServiceBridge;
  const runs: FakeRun[] = [];
  const planNodes = vi.fn(async () => [plannedNode(over.estimate ?? 1000)]);
  const confirmDiscard = vi.fn(async () => true);
  const confirmOverwrite = vi.fn(async () => true);
  const confirmDelete = vi.fn(async () => true);
  const service = new MeshService({
    bridge,
    status: () => status(),
    settings: { settings, patch },
    site: { handle: () => handle(), datasets: () => [{ id: 5, label: 'DS5', visible: false }, { id: 7, label: 'mesh-room', visible: true }], volumeSources: () => [{ id: 5 } as never, { id: 7 } as never] },
    crop: () => crop(),
    planNodes,
    createRun: (hooks) => {
      const run = new FakeRun(hooks);
      run.hold = over.holdRun === true;
      runs.push(run);
      return run;
    },
    depthPointsMax: () => 20_000_000,
    confirmDiscard,
    confirmOverwrite,
    confirmDelete,
    defaultName: () => 'メッシュ 2026-11-03 10:00',
    now: () => new Date('2026-11-03T10:00:00Z'),
    ...(over.tiledActive === undefined ? {} : { tiledActive: over.tiledActive }),
    ...(over.range === undefined ? {} : { range: over.range }),
  });
  const view: MeshViewPort = {
    show: vi.fn(async () => undefined),
    update: vi.fn(() => undefined),
    clear: vi.fn(() => undefined),
    renderFaces: vi.fn(async () => ({ faces: [], ids: [] })),
  };
  service.attachView(view);
  return { service, bridge, status, settings, patch, handle, crop, runs, planNodes, confirmDiscard, confirmOverwrite, confirmDelete, view, sendProgress: (p: MeshProgress) => progress?.(p) };
}

export type MeshHarness = ReturnType<typeof meshHarness>;

/** 実行して結果を出す。 */
export async function runToResult(h: MeshHarness): Promise<void> {
  await h.service.run();
}

export const okResult = <T>(v: T): Result<T> => ok(v);
