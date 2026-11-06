// キャッシュと PIN の DTO・引数の検証・上限の選択肢(詳細設計 §8.4、機能設計 §7.6・§7.12)。main・preload・レンダラが使う。
// shared は Node も electron も import しない。値にパス・URL・キーを載せない(例外は PinSkippedItem.ref の、クエリを除いた IVION の参照の文字列。詳細設計 §49.9)。
import type { ErrorKind } from './result.ts';

export const CACHE_KINDS = ['cloud', 'pano'] as const;
/** 点群(cloud)とパノラマ写真(pano)。 */
export type CacheKind = (typeof CACHE_KINDS)[number];

/** 上限の選択肢(GB。0 は無効)・既定・推奨値の余白(機能設計 §7.6)。 */
export const CACHE_LIMITS = {
  cloud: { options: [0, 1, 2, 5, 10, 20, 50, 100, 200, 500], default: 10, marginGb: 10 },
  pano: { options: [0, 0.5, 1, 2, 5, 10, 20, 50], default: 1, marginGb: 1 },
} as const satisfies Record<CacheKind, { readonly options: readonly number[]; readonly default: number; readonly marginGb: number }>;

/** 1 GB のバイト数(10^9。機能設計 §7.6)。 */
export const GB_BYTES = 1_000_000_000;

export const PIN_STATES = ['queued', 'estimating', 'shortage', 'fetching', 'done', 'stopped', 'checking', 'diff'] as const;
/** 待機中・見積もり中・容量不足・取得中・完了・中断・確認中・差分あり(機能設計 §7.7.4)。 */
export type PinState = (typeof PIN_STATES)[number];

/** 普段使いの書き込みの失敗(機能設計 §7.11)。 */
export type WriteFailure = 'diskFull' | 'diskError';

export interface CacheKindView {
  /** 上限(GB)。0 は無効。 */
  readonly limitGb: number;
  readonly usedBytes: number;
  /** PIN を含む記録の大きさ。 */
  readonly pinnedUsedBytes: number;
  /** PIN の見積もりの合計。 */
  readonly pinnedEstimateBytes: number;
  readonly writeFailure: WriteFailure | null;
  /** 起動時に索引を読めず、その種類を空にした。 */
  readonly indexReset: boolean;
}

export interface PinShortage {
  readonly neededBytes: number;
  readonly availableBytes: number;
  readonly recommendedBytes: number;
  /** 推奨値以上で最小の上限の選択肢。最大でも足りなければ null。 */
  readonly recommendedGb: number | null;
}

export interface PinDiffPart {
  readonly count: number;
  readonly bytes: number;
}

export interface PinDiffView {
  readonly added: PinDiffPart;
  /** bytes は新しく取る分、oldBytes は消す古い分。 */
  readonly changed: PinDiffPart & { readonly oldBytes: number };
  readonly removed: PinDiffPart;
  /** 取り直しに要る大きさ(追加と変更の新しい分)。 */
  readonly refetchBytes: number;
  /** 削除で消える大きさ(変更の古い分は changed.oldBytes)。 */
  readonly removeBytes: number;
}

/** 側ごとの進捗。件数は点群の側がノードとマスクの数、パノラマ写真の側が .nvr の枚数。 */
export interface PinSideProgress {
  readonly doneBytes: number;
  readonly estimateBytes: number;
  readonly doneCount: number;
  readonly totalCount: number;
}

export interface PinProgress {
  /** 済んだ大きさ(両側の和)。 */
  readonly doneBytes: number;
  /** 済んだ件数(点群のノードとマスク、.nvr、2D マップの画像、API の応答、アイコンの記録の数)。 */
  readonly doneCount: number;
  readonly totalCount: number;
  readonly cloud: PinSideProgress;
  readonly pano: PinSideProgress;
}

/** 側ごとの値(点群の側とパノラマ写真の側)。 */
export type PerSide<T> = { readonly cloud: T; readonly pano: T };

/** PIN の中断・失敗の理由。fileMissing は記録の欠け(詳細設計 §8.2.2・§8.10.4)、response は API の応答が 64 MiB を超えた(§8.6.2)。 */
export type PinReason = ErrorKind | 'fileMissing' | 'response';

/** 取得で飛ばした資源の種類(アイコン・データセット・パノラマ写真の .nvr・2D マップ。詳細設計 §49.9)。 */
export const PIN_SKIP_KINDS = ['icon', 'dataset', 'pano', 'map'] as const;
export type PinSkipKind = (typeof PIN_SKIP_KINDS)[number];

/**
 * 飛ばした理由。outside はインスタンスの外(他のオリジン・一覧に無いデータセット)、unsafe は形の読めない参照・パス、
 * forbidden・notFound は 403・404、invalid は応答の形の違い、unsupported は読めない版・形式(詳細設計 §49.9)。
 */
export const PIN_SKIP_REASONS = ['outside', 'unsafe', 'forbidden', 'notFound', 'invalid', 'unsupported'] as const;
export type PinSkipReason = (typeof PIN_SKIP_REASONS)[number];

/** 台帳と PinView に残す飛ばした資源の上限(件数そのものは PinView.skipped)。 */
export const MAX_PIN_SKIPPED_ITEMS = 50;
/** PinSkippedItem.ref の最大の長さ。 */
export const MAX_PIN_SKIP_REF_LENGTH = 256;

/** 飛ばした資源 1 件。ref はクエリとフラグメントを除いた参照(絶対 URL はオリジンとパス、データセットは ID)。 */
export interface PinSkippedItem {
  readonly kind: PinSkipKind;
  readonly ref: string;
  readonly reason: PinSkipReason;
}

/** 参照からクエリ(トークンが入りうる)とフラグメントを除き、長さを MAX_PIN_SKIP_REF_LENGTH に切る。絶対 URL はオリジンとパスにする。 */
export function skipRefText(ref: string): string {
  let text: string;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(ref)) {
    try {
      const url = new URL(ref);
      text = `${url.origin}${url.pathname}`;
    } catch {
      text = ref.replace(/[?#].*$/s, '');
    }
  } else text = ref.replace(/[?#].*$/s, '');
  return text.length > MAX_PIN_SKIP_REF_LENGTH ? text.slice(0, MAX_PIN_SKIP_REF_LENGTH) : text;
}

/** 形の正しい飛ばした資源 1 件か(台帳の読み直し)。 */
export function isPinSkippedItem(v: unknown): v is PinSkippedItem {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const r = v as Record<string, unknown>;
  return (PIN_SKIP_KINDS as readonly unknown[]).includes(r['kind']) && (PIN_SKIP_REASONS as readonly unknown[]).includes(r['reason']) && typeof r['ref'] === 'string' && r['ref'].length <= MAX_PIN_SKIP_REF_LENGTH;
}

/** PIN の行(台帳の行から控えを除き、サイトの名前・インスタンスの表示名・ログイン・進捗を足したもの。PIN はサイト単位で 1 つ)。 */
export interface PinView {
  readonly id: string;
  readonly instanceId: string;
  readonly instanceName: string;
  readonly loggedIn: boolean;
  /** そのインスタンスがオフライン(ログインが無い・接続できない)。 */
  readonly offline: boolean;
  readonly siteId: number;
  readonly siteName: string;
  readonly includePois: boolean;
  readonly state: PinState;
  /** 側ごとの見積もり(まだ求めていなければ 0)。 */
  readonly estimateBytes: PerSide<number>;
  /** 最後に差分を確かめた(取得を終えた)時刻(ミリ秒)。 */
  readonly checkedAt: number | null;
  /** 最後の取得で飛ばした(取得できなかった)件数(詳細設計 §49.3)。 */
  readonly skipped: number;
  /** 飛ばした資源(先頭の MAX_PIN_SKIPPED_ITEMS 件まで。詳細設計 §49.9)。 */
  readonly skippedItems: readonly PinSkippedItem[];
  /** 取得できなかったときの詳細なログがあるか(パスはメインだけが持つ。cache:open-log で開く。詳細設計 §49.10)。 */
  readonly hasSkipLog: boolean;
  /** 中断・確認の失敗・空きの不足の理由。 */
  readonly reason: PinReason | null;
  /** 足りない側ごと。容量不足でなければ null。 */
  readonly shortage: { readonly cloud?: PinShortage; readonly pano?: PinShortage } | null;
  /** 側ごとの差分。 */
  readonly diff: PerSide<PinDiffView> | null;
  readonly progress: PinProgress;
}

/** cache:get と cache:changed の値。 */
export interface CacheView {
  readonly cloud: CacheKindView;
  readonly pano: CacheKindView;
  readonly pins: readonly PinView[];
  /** 進行中のインスタンス単位・サイト単位の削除(機能設計 §35.7)。無ければ null(前の版の値は省く)。 */
  readonly deleting?: CacheDeleting | null;
}

// ---- インスタンス単位・サイト単位の削除(詳細設計 §35.2、機能設計 §35) ----

/** 削除の対象。siteId が null ならインスタンス全体。 */
export interface CacheScope {
  readonly instanceId: string;
  readonly siteId: number | null;
}

/** cache:usage の 1 行(サイトごと。両側の和)。 */
export interface CacheSiteUsage {
  readonly instanceId: string;
  readonly siteId: number;
  readonly usedBytes: number;
  /** うち PIN の所属を持つ記録の大きさ。 */
  readonly pinnedBytes: number;
}

/** cache:delete-scope の引数。keepPins が真なら PIN の所属を持つ記録と PIN の行を残す。 */
export interface CacheDeleteRequest extends CacheScope {
  readonly keepPins: boolean;
}

/** cache:delete-scope の戻り。 */
export interface CacheDeleteResult {
  readonly deletedBytes: number;
  readonly deletedCount: number;
  /** 台帳から除いた PIN の数(keepPins なら 0)。 */
  readonly removedPins: number;
}

/** 進行中の削除(cache:changed で送る)。 */
export interface CacheDeleting extends CacheScope {
  readonly doneBytes: number;
  readonly totalBytes: number;
}

/** インスタンスの ID の長さの上限(口の検査)。 */
export const MAX_SCOPE_INSTANCE_ID_LENGTH = 128;

/** cache:delete-scope の引数の検査。形が違えば null。インスタンスの ID は空でなく | を含まない文字列(キーの区切りと混ざらない)。 */
export function parseCacheDeleteRequest(v: unknown): CacheDeleteRequest | null {
  if (!isRecord(v)) return null;
  const { instanceId, siteId, keepPins } = v;
  if (typeof instanceId !== 'string' || instanceId === '' || instanceId.length > MAX_SCOPE_INSTANCE_ID_LENGTH || instanceId.includes('|')) return null;
  if (siteId !== null && !(typeof siteId === 'number' && Number.isSafeInteger(siteId) && siteId >= 0)) return null;
  if (typeof keepPins !== 'boolean') return null;
  return { instanceId, siteId, keepPins };
}

// ---- サイトごとのダウンロード(詳細設計 §49.2、機能設計 §49) ----

/** cache:download の引数(開いていないサイトでもよい)。 */
export interface CacheDownloadRequest {
  readonly instanceId: string;
  readonly siteId: number;
}

/** cache:download の引数の検査。形が違えば null。インスタンスの ID は cache:delete-scope と同じ規則、siteId は 0 以上の安全な整数。余分なキーは落とす。 */
export function parseCacheDownloadRequest(v: unknown): CacheDownloadRequest | null {
  if (!isRecord(v)) return null;
  const { instanceId, siteId } = v;
  if (typeof instanceId !== 'string' || instanceId === '' || instanceId.length > MAX_SCOPE_INSTANCE_ID_LENGTH || instanceId.includes('|')) return null;
  if (!(typeof siteId === 'number' && Number.isSafeInteger(siteId) && siteId >= 0)) return null;
  return { instanceId, siteId };
}

/** 索引のキーの文字列のインスタンスとサイト(5 種類とも 2 つ目と 3 つ目の要素。詳細設計 §8.2.1)。読めなければ null。 */
export function scopeOfKey(text: string): { readonly instanceId: string; readonly siteId: number } | null {
  const a = text.indexOf('|');
  if (a < 0) return null;
  const b = text.indexOf('|', a + 1);
  if (b < 0) return null;
  const c = text.indexOf('|', b + 1);
  const instanceId = text.slice(a + 1, b);
  const site = text.slice(b + 1, c < 0 ? undefined : c);
  if (instanceId === '' || !/^\d+$/.test(site)) return null;
  const siteId = Number(site);
  return Number.isSafeInteger(siteId) ? { instanceId, siteId } : null;
}

/** キーがその対象に入るか。 */
export function keyInScope(text: string, scope: CacheScope): boolean {
  const s = scopeOfKey(text);
  return s !== null && s.instanceId === scope.instanceId && (scope.siteId === null || s.siteId === scope.siteId);
}

/** 対象の大きさ(サイトごとの行の和)。 */
export function scopeUsage(rows: readonly CacheSiteUsage[], scope: CacheScope): { readonly usedBytes: number; readonly pinnedBytes: number } {
  let usedBytes = 0;
  let pinnedBytes = 0;
  for (const r of rows) {
    if (r.instanceId !== scope.instanceId || (scope.siteId !== null && r.siteId !== scope.siteId)) continue;
    usedBytes += r.usedBytes;
    pinnedBytes += r.pinnedBytes;
  }
  return { usedBytes, pinnedBytes };
}

/** PIN の操作の状態の組(機能設計 §7.7.4)。 */
export const RESUMABLE_STATES: readonly PinState[] = ['stopped', 'shortage', 'diff'];
export const CHECKABLE_STATES: readonly PinState[] = ['done', 'diff'];
export const CANCELLABLE_STATES: readonly PinState[] = ['queued', 'estimating', 'fetching', 'checking'];
/** オフラインで開ける PIN の状態(機能設計 §7.15.2)。 */
export const OFFLINE_OPENABLE_STATES: readonly PinState[] = ['done', 'diff'];

/** cache:changed を送る最短の間隔。 */
export const CACHE_CHANGED_INTERVAL_MS = 250;

export const isCacheKind = (v: unknown): v is CacheKind => v === 'cloud' || v === 'pano';

/** PIN の ID(メインが発番する UUID)。口では空でない文字列だけを通し、知らない ID は受け手が拒む。 */
export const MAX_PIN_ID_LENGTH = 64;
export const isPinId = (v: unknown): v is string => typeof v === 'string' && v !== '' && v.length <= MAX_PIN_ID_LENGTH;

/** cache:pin の取り回し番号は正の整数。 */
export const isPinHandle = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;

/** 上限の選択肢にあるか。 */
export const isCacheLimit = (kind: CacheKind, v: unknown): v is number => typeof v === 'number' && (CACHE_LIMITS[kind].options as readonly number[]).includes(v);

/** GB をバイトへ(gbBytes は試験の口で小さくできる)。 */
export const gbToBytes = (gb: number, gbBytes = GB_BYTES): number => Math.round(gb * gbBytes);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** cache:changed の形(preload の受け口。中身の検証はメインが正なので形だけ)。 */
export function isCacheView(v: unknown): v is CacheView {
  return isRecord(v) && isRecord(v['cloud']) && isRecord(v['pano']) && Array.isArray(v['pins']);
}
