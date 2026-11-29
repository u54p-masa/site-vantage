// site_model.json の階(bundle-editor の詳細設計 §1.37・§2.9)。木を深さ優先で辿り、BUILDING の名前と、高さの範囲を 2 つとも数で持つ FLOOR を集める。
// 警告はアプリの型で返さず、読めなかったエントリ名だけを返す(包む側が自分の警告に替える)。
import type { Bundle } from '../bundle/bundle.ts';

type JsonRecord = { readonly [key: string]: unknown };

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** 形が崩れている。 */
class SiteModelShapeError extends Error {}

function outerRing(node: JsonRecord): [number, number][] {
  const polygon = node['scs_polygon'];
  const rings = isRecord(polygon) ? polygon['coordinates'] : undefined;
  const ring = Array.isArray(rings) ? rings[0] : undefined;
  if (!Array.isArray(ring)) return [];
  return ring.filter((p): p is number[] => Array.isArray(p) && finite(p[0]) && finite(p[1])).map((p) => [p[0]!, p[1]!]);
}

/** 階(§2.9)。 */
export interface SiteFloor {
  readonly id: string;
  /** 階名(前後の空白を除く。空文字も 1 つの名前。§2.23)。 */
  readonly name: string;
  /** 建物名(建物が 2 つ以上の bundle のときだけ。ほかは null)。 */
  readonly building: string | null;
  readonly zMin: number;
  readonly zMax: number;
  /** 多角形の外周(サイト座標の xy)。 */
  readonly polygon: readonly (readonly [number, number])[];
}

/** 階と、親の建物の名前と、サイト地図との対応に使う FLOOR の geometry_hash・scs_geometry_hash(数でなければ null。§2.9)。 */
export interface SiteModelFloor {
  readonly floor: SiteFloor;
  /** 親の BUILDING の名前(建物が 1 つでも持つ。BUILDING の外の FLOOR は null。§1.37)。 */
  readonly buildingName: string | null;
  readonly geometryHash: number | null;
  readonly scsGeometryHash: number | null;
}

/** site_model.json の文字列から階を返す(scs_z_min の昇順。同じ高さは木の順)。形が崩れていれば例外。 */
export function parseSiteModelFloors(text: string): SiteModelFloor[] {
  let json: unknown = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  if (isRecord(json)) json = [json];
  if (!Array.isArray(json)) throw new SiteModelShapeError('最上位が配列でもオブジェクトでもない');
  const floors: (SiteFloor & { readonly hashes: readonly [number | null, number | null] })[] = [];
  const buildings = new Set<unknown>();
  const visit = (nodes: unknown, building: string | null): void => {
    if (!Array.isArray(nodes)) throw new SiteModelShapeError('children が配列でない');
    for (const node of nodes) {
      if (!isRecord(node)) throw new SiteModelShapeError('ノードがオブジェクトでない');
      const type = node['type'];
      const name = typeof node['name'] === 'string' ? node['name'] : String(node['id'] ?? '');
      let next = building;
      if (type === 'BUILDING') {
        buildings.add(node['id'] ?? node);
        next = name;
      } else if (type === 'FLOOR' && finite(node['scs_z_min']) && finite(node['scs_z_max'])) {
        const hashes = [finite(node['geometry_hash']) ? node['geometry_hash'] : null, finite(node['scs_geometry_hash']) ? node['scs_geometry_hash'] : null] as const;
        floors.push({ id: String(node['id'] ?? ''), name: name.trim(), zMin: node['scs_z_min'], zMax: node['scs_z_max'], polygon: outerRing(node), building, hashes });
      }
      if (node['children'] !== undefined) visit(node['children'], next);
    }
  };
  visit(json, null);
  if (floors.length === 0 && (json as unknown[]).length === 0) throw new SiteModelShapeError('木が空');
  const multi = buildings.size >= 2;
  return floors
    .map((f, i) => ({ f, i }))
    .sort((a, b) => a.f.zMin - b.f.zMin || a.i - b.i)
    .map(({ f }) => ({
      floor: {
        id: f.id,
        name: f.name,
        building: multi ? f.building : null,
        zMin: f.zMin,
        zMax: f.zMax,
        polygon: f.polygon,
      },
      buildingName: f.building,
      geometryHash: f.hashes[0],
      scsGeometryHash: f.hashes[1],
    }));
}

/**
 * bundle_<serial>/site_model.json を読む(metadata-backup/ の下は読まない)。無ければ階なし、
 * 読めない・形が崩れていれば階なしで unreadable にエントリ名を返す。
 */
export async function readSiteModel(bundle: Bundle): Promise<{ readonly floors: readonly SiteModelFloor[]; readonly unreadable: string | null }> {
  const name = `bundle_${bundle.site.serial}/site_model.json`;
  const entry = bundle.reader.entries.find((e) => e.name === name);
  if (entry === undefined) return { floors: [], unreadable: null };
  try {
    const text = (await bundle.reader.readBuffer(entry)).toString('utf8');
    return { floors: parseSiteModelFloors(text), unreadable: null };
  } catch {
    return { floors: [], unreadable: name };
  }
}
