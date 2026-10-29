// site_model.json の階(詳細設計 §2.9)。木を深さ優先で辿り、BUILDING の名前と、高さの範囲を 2 つとも数で持つ FLOOR を集める。
import type { Bundle } from '@bundle-editor/core';
import { APP_WARNING_CODES } from '../shared/protocol.ts';
import type { ProtocolError, SummaryFloor } from '../shared/summary.ts';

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

/** site_model.json の文字列から階を返す(scs_z_min の昇順)。形が崩れていれば例外。 */
export function parseSiteModel(text: string): SummaryFloor[] {
  let json: unknown = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  if (isRecord(json)) json = [json];
  if (!Array.isArray(json)) throw new SiteModelShapeError('最上位が配列でもオブジェクトでもない');
  const floors: (SummaryFloor & { readonly building: string | null })[] = [];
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
        floors.push({ id: String(node['id'] ?? ''), name, zMin: node['scs_z_min'], zMax: node['scs_z_max'], polygon: outerRing(node), building });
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
      id: f.id,
      name: multi && f.building !== null ? `${f.building} / ${f.name}` : f.name,
      zMin: f.zMin,
      zMax: f.zMax,
      polygon: f.polygon,
    }));
}

export interface SiteModelResult {
  readonly floors: readonly SummaryFloor[];
  readonly warning: ProtocolError | null;
}

/** bundle_<serial>/site_model.json を読む(metadata-backup/ の下は読まない)。無ければ階なし、読めなければ階なしで警告。 */
export async function readSiteModel(bundle: Bundle): Promise<SiteModelResult> {
  const name = `bundle_${bundle.site.serial}/site_model.json`;
  const entry = bundle.reader.entries.find((e) => e.name === name);
  if (entry === undefined) return { floors: [], warning: null };
  try {
    const text = (await bundle.reader.readBuffer(entry)).toString('utf8');
    return { floors: parseSiteModel(text), warning: null };
  } catch {
    return { floors: [], warning: { code: APP_WARNING_CODES.SITE_MODEL_UNREADABLE, params: { entry: name } } };
  }
}
