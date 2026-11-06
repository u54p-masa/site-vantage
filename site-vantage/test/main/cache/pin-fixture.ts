// PIN の仕事の試験の共通(偽の PinSource は実物の PinSource の型どおりの口だけを持つ。DiskCache は mkdtemp の実フォルダ)。
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import type { Layer } from '../../../src/shared/bridge-api.ts';
import type { DatasetView } from '../../../src/shared/bridge-api.ts';
import { DiskCache } from '../../../src/main/cache/disk-cache.ts';
import type { FileProbe } from '../../../src/main/cache/dataset-version.ts';
import { newPin, type PinRecord } from '../../../src/main/cache/pin-ledger.ts';
import type { PinJobCache, PinJobContext } from '../../../src/main/cache/pin-job.ts';
import { IvionError } from '../../../src/main/ivion-client.ts';
import type { ApiKind, ByteSink, DataRef, FetchedRange, IconRefSkip, IconTrace, ImageRow, PinDatasetInfo, PinSource } from '../../../src/main/site-session.ts';
import { LEAF, NORMAL, PROXY, records, type HierarchyRow } from './hierarchy-fixture.ts';

export const INSTANCE = 'inst-1';
export const SITE = 7;
export const NOW = 1_700_000_000_000;
export const GB = 1_000_000_000;

const enc = (text: string): Uint8Array => new TextEncoder().encode(text);
export const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** 1 つの層: 塊(offset → バイト列)とファイルの大きさ。 */
export interface FakeLayer {
  readonly chunks: Map<number, Uint8Array>;
  readonly firstChunkSize: number;
  readonly hierarchySize: number;
  readonly octreeSize: number;
}

/**
 * 完全 8 分木の 1 塊(名前は幅優先で r, r0..r7, r00..)。sizes はノードの octree.bin の大きさ。offset は base から詰めて置く。
 * proxyAt を渡すと、その番号のノードを PROXY(後続の塊)にする。
 */
export function treeRows(sizes: readonly number[], base = 0, proxyAt: ReadonlyMap<number, readonly [number, number]> = new Map()): HierarchyRow[] {
  let offset = base;
  return sizes.map((size, i) => {
    const proxy = proxyAt.get(i);
    if (proxy !== undefined) return [PROXY, 0, 0, proxy[0], proxy[1]] as const;
    let mask = 0;
    for (let c = 0; c < 8; c++) if (8 * i + 1 + c < sizes.length) mask |= 1 << c;
    const row: HierarchyRow = [mask === 0 ? LEAF : NORMAL, mask, 1, offset, size];
    offset += size;
    return row;
  });
}

/** 塊 1 つの層。 */
export function singleChunkLayer(sizes: readonly number[], base = 0): FakeLayer {
  const root = records(treeRows(sizes, base));
  const octreeSize = base + sizes.reduce((s, n) => s + n, 0) + 1_000;
  return { chunks: new Map([[0, root]]), firstChunkSize: root.byteLength, hierarchySize: root.byteLength, octreeSize };
}

export interface FakeDataset {
  readonly id: number;
  readonly streamable?: boolean;
  version?: string | null;
  cloud?: FakeLayer;
  visibility?: FakeLayer;
  transform?: Uint8Array;
  metadata?: Uint8Array;
  visibilityMetadata?: Uint8Array | null;
  gridmap?: string | null;
  openError?: IvionError;
}

export interface FakeFile {
  size: number;
  etag: string | null;
}

export interface FetchCall {
  readonly datasetId: number;
  readonly ref: DataRef;
  readonly offset: number;
  readonly size: number;
}

/** 偽の PinSource(実物の型の口だけ)と、試験から操る状態と呼び出しの記録。 */
export function fakeSource(datasets: FakeDataset[]) {
  const state = {
    datasets,
    images: [] as ImageRow[],
    /** listImages の本文(パノラマの表示の一覧。null は残さない)。 */
    imagesBody: null as Uint8Array | null,
    /** `${datasetId}|${path}` → 大きさと ETag(2D マップは prefixPath、.nvr は storagePath)。サイトの下のファイル(カラーの地図)は `site|${sitePath}`。 */
    files: new Map<string, FakeFile>(),
    apis: { site_model: enc('{"model":1}'), pois: enc('[]'), poi_types: enc('[]'), poi_type_groups: enc('[]') } as Record<ApiKind, Uint8Array | IvionError>,
    /** 参照 → 大きさと ETag。null は他のオリジン(probeIcon が 'outside')、文字列は probeIcon がその理由を返す、IvionError は probeIcon がそれを投げる。 */
    icons: new Map<string, FakeFile | IvionError | IconRefSkip | null>(),
    /** 参照 → iconTrace の値(無ければ { url: null })。 */
    iconTraces: new Map<string, IconTrace>(),
    datasetsBody: enc('[{"id":1}]'),
    /** 取得の差し替え(全長・ETag・失敗)。 */
    fetchHook: null as ((call: FetchCall, n: number) => Promise<Partial<FetchedRange> | void> | Partial<FetchedRange> | void) | null,
    readChunkHook: null as ((datasetId: number, layer: Layer, offset: number) => Promise<void> | void) | null,
    apiHook: null as ((kind: ApiKind) => Promise<void> | void) | null,
  };
  const calls = { opens: [] as number[], chunks: [] as [number, Layer, number][], probes: [] as [number, DataRef][], fetches: [] as FetchCall[], apis: [] as ApiKind[], iconProbes: [] as string[], iconReads: [] as string[], signals: [] as AbortSignal[], active: 0, maxActive: 0, closed: 0 };
  const fileOf = (datasetId: number, ref: DataRef): FakeFile | undefined =>
    'sitePath' in ref ? state.files.get(`site|${ref.sitePath}`) : 'storagePath' in ref ? state.files.get(`${datasetId}|${ref.storagePath}`) : 'prefixPath' in ref ? state.files.get(`${datasetId}|${ref.prefixPath}`) : undefined;
  const layerInfo = (l: FakeLayer | undefined) => (l === undefined ? undefined : { firstChunkSize: l.firstChunkSize, hierarchySize: l.hierarchySize, octreeSize: l.octreeSize });
  const source: PinSource = {
    listDatasets: async (): Promise<DatasetView[]> => state.datasets.map((d) => ({ id: d.id, label: `D${d.id}`, streamable: d.streamable !== false })),
    openForPin: async (datasetId): Promise<PinDatasetInfo> => {
      calls.opens.push(datasetId);
      const d = state.datasets.find((x) => x.id === datasetId);
      if (d === undefined) throw new IvionError('invalidArgument');
      if (d.openError !== undefined) throw d.openError;
      const layers: PinDatasetInfo['layers'] = {};
      const cloud = layerInfo(d.cloud);
      const visibility = layerInfo(d.visibility);
      if (cloud !== undefined) layers.cloud = cloud;
      if (visibility !== undefined) layers.visibility = visibility;
      return {
        version: d.version === undefined ? 'v1' : d.version,
        layers,
        bodies: { transform: d.transform ?? enc(`{"t":${d.id}}`), metadata: d.metadata ?? enc(`{"m":${d.id}}`), visibility: d.visibility === undefined ? null : (d.visibilityMetadata ?? enc(`{"v":${d.id}}`)) },
        gridmap: d.gridmap ?? null,
      };
    },
    readChunk: async (datasetId, layer, offset, size) => {
      calls.chunks.push([datasetId, layer, offset]);
      await state.readChunkHook?.(datasetId, layer, offset);
      const d = state.datasets.find((x) => x.id === datasetId);
      const chunk = (layer === 'cloud' ? d?.cloud : d?.visibility)?.chunks.get(offset);
      if (chunk === undefined || chunk.byteLength !== size) throw new IvionError('invalid', { reason: 'range' });
      return chunk;
    },
    probe: async (datasetId, ref): Promise<FileProbe> => {
      calls.probes.push([datasetId, ref]);
      const f = fileOf(datasetId, ref);
      if (f === undefined) throw new IvionError('notFound', { status: 404 });
      return { size: f.size, etag: f.etag };
    },
    fetchTo: async (datasetId, ref, offset, size, sink: ByteSink, signal): Promise<FetchedRange> => {
      const call = { datasetId, ref, offset, size };
      calls.fetches.push(call);
      calls.signals.push(signal);
      calls.active++;
      calls.maxActive = Math.max(calls.maxActive, calls.active);
      try {
        const over = (await state.fetchHook?.(call, calls.fetches.length)) ?? {};
        if (signal.aborted) throw new IvionError('aborted');
        const bytes = Uint8Array.from({ length: size }, (_, i) => (offset + i) & 0xff);
        await sink.reset();
        await sink.write(bytes);
        const f = fileOf(datasetId, ref);
        return { length: size, sha256: sha(bytes), etag: f?.etag ?? null, total: f?.size ?? null, ...over };
      } finally {
        calls.active--;
      }
    },
    listImages: async () => [...state.images],
    datasetsBody: () => state.datasetsBody,
    imagesBody: () => state.imagesBody,
    readApi: async (kind) => {
      calls.apis.push(kind);
      await state.apiHook?.(kind);
      const v = state.apis[kind];
      if (v instanceof IvionError) throw v;
      // 置いていない API は、その口を持たない IVION と同じく 404(tiled_maps の無いサイト)。
      if (v === undefined) throw new IvionError('notFound', { status: 404 });
      return v;
    },
    probeIcon: async (ref) => {
      calls.iconProbes.push(ref);
      const f = state.icons.get(ref);
      if (f === undefined) throw new IvionError('notFound', { status: 404 });
      if (f instanceof IvionError) throw f;
      return f === null ? 'outside' : typeof f === 'string' ? f : { size: f.size, etag: f.etag };
    },
    iconTrace: (ref) => state.iconTraces.get(ref) ?? { url: null },
    instanceUrl: 'https://x.example/iv',
    readIcon: async (ref) => {
      calls.iconReads.push(ref);
      const f = state.icons.get(ref);
      if (f == null || f instanceof IvionError || typeof f === 'string') throw new IvionError('notFound');
      return new Uint8Array(f.size).fill(7);
    },
    close: () => void calls.closed++,
  };
  return { source, state, calls };
}

/** 実物の DiskCache を両側に開く(上限は GB)。 */
export async function openCaches(dir: string, pins: () => readonly PinRecord[], limits: { cloud: number; pano: number } = { cloud: 10, pano: 1 }) {
  const open = async (kind: 'cloud' | 'pano', gb: number) => {
    const cache = await DiskCache.open({ dir: join(dir, kind), kind, now: () => NOW, pinnedEstimate: () => pins().reduce((s, p) => s + p.estimateBytes[kind], 0), hasPin: (id) => pins().some((p) => p.id === id) });
    await cache.setLimit(gb * GB);
    return cache;
  };
  return { cloud: await open('cloud', limits.cloud), pano: await open('pano', limits.pano) };
}

/** PinJobCache の口だけを持つ写し(空きなどを差し替える)。 */
export function jobCache(c: DiskCache, over: Partial<PinJobCache> = {}): PinJobCache {
  return {
    kind: c.kind,
    get limitBytes() {
      return c.limitBytes;
    },
    has: (k) => c.has(k),
    entry: (k) => c.entry(k),
    beginWrite: (k, p) => c.beginWrite(k, p),
    addMember: (k, p) => c.addMember(k, p),
    releaseMember: (k, p) => c.releaseMember(k, p),
    keysOfPin: (p) => c.keysOfPin(p),
    enforce: () => c.enforce(),
    freeBytes: () => Promise.resolve(Number.MAX_SAFE_INTEGER),
    ...over,
  };
}

export function makePin(includePois = false, id = 'pin-1'): PinRecord {
  return newPin(id, INSTANCE, SITE, 'サイト', includePois);
}

/** 仕事の文脈(状態の移りを states に控える)。 */
export function context(pin: PinRecord, source: PinSource, caches: { cloud: PinJobCache; pano: PinJobCache }, over: Partial<PinJobContext> = {}) {
  const states: string[] = [pin.state];
  const controller = new AbortController();
  const ctx: PinJobContext = {
    pin,
    mode: 'fetch',
    source,
    caches,
    otherPinned: { cloud: 0, pano: 0 },
    siteBody: enc('{"id":7,"name":"サイト","description":""}'),
    signal: controller.signal,
    now: () => NOW,
    gbBytes: GB,
    changed: () => {
      if (states.at(-1) !== pin.state) states.push(pin.state);
    },
    ...over,
  };
  return { ctx, states, controller };
}
