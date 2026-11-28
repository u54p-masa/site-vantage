// サイトの地理基準(詳細設計 §13.22.1)。IVION の affine_ref_sys の行からサイト座標を投影の座標へ写すアフィンの連なりを組み、
// 投影の定義(proj4 の文字列か WKT)と合わせて、取り込み・PIN の記録・IPC で渡す形にする。shared は Node も electron も proj4 も import しない(変換は renderer の geo-convert.ts)。

/** 記録の形の版。 */
export const GEO_REF_VERSION = 1;

/** 1 つの参照系から親(か投影の座標)への平面のアフィン(IVION の AffineRefSysEntity の rx・ry・tx・ty・tz)。 */
export interface GeoAffine {
  readonly name: string;
  readonly rx: number;
  readonly ry: number;
  readonly tx: number;
  readonly ty: number;
  readonly tz: number;
}

/** 連なりの根の投影。code は EPSG の名前(WKT で与えられたときは null)、definition は proj4 の文字列か WKT。nadgrid は格子の名前と中身(base64)。 */
export interface GeoCrs {
  readonly code: string | null;
  readonly definition: string;
  readonly nadgrid: { readonly name: string; readonly content: string } | null;
}

/** サイトの地理基準: サイト(type が SITE の行)から根へのアフィンを適用する順に並べたものと、根の投影。 */
export interface SiteGeoRef {
  readonly version: typeof GEO_REF_VERSION;
  readonly chain: readonly GeoAffine[];
  readonly crs: GeoCrs;
}

/** affine_ref_sys の一覧の 1 行(読む項目だけ)。 */
export interface AffineRefRow {
  readonly id: number | string;
  readonly name: string;
  readonly parentId: number | string | null;
  readonly type: string;
  readonly spatialReference: string | null;
  readonly spatialReferenceString: string | null;
  readonly rx: unknown;
  readonly ry: unknown;
  readonly tx: unknown;
  readonly ty: unknown;
  readonly tz: unknown;
}

/** 根の投影の求め方: EPSG の名前(proj4 の定義を取り寄せる)か WKT。 */
export type GeoRoot = { readonly kind: 'epsg'; readonly code: string; readonly srid: number } | { readonly kind: 'wkt'; readonly wkt: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isId = (v: unknown): v is number | string => (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v !== '');
const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** WGS 84(経度・緯度)。proj4 が定義を持つので取り寄せない。 */
export const WGS84_CODE = 'EPSG:4326';

/** affine_ref_sys の一覧の本文を行へ読む。配列でなければ null。id と name の無い行は捨てる。 */
export function parseAffineRefRows(json: unknown): AffineRefRow[] | null {
  if (!Array.isArray(json)) return null;
  const rows: AffineRefRow[] = [];
  for (const r of json) {
    if (!isRecord(r) || !isId(r['id']) || typeof r['name'] !== 'string') continue;
    rows.push({
      id: r['id'],
      name: r['name'],
      parentId: isId(r['parent_id']) ? r['parent_id'] : null,
      type: typeof r['type'] === 'string' ? r['type'] : '',
      spatialReference: text(r['spatial_reference']),
      spatialReferenceString: text(r['spatial_reference_string']),
      rx: r['rx'],
      ry: r['ry'],
      tx: r['tx'],
      ty: r['ty'],
      tz: r['tz'],
    });
  }
  return rows;
}

/** EPSG の名前の番号(EPSG:6677 → 6677)。形が違えば null。 */
export function sridOf(code: string): number | null {
  const m = /^EPSG:(\d{1,9})$/.exec(code);
  return m === null ? null : Number(m[1]);
}

/**
 * サイトの行から根までのアフィンの連なりと根の投影(IVION の AffineRefSysRepository.registerTransform と同じ優先: 親があれば親、
 * 無ければ spatial_reference(EPSG)、それも無ければ spatial_reference_string(WKT))。SITE の行が無い・係数が数でない・
 * 親がたどれず輪になる・根に投影が無いときは null(地理の選択肢を出さない)。
 */
export function geoChainOf(rows: readonly AffineRefRow[]): { readonly chain: GeoAffine[]; readonly root: GeoRoot } | null {
  const site = rows.find((r) => r.type === 'SITE');
  if (site === undefined) return null;
  const byId = new Map(rows.map((r) => [String(r.id), r]));
  const seen = new Set<string>();
  const chain: GeoAffine[] = [];
  let cur: AffineRefRow = site;
  for (;;) {
    if (seen.has(String(cur.id))) return null;
    seen.add(String(cur.id));
    const { rx, ry, tx, ty, tz } = cur;
    if (!finite(rx) || !finite(ry) || !finite(tx) || !finite(ty) || !finite(tz)) return null;
    chain.push({ name: cur.name, rx, ry, tx, ty, tz });
    const parent = cur.parentId === null ? undefined : byId.get(String(cur.parentId));
    if (parent !== undefined) {
      cur = parent;
      continue;
    }
    if (cur.spatialReference !== null) {
      const srid = sridOf(cur.spatialReference);
      return srid === null ? null : { chain, root: { kind: 'epsg', code: cur.spatialReference, srid } };
    }
    if (cur.spatialReferenceString !== null) return { chain, root: { kind: 'wkt', wkt: cur.spatialReferenceString } };
    return null;
  }
}

/** アフィンを 1 段当てる(IVION の AffineRefSysEntity.updateTransform の行列: x' = rx·x − ry·y + tx、y' = ry·x + rx·y + ty、z' = z + tz)。 */
export function applyAffine(a: GeoAffine, p: readonly [number, number, number]): [number, number, number] {
  return [a.rx * p[0] - a.ry * p[1] + a.tx, a.ry * p[0] + a.rx * p[1] + a.ty, p[2] + a.tz];
}

/** サイト座標を連なりの順に当てて根の投影の座標にする。 */
export function toProjected(chain: readonly GeoAffine[], p: readonly [number, number, number]): [number, number, number] {
  let q: [number, number, number] = [p[0], p[1], p[2]];
  for (const a of chain) q = applyAffine(a, q);
  return q;
}

/** transform/proj4 の応答(proj4text、要るなら nadgridname と nadgridcontent)を読む。proj4text が無ければ null。 */
export function parseProj4Response(json: unknown): { readonly proj4text: string; readonly nadgrid: { readonly name: string; readonly content: string } | null } | null {
  if (!isRecord(json)) return null;
  const proj4text = text(json['proj4text']);
  if (proj4text === null) return null;
  const name = text(json['nadgridname']);
  const content = text(json['nadgridcontent']);
  return { proj4text, nadgrid: name !== null && content !== null ? { name, content } : null };
}

/** 記録・IPC の値を確かめる(形が違えば偽)。 */
export function isSiteGeoRef(v: unknown): v is SiteGeoRef {
  if (!isRecord(v) || v['version'] !== GEO_REF_VERSION || !Array.isArray(v['chain']) || v['chain'].length === 0 || !isRecord(v['crs'])) return false;
  for (const a of v['chain']) {
    if (!isRecord(a) || typeof a['name'] !== 'string' || !['rx', 'ry', 'tx', 'ty', 'tz'].every((k) => finite(a[k]))) return false;
  }
  const crs = v['crs'];
  if (!(crs['code'] === null || (typeof crs['code'] === 'string' && sridOf(crs['code']) !== null)) || typeof crs['definition'] !== 'string' || crs['definition'] === '') return false;
  const grid = crs['nadgrid'];
  return grid === null || (isRecord(grid) && typeof grid['name'] === 'string' && grid['name'] !== '' && typeof grid['content'] === 'string');
}

/** 記録の本文を読む(JSON でない・形が違えば null)。 */
export function parseGeoRefBytes(bytes: Uint8Array): SiteGeoRef | null {
  try {
    const v: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return isSiteGeoRef(v) ? v : null;
  } catch {
    return null;
  }
}
