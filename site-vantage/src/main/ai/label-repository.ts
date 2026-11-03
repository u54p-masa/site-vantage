// ラベルの記録の読み書き(詳細設計 §15.8.1・§15.8.4、機能設計 §14.10)。保存先の口のラベルの操作だけに依り、保存先の種類を知らない。
// 置き換えの順: 新しい記録の点の指しのファイルを書く → 新しい記録を書く → 古い記録を消す。新しい側で失敗したら書いた分を消し、
// 古い記録を消せなければ superseded: true を書いて一覧から外す。一覧のときに superseded と、同じ名前の古いほうを消す。
// 戻りは Result(例外を外へ出さない)。値に保存先の原文・パスを載せない。
import { createHash } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { AI_LIMITS, isAiMethod, type CloudVersion, type LabelBounds, type LabelRecord, type LabelRow, type LabelSaveRequest } from '../../shared/ai-api.ts';
import { decodeLabelPoints, isLabelFileSize, type LabelZip } from '../../shared/label-codec.ts';
import { err, ok, type Result } from '../../shared/result.ts';
import { InvalidArgumentError, StorageError, type LabelEntry, type PlacementScope, type RecordId, type StorageProvider } from '../model3d/storage-provider.ts';

/** ラベルの範囲(配置と同じ。インスタンスの URL は正規化の後、サイト ID)。 */
export type LabelScope = PlacementScope;

/** 使う保存先の口の操作。 */
export type LabelStorage = Pick<
  StorageProvider,
  'isRecordId' | 'listLabels' | 'getLabel' | 'newLabelId' | 'putLabel' | 'removeLabel' | 'writeLabelFile' | 'readLabelFile' | 'removeLabelInstance'
>;

export const POINTS_FILE_NAME = 'points.svl';
export const LABEL_SCHEMA_VERSION = 1;
export const LABEL_COLOR_COUNT = 12;

/** main の圧縮(zlib の deflate-raw。renderer の CompressionStream と同じ形式)。 */
export const zlibZip: LabelZip = {
  async deflate(data) {
    return new Uint8Array(deflateRawSync(data));
  },
  async inflate(data, maxBytes) {
    try {
      // maxOutputLength は 1 以上が要る。0 の上限は空の展開だけを受ける。
      const out = new Uint8Array(inflateRawSync(data, { maxOutputLength: Math.max(1, maxBytes) }));
      return out.length > maxBytes ? null : out;
    } catch {
      return null;
    }
  },
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const isVec3 = (v: unknown): v is [number, number, number] => Array.isArray(v) && v.length === 3 && v.every(isFiniteNumber);
const isHex64 = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const isShortString = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
// 文字数は符号位置で数える(サロゲートの組を 1 字)。
const charLength = (s: string): number => [...s].length;

/** 名前: 前後の空白を除いて 1〜64 字。除いた名前を返す。 */
export function normalizeLabelName(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const name = v.trim();
  return name.length > 0 && charLength(name) <= AI_LIMITS.labelNameMax ? name : null;
}

export const isLabelColor = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < LABEL_COLOR_COUNT;

function isCloudVersion(v: unknown): v is CloudVersion {
  return isRecord(v) && isHex64(v['metadataSha256']) && isHex64(v['hierarchySha256']) && isCount(v['octreeLength']);
}

function isBounds(v: unknown): v is LabelBounds {
  return isRecord(v) && isVec3(v['min']) && isVec3(v['max']) && v['min'].every((x, i) => x <= (v['max'] as number[])[i]!);
}

/** 記録の中身(pointsFile と superseded を除く)を確かめて、知っているキーだけの写しにする。形が違えば null。 */
export function parseLabelBody(v: unknown): Omit<LabelRecord, 'pointsFile' | 'superseded'> | null {
  if (!isRecord(v) || v['schemaVersion'] !== LABEL_SCHEMA_VERSION) return null;
  const name = normalizeLabelName(v['name']);
  if (name === null || !isLabelColor(v['color'])) return null;
  const createdAt = v['createdAt'];
  if (typeof createdAt !== 'string' || createdAt.length > 64 || Number.isNaN(Date.parse(createdAt))) return null;
  if (!isAiMethod(v['method']) || !isShortString(v['prompt'], AI_LIMITS.sentenceMax) || !isShortString(v['samPrompt'], AI_LIMITS.sentenceMax)) return null;
  const models = v['models'];
  if (!Array.isArray(models) || models.length > 16 || !models.every((m) => isRecord(m) && isShortString(m['id'], 256) && isShortString(m['revision'], 256))) return null;
  if (!isCount(v['tier']) || !isShortString(v['precision'], 64) || !isShortString(v['form'], 64)) return null;
  const c = v['conditions'];
  if (!isRecord(c) || !isFiniteNumber(c['radius']) || !isFiniteNumber(c['ratio']) || !isFiniteNumber(c['threshold'])) return null;
  const panoramas = v['panoramas'];
  if (!Array.isArray(panoramas) || panoramas.length > AI_LIMITS.countMax || !panoramas.every((p) => isRecord(p) && isCount(p['imageId']) && isFiniteNumber(p['radius']))) return null;
  const skipped = v['skipped'];
  if (!isRecord(skipped) || !Object.entries(skipped).every(([k, n]) => k.length <= 64 && isCount(n))) return null;
  const datasets = v['datasets'];
  if (!isRecord(datasets) || !Object.entries(datasets).every(([k, d]) => /^\d{1,10}$/.test(k) && (d === null || isCloudVersion(d)))) return null;
  const pointCount = v['pointCount'];
  if (!isCount(pointCount) || pointCount > AI_LIMITS.labelPointsMax || !isBounds(v['bounds'])) return null;
  return {
    schemaVersion: LABEL_SCHEMA_VERSION,
    name,
    color: v['color'],
    createdAt,
    method: v['method'],
    prompt: v['prompt'] as string,
    samPrompt: v['samPrompt'] as string,
    models: models.map((m) => ({ id: m.id as string, revision: m.revision as string })),
    tier: v['tier'],
    precision: v['precision'] as string,
    form: v['form'] as string,
    conditions: { radius: c['radius'], ratio: c['ratio'], threshold: c['threshold'] },
    panoramas: panoramas.map((p) => ({ imageId: p.imageId as number, radius: p.radius as number })),
    skipped: { ...(skipped as Record<string, number>) },
    datasets: Object.fromEntries(Object.entries(datasets as Record<string, CloudVersion | null>).map(([k, d]) => [k, d === null ? null : { metadataSha256: d.metadataSha256, hierarchySha256: d.hierarchySha256, octreeLength: d.octreeLength }])),
    pointCount,
    bounds: { min: [...(v['bounds'] as LabelBounds).min], max: [...(v['bounds'] as LabelBounds).max] },
  };
}

type Readable = { readonly kind: 'ok'; readonly id: RecordId; readonly record: LabelRecord; readonly raw: unknown; readonly superseded: boolean };
type NotReadable = { readonly kind: 'unreadable'; readonly id: RecordId; readonly reason: 'schema' | 'shape' | 'pointsMissing'; readonly raw: unknown; readonly superseded: boolean };

/** 保存先の記録を読めるかに分ける。 */
function classifyEntry(entry: LabelEntry): Readable | NotReadable {
  const raw = entry.content;
  const superseded = isRecord(raw) && raw['superseded'] === true;
  const unreadable = (reason: NotReadable['reason']): NotReadable => ({ kind: 'unreadable', id: entry.id, reason, raw, superseded });
  if (isRecord(raw) && typeof raw['schemaVersion'] === 'number' && raw['schemaVersion'] > LABEL_SCHEMA_VERSION) return unreadable('schema');
  const body = parseLabelBody(raw);
  if (body === null || !isRecord(raw)) return unreadable('shape');
  const pf = raw['pointsFile'];
  if (!isRecord(pf) || pf['name'] !== POINTS_FILE_NAME || !isCount(pf['size']) || !isHex64(pf['sha256'])) return unreadable('shape');
  const file = entry.files.find((f) => f.name === POINTS_FILE_NAME);
  if (file === undefined || file.size !== pf['size']) return unreadable('pointsMissing');
  return { kind: 'ok', id: entry.id, record: { ...body, pointsFile: { name: POINTS_FILE_NAME, size: pf['size'], sha256: pf['sha256'] } }, raw, superseded };
}

function rowOf(e: Readable | NotReadable): LabelRow {
  if (e.kind === 'ok') {
    const r = e.record;
    return { id: e.id, name: r.name, color: r.color, createdAt: r.createdAt, pointCount: r.pointCount, bounds: r.bounds, datasets: r.datasets, readable: true, reason: null };
  }
  const raw = isRecord(e.raw) ? e.raw : {};
  return {
    id: e.id,
    name: typeof raw['name'] === 'string' ? raw['name'].slice(0, AI_LIMITS.labelNameMax) : '',
    color: isLabelColor(raw['color']) ? raw['color'] : 0,
    createdAt: typeof raw['createdAt'] === 'string' ? raw['createdAt'].slice(0, 64) : '',
    pointCount: 0,
    bounds: null,
    datasets: {},
    readable: false,
    reason: e.reason,
  };
}

/** 失敗を Result の誤りへ写す(保存先の原文を載せない)。 */
function failure(e: unknown): Result<never> {
  if (e instanceof StorageError) return { ok: false, error: e.toResultError() };
  if (e instanceof InvalidArgumentError) return err('invalidArgument');
  return err('storageUnavailable');
}

const sha256Hex = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');

export interface LabelRepositoryOptions {
  /** 既定は zlibZip。 */
  readonly zip?: LabelZip;
}

/** ラベルの記録の窓口。保存先の口を 1 つ受けて作る(main の起動で 3D モデルと同じ保存先を渡す)。 */
export class LabelRepository {
  readonly #storage: LabelStorage;
  readonly #zip: LabelZip;

  constructor(storage: LabelStorage, options: LabelRepositoryOptions = {}) {
    this.#storage = storage;
    this.#zip = options.zip ?? zlibZip;
  }

  /** 記録を全部読み、superseded と同じ名前の古いほうを消してから(消せなくても一覧から外す)、行を返す。 */
  async list(scope: LabelScope): Promise<Result<LabelRow[]>> {
    try {
      return ok((await this.#entries(scope)).map(rowOf));
    } catch (e) {
      return failure(e);
    }
  }

  /** 片付けの後の記録(createdAt の昇順、同じなら ID の順)。 */
  async #entries(scope: LabelScope): Promise<(Readable | NotReadable)[]> {
    const listing = await this.#storage.listLabels(scope);
    const all = listing.records.map(classifyEntry);
    const kept: (Readable | NotReadable)[] = [];
    const drop: RecordId[] = [];
    for (const e of all) {
      if (e.superseded) drop.push(e.id);
      else kept.push(e);
    }
    // 印も書けずに同じ名前の記録が 2 つ残ったときは、createdAt の新しいほうを採る。
    const byName = new Map<string, Readable>();
    for (const e of kept) {
      if (e.kind !== 'ok') continue;
      const other = byName.get(e.record.name);
      if (other === undefined) {
        byName.set(e.record.name, e);
        continue;
      }
      const newer = Date.parse(e.record.createdAt) > Date.parse(other.record.createdAt) ? e : other;
      drop.push((newer === e ? other : e).id);
      byName.set(e.record.name, newer);
    }
    for (const id of drop) await this.#storage.removeLabel(scope, id).catch(() => undefined);
    const dropped = new Set<string>(drop);
    const rows: (Readable | NotReadable)[] = kept.filter((e) => !dropped.has(e.id));
    // JSON として読めない記録も読めないとして出す(削除だけを受ける)。
    for (const u of listing.unreadable) rows.push({ kind: 'unreadable', id: u.id, reason: 'shape', raw: null, superseded: false });
    const created = (e: Readable | NotReadable): string => (e.kind === 'ok' ? e.record.createdAt : isRecord(e.raw) && typeof e.raw['createdAt'] === 'string' ? e.raw['createdAt'] : '');
    return rows.sort((a, b) => (created(a) < created(b) ? -1 : created(a) > created(b) ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  /** 読める記録を 1 件。ID の形が違えば invalidArgument、読めなければ corrupt。 */
  async #readable(scope: LabelScope, id: string): Promise<Readable> {
    if (!this.#storage.isRecordId(id)) throw new InvalidArgumentError();
    const e = classifyEntry(await this.#storage.getLabel(scope, id));
    if (e.kind !== 'ok' || e.superseded) throw new StorageError('corrupt');
    return e;
  }

  /** 点の指しのファイルのバイト列(renderer が復号する)。大きさと SHA-256 が記録と違えば corrupt。 */
  async load(scope: LabelScope, id: string): Promise<Result<Uint8Array>> {
    try {
      const e = await this.#readable(scope, id);
      const bytes = await this.#storage.readLabelFile(scope, e.id, POINTS_FILE_NAME);
      if (bytes.length !== e.record.pointsFile.size || sha256Hex(bytes) !== e.record.pointsFile.sha256) return err('corrupt');
      return ok(bytes);
    } catch (e) {
      return failure(e);
    }
  }

  /**
   * 保存。記録と点の指しを確かめ(上限・形・点数の合計)、同じ名前があり置き換える ID でなければ duplicate。
   * 新しいファイル → 新しい記録 → 古い記録の削除 の順に書く。
   */
  async save(scope: LabelScope, request: Pick<LabelSaveRequest, 'record' | 'points' | 'replaceId'>): Promise<Result<{ id: string }>> {
    try {
      const body = parseLabelBody(request.record);
      const points = request.points;
      if (body === null || !(points instanceof Uint8Array) || !isLabelFileSize(points.length)) return err('invalidArgument');
      const replaceId = request.replaceId;
      if (replaceId !== null && (typeof replaceId !== 'string' || !this.#storage.isRecordId(replaceId))) return err('invalidArgument');
      const decoded = await decodeLabelPoints(points, this.#zip, body.pointCount);
      if (!decoded.ok) return err('invalidArgument');
      const entries = await this.#entries(scope);
      if (replaceId !== null && !entries.some((e) => e.id === replaceId)) return err('notFound');
      if (entries.some((e) => e.kind === 'ok' && e.record.name === body.name && e.id !== replaceId)) return err('duplicate');
      const old = replaceId === null ? null : (entries.find((e) => e.id === replaceId) ?? null);

      const id = this.#storage.newLabelId();
      const record: LabelRecord = { ...body, pointsFile: { name: POINTS_FILE_NAME, size: points.length, sha256: sha256Hex(points) } };
      try {
        await this.#storage.writeLabelFile(scope, id, POINTS_FILE_NAME, points);
        await this.#storage.putLabel(scope, id, record);
      } catch (e) {
        // 新しい側の失敗: 書いた分を消し、古い記録に触れない。
        await this.#storage.removeLabel(scope, id).catch(() => undefined);
        throw e;
      }
      if (old !== null) {
        try {
          await this.#storage.removeLabel(scope, old.id);
        } catch {
          // 消せなければ置き換え済みの印を書いて一覧から外す(次の一覧で消す)。印も書けなければ同じ名前の新しいほうを一覧が採る。
          const raw = isRecord(old.raw) ? old.raw : null;
          if (raw !== null) await this.#storage.putLabel(scope, old.id, { ...raw, superseded: true }).catch(() => undefined);
        }
      }
      return ok({ id });
    } catch (e) {
      return failure(e);
    }
  }

  /** 名前の変更。同じ名前の別の記録があれば duplicate、読めない記録は corrupt。 */
  async rename(scope: LabelScope, id: string, name: string): Promise<Result<void>> {
    try {
      const next = normalizeLabelName(name);
      if (next === null) return err('invalidArgument');
      const e = await this.#readable(scope, id);
      const entries = await this.#entries(scope);
      if (entries.some((o) => o.kind === 'ok' && o.id !== e.id && o.record.name === next)) return err('duplicate');
      await this.#storage.putLabel(scope, e.id, { ...e.record, name: next });
      return ok(undefined);
    } catch (e) {
      return failure(e);
    }
  }

  /** 削除(読めない記録も受ける)。 */
  async remove(scope: LabelScope, id: string): Promise<Result<void>> {
    try {
      if (!this.#storage.isRecordId(id)) return err('invalidArgument');
      await this.#storage.removeLabel(scope, id);
      return ok(undefined);
    } catch (e) {
      return failure(e);
    }
  }

  /** インスタンスの削除で、そのインスタンスの範囲のラベルを全部消す。 */
  async removeInstance(instanceUrl: string): Promise<Result<void>> {
    try {
      await this.#storage.removeLabelInstance(instanceUrl);
      return ok(undefined);
    } catch (e) {
      return failure(e);
    }
  }
}
