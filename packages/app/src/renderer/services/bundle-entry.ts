// bundle の入口の画面の判断(詳細設計 §72.7)。画面の部品は配線と表示だけを持ち、入口の種類で何を出すか・自動で開く条件・解凍の割合・開けなかった理由の文言はここで決める。
import { GB_BYTES } from '../../shared/cache-api.ts';
import { BUNDLE_CAPABILITIES, IVION_CAPABILITIES, type InstanceView, type SiteCapabilities, type SiteView } from '../../shared/bridge-api.ts';
import type { ErrorKind, ResultError } from '../../shared/result.ts';
import type { NoticeParams } from './notice.service.ts';
import type { DatasetRow } from './site.service.ts';

/** 入口が bundle の行か(§72.6.1)。 */
export function isBundleEntry(entry: Pick<InstanceView, 'kind'> | null): boolean {
  return entry?.kind === 'bundle';
}

/** サイトの情報にダウンロードとキャッシュの行を出す入口か(IVION だけ。bundle はキャッシュを持たない。§72.7.1)。 */
export function entryHasCache(entry: Pick<InstanceView, 'kind'> | null): boolean {
  return entry !== null && !isBundleEntry(entry);
}

/** サイトの一覧を読んだ後に自動で開くか。bundle の入口で、サイトが 1 件のときだけ(IVION の入口は 1 件でも開かない。§72.7.2)。 */
export function shouldAutoOpen(entry: Pick<InstanceView, 'kind'> | null, sites: readonly SiteView[]): boolean {
  return isBundleEntry(entry) && sites.length === 1;
}

/**
 * 設定(クロップ・スペースクリア・ドールハウス・POI の絞り込み・簡易物理)とプロジェクトを引く鍵(§72.7.4)。
 * 開き終えた後は site:open の recordKey。IVION は開き終える前もインスタンスの ID(サイトを選んだ時点で引いていた今までの動きを保つ。recordKey も同じ値)。
 * bundle は開き終えるまで鍵が決まらない(serial から求める)ので null。
 */
export function settingsKey(recordKey: string | null, entry: Pick<InstanceView, 'id' | 'kind'> | null): string | null {
  if (recordKey !== null) return recordKey;
  return entry !== null && entry.kind === 'ivion' ? entry.id : null;
}

/** 解凍の進み具合(DatasetRow.extract。バイト数)。 */
export interface ExtractProgress {
  readonly done: number;
  readonly total: number;
}

/** 解凍の割合(切り捨ての百分率、0〜100)。total が 0 なら 0。 */
export function extractPercent(p: ExtractProgress): number {
  if (!(p.total > 0)) return 0;
  return Math.min(100, Math.max(0, Math.floor((p.done / p.total) * 100)));
}

/** 左パネルに出す解凍中のデータセット(準備中で extract のある行だけ。§72.7.3)。 */
export function extractingRows(rows: readonly DatasetRow[]): { readonly id: number; readonly label: string; readonly percent: number }[] {
  return rows.flatMap((d) => (d.state === 'preparing' && d.extract != null ? [{ id: d.id, label: d.label, percent: extractPercent(d.extract) }] : []));
}

/** パスを max 字に収める。越えれば先頭を「…」にして末尾(ファイル名の側)を残す。 */
export function shortenPath(path: string, max: number): string {
  if (path.length <= max) return path;
  return `…${path.slice(path.length - (max - 1))}`;
}

/** bundle の入口で、辞書の bundle.errors に文言を持つ開けなかった理由(§72.7.5)。 */
export const BUNDLE_ERROR_KINDS: readonly ErrorKind[] = ['noSpace', 'invalid', 'notFound'];

/** 空きの不足の数字(GB、小数 1 桁)。noSpace で stats に needBytes と freeBytes があるときだけ。ほかは null。 */
export function bundleErrorParams(error: Pick<ResultError, 'kind' | 'stats'>): NoticeParams | null {
  if (error.kind !== 'noSpace') return null;
  const need = error.stats?.['needBytes'];
  const free = error.stats?.['freeBytes'];
  if (typeof need !== 'number' || typeof free !== 'number') return null;
  const gb = (bytes: number): string => (bytes / GB_BYTES).toFixed(1);
  return { need: gb(need), free: gb(free) };
}

/** サイトを開けなかったときの文言の鍵(外の文・理由・差し込む値)。 */
export interface OpenFailureText {
  readonly key: string;
  readonly reasonKey: string;
  readonly params: NoticeParams;
}

/**
 * サイトを開けなかった知らせ(NOTICE_DATASETS)の文言。IVION の入口は今までどおり datasets.failed と errors.<kind>。
 * bundle の入口は bundle.openFailed で、BUNDLE_ERROR_KINDS は bundle.errors.<kind>(noSpace は数字があるときだけ)、ほかは errors.<kind>。
 */
export function openFailureText(n: { readonly kind: string; readonly params?: NoticeParams }, bundle: boolean): OpenFailureText {
  const params = n.params ?? {};
  if (!bundle) return { key: 'datasets.failed', reasonKey: `errors.${n.kind}`, params };
  const own = BUNDLE_ERROR_KINDS.includes(n.kind as ErrorKind) && (n.kind !== 'noSpace' || n.params !== undefined);
  return { key: 'bundle.openFailed', reasonKey: own ? `bundle.errors.${n.kind}` : `errors.${n.kind}`, params };
}

/**
 * 開いているサイトの機能の有無(§72.7.6)。開き終えたら site:open の capabilities。bundle の入口でサイトを開いている途中は BUNDLE_CAPABILITIES
 * (開き終える前に押せない区画が一瞬押せるようにならないため)。サイトを開いていない間と、IVION のサイトを開いている途中は IVION_CAPABILITIES(今の画面)。
 */
export function siteCapabilities(opened: SiteCapabilities | null, entry: Pick<InstanceView, 'kind'> | null, siteSelected: boolean): SiteCapabilities {
  if (opened !== null) return opened;
  return siteSelected && isBundleEntry(entry) ? BUNDLE_CAPABILITIES : IVION_CAPABILITIES;
}

/** 計測の座標系の「地理座標」の選択肢の状態(§72.7.6)。サイトが地理座標を持たない(bundle)なら unsupported、地理基準が読めていなければ unavailable(§13.22.4)。 */
export function geoCoordsState(c: SiteCapabilities, toGeo: unknown): 'ok' | 'unavailable' | 'unsupported' {
  if (!c.geoRef) return 'unsupported';
  return toGeo === null ? 'unavailable' : 'ok';
}

/** 押せないボタンのツールチップ(§72.7.6)。押せないときだけ「{name} — bundle では使えません」(bundle.unsupported)。name は今の title の文言。 */
export function unsupportedTitle(t: (key: string, params?: Readonly<Record<string, string | number>>) => string, name: string, unsupported: boolean): string {
  return unsupported ? t('bundle.unsupported', { name }) : name;
}

/**
 * 簡易物理(§65.12)へ渡すサイト。3D モデルを使えない(旗が偽の)サイトでは null にして索引を作らない。
 * 開いている番号・設定の鍵・選んでいるサイトがそろえばその組を返す。bundle では鍵が記録の鍵で、サイトは見本の 1 件(BUNDLE_SITE_ID)になる(手順 6 で 3D モデルを使えるようにした。索引は IVION と同じくディスクに残る。点群の版は §72.10.5)。
 */
export function physicsSite(handle: number | null, key: string | null, opened: { readonly id: number } | null, c: SiteCapabilities): { readonly handle: number; readonly instanceId: string; readonly siteId: number } | null {
  if (!c.model3d || handle === null || key === null || opened === null) return null;
  return { handle, instanceId: key, siteId: opened.id };
}
