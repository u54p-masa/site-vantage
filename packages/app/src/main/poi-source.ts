// POI の応答の解釈・アイコンの参照の解決・画像の形式の判定(詳細設計 §9.2.1・§9.3.1)。純関数だけを持ち、通信とアイコンの表は site-session.ts が持つ。
import type { LocalizedText, PoiIconMime } from '../shared/bridge-api.ts';
import type { PoiCreate, PoiGroupNode, PoiUpdate } from '../shared/poi-api.ts';
import type { Vec3 } from '../shared/node-box.ts';
import { isIvionCdnUrl } from './address-policy.ts';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isId = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);

/** 言語 → 文字列の辞書。文字列でない値と空文字は捨て、キーの順は応答の順を保つ(__proto__ のキーも自分の項目として持つ)。 */
export function parseLocalized(v: unknown): LocalizedText {
  if (!isRecord(v)) return {};
  return Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === 'string' && e[1] !== ''));
}

/**
 * アイコンの参照をインスタンスの URL を基準に解決する。空・文字列でない・インスタンスと別のオリジン(data: を含む)は null。
 * ただし IVION のフロントエンドの CDN(既定のアイコンの置き場。isIvionCdnUrl)は通す(詳細設計 §49.9)。
 * クエリの x_authorization は大小文字を問わず外す(他人のトークンや期限切れでありうるので送らない)。
 */
export function resolveIconUrl(ref: unknown, instanceUrl: string): string | null {
  if (typeof ref !== 'string' || ref === '') return null;
  let url: URL;
  try {
    url = new URL(ref, `${instanceUrl}/`);
  } catch {
    return null;
  }
  if (url.origin !== new URL(instanceUrl).origin && !isIvionCdnUrl(url)) return null;
  const secrets = [...url.searchParams.keys()].filter((k) => k.toLowerCase() === 'x_authorization');
  for (const k of secrets) url.searchParams.delete(k);
  return url.toString();
}

/** アイコンの参照を解決した後の POI(iconUrl は site-session.ts が番号に替える)。 */
export interface PoiRecord {
  readonly id: number;
  readonly typeId: number | null;
  readonly location: Vec3;
  readonly titles: LocalizedText;
  readonly descriptions: LocalizedText;
  readonly iconUrl: string | null;
  readonly importance: number;
  readonly updatedAt: number | null;
  readonly attributes: Readonly<Record<string, string>>;
  readonly entityId: number | null;
  readonly orientation: readonly [number, number, number, number] | null;
  readonly groupRead: number | null;
  readonly groupWrite: number | null;
  readonly canWrite: boolean;
  readonly visibilityCheck: boolean;
}

export interface PoiTypeRecord {
  readonly id: number;
  readonly groupId: number | null;
  readonly name: LocalizedText;
  readonly iconUrl: string | null;
}

export interface PoiGroupRecord {
  readonly id: number;
  readonly name: LocalizedText;
}

function isVec3(v: unknown): v is Vec3 {
  return Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === 'number' && Number.isFinite(x));
}

/** id が安全な整数の行だけを、重複は先の行を採って読む。 */
function readRows<T extends { readonly id: number }>(rows: readonly unknown[], read: (row: Record<string, unknown> & { id: number }) => T | null): T[] {
  const out: T[] = [];
  const seen = new Set<number>();
  for (const row of rows) {
    if (!isRecord(row) || !isId(row['id']) || seen.has(row['id'])) continue;
    const value = read(row as Record<string, unknown> & { id: number });
    if (value === null) continue;
    seen.add(value.id);
    out.push(value);
  }
  return out;
}

/** 属性(文字列の値だけ。POIツール 詳細設計 §26.1)。 */
export function parseAttributes(v: unknown): Record<string, string> {
  if (!isRecord(v)) return {};
  return Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === 'string'));
}

function isQuat(v: unknown): v is [number, number, number, number] {
  return Array.isArray(v) && v.length === 4 && v.every((x) => typeof x === 'number' && Number.isFinite(x));
}

const groupOf = (v: unknown): number | null => (isId(v) && v >= 0 ? v : null);

/** pois の行。位置(scs_location)が 3 つの有限の数値でない行は捨てる。visibility_check は真のときだけ真(詳細設計 §33.8)。 */
export function parsePois(rows: readonly unknown[], instanceUrl: string): PoiRecord[] {
  return readRows(rows, (row) => {
    const location = row['scs_location'];
    if (!isVec3(location)) return null;
    const importance = row['importance'];
    const updated = row['updated_date'];
    return {
      id: row.id,
      typeId: isId(row['poi_type_id']) ? row['poi_type_id'] : null,
      location: [location[0], location[1], location[2]],
      titles: parseLocalized(row['titles']),
      descriptions: parseLocalized(row['descriptions']),
      iconUrl: resolveIconUrl(row['icon'], instanceUrl),
      importance: typeof importance === 'number' && Number.isFinite(importance) ? importance : 0,
      updatedAt: typeof updated === 'number' && Number.isFinite(updated) ? updated : null,
      attributes: parseAttributes(row['attributes']),
      entityId: isId(row['site_model_entity_id']) ? row['site_model_entity_id'] : null,
      orientation: isQuat(row['scs_orientation']) ? [row['scs_orientation'][0], row['scs_orientation'][1], row['scs_orientation'][2], row['scs_orientation'][3]] : null,
      groupRead: isRecord(row['security']) ? groupOf(row['security']['group_read']) : null,
      groupWrite: isRecord(row['security']) ? groupOf(row['security']['group_write']) : null,
      canWrite: isRecord(row['security']) && row['security']['can_write'] === true,
      visibilityCheck: row['visibility_check'] === true,
    };
  });
}

/** IVION Web の既定の POI のアイコン(種別の icon が無いときに IVION Web が出す絵。詳細設計 §9.3.1)。 */
export const GENERIC_POI_ICON = 'img/poi_navvis/generic_poi.png';

/** 種別の icon の参照。null・空・無いときは IVION Web と同じく既定の POI のアイコン。 */
export function typeIconRef(icon: unknown): unknown {
  return icon === null || icon === undefined || icon === '' ? GENERIC_POI_ICON : icon;
}

export function parsePoiTypes(rows: readonly unknown[], instanceUrl: string): PoiTypeRecord[] {
  return readRows(rows, (row) => ({
    id: row.id,
    groupId: isId(row['poi_type_group_id']) ? row['poi_type_group_id'] : null,
    name: parseLocalized(row['name']),
    iconUrl: resolveIconUrl(typeIconRef(row['icon']), instanceUrl),
  }));
}

export function parsePoiGroups(rows: readonly unknown[]): PoiGroupRecord[] {
  return readRows(rows, (row) => ({ id: row.id, name: parseLocalized(row['name']) }));
}

/** SVG とみなすために <svg を探す先頭の長さ。 */
export const SVG_SNIFF_BYTES = 4096;

const startsWith = (bytes: Uint8Array, sig: readonly number[], at = 0): boolean => sig.every((b, i) => bytes[at + i] === b);

/** 画像の形式を先頭のバイトで判定する(Content-Type は見ない)。どれでもなければ null。 */
export function sniffImage(bytes: Uint8Array): PoiIconMime | null {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38]) && (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61) return 'image/gif';
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp';
  return isSvg(bytes) ? 'image/svg+xml' : null;
}

/** UTF-8 として、先頭の空白(BOM を含む)と XML 宣言の後が < で始まり、先頭 4 KiB に <svg があるもの。 */
function isSvg(bytes: Uint8Array): boolean {
  let text: string;
  try {
    // stream にして、4 KiB の境目で切れた多バイト文字を誤りにしない。
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, SVG_SNIFF_BYTES), { stream: true });
  } catch {
    return false;
  }
  const rest = text.replace(/^﻿?\s*/, '').replace(/^<\?xml[\s\S]*?\?>\s*/, '');
  return rest.startsWith('<') && text.includes('<svg');
}

// ---- POIツールの書き込み(詳細設計 §26.8) ----

/** 取得したままの行に変更を重ねる。渡した項目だけを差し替え、他の項目はそのまま残す(security が無ければ作らない)。 */
export function mergePoiRow(row: Readonly<Record<string, unknown>>, update: PoiUpdate): Record<string, unknown> {
  const out: Record<string, unknown> = { ...row };
  if (update.location !== undefined) out['scs_location'] = [...update.location];
  if (update.typeId !== undefined) out['poi_type_id'] = update.typeId;
  if (update.titles !== undefined) out['titles'] = { ...update.titles };
  if (update.descriptions !== undefined) out['descriptions'] = { ...update.descriptions };
  if (update.attributes !== undefined) out['attributes'] = { ...update.attributes };
  if ((update.groupRead !== undefined || update.groupWrite !== undefined) && isRecord(row['security'])) {
    const security: Record<string, unknown> = { ...row['security'] };
    if (update.groupRead !== undefined) security['group_read'] = update.groupRead;
    if (update.groupWrite !== undefined) security['group_write'] = update.groupWrite;
    out['security'] = security;
  }
  return out;
}

/** 新しい POI の行(mkr2poi と同じ項目。id は null で IVION が振る)。 */
export function newPoiRow(create: PoiCreate): Record<string, unknown> {
  return {
    id: null,
    scs_location: [...create.location],
    scs_orientation: [...create.orientation],
    dataset_location: null,
    dataset_orientation: null,
    dataset_id: null,
    poi_type_id: create.typeId,
    site_model_entity_id: null,
    titles: { ...create.titles },
    descriptions: { ...create.descriptions },
    icon: null,
    custom_data: null,
    importance: 0.5,
    visibility_check: true,
    attributes: { ...create.attributes },
  };
}

/** GET /api/site/{id}/groups の木から、そのサイトのグループを入れ子のまま読む(他のサイトの節は子ごと除く)。 */
export function parseGroupTree(rows: unknown, siteId: number): PoiGroupNode[] {
  if (!Array.isArray(rows)) return [];
  const read = (list: readonly unknown[]): PoiGroupNode[] => {
    const out: PoiGroupNode[] = [];
    for (const row of list) {
      if (!isRecord(row) || !isId(row['id']) || row['site_id'] !== siteId) continue;
      const children = Array.isArray(row['child_groups']) ? read(row['child_groups']) : [];
      out.push({ id: row['id'], name: typeof row['name'] === 'string' ? row['name'] : String(row['id']), children });
    }
    return out;
  };
  return read(rows);
}

/** GET /api/user の site_permissions[サイト ID] に CAN_MAKE_PUBLIC があるか。 */
export function canMakePublic(user: unknown, siteId: number): boolean {
  if (!isRecord(user) || !isRecord(user['site_permissions'])) return false;
  const perms = user['site_permissions'][String(siteId)];
  return Array.isArray(perms) && perms.includes('CAN_MAKE_PUBLIC');
}
