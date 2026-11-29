// site_model.json の階(詳細設計 §2.9)。本体は core の site/site-model.ts(§1.37)。ここは core の結果を要約の階(SummaryFloor)と
// アプリの警告(SITE_MODEL_UNREADABLE)に包むだけ。
import { parseSiteModelFloors as parseCoreFloors, readSiteModel as readCoreSiteModel, type Bundle, type SiteModelFloor as CoreSiteModelFloor } from '@bundle-editor/core/read';
import { APP_WARNING_CODES } from '../shared/protocol.ts';
import type { ProtocolError, SummaryFloor } from '../shared/summary.ts';

/** 階と、サイト地図との対応に使う FLOOR の geometry_hash・scs_geometry_hash(数でなければ null。§2.9)。 */
export interface SiteModelFloor {
  readonly floor: SummaryFloor;
  readonly geometryHash: number | null;
  readonly scsGeometryHash: number | null;
}

/** core の階を要約の階に包む(siteMap はまだ null)。 */
function toAppFloor(f: CoreSiteModelFloor): SiteModelFloor {
  return { floor: { ...f.floor, siteMap: null }, geometryHash: f.geometryHash, scsGeometryHash: f.scsGeometryHash };
}

/** site_model.json の文字列から階を返す(scs_z_min の昇順。siteMap はまだ null)。形が崩れていれば例外。 */
export function parseSiteModel(text: string): SummaryFloor[] {
  return parseSiteModelFloors(text).map((f) => f.floor);
}

/** parseSiteModel と同じ順の階に、FLOOR のハッシュを添えて返す。 */
export function parseSiteModelFloors(text: string): SiteModelFloor[] {
  return parseCoreFloors(text).map(toAppFloor);
}

export interface SiteModelResult {
  /** 階(scs_z_min の昇順)とハッシュ。 */
  readonly floors: readonly SiteModelFloor[];
  readonly warning: ProtocolError | null;
}

/** bundle_<serial>/site_model.json を読む(metadata-backup/ の下は読まない)。無ければ階なし、読めなければ階なしで警告。 */
export async function readSiteModel(bundle: Bundle): Promise<SiteModelResult> {
  const result = await readCoreSiteModel(bundle);
  return {
    floors: result.floors.map(toAppFloor),
    warning: result.unreadable === null ? null : { code: APP_WARNING_CODES.SITE_MODEL_UNREADABLE, params: { entry: result.unreadable } },
  };
}
