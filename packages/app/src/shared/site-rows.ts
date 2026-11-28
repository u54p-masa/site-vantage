// サイトごとの保存の行の列(詳細設計 §10.2.2・§12.2.3)。(instanceId, siteId) の組ごとに 1 行を書いた順に持つ列へ、書く・消す・読んで整える・インスタンスで絞る操作を当てる純関数。
// 行の中身(クロップの箱・ドールハウスの状態)の検証は呼び手が渡す。main と renderer の両方が同じ関数で当てる。shared は Node も electron も import しない。

/** 行の組。 */
export interface SiteRowKey {
  readonly instanceId: string;
  readonly siteId: number;
}

/** 保存する行の上限(詳細設計 §10.9・§12.8)。 */
export const MAX_SITE_ROWS = 500;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isSiteId = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

const sameKey = (row: SiteRowKey, instanceId: string, siteId: number): boolean => row.instanceId === instanceId && row.siteId === siteId;

/** 末尾の max 行を残す。 */
const keepLast = <R>(rows: R[], max: number): R[] => (rows.length > max ? rows.slice(rows.length - max) : rows);

/** 書く: 同じ組の行を除いて末尾へ足す(末尾ほど新しい)。上限を超えたら先頭から捨てる。元の列は変えない。 */
export function putSiteRow<R extends SiteRowKey>(rows: readonly R[], row: R): R[] {
  return keepLast([...rows.filter((r) => !sameKey(r, row.instanceId, row.siteId)), row], MAX_SITE_ROWS);
}

/** 消す: 同じ組の行を除く。無ければ同じ中身の列を返す。 */
export function removeSiteRow<R extends SiteRowKey>(rows: readonly R[], instanceId: string, siteId: number): R[] {
  return rows.filter((r) => !sameKey(r, instanceId, siteId));
}

/**
 * 読んだ値を確かめる: 組の形の合わない行と instanceIds に無い行は中身を見ずに捨て、中身の検証(parse)が null を返した行も捨てる。
 * 同じ組は後ろを残し、後ろの上限の行を残す。配列でなければ空。
 */
export function readSiteRows<R extends SiteRowKey>(v: unknown, instanceIds: ReadonlySet<string>, parse: (key: SiteRowKey, row: Readonly<Record<string, unknown>>) => R | null): R[] {
  if (!Array.isArray(v)) return [];
  let out: R[] = [];
  for (const row of v) {
    if (!isRecord(row)) continue;
    const { instanceId, siteId } = row;
    if (typeof instanceId !== 'string' || !instanceIds.has(instanceId) || !isSiteId(siteId)) continue;
    const parsed = parse({ instanceId, siteId }, row);
    if (parsed === null) continue;
    out = out.filter((r) => !sameKey(r, instanceId, siteId));
    out.push(parsed);
  }
  return keepLast(out, MAX_SITE_ROWS);
}

/** インスタンスで絞る: instanceIds に無いインスタンスの行を除く。 */
export function filterSiteRows<R extends SiteRowKey>(rows: readonly R[], instanceIds: ReadonlySet<string>): R[] {
  return rows.filter((r) => instanceIds.has(r.instanceId));
}

/** その組の行(無ければ undefined)。 */
export function findSiteRow<R extends SiteRowKey>(rows: readonly R[], instanceId: string, siteId: number): R | undefined {
  return rows.find((r) => sameKey(r, instanceId, siteId));
}
