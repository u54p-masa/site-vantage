// 台帳 pins.json(詳細設計 §8.2.2)。PIN はサイトごとに 1 行。形の検証・読み書き・起動時の状態・状態遷移(機能設計 §7.7.4)。純関数だけを置く。
import { CANCELLABLE_STATES, CHECKABLE_STATES, MAX_PIN_SKIPPED_ITEMS, PIN_STATES, type PinSkippedItem, isPinSkippedItem, type PerSide, type PinDiffView, type PinReason, type PinShortage, type PinState, RESUMABLE_STATES } from '../../shared/cache-api.ts';
import { ERROR_KINDS } from '../../shared/result.ts';
import { isCount, isSha, isText, isTime } from './cache-index.ts';

export const LEDGER_VERSION = 1;
export const LEDGER_FILE = 'pins.json';
export const LEDGER_BROKEN_FILE = 'pins.json.broken';

/** サイトの控え。応答は SHA-256 で記録を指す。 */
export interface SiteSnapshot {
  readonly name: string;
  readonly siteSha: string | null;
  readonly datasetsSha: string | null;
  readonly siteModelSha: string | null;
  /** images の本文の SHA-256(パノラマの表示の一覧。残していない古い PIN は null か無し。詳細設計 §21.3.4)。 */
  readonly imagesSha?: string | null;
  /** tiled_maps の本文の SHA-256(カラーの地図の一覧。残していない古い PIN は無し。詳細設計 §21.3.5)。 */
  readonly tiledMapsSha?: string | null;
  /** サイトの地理基準の記録の SHA-256(持たないサイト・残していない古い PIN は無し。詳細設計 §13.22.2)。 */
  readonly geoRefSha?: string | null;
  /** カラーの地図の階ごとの .nvr(2D マップの側の記録)。 */
  readonly tiledMaps?: readonly TiledMapSnapshot[];
}

/** カラーの地図の .nvr の控え。 */
export interface TiledMapSnapshot extends FileSnapshot {
  readonly id: number;
}

export interface FileSnapshot {
  readonly path: string;
  readonly etag: string | null;
  readonly size: number;
}

/** データセットの控え(点群の側)。 */
export interface DatasetSnapshot {
  readonly datasetId: number;
  readonly version: string;
  readonly hierarchyDigest: string;
  readonly transformSha: string;
  readonly metadataSha: string;
  readonly visibilityMetadataSha: string | null;
  readonly gridmap: FileSnapshot | null;
  /** グリッドマップの置き方(.yaml)。IVION に無い・残していない古い PIN は null か無し(詳細設計 §21.3.4)。 */
  readonly gridmapYaml?: FileSnapshot | null;
  /** 点群と可視性の記録の大きさ(見積もり)。 */
  readonly bytes: number;
  complete: boolean;
}

/** .nvr の控え(パノラマ写真の側)。 */
export interface ImageSnapshot {
  readonly imageId: number;
  readonly datasetId: number;
  readonly storage_file_path: string;
  readonly etag: string | null;
  readonly size: number;
  complete: boolean;
}

export interface IconSnapshot {
  readonly ref: string;
  readonly etag: string | null;
  readonly size: number;
  complete: boolean;
}

/** POI の控え(includePois のとき)。 */
export interface PoiSnapshot {
  readonly poisSha: string;
  readonly typesSha: string;
  readonly groupsSha: string;
  readonly icons: IconSnapshot[];
}

/** 確認中の前の状態(確認を取り消す・失敗したら戻す)。 */
export type CheckFrom = 'done' | 'diff';

export interface PinRecord {
  readonly id: string;
  readonly instanceId: string;
  readonly siteId: number;
  /** POI を含めるか。含めない古い記録は確認・再開で真に改める(詳細設計 §49.3)。 */
  includePois: boolean;
  state: PinState;
  checkFrom: CheckFrom | null;
  estimateBytes: { cloud: number; pano: number };
  /** 全体の件数(記録の数)。 */
  itemCount: number;
  /** 側ごとの件数(点群のノードとマスクの数、.nvr の枚数)。 */
  sideCounts: { cloud: number; pano: number };
  /** 最後の取得で飛ばした(取得できなかった)件数。古い台帳の行は 0(詳細設計 §49.3)。 */
  skipped: number;
  /** 最後の取得で飛ばした資源(先頭の MAX_PIN_SKIPPED_ITEMS 件まで)。古い台帳の行は空(詳細設計 §49.9)。 */
  skippedItems: PinSkippedItem[];
  /** 取得できなかったときの詳細なログのパス(最後の取得のもの。無ければ null。詳細設計 §49.10)。PinView には載せない。 */
  skipLog: string | null;
  checkedAt: number | null;
  reason: PinReason | null;
  shortage: { cloud?: PinShortage; pano?: PinShortage } | null;
  diff: PerSide<PinDiffView> | null;
  site: SiteSnapshot;
  datasets: DatasetSnapshot[];
  images: ImageSnapshot[];
  pois: PoiSnapshot | null;
}

/** 新しい PIN の行(待機中)。 */
export function newPin(id: string, instanceId: string, siteId: number, siteName: string, includePois: boolean): PinRecord {
  return {
    id,
    instanceId,
    siteId,
    includePois,
    state: 'queued',
    checkFrom: null,
    estimateBytes: { cloud: 0, pano: 0 },
    itemCount: 0,
    sideCounts: { cloud: 0, pano: 0 },
    skipped: 0,
    skippedItems: [],
    skipLog: null,
    checkedAt: null,
    reason: null,
    shortage: null,
    diff: null,
    site: { name: siteName, siteSha: null, datasetsSha: null, siteModelSha: null },
    datasets: [],
    images: [],
    pois: null,
  };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isShaOrNull = (v: unknown): v is string | null => v === null || isSha(v);
const isEtag = (v: unknown): v is string | null => v === null || typeof v === 'string';

function readFile(v: unknown): FileSnapshot | null | undefined {
  if (v === null) return null;
  if (!isRecord(v) || !isText(v['path']) || !isEtag(v['etag']) || !isCount(v['size'])) return undefined;
  return { path: v['path'], etag: v['etag'], size: v['size'] };
}

function readDataset(v: unknown): DatasetSnapshot | null {
  if (!isRecord(v)) return null;
  const gridmap = readFile(v['gridmap'] ?? null);
  const gridmapYaml = readFile(v['gridmapYaml'] ?? null);
  if (gridmapYaml === undefined) return null;
  if (!isCount(v['datasetId']) || !isText(v['version']) || !isText(v['hierarchyDigest']) || !isSha(v['transformSha']) || !isSha(v['metadataSha']) || !isShaOrNull(v['visibilityMetadataSha'] ?? null) || gridmap === undefined || !isCount(v['bytes']) || typeof v['complete'] !== 'boolean') return null;
  return { datasetId: v['datasetId'], version: v['version'], hierarchyDigest: v['hierarchyDigest'], transformSha: v['transformSha'], metadataSha: v['metadataSha'], visibilityMetadataSha: (v['visibilityMetadataSha'] ?? null) as string | null, gridmap, ...(gridmapYaml === null ? {} : { gridmapYaml }), bytes: v['bytes'], complete: v['complete'] };
}

function readImage(v: unknown): ImageSnapshot | null {
  if (!isRecord(v) || !isCount(v['imageId']) || !isCount(v['datasetId']) || !isText(v['storage_file_path']) || !isEtag(v['etag']) || !isCount(v['size']) || typeof v['complete'] !== 'boolean') return null;
  return { imageId: v['imageId'], datasetId: v['datasetId'], storage_file_path: v['storage_file_path'], etag: v['etag'], size: v['size'], complete: v['complete'] };
}

function readIcon(v: unknown): IconSnapshot | null {
  if (!isRecord(v) || !isText(v['ref']) || !isEtag(v['etag']) || !isCount(v['size']) || typeof v['complete'] !== 'boolean') return null;
  return { ref: v['ref'], etag: v['etag'], size: v['size'], complete: v['complete'] };
}

function readPois(v: unknown): PoiSnapshot | null | undefined {
  if (v === null || v === undefined) return null;
  if (!isRecord(v) || !isSha(v['poisSha']) || !isSha(v['typesSha']) || !isSha(v['groupsSha']) || !Array.isArray(v['icons'])) return undefined;
  const icons = v['icons'].map(readIcon);
  if (icons.includes(null)) return undefined;
  return { poisSha: v['poisSha'], typesSha: v['typesSha'], groupsSha: v['groupsSha'], icons: icons as IconSnapshot[] };
}

function readPart(v: unknown): { count: number; bytes: number } | null {
  return isRecord(v) && isCount(v['count']) && isCount(v['bytes']) ? { count: v['count'], bytes: v['bytes'] } : null;
}

function readDiff(v: unknown): PinDiffView | null {
  if (!isRecord(v)) return null;
  const added = readPart(v['added']);
  const changed = readPart(v['changed']);
  const removed = readPart(v['removed']);
  const oldBytes = isRecord(v['changed']) ? v['changed']['oldBytes'] : undefined;
  if (added === null || changed === null || removed === null || !isCount(oldBytes) || !isCount(v['refetchBytes']) || !isCount(v['removeBytes'])) return null;
  return { added, changed: { ...changed, oldBytes }, removed, refetchBytes: v['refetchBytes'], removeBytes: v['removeBytes'] };
}

function readShortage(v: unknown): PinShortage | null {
  if (!isRecord(v) || !isCount(v['neededBytes']) || !isCount(v['availableBytes']) || !isCount(v['recommendedBytes'])) return null;
  const gb = v['recommendedGb'];
  if (gb !== null && !(typeof gb === 'number' && Number.isFinite(gb))) return null;
  return { neededBytes: v['neededBytes'], availableBytes: v['availableBytes'], recommendedBytes: v['recommendedBytes'], recommendedGb: gb };
}

const isReason = (v: unknown): v is PinReason => v === 'fileMissing' || v === 'response' || (ERROR_KINDS as readonly unknown[]).includes(v);

/** カラーの地図の控えの列(形の違う行は捨てる)。 */
function readTiledMaps(v: readonly unknown[]): TiledMapSnapshot[] {
  const out: TiledMapSnapshot[] = [];
  for (const row of v) {
    if (!isRecord(row) || !isCount(row['id'])) continue;
    const file = readFile(row);
    if (file === null || file === undefined) continue;
    out.push({ id: row['id'], ...file });
  }
  return out;
}

/** 1 行の検証。型の違う行は null(その行だけを捨てる)。 */
export function readPin(v: unknown): PinRecord | null {
  if (!isRecord(v)) return null;
  const { id, instanceId, siteId, includePois, state, checkFrom, estimateBytes, itemCount, checkedAt, reason, site } = v;
  if (!isText(id) || !isText(instanceId) || !isCount(siteId) || typeof includePois !== 'boolean' || !(PIN_STATES as readonly unknown[]).includes(state)) return null;
  if (!isRecord(estimateBytes) || !isCount(estimateBytes['cloud']) || !isCount(estimateBytes['pano'])) return null;
  if (checkFrom != null && checkFrom !== 'done' && checkFrom !== 'diff') return null;
  if (checkedAt != null && !isTime(checkedAt)) return null;
  if (reason != null && !isReason(reason)) return null;
  if (!isRecord(site) || typeof site['name'] !== 'string' || !isShaOrNull(site['siteSha'] ?? null) || !isShaOrNull(site['datasetsSha'] ?? null) || !isShaOrNull(site['siteModelSha'] ?? null) || !isShaOrNull(site['imagesSha'] ?? null)) return null;
  const datasets = Array.isArray(v['datasets']) ? v['datasets'].map(readDataset) : [];
  const images = Array.isArray(v['images']) ? v['images'].map(readImage) : [];
  const pois = readPois(v['pois']);
  if (datasets.includes(null) || images.includes(null) || pois === undefined) return null;
  let shortage: PinRecord['shortage'] = null;
  if (isRecord(v['shortage'])) {
    if (Object.keys(v['shortage']).some((k) => k !== 'cloud' && k !== 'pano')) return null;
    const cloud = v['shortage']['cloud'] === undefined ? undefined : readShortage(v['shortage']['cloud']);
    const pano = v['shortage']['pano'] === undefined ? undefined : readShortage(v['shortage']['pano']);
    if (cloud === null || pano === null) return null;
    shortage = { ...(cloud === undefined ? {} : { cloud }), ...(pano === undefined ? {} : { pano }) };
  }
  let diff: PinRecord['diff'] = null;
  if (isRecord(v['diff'])) {
    const cloud = readDiff(v['diff']['cloud']);
    const pano = readDiff(v['diff']['pano']);
    if (cloud === null || pano === null) return null;
    diff = { cloud, pano };
  }
  return {
    id,
    instanceId,
    siteId,
    includePois,
    state: state as PinState,
    checkFrom: (checkFrom ?? null) as CheckFrom | null,
    estimateBytes: { cloud: estimateBytes['cloud'], pano: estimateBytes['pano'] },
    itemCount: isCount(itemCount) ? itemCount : 0,
    sideCounts: isRecord(v['sideCounts']) && isCount(v['sideCounts']['cloud']) && isCount(v['sideCounts']['pano']) ? { cloud: v['sideCounts']['cloud'], pano: v['sideCounts']['pano'] } : { cloud: 0, pano: 0 },
    skipped: isCount(v['skipped']) ? v['skipped'] : 0,
    skipLog: typeof v['skipLog'] === 'string' && v['skipLog'] !== '' && v['skipLog'].length <= 4096 ? v['skipLog'] : null,
    skippedItems: Array.isArray(v['skippedItems']) ? v['skippedItems'].filter(isPinSkippedItem).slice(0, MAX_PIN_SKIPPED_ITEMS).map((i) => ({ kind: i.kind, ref: i.ref, reason: i.reason })) : [],
    checkedAt: (checkedAt ?? null) as number | null,
    reason: (reason ?? null) as PinReason | null,
    shortage,
    diff,
    site: {
      name: site['name'],
      siteSha: (site['siteSha'] ?? null) as string | null,
      datasetsSha: (site['datasetsSha'] ?? null) as string | null,
      siteModelSha: (site['siteModelSha'] ?? null) as string | null,
      ...(isSha(site['imagesSha']) ? { imagesSha: site['imagesSha'] } : {}),
      ...(isSha(site['tiledMapsSha']) ? { tiledMapsSha: site['tiledMapsSha'] } : {}),
      ...(isSha(site['geoRefSha']) ? { geoRefSha: site['geoRefSha'] } : {}),
      ...(Array.isArray(site['tiledMaps']) ? { tiledMaps: readTiledMaps(site['tiledMaps']) } : {}),
    },
    datasets: datasets as DatasetSnapshot[],
    images: images as ImageSnapshot[],
    pois,
  };
}

/** 台帳の検証。全体の形が違えば null(退避して PIN 無しで始める)。行の型違いはその行だけを捨てる。 */
export function parseLedger(text: string): PinRecord[] | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(value) || value['version'] !== LEDGER_VERSION || !Array.isArray(value['pins'])) return null;
  const pins: PinRecord[] = [];
  const ids = new Set<string>();
  const sites = new Set<string>();
  for (const row of value['pins']) {
    const pin = readPin(row);
    const site = pin === null ? '' : `${pin.instanceId}|${pin.siteId}`;
    if (pin === null || ids.has(pin.id) || sites.has(site)) continue;
    ids.add(pin.id);
    sites.add(site);
    pins.push(pin);
  }
  return pins;
}

export function serializeLedger(pins: readonly PinRecord[]): string {
  return JSON.stringify({ version: LEDGER_VERSION, pins });
}

/** 起動時の状態を戻す: 待機中・見積もり中・取得中は中断、確認中は確認の前の状態。 */
export function recoverPinStates(pins: PinRecord[]): void {
  for (const pin of pins) {
    if (pin.state === 'queued' || pin.state === 'estimating' || pin.state === 'fetching') pin.state = 'stopped';
    else if (pin.state === 'checking') pin.state = pin.checkFrom ?? 'done';
    pin.checkFrom = null;
  }
}

/** 記録の欠け: どの状態でも中断にし、理由を fileMissing にする(オフラインの一覧から外れる)。 */
export function markFileMissing(pin: PinRecord): void {
  pin.state = 'stopped';
  pin.checkFrom = null;
  pin.reason = 'fileMissing';
}

export type PinOperation = 'resume' | 'check' | 'cancel' | 'unpin';

/** 状態がその操作を受けるか(機能設計 §7.7.4)。解除はどの状態でも受ける。 */
export function acceptsOperation(state: PinState, operation: PinOperation): boolean {
  switch (operation) {
    case 'resume':
      return RESUMABLE_STATES.includes(state);
    case 'check':
      return CHECKABLE_STATES.includes(state);
    case 'cancel':
      return CANCELLABLE_STATES.includes(state);
    case 'unpin':
      return true;
  }
}

/** 取り消したときの状態: 確認中は確認の前、他は中断。 */
export function cancelledState(pin: Pick<PinRecord, 'state' | 'checkFrom'>): PinState {
  return pin.state === 'checking' ? (pin.checkFrom ?? 'done') : 'stopped';
}
