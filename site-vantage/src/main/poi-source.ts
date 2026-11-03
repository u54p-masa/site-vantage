// POI の応答の解釈・アイコンの参照の解決・画像の形式の判定(詳細設計 §9.2.1・§9.3.1)。純関数だけを持ち、通信とアイコンの表は site-session.ts が持つ。
import type { LocalizedText, PoiIconMime } from '../shared/bridge-api.ts';
import type { Vec3 } from '../shared/node-box.ts';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isId = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);

/** 言語 → 文字列の辞書。文字列でない値と空文字は捨て、キーの順は応答の順を保つ(__proto__ のキーも自分の項目として持つ)。 */
export function parseLocalized(v: unknown): LocalizedText {
  if (!isRecord(v)) return {};
  return Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === 'string' && e[1] !== ''));
}

/**
 * アイコンの参照をインスタンスの URL を基準に解決する。空・文字列でない・インスタンスと別のオリジン(data: を含む)は null。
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
  if (url.origin !== new URL(instanceUrl).origin) return null;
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

/** pois の行。位置(scs_location)が 3 つの有限の数値でない行は捨てる。visibility_check と attributes は読まない。 */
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
    };
  });
}

export function parsePoiTypes(rows: readonly unknown[], instanceUrl: string): PoiTypeRecord[] {
  return readRows(rows, (row) => ({
    id: row.id,
    groupId: isId(row['poi_type_group_id']) ? row['poi_type_group_id'] : null,
    name: parseLocalized(row['name']),
    iconUrl: resolveIconUrl(row['icon'], instanceUrl),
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
