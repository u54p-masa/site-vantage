// レンダラのサービスの試験の共通(実物の型から Pick した偽の bridge と worker。詳細設計 §1.4・§4.2・§5.7)。
import { vi, type Mock } from 'vitest';
import type { InstanceView, SiteVantageBridge, AuthChanged, ConnectivityChanged } from '../../../src/shared/bridge-api.ts';
import { err, ok, type Result } from '../../../src/shared/result.ts';
import { InstanceService } from '../../../src/renderer/services/instance.service.ts';
import type { DecoderWorker } from '../../../src/renderer/services/node-decoder.service.ts';
import { NoticeService } from '../../../src/renderer/services/notice.service.ts';
import { SiteService, type SiteViewPort } from '../../../src/renderer/services/site.service.ts';
import type { DecodedNode, NodeDecodeInput, WorkerGeneration, WorkerRequest, WorkerResponse } from '../../../src/renderer/view/node-decode.ts';

export const flush = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

export const I1: InstanceView = { id: 'a', kind: 'ivion', url: 'https://a', name: 'A', auth: 'loggedIn', connectivity: 'online', reason: null, lastOnlineAt: null };
export const I2: InstanceView = { id: 'b', kind: 'ivion', url: 'https://b', name: 'B', auth: 'loggedOut', connectivity: 'offline', reason: 'notLoggedIn', lastOnlineAt: null };

export function instanceHarness(over: Partial<SiteVantageBridge> = {}) {
  let fire!: (e: AuthChanged) => void;
  let fireConnectivity!: (e: ConnectivityChanged) => void;
  const calls: (string | null)[] = [];
  const api = {
    instancesList: async () => ok({ instances: [I1, I2], selectedId: null }),
    instancesAdd: async (url: string) => (url === 'bad' ? err('invalidUrl') : ok({ ...I2, id: 'c', url })),
    instancesRemove: async () => ok(undefined),
    bundlesAdd: async (): Promise<Result<InstanceView | null>> => ok(null),
    instancesSelect: async (id: string | null) => {
      calls.push(id);
      return ok({ state: id === 'a' ? ('loggedIn' as const) : ('loggedOut' as const), username: id === 'a' ? 'u' : undefined });
    },
    authStart: async () => ok(undefined),
    authReopen: async () => ok(undefined),
    authCancel: async () => ok(undefined),
    authRetry: async () => err('network'),
    authLogout: async () => ok(undefined),
    onAuthChanged: (l: (e: AuthChanged) => void) => {
      fire = l;
      return () => undefined;
    },
    onConnectivityChanged: (l: (e: ConnectivityChanged) => void) => {
      fireConnectivity = l;
      return () => undefined;
    },
    ...over,
  } satisfies Pick<SiteVantageBridge, 'instancesList' | 'instancesAdd' | 'instancesRemove' | 'bundlesAdd' | 'instancesSelect' | 'authStart' | 'authReopen' | 'authCancel' | 'authRetry' | 'authLogout' | 'onAuthChanged' | 'onConnectivityChanged'>;
  const s = new InstanceService(api);
  const seen: (string | null)[] = [];
  s.setSelectionListener((v) => seen.push(v?.id ?? null));
  return { s, seen, calls, fire: (e: AuthChanged) => fire(e), fireConnectivity: (e: ConnectivityChanged) => fireConnectivity(e) };
}

export function fakeWorker() {
  const listeners = new Map<string, ((e: unknown) => void)[]>();
  const posted: { message: WorkerRequest | WorkerGeneration; transfer: Transferable[] | undefined }[] = [];
  const worker: DecoderWorker = {
    postMessage: ((message: WorkerRequest | WorkerGeneration, transfer?: Transferable[]) => posted.push({ message, transfer })) as DecoderWorker['postMessage'],
    addEventListener: ((type: string, l: (e: unknown) => void) => listeners.set(type, [...(listeners.get(type) ?? []), l])) as DecoderWorker['addEventListener'],
    terminate: vi.fn(),
  };
  const requests = () => posted.map((p) => p.message).filter((m): m is WorkerRequest => 'task' in m);
  const reply = (response: WorkerResponse) => listeners.get('message')!.forEach((l) => l({ data: response }));
  const crash = () => listeners.get('error')!.forEach((l) => l({}));
  return { worker, posted, requests, reply, crash };
}

export const DECODE_INPUT = (): NodeDecodeInput => ({ points: 0, bytes: new Uint8Array(0), mask: null, attributes: [], scale: [1, 1, 1], offset: [0, 0, 0], origin: [0, 0, 0], colorDivisor: 1 });
export const NODE: DecodedNode = { points: 0, positions: new Float32Array(0), colors: new Uint8Array(0) };

export const META = { points: 100, boundingBox: { min: [0, 0, 0], max: [8, 8, 8] }, scale: [1, 1, 1], offset: [0, 0, 0], spacing: 1, attributes: [{ name: 'position', size: 12 }, { name: 'rgb', size: 6 }], firstChunkSize: 22, colorDivisor: 1 } as const;
export const OPENED = { metadata: META, contentBox: META.boundingBox, visibility: null, matrix: [1, 0, 0, 10, 0, 1, 0, 0, 0, 0, 1, 0] } as const;
export const SITE = { id: 5, name: 'S', description: '' };

export function siteHarness(over: Partial<SiteVantageBridge> = {}) {
  const api = {
    sitesList: vi.fn(async () => ok({ sites: [SITE, { id: 6, name: 'A', description: '' }] })),
    siteOpen: vi.fn(async () =>
      ok({
        handle: 1,
        datasets: [
          { id: 1, label: 'd1', streamable: true },
          { id: 2, label: 'd2', streamable: false, reason: 'notPotree2' },
        ],
      }),
    ),
    siteClose: vi.fn(async () => ok(undefined)),
    datasetOpen: vi.fn(async () => ok(OPENED)),
    ...over,
  } as unknown as { sitesList: Mock; siteOpen: Mock; siteClose: Mock; datasetOpen: Mock };
  const readHierarchy = vi.fn(async () => ok(new Uint8Array(22)));
  const readNode = vi.fn(async () => ok(new Uint8Array(24)));
  const decode = vi.fn(async (_i: NodeDecodeInput) => ok(NODE));
  const parseHierarchy = vi.fn(async () => ok({ nodes: [{ name: 'r', points: 1, offset: 0, size: 1 }], proxies: [] }));
  const clearDecoders = vi.fn();
  const notices = new NoticeService();
  const s = new SiteService({ bridge: { api: api as unknown as SiteVantageBridge, readHierarchy, readNode }, notices, decode, parseHierarchy, clearDecoders });
  const view = { setDatasets: vi.fn(), addPrepared: vi.fn(), setHidden: vi.fn(), retryFailed: vi.fn(), dropDataset: vi.fn() } satisfies SiteViewPort;
  s.attachView(view);
  s.selectionChanged(I1);
  return { s, api, view, notices, readNode, readHierarchy, decode, parseHierarchy, clearDecoders };
}

