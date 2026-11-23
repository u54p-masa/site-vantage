// PIN の仕事 1 件(詳細設計 §8.6.2・§8.6.3)。サイト単位で、点群の側(点群・可視性・2D マップ・API の応答・アイコン)とパノラマ写真の側(.nvr)を見積もり・取得、または差分を確かめる。
// 通信は PinSource 越しで、トークンと署名付き URL を見ない。見積もり・差分・検査(手順 1〜3)で止まったら控えと記録を変えない。
import { createHash } from 'node:crypto';
import type { Layer } from '../../shared/bridge-api.ts';
import { type CacheKind, MAX_PIN_SKIPPED_ITEMS, type PerSide, type PinReason, type PinSkipKind, type PinSkipReason, type PinSkippedItem, skipRefText } from '../../shared/cache-api.ts';
import { IvionError, MAX_API_RESPONSE_BYTES, classifyFetchError } from '../ivion-client.ts';
import { PIN_INFLIGHT_BYTES } from '../node-fetcher.ts';
import { typeIconRef } from '../poi-source.ts';
import { type DataRef, type PinSource, isSafePath } from '../site-session.ts';
import { type CacheKey, apiKey, cloudKey, iconKey, mapKey, panoKey, parseKey } from './cache-key.ts';
import { type DigestChunk, hierarchyDigest } from './dataset-version.ts';
import { CacheWriteError, type DiskCache } from './disk-cache.ts';
import { checkPinCapacity, hasFreeSpace } from './eviction.ts';
import { type SkipLogInput, type SkipTrace, errorText } from './skip-log.ts';
import { type WalkBudget, walkHierarchy } from './hierarchy-walk.ts';
import { type ApiDiffItem, type FileDiffItem, type PinDiff, diffApi, diffCloud, diffFiles, diffPano, diffView, hasDiff, sumDiffs } from './pin-diff.ts';
import type { DatasetSnapshot, FileSnapshot, IconSnapshot, ImageSnapshot, PinRecord, PoiSnapshot, SiteSnapshot, TiledMapSnapshot } from './pin-ledger.ts';
import { parseTiledMaps } from '../viewer/tiled-map.ts';
import { gridmapYamlPath } from '../viewer/gridmap.ts';

/** 仕事の取得の同時数(PIN の門と同じ)。 */
export const PIN_JOB_CONCURRENCY = 4;

export type PinJobMode = 'fetch' | 'check';

export type PinJobCache = Pick<DiskCache, 'kind' | 'limitBytes' | 'has' | 'entry' | 'beginWrite' | 'addMember' | 'releaseMember' | 'keysOfPin' | 'enforce' | 'freeBytes'>;

export interface PinJobContext {
  readonly pin: PinRecord;
  readonly mode: PinJobMode;
  readonly source: PinSource;
  readonly caches: PerSide<PinJobCache>;
  /** 同じ側の他の PIN の見積もりの合計。 */
  readonly otherPinned: PerSide<number>;
  /** サイトの行(表示に要る項目だけの JSON)。 */
  readonly siteBody: Uint8Array;
  readonly signal: AbortSignal;
  readonly now: () => number;
  readonly gbBytes: number;
  /** 行(状態・進捗)が変わった。 */
  readonly changed: () => void;
  /** 塊の合計の予算(試験で変える)。 */
  readonly chunkBudget?: number;
  /** 取得できなかったときの詳細なログを書く(書いたパス、書けなければ null。無ければ書かない。詳細設計 §49.10)。 */
  readonly writeLog?: (input: SkipLogInput) => Promise<string | null>;
}

/** 取得する 1 件。 */
interface FetchTask {
  readonly side: CacheKind;
  readonly key: CacheKey;
  readonly datasetId: number;
  readonly ref: DataRef | { readonly icon: string };
  readonly offset: number;
  readonly size: number;
  /** .nvr・2D マップ・アイコンは応答の全長と ETag を probe と照らす。 */
  readonly expect?: { readonly total: number; readonly etag: string | null };
}

interface MemoryRecord {
  readonly key: CacheKey;
  readonly bytes: Uint8Array;
}

/** 控えの項目とそのキー(complete の判定)。 */
interface Tracked {
  readonly item: { complete: boolean };
  readonly keys: readonly string[];
}

/** 現況の集め(手順 1)。 */
interface Current {
  readonly site: SiteSnapshot;
  readonly datasets: DatasetSnapshot[];
  readonly images: ImageSnapshot[];
  readonly pois: PoiSnapshot | null;
  readonly tracked: Tracked[];
  /** 点群の側の、データセットに属さない応答の記録(site・datasets・site_model・POI)のキー。 */
  readonly siteKeys: string[];
  readonly memory: MemoryRecord[];
  readonly tasks: FetchTask[];
  readonly estimate: { cloud: number; pano: number };
  readonly itemCount: number;
  readonly sideCounts: { cloud: number; pano: number };
  readonly skipped: number;
  /** 飛ばした資源(先頭の MAX_PIN_SKIPPED_ITEMS 件まで)。 */
  readonly skippedItems: PinSkippedItem[];
  readonly apiItems: ApiDiffItem[];
  readonly mapItems: FileDiffItem[];
  readonly iconItems: FileDiffItem[];
}

/** storage_file_path の形: 英数字と ._- の区間を / でつなぎ、. と .. だけの区間を拒み、.nvr で終わる。 */
export function isPanoPath(path: string): boolean {
  return path.endsWith('.nvr') && isSafePath(path);
}

/**
 * images の本文をパノラマの表示の一覧に要る項目(id・dataset_id・hidden・scs_location・scs_orientation・scs_floor_location)だけへ削り、storage_file_path をファイル名だけにする
 * (点群の側の記録に storage_prefix を置かない。詳細設計 §21.3.4)。読めなければ null。
 */
export function viewImagesBody(body: Uint8Array): Uint8Array | null {
  let rows: unknown;
  try {
    rows = JSON.parse(new TextDecoder().decode(body));
  } catch {
    return null;
  }
  if (!Array.isArray(rows)) return null;
  const out: Record<string, unknown>[] = [];
  for (const row of rows) {
    if (typeof row !== 'object' || row === null || Array.isArray(row)) continue;
    const r = row as Record<string, unknown>;
    const path = r['storage_file_path'];
    if (typeof path !== 'string') continue;
    out.push({ id: r['id'], dataset_id: r['dataset_id'], storage_file_path: path.slice(path.lastIndexOf('/') + 1), hidden: r['hidden'], scs_location: r['scs_location'], scs_orientation: r['scs_orientation'], ...(r['scs_floor_location'] === undefined ? {} : { scs_floor_location: r['scs_floor_location'] }) });
  }
  return new TextEncoder().encode(JSON.stringify(out));
}

/** API の応答が上限を超えた(書かずに PIN を中断にし、理由を response にする)。 */
class ApiTooLarge extends Error {}

/** 失敗の種別(書き込みの失敗は diskFull・diskError)。 */
export function jobErrorKind(error: unknown): PinReason {
  if (error instanceof ApiTooLarge) return 'response';
  if (error instanceof CacheWriteError) return error.kind;
  return classifyFetchError(error).kind;
}

const SKIPPABLE: readonly PinReason[] = ['invalid', 'unsupported', 'notFound'];
/** 飛ばす失敗の種別を飛ばした理由へ(SKIPPABLE・ICON_SKIPPABLE の中だけを渡す)。 */
const skipReasonOf = (kind: PinReason): PinSkipReason => (kind === 'forbidden' || kind === 'notFound' || kind === 'unsupported' ? kind : 'invalid');
/** アイコンの probe で、そのアイコンだけを飛ばす失敗(拒否・欠け・形の違い)。 */
const ICON_SKIPPABLE: readonly PinReason[] = ['forbidden', 'notFound', 'invalid'];
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const sideOf = (key: string): CacheKind => (key.startsWith('pano|') ? 'pano' : 'cloud');

/** poi_types の icon(無ければ既定の POI のアイコン)と POI の icon(null でなければ)の参照。 */
export function iconRefs(types: Uint8Array, pois: Uint8Array): string[] {
  const refs = new Set<string>();
  for (const body of [types, pois]) {
    let rows: unknown;
    try {
      rows = JSON.parse(new TextDecoder().decode(body));
    } catch {
      continue;
    }
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      if (typeof row !== 'object' || row === null) continue;
      const raw = (row as Record<string, unknown>)['icon'];
      const icon = body === types ? typeIconRef(raw) : raw;
      if (typeof icon === 'string' && icon !== '') refs.add(icon);
    }
  }
  return [...refs].sort();
}

/** readApi の本文が 64 MiB を超えたら ApiTooLarge。 */
async function readApi(source: PinSource, kind: Parameters<PinSource['readApi']>[0]): Promise<Uint8Array> {
  try {
    return await source.readApi(kind);
  } catch (error) {
    if (error instanceof IvionError && error.kind === 'invalid' && error.reason === 'response') throw new ApiTooLarge(kind);
    throw error;
  }
}

async function collect(ctx: PinJobContext, traces: SkipTrace[]): Promise<Current> {
  const { pin, source, signal } = ctx;
  const id = { instanceId: pin.instanceId, siteId: pin.siteId };
  const budget: WalkBudget = { remaining: ctx.chunkBudget ?? PIN_INFLIGHT_BYTES };
  const memory: MemoryRecord[] = [];
  const tasks: FetchTask[] = [];
  const tracked: Tracked[] = [];
  const apiItems: ApiDiffItem[] = [];
  const mapItems: FileDiffItem[] = [];
  const iconItems: FileDiffItem[] = [];
  const siteKeys: string[] = [];
  let skipped = 0;
  const skippedItems: PinSkippedItem[] = [];
  /** アイコンの出どころ(ログ)。 */
  const iconFrom = new Map<string, ('poiType' | 'poi')[]>();
  /** 1 件を飛ばして数え、先頭の MAX_PIN_SKIPPED_ITEMS 件は何を・なぜ飛ばしたかを残す(詳細設計 §49.9)。ログには全件の跡を残す(§49.10)。 */
  const skip = (kind: PinSkipKind, ref: string, reason: PinSkipReason, error?: unknown): void => {
    skipped++;
    // .nvr と 2D マップは storage_prefix を含みうるので、レンダラへ渡す控えはファイル名だけにする(ログには元の参照を残す)。
    const shown = kind === 'pano' || kind === 'map' ? ref.slice(ref.lastIndexOf('/') + 1) : ref;
    if (skippedItems.length < MAX_PIN_SKIPPED_ITEMS) skippedItems.push({ kind, ref: skipRefText(shown), reason });
    const trace = kind === 'icon' ? source.iconTrace?.(ref) : undefined;
    const from = kind === 'icon' ? iconFrom.get(ref) : undefined;
    traces.push({ kind, ref, url: trace?.url ?? null, reason, ...(from === undefined ? {} : { from }), ...(trace?.status === undefined ? {} : { status: trace.status }), ...(trace?.headers === undefined ? {} : { headers: trace.headers }), ...(error === undefined ? {} : { error: errorText(error) }) });
  };
  let itemCount = 0;
  const estimate = { cloud: 0, pano: 0 };
  /** API の応答を記録として持つ。 */
  const api = (datasetId: number | null, kind: string, bytes: Uint8Array): { key: CacheKey; sha: string } => {
    const sha = sha256(bytes);
    const key = apiKey({ ...id, datasetId, kind, sha256: sha });
    memory.push({ key, bytes });
    estimate.cloud += bytes.byteLength;
    apiItems.push({ id: `${kind}|${datasetId ?? '-'}`, sha256: sha, size: bytes.byteLength, complete: true });
    return { key, sha };
  };
  /** 差分の確認に比べない API の応答の記録(images の本文。詳細設計 §21.3.4)。 */
  const unchecked = (kind: string, bytes: Uint8Array): { key: CacheKey; sha: string } => {
    const sha = sha256(bytes);
    const key = apiKey({ ...id, datasetId: null, kind, sha256: sha });
    memory.push({ key, bytes });
    estimate.cloud += bytes.byteLength;
    return { key, sha };
  };

  // サイトと一覧と site_model(404 は階の無いサイトとして記録を持たない)。
  const views = await source.listDatasets();
  const site = api(null, 'site', ctx.siteBody);
  const datasetsRecord = api(null, 'datasets', source.datasetsBody());
  const modelBody = await readApi(source, 'site_model').catch((error: unknown) => {
    if (jobErrorKind(error) === 'notFound' && !signal.aborted) return null;
    throw error;
  });
  const model = modelBody === null ? null : api(null, 'site_model', modelBody);
  siteKeys.push(site.key.text, datasetsRecord.key.text, ...(model === null ? [] : [model.key.text]));

  // 点群・可視性・2D マップ(表示できるデータセットごと)。
  const datasets: DatasetSnapshot[] = [];
  for (const ds of views) {
    if (signal.aborted) throw new IvionError('aborted');
    if (!ds.streamable) continue;
    let info;
    try {
      info = await source.openForPin(ds.id);
    } catch (error) {
      const kind = jobErrorKind(error);
      if (SKIPPABLE.includes(kind) && !signal.aborted) {
        skip('dataset', String(ds.id), skipReasonOf(kind), error);
        continue;
      }
      throw error;
    }
    const version = info.version;
    if (version === null || info.layers.cloud === undefined) {
      skip('dataset', String(ds.id), 'unsupported');
      continue;
    }
    const key = (layer: Layer, file: 'hierarchy' | 'octree', offset: number, size: number): CacheKey => cloudKey({ ...id, datasetId: ds.id, version, layer, file, offset, size });
    const before = budget.remaining;
    const chunks: (DigestChunk & { key: CacheKey })[] = [];
    const nodes: FetchTask[] = [];
    try {
      for (const layer of ['cloud', 'visibility'] as const) {
        const files = info.layers[layer];
        if (files === undefined) continue;
        const walk = await walkHierarchy({ ...files, visibility: layer === 'visibility', read: (o, s, sig) => source.readChunk(ds.id, layer, o, s, sig), signal, budget });
        for (const c of walk.chunks) chunks.push({ layer, offset: c.offset, size: c.size, bytes: c.bytes, key: key(layer, 'hierarchy', c.offset, c.size) });
        for (const n of walk.nodes) nodes.push({ side: 'cloud', key: key(layer, 'octree', n.offset, n.size), datasetId: ds.id, ref: { layer, file: 'octree' }, offset: n.offset, size: n.size });
      }
    } catch (error) {
      if (jobErrorKind(error) === 'invalid' && !signal.aborted) {
        budget.remaining = before;
        skip('dataset', String(ds.id), 'invalid', error);
        continue;
      }
      throw error;
    }
    const transform = api(ds.id, 'affine_ref_sys', info.bodies.transform);
    const metadata = api(ds.id, 'metadata', info.bodies.metadata);
    const visibility = info.bodies.visibility === null ? null : api(ds.id, 'visibility-metadata', info.bodies.visibility);
    let gridmap: DatasetSnapshot['gridmap'] = null;
    const keys = [...chunks.map((c) => c.key.text), ...nodes.map((t) => t.key.text), transform.key.text, metadata.key.text, ...(visibility === null ? [] : [visibility.key.text])];
    if (info.gridmap !== null && !isSafePath(info.gridmap)) skip('map', info.gridmap, 'unsafe');
    else if (info.gridmap !== null) {
      const probe = await source.probe(ds.id, { prefixPath: info.gridmap });
      const mk = mapKey({ ...id, datasetId: ds.id, path: info.gridmap, etag: probe.etag, size: probe.size });
      gridmap = { path: info.gridmap, etag: probe.etag, size: probe.size };
      tasks.push({ side: 'cloud', key: mk, datasetId: ds.id, ref: { prefixPath: info.gridmap }, offset: 0, size: probe.size, expect: { total: probe.size, etag: probe.etag } });
      mapItems.push({ id: String(ds.id), etag: probe.etag, size: probe.size, complete: true });
      keys.push(mk.text);
      estimate.cloud += probe.size;
      itemCount++;
    }
    // グリッドマップの置き方(.yaml。パノラマの表示の地図。詳細設計 §21.3.4)。IVION に無ければ残さずに続ける。差分の確認には比べない。
    let gridmapYaml: FileSnapshot | null = null;
    if (gridmap !== null) {
      const yamlPath = gridmapYamlPath(gridmap.path);
      let probe = null;
      try {
        probe = await source.probe(ds.id, { prefixPath: yamlPath });
      } catch (error) {
        if (jobErrorKind(error) !== 'notFound' || signal.aborted) throw error;
      }
      if (probe !== null) {
        const yk = mapKey({ ...id, datasetId: ds.id, path: yamlPath, etag: probe.etag, size: probe.size });
        gridmapYaml = { path: yamlPath, etag: probe.etag, size: probe.size };
        tasks.push({ side: 'cloud', key: yk, datasetId: ds.id, ref: { prefixPath: yamlPath }, offset: 0, size: probe.size, expect: { total: probe.size, etag: probe.etag } });
        keys.push(yk.text);
        estimate.cloud += probe.size;
        itemCount++;
      }
    }
    for (const c of chunks) memory.push({ key: c.key, bytes: c.bytes });
    tasks.push(...nodes);
    itemCount += nodes.length;
    const bytes = chunks.reduce((s, c) => s + c.size, 0) + nodes.reduce((s, t) => s + t.size, 0);
    estimate.cloud += bytes;
    const snapshot: DatasetSnapshot = { datasetId: ds.id, version, hierarchyDigest: await hierarchyDigest(chunks), transformSha: transform.sha, metadataSha: metadata.sha, visibilityMetadataSha: visibility?.sha ?? null, gridmap, ...(gridmapYaml === null ? {} : { gridmapYaml }), bytes, complete: false };
    datasets.push(snapshot);
    tracked.push({ item: snapshot, keys });
  }

  // POI とアイコン(includePois のとき)。
  let pois: PoiSnapshot | null = null;
  if (pin.includePois) {
    const poisBody = await readApi(source, 'pois');
    const typesBody = await readApi(source, 'poi_types');
    const groupsBody = await readApi(source, 'poi_type_groups');
    const p = api(null, 'pois', poisBody);
    const t = api(null, 'poi_types', typesBody);
    const g = api(null, 'poi_type_groups', groupsBody);
    siteKeys.push(p.key.text, t.key.text, g.key.text);
    const icons: IconSnapshot[] = [];
    const none = new Uint8Array();
    for (const r of iconRefs(typesBody, none)) iconFrom.set(r, ['poiType']);
    for (const r of iconRefs(none, poisBody)) iconFrom.set(r, [...(iconFrom.get(r) ?? []), 'poi']);
    for (const ref of iconRefs(typesBody, poisBody)) {
      if (signal.aborted) throw new IvionError('aborted');
      let probe;
      try {
        probe = await source.probeIcon(ref);
      } catch (error) {
        // アイコン 1 つの拒否・欠け・形の違いは、そのアイコンだけを飛ばして数える(仕事は止めない)。
        const kind = jobErrorKind(error);
        if (ICON_SKIPPABLE.includes(kind) && !signal.aborted) {
          skip('icon', ref, skipReasonOf(kind), error);
          continue;
        }
        throw error;
      }
      // data: の URL は参照そのものが中身なので取らず、数えない。インスタンスの外・形の読めない参照は飛ばして数える(詳細設計 §49.9)。
      if (probe === 'data') continue;
      if (typeof probe === 'string') {
        skip('icon', ref, probe);
        continue;
      }
      const key = iconKey({ ...id, ref, etag: probe.etag, size: probe.size });
      const icon: IconSnapshot = { ref, etag: probe.etag, size: probe.size, complete: false };
      icons.push(icon);
      tracked.push({ item: icon, keys: [key.text] });
      iconItems.push({ id: ref, etag: probe.etag, size: probe.size, complete: true });
      tasks.push({ side: 'cloud', key, datasetId: -1, ref: { icon: ref }, offset: 0, size: probe.size, expect: { total: probe.size, etag: probe.etag } });
      estimate.cloud += probe.size;
      itemCount++;
    }
    pois = { poisSha: p.sha, typesSha: t.sha, groupsSha: g.sha, icons };
  }

  // パノラマ写真。
  const listed = new Set(views.map((d) => d.id));
  const images: ImageSnapshot[] = [];
  for (const image of await source.listImages()) {
    if (signal.aborted) throw new IvionError('aborted');
    if (!listed.has(image.datasetId) || !isPanoPath(image.storagePath)) {
      skip('pano', image.storagePath, listed.has(image.datasetId) ? 'unsafe' : 'outside');
      continue;
    }
    const ref: DataRef = { storagePath: image.storagePath };
    let probe;
    try {
      probe = await source.probe(image.datasetId, ref);
    } catch (error) {
      if (jobErrorKind(error) === 'notFound' && !signal.aborted) {
        skip('pano', image.storagePath, 'notFound', error);
        continue;
      }
      throw error;
    }
    const key = panoKey({ ...id, datasetId: image.datasetId, path: image.storagePath, etag: probe.etag, size: probe.size });
    tasks.push({ side: 'pano', key, datasetId: image.datasetId, ref, offset: 0, size: probe.size, expect: { total: probe.size, etag: probe.etag } });
    const snap: ImageSnapshot = { imageId: image.id, datasetId: image.datasetId, storage_file_path: image.storagePath, etag: probe.etag, size: probe.size, complete: false };
    images.push(snap);
    tracked.push({ item: snap, keys: [key.text] });
    estimate.pano += probe.size;
    itemCount++;
  }
  // images の本文(パノラマの表示の一覧をキャッシュから開いたサイトで読む。詳細設計 §21.3.4)。点群の側に置くので storage_prefix を含めない形へ削る。
  const rawImages = source.imagesBody();
  const imagesBody = rawImages === null ? null : viewImagesBody(rawImages);
  const imagesRecord = imagesBody === null ? null : unchecked('images', imagesBody);
  if (imagesRecord !== null) siteKeys.push(imagesRecord.key.text);
  // カラーの地図(詳細設計 §21.3.5): 一覧の本文と、使える行の階ごとの .nvr。一覧が 404・.nvr が 404 は残さずに続ける。差分の確認には比べない。
  const tiledBody = await readApi(source, 'tiled_maps').catch((error: unknown) => {
    if (jobErrorKind(error) === 'notFound' && !signal.aborted) return null;
    throw error;
  });
  const tiledRecord = tiledBody === null ? null : unchecked('tiled_maps', tiledBody);
  const tiledMaps: TiledMapSnapshot[] = [];
  if (tiledRecord !== null && tiledBody !== null) {
    siteKeys.push(tiledRecord.key.text);
    for (const row of parseTiledMaps(tiledBody, pin.siteId)) {
      if (signal.aborted) throw new IvionError('aborted');
      const ref: DataRef = { sitePath: row.storagePath };
      let probe;
      try {
        probe = await source.probe(-1, ref);
      } catch (error) {
        if (jobErrorKind(error) === 'notFound' && !signal.aborted) {
          skip('map', row.storagePath, 'notFound', error);
          continue;
        }
        throw error;
      }
      const key = mapKey({ ...id, datasetId: 0, path: row.storagePath, etag: probe.etag, size: probe.size });
      tasks.push({ side: 'cloud', key, datasetId: -1, ref, offset: 0, size: probe.size, expect: { total: probe.size, etag: probe.etag } });
      tiledMaps.push({ id: row.id, path: row.storagePath, etag: probe.etag, size: probe.size });
      siteKeys.push(key.text);
      estimate.cloud += probe.size;
      itemCount++;
    }
  }
  // サイトの地理基準(詳細設計 §13.22.2): 持たないサイト(null)・拒否・欠け・形の違いは残さずに続ける。差分の確認には比べない。
  const geoRef = source.readGeoRef === undefined ? null : await source.readGeoRef().catch((error: unknown) => {
    if (SKIPPABLE.includes(jobErrorKind(error)) && !signal.aborted) return null;
    throw error;
  });
  const geoRecord = geoRef === null ? null : unchecked('geo_ref', new TextEncoder().encode(JSON.stringify(geoRef)));
  if (geoRecord !== null) siteKeys.push(geoRecord.key.text);
  const siteSnapshot: SiteSnapshot = {
    name: pin.site.name,
    siteSha: site.sha,
    datasetsSha: datasetsRecord.sha,
    siteModelSha: model?.sha ?? null,
    ...(imagesRecord === null ? {} : { imagesSha: imagesRecord.sha }),
    ...(tiledRecord === null ? {} : { tiledMapsSha: tiledRecord.sha, tiledMaps }),
    ...(geoRecord === null ? {} : { geoRefSha: geoRecord.sha }),
  };
  const siteItem = { complete: false };
  tracked.push({ item: siteItem, keys: siteKeys });
  itemCount += memory.length;
  const sideCounts = { cloud: tasks.filter((t) => t.side === 'cloud' && 'layer' in t.ref).length, pano: images.length };
  return { site: siteSnapshot, datasets, images, pois, tracked, siteKeys, memory, tasks, estimate, itemCount, sideCounts, skipped, skippedItems, apiItems, mapItems, iconItems };
}

/** 控えの API の応答・2D マップ・アイコンの比べる項目。 */
function snapshotItems(pin: PinRecord, cloud: PinJobCache): { api: ApiDiffItem[]; maps: FileDiffItem[]; icons: FileDiffItem[] } {
  const id = { instanceId: pin.instanceId, siteId: pin.siteId };
  const api: ApiDiffItem[] = [];
  const push = (datasetId: number | null, kind: string, sha: string | null): void => {
    if (sha === null) return;
    const key = apiKey({ ...id, datasetId, kind, sha256: sha });
    api.push({ id: `${kind}|${datasetId ?? '-'}`, sha256: sha, size: cloud.entry(key.text)?.length ?? 0, complete: true });
  };
  push(null, 'site', pin.site.siteSha);
  push(null, 'datasets', pin.site.datasetsSha);
  push(null, 'site_model', pin.site.siteModelSha);
  for (const d of pin.datasets) {
    push(d.datasetId, 'affine_ref_sys', d.transformSha);
    push(d.datasetId, 'metadata', d.metadataSha);
    push(d.datasetId, 'visibility-metadata', d.visibilityMetadataSha);
  }
  if (pin.pois !== null) {
    push(null, 'pois', pin.pois.poisSha);
    push(null, 'poi_types', pin.pois.typesSha);
    push(null, 'poi_type_groups', pin.pois.groupsSha);
  }
  const maps = pin.datasets.flatMap((d) => (d.gridmap === null ? [] : [{ id: String(d.datasetId), etag: d.gridmap.etag, size: d.gridmap.size, complete: d.complete }]));
  const icons = (pin.pois?.icons ?? []).map((i) => ({ id: i.ref, etag: i.etag, size: i.size, complete: i.complete }));
  return { api, maps, icons };
}

/** 側ごとの差分(詳細設計 §8.6.3)。 */
function diffOf(pin: PinRecord, current: Current, cloud: PinJobCache): PerSide<PinDiff> {
  const before = snapshotItems(pin, cloud);
  // データセット単位の比較は点群と可視性の記録の大きさで数え、API の応答と 2D マップは別に数える。
  // データセットごとの応答(座標変換・metadata)はデータセットの変更として数える(metadata は版、座標変換は diffCloud が見る)。比べる API の応答はサイトの応答だけ。
  const siteLevel = (items: readonly ApiDiffItem[]): ApiDiffItem[] => items.filter((i) => i.id.endsWith('|-'));
  const cloudDiff = sumDiffs([diffCloud(pin.datasets, current.datasets), diffApi(siteLevel(before.api), siteLevel(current.apiItems)), diffFiles(before.maps, current.mapItems), diffFiles(before.icons, current.iconItems)]);
  return { cloud: cloudDiff, pano: diffPano(pin.images, current.images) };
}

/** 仕事の結果。skipped は飛ばした数(壊れたデータセット・形の違う .nvr・他のオリジンのアイコンなど)、skippedItems はその先頭の MAX_PIN_SKIPPED_ITEMS 件。 */
export interface PinJobResult {
  readonly skipped: number;
  readonly skippedItems: readonly PinSkippedItem[];
}

/** 仕事を行う。取り消されたら行を変えずに aborted を投げる(終わりの状態は呼び手が置く)。 */
export async function runPinJob(ctx: PinJobContext): Promise<PinJobResult> {
  const { pin, signal } = ctx;
  const startedAt = ctx.now();
  const traces: SkipTrace[] = [];
  if (ctx.mode === 'fetch') {
    pin.state = 'estimating';
    pin.reason = null;
    ctx.changed();
  }
  try {
    const current = await collect(ctx, traces);
    if (signal.aborted) throw new IvionError('aborted');
    const diff = diffOf(pin, current, ctx.caches.cloud);
    if (ctx.mode === 'check') {
      const found = hasDiff(diff.cloud) || hasDiff(diff.pano);
      pin.state = found ? 'diff' : 'done';
      pin.diff = found ? { cloud: diffView(diff.cloud), pano: diffView(diff.pano) } : null;
      pin.checkFrom = null;
      pin.checkedAt = ctx.now();
      pin.reason = null;
      // 差分の確認でも飛ばした件と理由を置き直し、飛ばしがあればログを書く(取得と同じ規則。詳細設計 §49.10)。
      pin.skipped = current.skipped;
      pin.skippedItems = current.skippedItems;
      pin.skipLog = current.skipped > 0 ? await saveLog(ctx, startedAt, 'checked', current.skipped, traces) : null;
      ctx.changed();
      return { skipped: current.skipped, skippedItems: current.skippedItems };
    }
    await fetchAll(ctx, current, diff);
    // 取得を終えて飛ばしがあればログを書く。飛ばしが無ければ前のログを指さない(詳細設計 §49.10)。
    if (pin.state === 'done') {
      pin.skipLog = current.skipped > 0 ? await saveLog(ctx, startedAt, 'done', current.skipped, traces) : null;
      if (current.skipped > 0) ctx.changed();
    }
    return { skipped: current.skipped, skippedItems: current.skippedItems };
  } catch (error) {
    if (signal.aborted) throw new IvionError('aborted');
    const kind = jobErrorKind(error);
    pin.state = ctx.mode === 'check' ? (pin.checkFrom ?? 'done') : 'stopped';
    pin.checkFrom = null;
    pin.reason = kind;
    // 取得の中断は、それまでに飛ばした件と中断の理由・例外をログに書く。
    if (ctx.mode === 'fetch') pin.skipLog = await saveLog(ctx, startedAt, 'stopped', traces.length, traces, { reason: kind, error: errorText(error) });
    ctx.changed();
    return { skipped: 0, skippedItems: [] };
  }
}

/** ログを書く(writeLog が無ければ null。書けなくても仕事の結果は変えない)。 */
async function saveLog(ctx: PinJobContext, startedAt: number, state: SkipLogInput['state'], skipped: number, traces: readonly SkipTrace[], failure?: SkipLogInput['failure']): Promise<string | null> {
  if (ctx.writeLog === undefined) return null;
  try {
    return await ctx.writeLog({ startedAt, endedAt: ctx.now(), instanceUrl: ctx.source.instanceUrl ?? '', siteId: ctx.pin.siteId, siteName: ctx.pin.site.name, state, skipped, traces, ...(failure === undefined ? {} : { failure }) });
  } catch {
    return null;
  }
}

async function fetchAll(ctx: PinJobContext, current: Current, diff: PerSide<PinDiff>): Promise<void> {
  const { pin, caches, signal } = ctx;
  // 3. 容量と空きの検査(両側)。
  const shortage: NonNullable<PinRecord['shortage']> = {};
  for (const side of ['cloud', 'pano'] as const) {
    const s = checkPinCapacity(side, caches[side].limitBytes, ctx.otherPinned[side], current.estimate[side], ctx.gbBytes);
    if (s !== null) shortage[side] = s;
  }
  if (shortage.cloud !== undefined || shortage.pano !== undefined) {
    pin.state = 'shortage';
    pin.shortage = shortage;
    pin.reason = null;
    ctx.changed();
    return;
  }
  const allKeys = current.tracked.flatMap((t) => t.keys);
  const existing = allKeys.reduce((s, k) => s + (caches[sideOf(k)].entry(k)?.length ?? 0), 0);
  if (!hasFreeSpace(current.estimate.cloud + current.estimate.pano, existing, await caches.cloud.freeBytes())) {
    pin.state = 'shortage';
    pin.shortage = null;
    pin.reason = 'diskFull';
    ctx.changed();
    return;
  }
  if (signal.aborted) throw new IvionError('aborted');
  // 4. 取得中にし、控えを現況へ置き換え、古い記録の所属を外し、すでにある記録に所属を足す。
  pin.state = 'fetching';
  pin.shortage = null;
  pin.reason = null;
  pin.site = current.site;
  pin.datasets = current.datasets;
  pin.images = current.images;
  pin.pois = current.pois;
  pin.estimateBytes = current.estimate;
  pin.itemCount = current.itemCount;
  pin.sideCounts = current.sideCounts;
  ctx.changed();
  const wanted = new Set(allKeys);
  const replaced = new Set<number | string>([...diff.cloud.changedIds, ...diff.cloud.removedIds]);
  for (const side of ['cloud', 'pano'] as const) {
    for (const key of caches[side].keysOfPin(pin.id)) {
      const parsed = parseKey(key);
      const stale = parsed?.kind === 'cloud' && parsed.datasetId !== null && replaced.has(parsed.datasetId);
      if (!wanted.has(key) || stale) await caches[side].releaseMember(key, pin.id);
    }
    await caches[side].enforce();
  }
  for (const key of allKeys) caches[sideOf(key)].addMember(key, pin.id);
  for (const record of current.memory) {
    const cache = caches[sideOf(record.key.text)];
    if (cache.has(record.key.text)) continue;
    const writer = await cache.beginWrite(record.key, pin.id);
    try {
      await writer.write(record.bytes);
      await writer.commit({ length: record.bytes.byteLength, sha256: sha256(record.bytes) });
    } catch (error) {
      await writer.abort();
      throw error;
    }
  }
  const markComplete = (): void => {
    for (const t of current.tracked) t.item.complete = t.keys.every((k) => caches[sideOf(k)].has(k));
  };
  markComplete();
  ctx.changed();
  // 5. 無い記録だけを取得し、書いてから進捗を足す。
  const pending = current.tasks.filter((t) => !caches[t.side].has(t.key.text));
  const stop = new AbortController();
  const joined = AbortSignal.any([signal, stop.signal]);
  let failure: unknown = null;
  const worker = async (): Promise<void> => {
    for (let task = pending.shift(); task !== undefined && failure === null; task = pending.shift()) {
      try {
        await fetchOne(ctx, task, joined);
        markComplete();
        ctx.changed();
      } catch (error) {
        if (failure === null) failure = error;
        stop.abort();
      }
    }
  };
  await Promise.all(Array.from({ length: PIN_JOB_CONCURRENCY }, worker));
  if (signal.aborted) throw new IvionError('aborted');
  if (failure !== null) throw failure;
  // 7. 全部そろえば完了。
  markComplete();
  pin.state = 'done';
  pin.skipped = current.skipped;
  pin.skippedItems = current.skippedItems;
  pin.diff = null;
  pin.checkedAt = ctx.now();
  pin.reason = null;
  ctx.changed();
}

async function fetchOne(ctx: PinJobContext, task: FetchTask, signal: AbortSignal): Promise<void> {
  if (signal.aborted) throw new IvionError('aborted');
  const cache = ctx.caches[task.side];
  const writer = await cache.beginWrite(task.key, ctx.pin.id);
  try {
    if ('icon' in task.ref) {
      const bytes = await ctx.source.readIcon(task.ref.icon, Math.min(task.size, MAX_API_RESPONSE_BYTES));
      if (bytes.byteLength !== task.size) throw new IvionError('invalid', { reason: 'length' });
      await writer.write(bytes);
      await writer.commit({ length: bytes.byteLength, sha256: sha256(bytes) });
      return;
    }
    const got = await ctx.source.fetchTo(task.datasetId, task.ref, task.offset, task.size, writer, signal);
    if (task.expect !== undefined && (got.total !== task.expect.total || (task.expect.etag !== null && got.etag !== task.expect.etag))) throw new IvionError('invalid', { reason: 'length' });
    await writer.commit(got);
  } catch (error) {
    await writer.abort();
    throw error;
  }
}
