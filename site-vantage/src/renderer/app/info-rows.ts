// 左パネルの情報のサブパネルの行(機能設計 §57.4、詳細設計 §57.4)。Angular に依存しない。
import type { AuthView, InstanceView, SiteView } from '../../shared/bridge-api.ts';

/** サブパネルの 1 行(項目名と値)。 */
export interface InfoRow {
  /** 行の識別(値の要素の data-testid の接尾辞)。 */
  readonly key: string;
  readonly label: string;
  readonly value: string;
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

/** サイトの情報の行。選んでいなければ null。open が null(選んだサイトが開いていない)ならデータセット・点数・範囲を出さない。 */
export function siteInfoRows(site: SiteView | null, open: OpenSiteStats | null, t: Translate): readonly InfoRow[] | null {
  if (site === null) return null;
  const rows: InfoRow[] = [
    { key: 'name', label: t('siteInfo.name'), value: site.name },
    { key: 'description', label: t('siteInfo.description'), value: site.description },
    { key: 'id', label: t('siteInfo.id'), value: String(site.id) },
  ];
  if (open === null) return rows;
  const size = open.size;
  rows.push(
    { key: 'datasets', label: t('siteInfo.datasets'), value: t('siteInfo.datasetsValue', { shown: open.shown, total: open.total }) },
    { key: 'points', label: t('siteInfo.points'), value: open.points.toLocaleString() },
    { key: 'extent', label: t('siteInfo.extent'), value: size === null ? '' : t('siteInfo.extentValue', { x: size[0].toFixed(1), y: size[1].toFixed(1), z: size[2].toFixed(1) }) },
  );
  return rows;
}

/** インスタンスの情報の行。選んでいなければ null。cacheText は formatCacheSize の結果(0 なら null)。 */
export function instanceInfoRows(instance: InstanceView | null, auth: AuthView | null, connected: boolean, cacheText: string | null, t: Translate): readonly InfoRow[] | null {
  if (instance === null) return null;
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
