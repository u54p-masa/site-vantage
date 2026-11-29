// 左パネルの情報のサブパネルの行(機能設計 §57.4、詳細設計 §57.4)。Angular に依存しない。
import type { AuthView, InstanceView, SiteView } from '../../shared/bridge-api.ts';
import type { PinSkippedItem, PinView } from '../../shared/cache-api.ts';

/** サブパネルの 1 行(項目名と値)。 */
export interface InfoRow {
  /** 行の識別(値の要素の data-testid の接尾辞)。 */
  readonly key: string;
  readonly label: string;
  readonly value: string;
  /** 値のツールチップ(無ければ出さない)。 */
  readonly title?: string;
}

export type Translate = (key: string, params?: Readonly<Record<string, unknown>>) => string;

/** 開いているサイトでだけ分かる値(選んだサイトが開いているときに渡す)。 */
export interface OpenSiteStats {
  readonly shown: number;
  readonly total: number;
  readonly points: number;
  /** サイトの箱の幅・奥行き・高さ(m)。箱がまだ無ければ null。 */
  readonly size: readonly [number, number, number] | null;
}

/** サイトの情報の行。選んでいなければ null。open が null(選んだサイトが開いていない)ならデータセット・点数・範囲を出さない。cache(キャッシュの行。詳細設計 §57.11)は最後に並べる。 */
export function siteInfoRows(site: SiteView | null, open: OpenSiteStats | null, t: Translate, cache: readonly InfoRow[] = []): readonly InfoRow[] | null {
  if (site === null) return null;
  const rows: InfoRow[] = [
    { key: 'name', label: t('siteInfo.name'), value: site.name },
    { key: 'description', label: t('siteInfo.description'), value: site.description },
    { key: 'id', label: t('siteInfo.id'), value: String(site.id) },
  ];
  if (open === null) return [...rows, ...cache];
  const size = open.size;
  rows.push(
    { key: 'datasets', label: t('siteInfo.datasets'), value: t('siteInfo.datasetsValue', { shown: open.shown, total: open.total }) },
    { key: 'points', label: t('siteInfo.points'), value: open.points.toLocaleString() },
    { key: 'extent', label: t('siteInfo.extent'), value: size === null ? '' : t('siteInfo.extentValue', { x: size[0].toFixed(1), y: size[1].toFixed(1), z: size[2].toFixed(1) }) },
    ...cache,
  );
  return rows;
}

/** 大きさの書き方(formatCacheSize を渡す。0 以下は null)。 */
export type SizeFormat = (bytes: number) => string | null;

/** サイトのキャッシュの状況(詳細設計 §57.11)。pin は接続しているインスタンスのそのサイトの PIN(無ければ null)。 */
export interface SiteCacheInfo {
  readonly pin: Pick<PinView, 'state' | 'estimateBytes' | 'progress' | 'skipped' | 'skippedItems' | 'checkedAt'> | null;
  /** 取得の割合(donePercent。PIN が無ければ 0)。 */
  readonly percent: number;
  /** そのサイトのキャッシュ全体の大きさ。 */
  readonly usedBytes: number;
  /** うち PIN の所属を持つ記録の大きさ。 */
  readonly pinnedBytes: number;
}

/** 手元の時刻の YYYY-MM-DD HH:mm。 */
export function formatDateTime(ms: number): string {
  const d = new Date(ms);
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** キャッシュ全体の大きさと内訳(機能設計 §49.12・§57.8)。0 なら null。 */
export function siteCacheValue(usedBytes: number, pinnedBytes: number, t: Translate, size: SizeFormat): string | null {
  const total = size(usedBytes);
  if (total === null) return null;
  if (!(pinnedBytes > 0)) return total;
  const other = usedBytes - pinnedBytes;
  if (!(other > 0)) return t('siteInfo.cacheAllPinned', { total });
  return t('siteInfo.cacheSplit', { total, pinned: size(pinnedBytes) ?? '0 MB', other: size(other) ?? '0 MB' });
}

/** 飛ばした資源 1 件の文言「<種類> <参照>: <理由>」(機能設計 §49.13)。 */
export const skippedItemText = (t: Translate, item: PinSkippedItem): string => t('cache.skip.item', { kind: t(`cache.skip.kind.${item.kind}`), ref: item.ref, reason: t(`cache.skip.reason.${item.reason}`) });

/** 飛ばした資源の一覧(1 件 1 行)。残した件数より多く飛ばしていれば「ほか n 件」を末尾に足す。飛ばしていなければ空(機能設計 §49.13)。 */
export function skippedListText(t: Translate, pin: Pick<PinView, 'skipped' | 'skippedItems'>): string {
  const lines = pin.skippedItems.map((i) => skippedItemText(t, i));
  const rest = pin.skipped - pin.skippedItems.length;
  if (rest > 0 && lines.length > 0) lines.push(t('cache.skip.more', { count: rest }));
  return lines.join('\n');
}

/** サイトの行のツールチップの「取得できず n 件。最初: …」(残した資源が無ければ null。機能設計 §49.13)。 */
export function skippedFirstText(t: Translate, pin: Pick<PinView, 'skipped' | 'skippedItems'>): string | null {
  const first = pin.skippedItems[0];
  return pin.skipped > 0 && first !== undefined ? t('cache.skip.first', { count: pin.skipped, item: skippedItemText(t, first) }) : null;
}

/** サイトの情報のキャッシュの行(機能設計 §57.8、詳細設計 §57.11)。 */
export function siteCacheRows(info: SiteCacheInfo, t: Translate, size: SizeFormat): readonly InfoRow[] {
  const { pin } = info;
  const sz = (b: number): string => size(b) ?? '0 MB';
  const state = pin === null ? t('siteInfo.downloadNone') : pin.state === 'done' ? t('siteInfo.downloadDone') : t(`cache.download.state.${pin.state}`, { percent: info.percent });
  const rows: InfoRow[] = [{ key: 'download', label: t('siteInfo.download'), value: state }];
  if (pin !== null) {
    const estimate = pin.estimateBytes.cloud + pin.estimateBytes.pano;
    if (estimate > 0) {
      const finished = pin.state === 'done' || pin.state === 'diff';
      rows.push({ key: 'downloadSize', label: t('siteInfo.downloadSize'), value: finished ? sz(estimate) : t('siteInfo.downloadProgress', { done: sz(pin.progress.doneBytes), total: sz(estimate) }) });
    }
    if (pin.skipped > 0) {
      // 何を・なぜ飛ばしたかはツールチップに 1 件 1 行で出す(機能設計 §57.8)。
      const list = skippedListText(t, pin);
      rows.push({ key: 'skipped', label: t('siteInfo.skipped'), value: t('siteInfo.skippedValue', { count: pin.skipped }), ...(list === '' ? {} : { title: list }) });
    }
    if (pin.checkedAt !== null) rows.push({ key: 'checkedAt', label: t('siteInfo.checkedAt'), value: formatDateTime(pin.checkedAt) });
  }
  rows.push({ key: 'cache', label: t('siteInfo.cache'), value: siteCacheValue(info.usedBytes, info.pinnedBytes, t, size) ?? t('siteInfo.cacheNone') });
  return rows;
}

/** インスタンスの情報の行。選んでいなければ null。cacheText は formatCacheSize の結果(0 なら null)。 */
export function instanceInfoRows(instance: InstanceView | null, auth: AuthView | null, connected: boolean, cacheText: string | null, t: Translate): readonly InfoRow[] | null {
  if (instance === null) return null;
  // bundle の行: ログイン・ユーザー名・通信・キャッシュを持たないので出さず、パスとファイルの有無を出す(詳細設計 §72.7.1)。
  if (instance.kind === 'bundle') {
    return [
      { key: 'name', label: t('instanceInfo.name'), value: instance.name },
      { key: 'path', label: t('bundle.info.path'), value: instance.path ?? '' },
      { key: 'connection', label: t('instanceInfo.connection'), value: t(connected ? 'instanceInfo.connected' : 'instanceInfo.notConnected') },
      { key: 'file', label: t('bundle.info.file'), value: t(instance.missing === true ? 'bundle.missing' : 'bundle.info.fileFound') },
    ];
  }
  const rows: InfoRow[] = [
    { key: 'name', label: t('instanceInfo.name'), value: instance.name },
    { key: 'url', label: t('instanceInfo.url'), value: instance.url },
    { key: 'connection', label: t('instanceInfo.connection'), value: t(connected ? 'instanceInfo.connected' : 'instanceInfo.notConnected') },
    { key: 'auth', label: t('instanceInfo.auth'), value: t(`instanceInfo.authState.${auth?.state ?? instance.auth}`) },
  ];
  if (auth?.username !== undefined) rows.push({ key: 'user', label: t('instanceInfo.user'), value: auth.username });
  const network = instance.connectivity === 'online' ? t('instanceInfo.online') : t('instanceInfo.offline', { reason: t(`offline.reason.${instance.reason ?? 'unreachable'}`) });
  rows.push({ key: 'network', label: t('instanceInfo.network'), value: network }, { key: 'cache', label: t('instanceInfo.cache'), value: cacheText ?? t('instanceInfo.cacheNone') });
  return rows;
}
